import { spawn } from 'child_process';
import { constants as osConstants, setPriority } from 'os';
import { resolve } from 'path';
import { getDb } from './db';
import { resolveBinary } from './mediaTools';

export interface RawVideoRow {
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

export interface FrameSample {
  hash: bigint;
  informative: boolean;
}

export interface SequenceMatch {
  matched: boolean;
  delta: number;
  matchedLenSec: number;
  avgDist: number;
  similarity: number;
}

export const MIN_MATCH_INFORMATIVE_FRAMES = 3;
const FINGERPRINT_TIMEOUT_MS = 20_000;
const MAX_FRAME_HAMMING_DIST = 10;
const MAX_AVG_HAMMING_DIST = 9.5;
const OFFSET_DELTAS = [0, -1, 1, -2, 2] as const;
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

export function isPathInsideRoot(filePath: string, rootPath: string): boolean {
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

export async function getVideoSideSequence(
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

export function matchPrefixSequences(a: FrameSample[], b: FrameSample[]): SequenceMatch {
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

export function matchOutroSequences(a: FrameSample[], b: FrameSample[]): SequenceMatch {
  if (a.length < MIN_MATCH_INFORMATIVE_FRAMES || b.length < MIN_MATCH_INFORMATIVE_FRAMES) {
    return { matched: false, delta: 0, matchedLenSec: 0, avgDist: 64, similarity: 0 };
  }
  const aRev = [...a].reverse();
  const bRev = [...b].reverse();
  return matchPrefixSequences(aRev, bRev);
}

export class DisjointSet {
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

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function clearSequenceCacheForPath(filePath: string): void {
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
