import { spawn } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { setPriority, constants as osConstants } from 'os';
import { getDb } from './db';
import { isVideoFile } from './media';
import { resolveBinary } from './mediaTools';
import { getThumbnailDir, isValidThumbnailFile, probeVideoAsync } from './thumbnail';

export interface HoverPreviewResult {
  ok: boolean;
  url?: string;
  frameCount?: number;
  duration?: number;
  error?: string;
}

const FRAME_COUNT = 8;
const TILE_WIDTH = 240;
const TILE_HEIGHT = 136;
const SPRITE_TIMEOUT_MS = 16000;
const MAX_CONCURRENT_JOBS = 2;

const inFlight = new Map<string, Promise<HoverPreviewResult>>();
let activeJobs = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeJobs < MAX_CONCURRENT_JOBS) {
    activeJobs += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeJobs += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeJobs = Math.max(0, activeJobs - 1);
  const next = waitQueue.shift();
  if (next) next();
}

function getSpritePath(videoPath: string): string {
  const dir = getThumbnailDir();
  fs.mkdirSync(dir, { recursive: true });
  const hash = createHash('sha1').update(videoPath).digest('hex');
  return path.join(dir, `${hash}_sprite.jpg`);
}

function toSpriteUrl(filePath: string, version: number): string {
  return `thumb://${path.basename(filePath)}?v=${version}`;
}

function runFfmpeg(args: string[], timeoutMs = SPRITE_TIMEOUT_MS): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const ffmpeg = resolveBinary('ffmpeg');
    let stderr = '';
    let settled = false;
    const child = spawn(ffmpeg, args, { windowsHide: true });
    if (child.pid != null) {
      try {
        setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* best effort */
      }
    }
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stderr });
    };
    const timer = setTimeout(() => {
      stderr += `\nTimeout after ${timeoutMs}ms`;
      child.kill();
      done(null);
    }, timeoutMs);
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-6000);
    });
    child.on('error', (error) => {
      stderr += error.message;
      done(null);
    });
    child.on('close', (code) => done(code));
  });
}

function buildSampleTimestamps(duration: number, count: number): number[] {
  const start = Math.max(0.2, duration * 0.06);
  const end = Math.max(start + 0.1, Math.min(duration - 0.35, duration * 0.92));
  const step = count > 1 ? (end - start) / (count - 1) : 0;
  return Array.from({ length: count }, (_, idx) => Number((start + idx * step).toFixed(2)));
}

async function generateSpriteFile(videoPath: string, duration: number, finalPath: string): Promise<boolean> {
  const tmpPath = `${finalPath}.${randomUUID()}.tmp.jpg`;
  const timestamps = buildSampleTimestamps(duration, FRAME_COUNT);

  const buildArgs = (colorFix: boolean): string[] => {
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
    for (const ts of timestamps) {
      args.push('-ss', String(ts), '-i', videoPath);
    }
    const prefix = colorFix ? 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,' : '';
    const scaleParts = timestamps.map(
      (_, i) => `[${i}:v:0]${prefix}scale=${TILE_WIDTH}:${TILE_HEIGHT}:force_original_aspect_ratio=decrease:flags=fast_bilinear,pad=${TILE_WIDTH}:${TILE_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=0x080a0e,setsar=1[v${i}]`,
    );
    const stackInputs = timestamps.map((_, i) => `[v${i}]`).join('');
    const filterComplex = `${scaleParts.join(';')};${stackInputs}hstack=inputs=${FRAME_COUNT},format=yuvj420p[out]`;
    args.push(
      '-filter_complex', filterComplex,
      '-map', '[out]',
      '-an', '-sn', '-dn',
      '-frames:v', '1',
      '-q:v', '6',
      '-f', 'image2',
      tmpPath,
    );
    return args;
  };

  try {
    let res = await runFfmpeg(buildArgs(false));
    if (res.code !== 0 || !isValidThumbnailFile(tmpPath)) {
      if (/prim:reserved|trc:reserved|csp:reserved/i.test(res.stderr)) {
        res = await runFfmpeg(buildArgs(true));
      }
    }
    if (res.code !== 0 || !isValidThumbnailFile(tmpPath)) {
      return false;
    }
    fs.renameSync(tmpPath, finalPath);
    return true;
  } finally {
    try { fs.unlinkSync(tmpPath); } catch { /* already moved or absent */ }
  }
}

export async function getHoverPreviewSprite(videoId: number): Promise<HoverPreviewResult> {
  if (!Number.isInteger(videoId)) return { ok: false, error: '无效的视频 ID' };
  const row = getDb()
    .prepare('SELECT path, ext, duration FROM videos WHERE id = ?')
    .get(videoId) as { path: string; ext: string; duration: number | null } | undefined;

  if (!row || !row.path || !isVideoFile(row.path)) {
    return { ok: false, error: '仅支持视频文件预览' };
  }

  let fileStat: fs.Stats;
  try {
    fileStat = fs.statSync(row.path);
    if (!fileStat.isFile()) return { ok: false, error: '文件不存在' };
  } catch {
    return { ok: false, error: '文件当前不可访问' };
  }

  let duration = row.duration ?? 0;
  if (!Number.isFinite(duration) || duration <= 0) {
    try {
      const probed = await probeVideoAsync(row.path);
      duration = probed.duration ?? 0;
      if (duration > 0) {
        getDb().prepare('UPDATE videos SET duration = COALESCE(duration, ?) WHERE id = ?').run(duration, videoId);
      }
    } catch {
      duration = 0;
    }
  }
  if (duration <= 2) {
    return { ok: false, error: '视频时长过短，无需多帧预览' };
  }

  const spritePath = getSpritePath(row.path);
  try {
    if (isValidThumbnailFile(spritePath)) {
      const spriteStat = fs.statSync(spritePath);
      if (spriteStat.mtimeMs >= fileStat.mtimeMs) {
        return {
          ok: true,
          url: toSpriteUrl(spritePath, Math.round(spriteStat.mtimeMs)),
          frameCount: FRAME_COUNT,
          duration,
        };
      }
    }
  } catch {
    /* regenerate */
  }

  const key = spritePath.toLowerCase();
  const existing = inFlight.get(key);
  if (existing) return existing;

  const task = (async (): Promise<HoverPreviewResult> => {
    await acquireSlot();
    try {
      const ok = await generateSpriteFile(row.path, duration, spritePath);
      if (!ok || !isValidThumbnailFile(spritePath)) {
        return { ok: false, error: '生成悬停预览帧失败' };
      }
      const stat = fs.statSync(spritePath);
      return {
        ok: true,
        url: toSpriteUrl(spritePath, Math.round(stat.mtimeMs)),
        frameCount: FRAME_COUNT,
        duration,
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      releaseSlot();
    }
  })();

  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}
