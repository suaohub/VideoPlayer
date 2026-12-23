import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import { rename, stat, unlink, writeFile } from 'fs/promises';
import { constants as osConstants, setPriority } from 'os';
import { basename, dirname, extname, join, resolve } from 'path';
import { shell } from 'electron';
import { getDb } from './db';
import { isVideoFile } from './media';
import { resolveBinary } from './mediaTools';
import { normalizeThumbnailUrl, thumbnailFilePathFromUrl } from './thumbnail';
import { requeueThumbnails } from './thumbnailQueue';
import type {
  TrimBatchItemResult,
  TrimBatchProgress,
  TrimBatchRequest,
  TrimBatchResult,
  TrimCutMode,
  TrimPatternGroup,
  TrimScanOptions,
  TrimScanProgress,
  TrimScanResult,
  TrimSideMode,
  TrimVideoItem,
} from '../src/types';

interface RawVideoRow {
  id: number;
  folder_id: number | null;
  name: string;
  path: string;
  ext: string;
  size: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  video_codec: string | null;
  thumbnail_path: string | null;
  mtime: number;
}

interface FrameSample {
  hash: bigint;
  informative: boolean;
}

interface SequenceMatch {
  matched: boolean;
  delta: number;
  matchedLenSec: number;
  avgDist: number;
  similarity: number;
}

interface ProbeInfo {
  duration: number;
  videoCodec: string;
  audioCodec: string | null;
  pixFmt: string | null;
  width: number;
  height: number;
}

const FINGERPRINT_CONCURRENCY = 4;
const FINGERPRINT_TIMEOUT_MS = 20_000;
const TRIM_TIMEOUT_MS = 180_000;
const MIN_VIDEO_DURATION_SEC = 12;
const MIN_MATCH_INFORMATIVE_FRAMES = 3;
const MAX_FRAME_HAMMING_DIST = 10;
const MAX_AVG_HAMMING_DIST = 9.5;
const OFFSET_DELTAS = [0, -1, 1, -2, 2] as const;
const MP4_EXTS = new Set(['.mp4', '.m4v', '.mov']);
const FINGERPRINT_ALGO_VERSION = 1;
const FRAME_RECORD_BYTES = 9; // 8-byte BigUInt64LE dHash + 1-byte informative flag

// Session cache for frame sequences keyed by path|mtime|size|side|sampleSec
const sequenceCache = new Map<string, FrameSample[]>();

interface CachedFingerprintRow {
  mtime: number;
  size: number;
  frame_count: number;
  frames: Buffer;
}

function encodeFrameSamples(samples: FrameSample[]): Buffer {
  const buf = Buffer.allocUnsafe(samples.length * FRAME_RECORD_BYTES);
  for (let i = 0; i < samples.length; i += 1) {
    const offset = i * FRAME_RECORD_BYTES;
    buf.writeBigUInt64LE(samples[i].hash, offset);
    buf.writeUInt8(samples[i].informative ? 1 : 0, offset + 8);
  }
  return buf;
}

function decodeFrameSamples(blob: Buffer, expectedCount: number): FrameSample[] | null {
  if (!Buffer.isBuffer(blob) || expectedCount <= 0 || blob.length !== expectedCount * FRAME_RECORD_BYTES) {
    return null;
  }
  const samples: FrameSample[] = new Array(expectedCount);
  for (let i = 0; i < expectedCount; i += 1) {
    const offset = i * FRAME_RECORD_BYTES;
    samples[i] = {
      hash: blob.readBigUInt64LE(offset),
      informative: blob.readUInt8(offset + 8) === 1,
    };
  }
  return samples;
}

function loadCachedSequenceFromDb(
  row: RawVideoRow,
  side: 'intro' | 'outro',
  sampleSec: number,
): FrameSample[] | null {
  try {
    const cached = getDb().prepare(`
      SELECT mtime, size, frame_count, frames
      FROM trim_fingerprint_cache
      WHERE path = ? COLLATE NOCASE
        AND side = ?
        AND sample_sec = ?
        AND algo_version = ?
    `).get(row.path, side, sampleSec, FINGERPRINT_ALGO_VERSION) as CachedFingerprintRow | undefined;
    if (!cached) return null;
    if (Number(cached.size) !== Number(row.size) || Math.abs(Number(cached.mtime) - Number(row.mtime)) > 1e-3) {
      return null;
    }
    return decodeFrameSamples(cached.frames, cached.frame_count);
  } catch (err) {
    console.warn('[introOutroTrim] failed to read fingerprint cache:', err);
    return null;
  }
}

function saveSequenceToDb(
  row: RawVideoRow,
  side: 'intro' | 'outro',
  sampleSec: number,
  samples: FrameSample[],
): void {
  // Never persist empty sequences so aborted/timed-out videos do not poison resume cache
  if (samples.length === 0) return;
  try {
    getDb().prepare(`
      INSERT OR REPLACE INTO trim_fingerprint_cache (
        path, side, sample_sec, algo_version, mtime, size, frame_count, frames, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      row.path,
      side,
      sampleSec,
      FINGERPRINT_ALGO_VERSION,
      row.mtime,
      row.size,
      samples.length,
      encodeFrameSamples(samples),
      Date.now(),
    );
  } catch (err) {
    console.warn('[introOutroTrim] failed to save fingerprint cache:', err);
  }
}

function normalizePathForPrefix(filePath: string): string {
  return resolve(filePath).replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

function isPathInsideRoot(filePath: string, rootPath: string): boolean {
  const normFile = normalizePathForPrefix(filePath);
  const normRoot = normalizePathForPrefix(rootPath);
  if (!normRoot) return true;
  if (normFile === normRoot) return true;
  return normFile.startsWith(`${normRoot}\\`);
}

function computeDHashFromGray9x8(buf: Buffer, offset: number): FrameSample {
  let min = 255;
  let max = 0;
  for (let i = 0; i < 72; i += 1) {
    const v = buf[offset + i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  let hash = 0n;
  let bit = 0n;
  for (let y = 0; y < 8; y += 1) {
    const rowOffset = offset + y * 9;
    for (let x = 0; x < 8; x += 1) {
      if (buf[rowOffset + x] > buf[rowOffset + x + 1]) {
        hash |= (1n << bit);
      }
      bit += 1n;
    }
  }
  return { hash, informative: (max - min) >= 16 };
}

function hammingDistance64(a: bigint, b: bigint): number {
  let x = a ^ b;
  let count = 0;
  while (x > 0n) {
    x &= x - 1n;
    count += 1;
  }
  return count;
}

function extractFrameSequence(
  videoPath: string,
  seekSec: number,
  durationSec: number,
  signal?: AbortSignal,
): Promise<FrameSample[]> {
  return new Promise((resolvePromise) => {
    if (signal?.aborted) {
      resolvePromise([]);
      return;
    }
    const ffmpeg = resolveBinary('ffmpeg');
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-ss', String(Math.max(0, Number(seekSec.toFixed(2)))),
      '-t', String(Math.max(2, Number(durationSec.toFixed(2)))),
      '-i', videoPath,
      '-map', '0:v:0', '-an', '-sn', '-dn',
      '-vf', 'fps=1,scale=9:8:flags=area,format=gray',
      '-f', 'rawvideo',
      'pipe:1',
    ];
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 72 * 120; // safety cap (120 frames)
    let settled = false;

    const child = spawn(ffmpeg, args, { windowsHide: true });
    if (child.pid != null) {
      try {
        setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* best effort */
      }
    }

    const done = (samples: FrameSample[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolvePromise(samples);
    };
    const onAbort = () => {
      child.kill();
      done([]);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      child.kill();
      done([]);
    }, FINGERPRINT_TIMEOUT_MS);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (totalBytes < maxBytes) {
        chunks.push(chunk);
        totalBytes += chunk.length;
      }
    });
    child.on('error', () => done([]));
    child.on('close', (code) => {
      if (code !== 0 && totalBytes < 72) {
        done([]);
        return;
      }
      const full = Buffer.concat(chunks);
      const frameCount = Math.floor(full.length / 72);
      const samples: FrameSample[] = [];
      for (let i = 0; i < frameCount; i += 1) {
        samples.push(computeDHashFromGray9x8(full, i * 72));
      }
      done(samples);
    });
  });
}

async function getVideoSideSequence(
  row: RawVideoRow,
  side: 'intro' | 'outro',
  windowSec: number,
  signal?: AbortSignal,
): Promise<{ samples: FrameSample[]; fromCache: boolean }> {
  const duration = row.duration ?? 0;
  const sampleSec = Math.min(windowSec, Math.max(6, Math.floor(duration * 0.45)));
  const cacheKey = `${row.path.toLowerCase()}|${row.mtime}|${row.size}|${side}|${sampleSec}`;
  const memCached = sequenceCache.get(cacheKey);
  if (memCached) return { samples: memCached, fromCache: true };

  const dbCached = loadCachedSequenceFromDb(row, side, sampleSec);
  if (dbCached) {
    sequenceCache.set(cacheKey, dbCached);
    return { samples: dbCached, fromCache: true };
  }

  const seekSec = side === 'intro' ? 0 : Math.max(0, duration - sampleSec);
  const samples = await extractFrameSequence(row.path, seekSec, sampleSec, signal);
  if (!signal?.aborted && samples.length > 0) {
    sequenceCache.set(cacheKey, samples);
    saveSequenceToDb(row, side, sampleSec, samples);
  }
  return { samples, fromCache: false };
}

function matchPrefixSequences(a: FrameSample[], b: FrameSample[]): SequenceMatch {
  let best: SequenceMatch = { matched: false, delta: 0, matchedLenSec: 0, avgDist: 64, similarity: 0 };
  let bestScore = -1;

  for (const delta of OFFSET_DELTAS) {
    let informativeMatches = 0;
    let distSum = 0;
    let consecutiveMisses = 0;
    let lastMatchedT = -1;

    for (let t = 0; t < a.length; t += 1) {
      const tb = t + delta;
      if (tb < 0) continue;
      if (tb >= b.length) break;

      const fa = a[t];
      const fb = b[tb];
      if (!fa.informative && !fb.informative) {
        // Both frames are flat/black: continue without breaking the run
        continue;
      }
      if (!fa.informative || !fb.informative) {
        consecutiveMisses += 1;
        if (consecutiveMisses >= 2) break;
        continue;
      }

      const dist = hammingDistance64(fa.hash, fb.hash);
      if (dist <= MAX_FRAME_HAMMING_DIST) {
        informativeMatches += 1;
        distSum += dist;
        consecutiveMisses = 0;
        lastMatchedT = t;
      } else {
        consecutiveMisses += 1;
        if (consecutiveMisses >= 2) break;
      }
    }

    if (informativeMatches < MIN_MATCH_INFORMATIVE_FRAMES) continue;
    const avgDist = distSum / informativeMatches;
    if (avgDist > MAX_AVG_HAMMING_DIST) continue;

    const score = informativeMatches * 10 - avgDist;
    if (score > bestScore) {
      bestScore = score;
      const similarity = Math.max(72, Math.min(99, Math.round(100 - avgDist * 2.4)));
      best = {
        matched: true,
        delta,
        matchedLenSec: Math.max(MIN_MATCH_INFORMATIVE_FRAMES, lastMatchedT + 1),
        avgDist,
        similarity,
      };
    }
  }

  return best;
}

function matchOutroSequences(a: FrameSample[], b: FrameSample[]): SequenceMatch {
  if (a.length < MIN_MATCH_INFORMATIVE_FRAMES || b.length < MIN_MATCH_INFORMATIVE_FRAMES) {
    return { matched: false, delta: 0, matchedLenSec: 0, avgDist: 64, similarity: 0 };
  }
  const aRev = [...a].reverse();
  const bRev = [...b].reverse();
  return matchPrefixSequences(aRev, bRev);
}

class DisjointSet {
  private parent: number[];
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i);
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export async function scanIntroOutroGroups(
  options: TrimScanOptions,
  hooks: {
    signal?: AbortSignal;
    onProgress?: (progress: TrimScanProgress) => void;
  } = {},
): Promise<TrimScanResult> {
  const { signal, onProgress } = hooks;
  const scanSide: TrimSideMode = options.scanSide ?? 'both';
  const introWindowSec = Math.max(10, Math.min(60, Math.round(options.introWindowSec ?? 25)));
  const outroWindowSec = Math.max(10, Math.min(60, Math.round(options.outroWindowSec ?? 25)));
  const rootFolderPath = options.rootFolderPath?.trim() || null;

  const emit = (
    phase: TrimScanProgress['phase'],
    current: number,
    total: number,
    message: string,
    extra?: { cachedVideos?: number; extractedVideos?: number },
  ) => {
    onProgress?.({ phase, current, total, message, ...extra });
  };

  emit('loading', 0, 1, '正在读取视频列表…');
  const db = getDb();
  const allRows = db.prepare(`
    SELECT v.id, v.folder_id, v.name, v.path, v.ext, v.size, v.duration,
           v.width, v.height, v.video_codec, v.thumbnail_path, v.mtime
    FROM videos v
    LEFT JOIN folders f ON f.id = v.folder_id
    WHERE (f.hidden IS NULL OR f.hidden = 0)
      AND (v.marked_for_deletion IS NULL OR v.marked_for_deletion = 0)
  `).all() as RawVideoRow[];

  const videos = allRows.filter((row) => (
    row.size > 0
    && (row.duration ?? 0) >= MIN_VIDEO_DURATION_SEC
    && isVideoFile(row.path)
    && (!rootFolderPath || isPathInsideRoot(row.path, rootFolderPath))
    && fs.existsSync(row.path)
  ));

  if (videos.length < 2) {
    emit('done', 1, 1, '扫描完成');
    return {
      scannedVideos: videos.length,
      groupedVideos: 0,
      totalGroups: 0,
      scannedAt: Date.now(),
      groups: [],
    };
  }

  // Stage 1: Extract intro & outro frame sequences with bounded concurrency
  const needIntro = scanSide === 'both' || scanSide === 'intro';
  const needOutro = scanSide === 'both' || scanSide === 'outro';
  const introSeqs: Array<FrameSample[] | null> = new Array(videos.length).fill(null);
  const outroSeqs: Array<FrameSample[] | null> = new Array(videos.length).fill(null);

  let completedVideos = 0;
  let cachedVideos = 0;
  let extractedVideos = 0;
  let cursor = 0;
  emit('fingerprinting', 0, videos.length, `正在检查缓存并提取 ${videos.length} 个视频的画面指纹…`, { cachedVideos: 0, extractedVideos: 0 });

  const worker = async () => {
    while (cursor < videos.length && !signal?.aborted) {
      const idx = cursor;
      cursor += 1;
      const row = videos[idx];
      let allFromCache = true;
      if (needIntro) {
        const introRes = await getVideoSideSequence(row, 'intro', introWindowSec, signal);
        introSeqs[idx] = introRes.samples;
        if (!introRes.fromCache) allFromCache = false;
      }
      if (!signal?.aborted && needOutro) {
        const outroRes = await getVideoSideSequence(row, 'outro', outroWindowSec, signal);
        outroSeqs[idx] = outroRes.samples;
        if (!outroRes.fromCache) allFromCache = false;
      }
      if (signal?.aborted) break;
      completedVideos += 1;
      if (allFromCache) {
        cachedVideos += 1;
      } else {
        extractedVideos += 1;
      }
      if (completedVideos === 1 || completedVideos % 3 === 0 || completedVideos === videos.length) {
        const cacheHint = cachedVideos > 0 ? `，已复用缓存 ${cachedVideos} 个` : '';
        emit(
          'fingerprinting',
          completedVideos,
          videos.length,
          `正在提取画面指纹 (${completedVideos}/${videos.length}${cacheHint})…`,
          { cachedVideos, extractedVideos },
        );
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(FINGERPRINT_CONCURRENCY, videos.length) }, () => worker()));

  if (signal?.aborted) {
    return {
      scannedVideos: videos.length,
      groupedVideos: 0,
      totalGroups: 0,
      scannedAt: Date.now(),
      groups: [],
      canceled: true,
      cachedVideos,
      extractedVideos,
      completedVideos,
    };
  }

  // Stage 2: Cluster intro patterns and outro patterns independently across all directories
  emit('clustering', 0, 1, '正在跨目录聚类相同片头与片尾…');
  const introDsu = new DisjointSet(videos.length);
  const outroDsu = new DisjointSet(videos.length);

  for (let i = 0; i < videos.length; i += 1) {
    if (signal?.aborted) break;
    const aIntro = introSeqs[i];
    const aOutro = outroSeqs[i];

    for (let j = i + 1; j < videos.length; j += 1) {
      if (needIntro && aIntro && aIntro.length >= MIN_MATCH_INFORMATIVE_FRAMES) {
        const bIntro = introSeqs[j];
        if (bIntro && bIntro.length >= MIN_MATCH_INFORMATIVE_FRAMES && introDsu.find(i) !== introDsu.find(j)) {
          if (matchPrefixSequences(aIntro, bIntro).matched) {
            introDsu.union(i, j);
          }
        }
      }
      if (needOutro && aOutro && aOutro.length >= MIN_MATCH_INFORMATIVE_FRAMES) {
        const bOutro = outroSeqs[j];
        if (bOutro && bOutro.length >= MIN_MATCH_INFORMATIVE_FRAMES && outroDsu.find(i) !== outroDsu.find(j)) {
          if (matchOutroSequences(aOutro, bOutro).matched) {
            outroDsu.union(i, j);
          }
        }
      }
    }
  }

  if (signal?.aborted) {
    return {
      scannedVideos: videos.length,
      groupedVideos: 0,
      totalGroups: 0,
      scannedAt: Date.now(),
      groups: [],
      canceled: true,
    };
  }

  // Identify non-singleton cluster roots for intro and outro
  const introCounts = new Map<number, number>();
  const outroCounts = new Map<number, number>();
  for (let i = 0; i < videos.length; i += 1) {
    if (needIntro && (introSeqs[i]?.length ?? 0) >= MIN_MATCH_INFORMATIVE_FRAMES) {
      const r = introDsu.find(i);
      introCounts.set(r, (introCounts.get(r) ?? 0) + 1);
    }
    if (needOutro && (outroSeqs[i]?.length ?? 0) >= MIN_MATCH_INFORMATIVE_FRAMES) {
      const r = outroDsu.find(i);
      outroCounts.set(r, (outroCounts.get(r) ?? 0) + 1);
    }
  }

  // Group videos by composite (introCluster, outroCluster) signature
  const compositeBuckets = new Map<string, { kind: TrimSideMode; indices: number[] }>();
  for (let i = 0; i < videos.length; i += 1) {
    const iRoot = needIntro && (introSeqs[i]?.length ?? 0) >= MIN_MATCH_INFORMATIVE_FRAMES ? introDsu.find(i) : -1;
    const oRoot = needOutro && (outroSeqs[i]?.length ?? 0) >= MIN_MATCH_INFORMATIVE_FRAMES ? outroDsu.find(i) : -1;
    const hasI = iRoot >= 0 && (introCounts.get(iRoot) ?? 0) >= 2;
    const hasO = oRoot >= 0 && (outroCounts.get(oRoot) ?? 0) >= 2;
    if (!hasI && !hasO) continue;

    const kind: TrimSideMode = hasI && hasO ? 'both' : hasI ? 'intro' : 'outro';
    const key = `${hasI ? iRoot : -1}|${hasO ? oRoot : -1}`;
    const bucket = compositeBuckets.get(key);
    if (bucket) bucket.indices.push(i);
    else compositeBuckets.set(key, { kind, indices: [i] });
  }

  const groups: TrimPatternGroup[] = [];

  for (const [key, bucket] of compositeBuckets.entries()) {
    if (bucket.indices.length < 2) continue;
    // Choose representative with highest resolution / median size for clear preview
    const sortedIndices = [...bucket.indices].sort((a, b) => {
      const pa = (videos[a].width ?? 0) * (videos[a].height ?? 0);
      const pb = (videos[b].width ?? 0) * (videos[b].height ?? 0);
      if (pa !== pb) return pb - pa;
      return videos[a].name.localeCompare(videos[b].name);
    });
    const repIdx = sortedIndices[0];
    const repIntro = introSeqs[repIdx] ?? [];
    const repOutro = outroSeqs[repIdx] ?? [];

    const introLens: number[] = [];
    const outroLens: number[] = [];
    const sims: number[] = [];
    const items: TrimVideoItem[] = [];

    for (const idx of sortedIndices) {
      const row = videos[idx];
      let introOffsetSec = 0;
      let outroOffsetSec = 0;
      let sim = 100;

      if (idx !== repIdx) {
        const subSims: number[] = [];
        if (bucket.kind === 'both' || bucket.kind === 'intro') {
          const m = matchPrefixSequences(repIntro, introSeqs[idx] ?? []);
          if (m.matched) {
            introOffsetSec = m.delta;
            introLens.push(m.matchedLenSec);
            subSims.push(m.similarity);
          }
        }
        if (bucket.kind === 'both' || bucket.kind === 'outro') {
          const m = matchOutroSequences(repOutro, outroSeqs[idx] ?? []);
          if (m.matched) {
            outroOffsetSec = m.delta;
            outroLens.push(m.matchedLenSec);
            subSims.push(m.similarity);
          }
        }
        sim = subSims.length > 0 ? Math.round(subSims.reduce((a, b) => a + b, 0) / subSims.length) : 80;
        sims.push(sim);
      }

      items.push({
        id: row.id,
        folderId: row.folder_id,
        name: row.name,
        path: row.path,
        ext: row.ext,
        size: row.size,
        duration: row.duration ?? 0,
        width: row.width,
        height: row.height,
        videoCodec: row.video_codec,
        thumbnailPath: normalizeThumbnailUrl(row.thumbnail_path),
        mtime: row.mtime,
        introOffsetSec,
        outroOffsetSec,
        similarity: sim,
      });
    }

    const confidence = sims.length > 0 ? Math.round(sims.reduce((a, b) => a + b, 0) / sims.length) : 95;
    const suggestedIntroSec = (bucket.kind === 'both' || bucket.kind === 'intro') ? median(introLens) : 0;
    const suggestedOutroSec = (bucket.kind === 'both' || bucket.kind === 'outro') ? median(outroLens) : 0;

    groups.push({
      id: `trim-group-${key.replace('|', '-')}`,
      kind: bucket.kind,
      label: '',
      confidence,
      suggestedIntroSec,
      suggestedOutroSec,
      items,
    });
  }

  groups.sort((a, b) => b.confidence - a.confidence || b.items.length - a.items.length);

  let bothSeq = 0;
  let introOnlySeq = 0;
  let outroOnlySeq = 0;
  for (const group of groups) {
    if (group.kind === 'both') {
      bothSeq += 1;
      group.label = `片头+片尾 样式 #${bothSeq}`;
    } else if (group.kind === 'intro') {
      introOnlySeq += 1;
      group.label = `片头样式 #${introOnlySeq}`;
    } else {
      outroOnlySeq += 1;
      group.label = `片尾样式 #${outroOnlySeq}`;
    }
  }
  const groupedVideos = groups.reduce((sum, g) => sum + g.items.length, 0);

  emit('done', 1, 1, '识别完成', { cachedVideos, extractedVideos });
  return {
    scannedVideos: videos.length,
    groupedVideos,
    totalGroups: groups.length,
    scannedAt: Date.now(),
    groups,
    cachedVideos,
    extractedVideos,
    completedVideos,
  };
}

function runCommand(
  binary: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) {
      reject(new Error('裁剪任务已取消'));
      return;
    }
    const child = spawn(binary, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      child.kill();
      cleanup();
      reject(new Error('裁剪任务已取消'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      cleanup();
      reject(new Error('FFmpeg 处理超时'));
    }, timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-256_000);
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`无法启动 ${binary}：${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (code !== 0) {
        reject(new Error(stderr.trim().slice(-600) || `退出码 ${code}`));
      } else {
        resolvePromise({ stdout, stderr });
      }
    });
  });
}

async function probeVideoInfo(filePath: string, signal?: AbortSignal): Promise<ProbeInfo> {
  const ffprobe = resolveBinary('ffprobe');
  const { stdout } = await runCommand(
    ffprobe,
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath],
    30_000,
    signal,
  );
  const parsed = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      duration?: string;
      pix_fmt?: string;
      disposition?: { attached_pic?: number };
    }>;
    format?: { duration?: string };
  };
  const video = parsed.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video) throw new Error('未检测到有效视频轨');
  const durations = [Number(video.duration), Number(parsed.format?.duration)].filter((v) => Number.isFinite(v) && v > 0);
  const duration = durations.length > 0 ? Math.max(...durations) : 0;
  if (duration <= 0) throw new Error('无法读取视频时长');
  const audio = parsed.streams?.find((s) => s.codec_type === 'audio');
  return {
    duration,
    videoCodec: (video.codec_name ?? 'h264').toLowerCase(),
    audioCodec: audio?.codec_name ? audio.codec_name.toLowerCase() : null,
    pixFmt: video.pix_fmt ?? null,
    width: video.width ?? 0,
    height: video.height ?? 0,
  };
}

async function findNextKeyframeAfter(filePath: string, startSec: number, signal?: AbortSignal): Promise<number | null> {
  try {
    const ffprobe = resolveBinary('ffprobe');
    const interval = `${Math.max(0, startSec).toFixed(2)}%+14`;
    const { stdout } = await runCommand(
      ffprobe,
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-skip_frame', 'nokey',
        '-show_entries', 'frame=best_effort_timestamp_time',
        '-read_intervals', interval,
        '-of', 'csv=p=0',
        filePath,
      ],
      15_000,
      signal,
    );
    const times = stdout
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((n) => Number.isFinite(n) && n > startSec + 0.12)
      .sort((a, b) => a - b);
    return times.length > 0 ? times[0] : null;
  } catch {
    return null;
  }
}

async function trimStreamCopy(
  inputPath: string,
  outputPath: string,
  startSec: number,
  keepDurationSec: number,
  ext: string,
  signal?: AbortSignal,
): Promise<void> {
  const ffmpeg = resolveBinary('ffmpeg');
  const args = [
    '-hide_banner', '-nostdin', '-y', '-v', 'warning',
    ...(startSec > 0.01 ? ['-ss', startSec.toFixed(3)] : []),
    '-i', inputPath,
    '-t', keepDurationSec.toFixed(3),
    '-map', '0:V:0',
    '-map', '0:a?',
    '-c', 'copy',
    '-avoid_negative_ts', 'make_zero',
    ...(MP4_EXTS.has(ext.toLowerCase()) ? ['-movflags', '+faststart'] : []),
    outputPath,
  ];
  await runCommand(ffmpeg, args, TRIM_TIMEOUT_MS, signal);
}

async function trimSmartCut(
  inputPath: string,
  outputPath: string,
  startSec: number,
  endSec: number,
  probe: ProbeInfo,
  ext: string,
  signal?: AbortSignal,
): Promise<'smart' | 'copy'> {
  const keepDurationSec = endSec - startSec;
  if (startSec <= 0.12) {
    await trimStreamCopy(inputPath, outputPath, startSec, keepDurationSec, ext, signal);
    return 'copy';
  }

  const nextKf = await findNextKeyframeAfter(inputPath, startSec, signal);
  if (nextKf == null || nextKf - startSec > 12 || nextKf >= endSec - 0.5) {
    await trimStreamCopy(inputPath, outputPath, startSec, keepDurationSec, ext, signal);
    return 'copy';
  }

  const dir = dirname(outputPath);
  const id = randomUUID();
  const part1 = join(dir, `.medianest-trim-p1-${id}${ext}`);
  const part2 = join(dir, `.medianest-trim-p2-${id}${ext}`);
  const listFile = join(dir, `.medianest-trim-list-${id}.txt`);
  const ffmpeg = resolveBinary('ffmpeg');

  const isHevc = probe.videoCodec.includes('hevc') || probe.videoCodec.includes('265');
  const vCodecArgs = isHevc
    ? ['-c:v', 'libx265', '-preset', 'fast', '-crf', '18', ...(MP4_EXTS.has(ext.toLowerCase()) ? ['-tag:v', 'hvc1'] : [])]
    : ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18'];
  const aCodecArgs = probe.audioCodec ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an'];

  try {
    // Part 1: Re-encode only the tiny [startSec, nextKf) head slice
    await runCommand(
      ffmpeg,
      [
        '-hide_banner', '-nostdin', '-y', '-v', 'warning',
        '-ss', startSec.toFixed(3),
        '-i', inputPath,
        '-t', (nextKf - startSec).toFixed(3),
        '-map', '0:V:0',
        ...(probe.audioCodec ? ['-map', '0:a:0'] : []),
        ...vCodecArgs,
        ...aCodecArgs,
        part1,
      ],
      TRIM_TIMEOUT_MS,
      signal,
    );

    // Part 2: Pure stream copy of the entire rest of the video [nextKf, endSec]
    await runCommand(
      ffmpeg,
      [
        '-hide_banner', '-nostdin', '-y', '-v', 'warning',
        '-ss', nextKf.toFixed(3),
        '-i', inputPath,
        '-t', (endSec - nextKf).toFixed(3),
        '-map', '0:V:0',
        ...(probe.audioCodec ? ['-map', '0:a:0'] : []),
        '-c', 'copy',
        '-avoid_negative_ts', 'make_zero',
        part2,
      ],
      TRIM_TIMEOUT_MS,
      signal,
    );

    // Concat part1 + part2 losslessly
    const escapeConcat = (p: string) => p.replace(/\\/g, '/').replace(/'/g, "'\\''");
    await writeFile(listFile, `file '${escapeConcat(part1)}'\nfile '${escapeConcat(part2)}'\n`, 'utf8');
    await runCommand(
      ffmpeg,
      [
        '-hide_banner', '-nostdin', '-y', '-v', 'warning',
        '-f', 'concat', '-safe', '0',
        '-i', listFile,
        '-c', 'copy',
        ...(MP4_EXTS.has(ext.toLowerCase()) ? ['-movflags', '+faststart'] : []),
        outputPath,
      ],
      TRIM_TIMEOUT_MS,
      signal,
    );
    return 'smart';
  } catch {
    // Graceful fallback to pure stream copy if exotic codec/container fails concat
    await unlink(outputPath).catch(() => {});
    await trimStreamCopy(inputPath, outputPath, startSec, keepDurationSec, ext, signal);
    return 'copy';
  } finally {
    await Promise.all([
      unlink(part1).catch(() => {}),
      unlink(part2).catch(() => {}),
      unlink(listFile).catch(() => {}),
    ]);
  }
}

async function chooseSiblingTrimOutputPath(originalPath: string): Promise<string> {
  const dir = dirname(originalPath);
  const ext = extname(originalPath) || '.mp4';
  const stem = basename(originalPath, ext) || 'video';
  for (let i = 0; i < 1000; i += 1) {
    const fileName = i === 0 ? `${stem}_trimmed${ext}` : `${stem}_trimmed (${i})${ext}`;
    const candidate = join(dir, fileName);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('同名裁剪文件过多');
}

function clearSequenceCacheForPath(filePath: string): void {
  const prefix = `${filePath.toLowerCase()}|`;
  for (const key of sequenceCache.keys()) {
    if (key.startsWith(prefix)) sequenceCache.delete(key);
  }
  try {
    getDb().prepare('DELETE FROM trim_fingerprint_cache WHERE path = ? COLLATE NOCASE').run(filePath);
  } catch (err) {
    console.warn('[introOutroTrim] failed to clear db fingerprint cache for path:', err);
  }
}

export function clearAllSequenceCache(): void {
  sequenceCache.clear();
  try {
    getDb().prepare('DELETE FROM trim_fingerprint_cache').run();
  } catch (err) {
    console.warn('[introOutroTrim] failed to clear all db fingerprint cache:', err);
  }
}

export async function executeIntroOutroTrimBatch(
  request: TrimBatchRequest,
  hooks: {
    signal?: AbortSignal;
    onProgress?: (progress: TrimBatchProgress) => void;
  } = {},
): Promise<TrimBatchResult> {
  const { signal, onProgress } = hooks;
  const items = Array.isArray(request.items) ? request.items : [];
  const cutMode: TrimCutMode = request.cutMode === 'smart' ? 'smart' : 'copy';
  const trashOriginal = request.trashOriginal !== false;

  const db = getDb();
  const selectThumbStmt = db.prepare('SELECT thumbnail_path FROM videos WHERE id = ?');
  const updateVideoStmt = db.prepare(
    'UPDATE videos SET size = ?, duration = ?, mtime = ?, thumbnail_path = NULL WHERE id = ?',
  );

  const results: TrimBatchItemResult[] = [];
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;

  for (let i = 0; i < items.length; i += 1) {
    if (signal?.aborted) break;
    const job = items[i];
    const startedAt = Date.now();
    const fileName = basename(job.path);

    const emit = (phase: TrimBatchProgress['phase'], modeUsed?: TrimCutMode) => {
      onProgress?.({
        current: i + 1,
        total: items.length,
        videoId: job.videoId,
        name: fileName,
        phase,
        modeUsed,
      });
    };

    const introCut = Math.max(0, Number(job.introCutSec) || 0);
    const outroCut = Math.max(0, Number(job.outroCutSec) || 0);
    if (introCut <= 0.05 && outroCut <= 0.05) {
      skipped += 1;
      results.push({
        videoId: job.videoId,
        name: fileName,
        originalPath: job.path,
        success: true,
        skipped: true,
        originalSize: 0,
        originalDuration: 0,
        elapsedMs: Date.now() - startedAt,
      });
      continue;
    }

    let tempOut = '';
    try {
      emit('probing');
      const origStat = await stat(job.path);
      const probe = await probeVideoInfo(job.path, signal);
      const startSec = introCut;
      const endSec = probe.duration - outroCut;
      const keepDurationSec = endSec - startSec;

      if (keepDurationSec < 1) {
        throw new Error('裁剪后剩余时长不足 1 秒，已跳过以保护原片');
      }

      const ext = extname(job.path) || '.mp4';
      tempOut = join(dirname(job.path), `.medianest-trim-${randomUUID()}${ext}`);

      emit('trimming', cutMode);
      let modeUsed: TrimCutMode = 'copy';
      if (cutMode === 'smart') {
        modeUsed = await trimSmartCut(job.path, tempOut, startSec, endSec, probe, ext, signal);
      } else {
        await trimStreamCopy(job.path, tempOut, startSec, keepDurationSec, ext, signal);
      }

      emit('verifying', modeUsed);
      const outStat = await stat(tempOut);
      if (outStat.size <= 0) {
        throw new Error('裁剪输出文件为空');
      }
      const verified = await probeVideoInfo(tempOut, signal);
      if (verified.duration < 0.5) {
        throw new Error('裁剪产物时长异常，已自动保留原片');
      }

      emit('replacing', modeUsed);
      let finalPath = job.path;
      let originalTrashed = false;

      if (trashOriginal) {
        const oldRow = selectThumbStmt.get(job.videoId) as { thumbnail_path: string | null } | undefined;
        await shell.trashItem(job.path);
        originalTrashed = true;
        await rename(tempOut, job.path);
        tempOut = '';

        const replacedStat = await stat(job.path);
        updateVideoStmt.run(replacedStat.size, verified.duration, Math.floor(replacedStat.mtimeMs), job.videoId);
        clearSequenceCacheForPath(job.path);

        // Remove stale thumbnail file and immediately queue regeneration from the trimmed video
        if (oldRow?.thumbnail_path) {
          const thumbDiskPath = thumbnailFilePathFromUrl(oldRow.thumbnail_path);
          if (thumbDiskPath) {
            await unlink(thumbDiskPath).catch(() => {});
          }
        }
        requeueThumbnails([job.videoId]);
      } else {
        finalPath = await chooseSiblingTrimOutputPath(job.path);
        await rename(tempOut, finalPath);
        tempOut = '';
      }

      succeeded += 1;
      emit('done', modeUsed);
      results.push({
        videoId: job.videoId,
        name: fileName,
        originalPath: job.path,
        outputPath: finalPath,
        success: true,
        originalSize: origStat.size,
        outputSize: outStat.size,
        originalDuration: probe.duration,
        outputDuration: verified.duration,
        modeUsed,
        elapsedMs: Date.now() - startedAt,
        originalTrashed,
      });
    } catch (error) {
      if (tempOut) {
        await unlink(tempOut).catch(() => {});
      }
      if (signal?.aborted) break;
      failed += 1;
      emit('error');
      results.push({
        videoId: job.videoId,
        name: fileName,
        originalPath: job.path,
        success: false,
        error: error instanceof Error ? error.message : String(error),
        originalSize: 0,
        originalDuration: 0,
        elapsedMs: Date.now() - startedAt,
      });
    }
  }

  return {
    total: items.length,
    succeeded,
    failed,
    skipped,
    canceled: Boolean(signal?.aborted),
    results,
  };
}
