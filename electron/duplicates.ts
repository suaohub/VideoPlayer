import { spawn } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import { open as fsOpen } from 'fs/promises';
import { setPriority, constants as osConstants } from 'os';
import { getDb } from './db';
import { isVideoFile } from './media';
import { resolveBinary } from './mediaTools';
import { normalizeThumbnailUrl } from './thumbnail';
import type { DuplicateGroup, DuplicateScanProgress, DuplicateScanResult, DuplicateVideoItem } from '../src/types';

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
  favorited: number;
  marked_for_deletion: number;
}

const PARTIAL_HASH_CHUNK = 64 * 1024; // 64 KB × 3 (head + middle + tail)
const DURATION_WINDOW_SEC = 1.5;
const DHASH_TIMEOUT_MS = 10000;
const DHASH_CONCURRENCY = 3;

// Session cache for 64-bit visual dHash keyed by path|mtime|size
const dHashCache = new Map<string, bigint | null>();

export function computeDuplicateGroupKey(paths: string[]): string {
  const normalized = Array.from(
    new Set(paths.map((p) => p.replace(/\\/g, '/').toLowerCase().trim()).filter(Boolean)),
  ).sort();
  return createHash('sha256').update(normalized.join('\n')).digest('hex').slice(0, 32);
}

export function getIgnoredDuplicateGroupKeys(): Set<string> {
  try {
    const rows = getDb()
      .prepare('SELECT group_key FROM ignored_duplicate_groups')
      .all() as Array<{ group_key: string }>;
    return new Set(rows.map((r) => r.group_key));
  } catch {
    return new Set();
  }
}

export function setDuplicateGroupIgnoredInDb(groupKey: string, paths: string[], ignored: boolean): void {
  const key = groupKey.trim();
  if (!key) return;
  const db = getDb();
  if (ignored) {
    db.prepare(`
      INSERT INTO ignored_duplicate_groups (group_key, paths_json, ignored_at)
      VALUES (?, ?, ?)
      ON CONFLICT(group_key) DO UPDATE SET paths_json = excluded.paths_json, ignored_at = excluded.ignored_at
    `).run(key, JSON.stringify(paths), Date.now());
  } else {
    db.prepare('DELETE FROM ignored_duplicate_groups WHERE group_key = ?').run(key);
  }
}

async function computePartialSha256(filePath: string, size: number, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null;
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fsOpen(filePath, 'r');
    const hash = createHash('sha256');
    hash.update(String(size));
    hash.update('|');

    const offsets = size <= PARTIAL_HASH_CHUNK * 3
      ? [0]
      : [0, Math.floor((size - PARTIAL_HASH_CHUNK) / 2), Math.max(0, size - PARTIAL_HASH_CHUNK)];
    const readLen = size <= PARTIAL_HASH_CHUNK * 3 ? size : PARTIAL_HASH_CHUNK;
    const buf = Buffer.allocUnsafe(Math.min(readLen, PARTIAL_HASH_CHUNK * 3));

    for (const offset of offsets) {
      if (signal?.aborted) return null;
      const { bytesRead } = await handle.read(buf, 0, Math.min(readLen, size - offset), offset);
      if (bytesRead > 0) {
        hash.update(buf.subarray(0, bytesRead));
      }
    }
    return hash.digest('hex');
  } catch {
    return null;
  } finally {
    if (handle) {
      try { await handle.close(); } catch { /* ignore */ }
    }
  }
}

function extractRawGrayFrame(
  videoPath: string,
  seekSeconds: number,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(null); return; }
    const ffmpeg = resolveBinary('ffmpeg');
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-ss', String(Math.max(0, Number(seekSeconds.toFixed(2)))),
      '-i', videoPath,
      '-map', '0:v:0', '-an', '-sn', '-dn',
      '-frames:v', '1',
      '-vf', 'scale=9:8:flags=area,format=gray',
      '-f', 'rawvideo',
      'pipe:1',
    ];
    const chunks: Buffer[] = [];
    let settled = false;
    const child = spawn(ffmpeg, args, { windowsHide: true });
    if (child.pid != null) {
      try {
        setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* best effort */
      }
    }
    const done = (result: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => {
      child.kill();
      done(null);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      child.kill();
      done(null);
    }, DHASH_TIMEOUT_MS);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (chunks.length < 4) chunks.push(chunk);
    });
    child.on('error', () => done(null));
    child.on('close', (code) => {
      if (code !== 0) { done(null); return; }
      const buf = Buffer.concat(chunks);
      done(buf.length >= 72 ? buf.subarray(0, 72) : null);
    });
  });
}

function computeDHashFromGray9x8(buf: Buffer): { hash: bigint; spread: number } {
  let min = 255;
  let max = 0;
  for (let i = 0; i < 72; i += 1) {
    const v = buf[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  let hash = 0n;
  let bit = 0n;
  for (let y = 0; y < 8; y += 1) {
    const rowOffset = y * 9;
    for (let x = 0; x < 8; x += 1) {
      if (buf[rowOffset + x] > buf[rowOffset + x + 1]) {
        hash |= (1n << bit);
      }
      bit += 1n;
    }
  }
  return { hash, spread: max - min };
}

async function getVisualDHash(row: RawVideoRow, signal?: AbortSignal): Promise<bigint | null> {
  const cacheKey = `${row.path.toLowerCase()}|${row.mtime}|${row.size}`;
  if (dHashCache.has(cacheKey)) return dHashCache.get(cacheKey) ?? null;

  const duration = row.duration ?? 0;
  if (duration <= 2) {
    dHashCache.set(cacheKey, null);
    return null;
  }

  // Primary sample at 35% of duration; if the frame is flat/black, fall back to 62%.
  const primary = await extractRawGrayFrame(row.path, duration * 0.35, signal);
  if (signal?.aborted) return null;
  if (primary) {
    const parsed = computeDHashFromGray9x8(primary);
    if (parsed.spread >= 18) {
      dHashCache.set(cacheKey, parsed.hash);
      return parsed.hash;
    }
  }

  const secondary = await extractRawGrayFrame(row.path, duration * 0.62, signal);
  if (signal?.aborted) return null;
  if (secondary) {
    const parsed = computeDHashFromGray9x8(secondary);
    if (parsed.spread >= 14) {
      dHashCache.set(cacheKey, parsed.hash);
      return parsed.hash;
    }
  }

  dHashCache.set(cacheKey, null);
  return null;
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

function estimateBitrateMbps(size: number, duration: number | null): number | null {
  if (!Number.isFinite(size) || size <= 0 || !duration || duration <= 0) return null;
  return Number(((size * 8) / duration / 1_000_000).toFixed(2));
}

function rankGroupItems(rows: RawVideoRow[], matchType: 'exact' | 'similar'): DuplicateVideoItem[] {
  const items: DuplicateVideoItem[] = rows.map((row) => ({
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    path: row.path,
    ext: row.ext,
    size: row.size,
    duration: row.duration,
    width: row.width,
    height: row.height,
    videoCodec: row.video_codec,
    thumbnailPath: normalizeThumbnailUrl(row.thumbnail_path),
    mtime: row.mtime,
    favorited: row.favorited === 1,
    markedForDeletion: row.marked_for_deletion === 1,
    bitrateMbps: estimateBitrateMbps(row.size, row.duration),
    recommendedKeep: false,
  }));

  const scored = items.map((item) => {
    const pixels = (item.width ?? 0) * (item.height ?? 0);
    const codecBonus = item.videoCodec && /hevc|h265|av1/i.test(item.videoCodec) ? 1 : 0;
    return { item, pixels, codecBonus };
  });

  scored.sort((a, b) => {
    // 1. Prefer non-deleted items
    if (a.item.markedForDeletion !== b.item.markedForDeletion) {
      return a.item.markedForDeletion ? 1 : -1;
    }
    // 2. Prefer favorited items
    if (a.item.favorited !== b.item.favorited) {
      return a.item.favorited ? -1 : 1;
    }
    if (matchType === 'similar') {
      // 3. Higher resolution first
      if (a.pixels !== b.pixels) return b.pixels - a.pixels;
      // 4. Higher bitrate / larger file for better visual quality
      if (a.item.size !== b.item.size) return b.item.size - a.item.size;
      if (a.codecBonus !== b.codecBonus) return b.codecBonus - a.codecBonus;
    } else {
      // Exact duplicates: prefer shorter path or earlier mtime (original copy)
      if (a.item.mtime !== b.item.mtime) return a.item.mtime - b.item.mtime;
      if (a.item.path.length !== b.item.path.length) return a.item.path.length - b.item.path.length;
    }
    return a.item.id - b.item.id;
  });

  if (scored.length > 0) {
    const best = scored[0];
    const second = scored[1];
    best.item.recommendedKeep = true;
    if (best.item.favorited && !second?.item.favorited) {
      best.item.keepReason = '已收藏';
    } else if (matchType === 'similar' && second && best.pixels > second.pixels) {
      best.item.keepReason = '分辨率更高';
    } else if (matchType === 'similar' && second && best.item.size > second.item.size) {
      best.item.keepReason = '画质更佳';
    } else if (matchType === 'exact') {
      best.item.keepReason = '建议保留原件';
    } else {
      best.item.keepReason = '推荐保留';
    }
  }

  return scored.map((entry) => entry.item);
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

export async function scanDuplicateVideos(options: {
  signal?: AbortSignal;
  onProgress?: (progress: DuplicateScanProgress) => void;
} = {}): Promise<DuplicateScanResult> {
  const { signal, onProgress } = options;
  const emit = (phase: DuplicateScanProgress['phase'], current: number, total: number, message: string) => {
    onProgress?.({ phase, current, total, message });
  };

  emit('loading', 0, 1, '正在读取媒体库视频列表…');
  const db = getDb();
  const allRows = db.prepare(`
    SELECT v.id, v.folder_id, v.name, v.path, v.ext, v.size, v.duration,
           v.width, v.height, v.video_codec, v.thumbnail_path, v.mtime,
           v.favorited, v.marked_for_deletion
    FROM videos v
    LEFT JOIN folders f ON f.id = v.folder_id
    WHERE (f.hidden IS NULL OR f.hidden = 0)
  `).all() as RawVideoRow[];

  const videos = allRows.filter((row) => (
    row.size > 0
    && isVideoFile(row.path)
    && fs.existsSync(row.path)
  ));

  const groups: DuplicateGroup[] = [];
  const exactMatchedIds = new Set<number>();
  const ignoredKeys = getIgnoredDuplicateGroupKeys();

  // -------- Stage 1: Exact duplicates (same size + 3-point partial SHA-256) --------
  const sizeBuckets = new Map<number, RawVideoRow[]>();
  for (const video of videos) {
    const bucket = sizeBuckets.get(video.size);
    if (bucket) bucket.push(video);
    else sizeBuckets.set(video.size, [video]);
  }

  const exactCandidates: RawVideoRow[] = [];
  for (const bucket of sizeBuckets.values()) {
    if (bucket.length >= 2) exactCandidates.push(...bucket);
  }

  if (exactCandidates.length > 0) {
    const hashBuckets = new Map<string, RawVideoRow[]>();
    let hashed = 0;
    emit('hashing', 0, exactCandidates.length, `正在校验 ${exactCandidates.length} 个同大小文件的指纹…`);
    for (const row of exactCandidates) {
      if (signal?.aborted) break;
      const digest = await computePartialSha256(row.path, row.size, signal);
      hashed += 1;
      if (hashed % 8 === 0 || hashed === exactCandidates.length) {
        emit('hashing', hashed, exactCandidates.length, `正在校验文件指纹 (${hashed}/${exactCandidates.length})…`);
      }
      if (!digest) continue;
      const list = hashBuckets.get(digest);
      if (list) list.push(row);
      else hashBuckets.set(digest, [row]);
    }

    let exactIndex = 0;
    for (const [digest, bucket] of hashBuckets.entries()) {
      if (bucket.length < 2) continue;
      exactIndex += 1;
      const ranked = rankGroupItems(bucket, 'exact');
      for (const item of ranked) exactMatchedIds.add(item.id);
      const groupKey = computeDuplicateGroupKey(ranked.map((item) => item.path));
      const unmarkedCount = ranked.filter((item) => !item.markedForDeletion).length;
      const reclaimableBytes = unmarkedCount <= 1
        ? 0
        : ranked
          .filter((item) => !item.recommendedKeep && !item.markedForDeletion)
          .reduce((sum, item) => sum + item.size, 0);
      groups.push({
        id: `exact-${exactIndex}-${digest.slice(0, 8)}`,
        groupKey,
        matchType: 'exact',
        confidence: 100,
        reason: '文件大小与内容指纹完全一致',
        reclaimableBytes,
        items: ranked,
        ignored: ignoredKeys.has(groupKey),
      });
    }
  }

  // -------- Stage 2: Similar / different-quality duplicates (duration window + visual dHash) --------
  if (!signal?.aborted) {
    const remaining = videos
      .filter((row) => !exactMatchedIds.has(row.id) && row.duration != null && row.duration > 5)
      .sort((a, b) => (a.duration ?? 0) - (b.duration ?? 0));

    // Identify videos that have at least one duration-window neighbor
    const candidateIdxSet = new Set<number>();
    for (let i = 0; i < remaining.length; i += 1) {
      const d1 = remaining[i].duration ?? 0;
      for (let j = i + 1; j < remaining.length; j += 1) {
        const d2 = remaining[j].duration ?? 0;
        if (d2 - d1 > DURATION_WINDOW_SEC) break;
        candidateIdxSet.add(i);
        candidateIdxSet.add(j);
      }
    }

    const candidateIndices = Array.from(candidateIdxSet).sort((a, b) => a - b);
    const visualHashes = new Map<number, bigint>();

    if (candidateIndices.length > 0) {
      let processed = 0;
      emit('visual', 0, candidateIndices.length, `正在比对 ${candidateIndices.length} 个相近时长视频的画面特征…`);

      // Bounded concurrency pool for FFmpeg dHash extraction
      let cursor = 0;
      const worker = async () => {
        while (cursor < candidateIndices.length && !signal?.aborted) {
          const idx = candidateIndices[cursor];
          cursor += 1;
          const row = remaining[idx];
          const hash = await getVisualDHash(row, signal);
          if (hash !== null) {
            visualHashes.set(idx, hash);
          }
          processed += 1;
          if (processed % 4 === 0 || processed === candidateIndices.length) {
            emit('visual', processed, candidateIndices.length, `正在提取画面特征 (${processed}/${candidateIndices.length})…`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(DHASH_CONCURRENCY, candidateIndices.length) }, () => worker()));

      if (!signal?.aborted) {
        const dsu = new DisjointSet(remaining.length);
        const pairBestDist = new Map<string, number>();

        for (let ci = 0; ci < candidateIndices.length; ci += 1) {
          const i = candidateIndices[ci];
          const h1 = visualHashes.get(i);
          if (h1 === undefined) continue;
          const d1 = remaining[i].duration ?? 0;

          for (let cj = ci + 1; cj < candidateIndices.length; cj += 1) {
            const j = candidateIndices[cj];
            const d2 = remaining[j].duration ?? 0;
            if (d2 - d1 > DURATION_WINDOW_SEC) break;
            const h2 = visualHashes.get(j);
            if (h2 === undefined) continue;

            const dist = hammingDistance64(h1, h2);
            const durDiff = Math.abs(d2 - d1);
            if (dist <= 10 || (dist <= 14 && durDiff <= 0.4)) {
              dsu.union(i, j);
              const key = `${Math.min(i, j)}-${Math.max(i, j)}`;
              pairBestDist.set(key, dist);
            }
          }
        }

        const clusters = new Map<number, number[]>();
        for (const idx of candidateIndices) {
          if (!visualHashes.has(idx)) continue;
          const root = dsu.find(idx);
          const list = clusters.get(root);
          if (list) list.push(idx);
          else clusters.set(root, [idx]);
        }

        let similarIndex = 0;
        for (const memberIndices of clusters.values()) {
          if (memberIndices.length < 2) continue;
          similarIndex += 1;
          let minDist = 14;
          for (let a = 0; a < memberIndices.length; a += 1) {
            for (let b = a + 1; b < memberIndices.length; b += 1) {
              const key = `${Math.min(memberIndices[a], memberIndices[b])}-${Math.max(memberIndices[a], memberIndices[b])}`;
              const dist = pairBestDist.get(key);
              if (dist != null && dist < minDist) minDist = dist;
            }
          }
          const confidence = Math.max(76, Math.min(98, Math.round(100 - minDist * 2.2)));
          const ranked = rankGroupItems(memberIndices.map((idx) => remaining[idx]), 'similar');
          const groupKey = computeDuplicateGroupKey(ranked.map((item) => item.path));
          const unmarkedCount = ranked.filter((item) => !item.markedForDeletion).length;
          const reclaimableBytes = unmarkedCount <= 1
            ? 0
            : ranked
              .filter((item) => !item.recommendedKeep && !item.markedForDeletion)
              .reduce((sum, item) => sum + item.size, 0);
          groups.push({
            id: `similar-${similarIndex}-${ranked[0].id}`,
            groupKey,
            matchType: 'similar',
            confidence,
            reason: `时长相近且画面特征高度匹配（相似度 ${confidence}%）`,
            reclaimableBytes,
            items: ranked,
            ignored: ignoredKeys.has(groupKey),
          });
        }
      }
    }
  }

  groups.sort((a, b) => {
    const aExact = a.matchType === 'exact' ? 1 : 0;
    const bExact = b.matchType === 'exact' ? 1 : 0;
    const aConf = aExact ? 100 : a.confidence;
    const bConf = bExact ? 100 : b.confidence;
    return (
      bConf - aConf
      || bExact - aExact
      || b.reclaimableBytes - a.reclaimableBytes
      || b.items.length - a.items.length
    );
  });

  const activeGroups = groups.filter((g) => !g.ignored);
  const exactGroups = activeGroups.filter((g) => g.matchType === 'exact').length;
  const similarGroups = activeGroups.filter((g) => g.matchType === 'similar').length;
  const ignoredGroups = groups.length - activeGroups.length;
  const totalReclaimableBytes = activeGroups.reduce((sum, g) => sum + g.reclaimableBytes, 0);

  if (signal?.aborted) {
    return {
      scannedVideos: videos.length,
      totalGroups: 0,
      exactGroups: 0,
      similarGroups: 0,
      ignoredGroups: 0,
      totalReclaimableBytes: 0,
      scannedAt: Date.now(),
      groups: [],
      canceled: true,
    };
  }

  emit('done', 1, 1, '查重扫描完成');
  return {
    scannedVideos: videos.length,
    totalGroups: activeGroups.length,
    exactGroups,
    similarGroups,
    ignoredGroups,
    totalReclaimableBytes,
    scannedAt: Date.now(),
    groups,
  };
}
