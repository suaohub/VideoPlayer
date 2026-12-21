import { spawn, type ChildProcess } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import { mkdir, rename, stat, unlink } from 'fs/promises';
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
const SPRITE_TIMEOUT_MS = 16000;
const MAX_CONCURRENT_JOBS = 1;

const inFlight = new Map<string, Promise<HoverPreviewResult>>();
const activeChildren = new Set<ChildProcess>();
let activeJobs = 0;
const waitQueue: Array<{ run: () => void; cancel: () => void }> = [];

function acquireSlot(): Promise<boolean> {
  if (activeJobs < MAX_CONCURRENT_JOBS) {
    activeJobs += 1;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    waitQueue.push({
      run: () => {
        activeJobs += 1;
        resolve(true);
      },
      cancel: () => resolve(false),
    });
  });
}

function releaseSlot(): void {
  activeJobs = Math.max(0, activeJobs - 1);
  const next = waitQueue.shift();
  if (next) next.run();
}

/** 点击播放视频时立刻中止所有排队与运行中的悬停预览任务，把磁盘 I/O 与解码资源全部让给播放器。 */
export function cancelAllHoverPreviews(): void {
  while (waitQueue.length > 0) {
    waitQueue.shift()?.cancel();
  }
  for (const child of activeChildren) {
    try { child.kill(); } catch { /* ignore */ }
  }
  activeChildren.clear();
}

function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

/** 按视频真实宽高比计算单帧尺寸，竖屏不再强行塞进 16:9 横屏格子导致变形与黑边。 */
function computeTileSize(width: number | null, height: number | null, aspectRatio: number | null): { tileWidth: number; tileHeight: number } {
  let ratio = aspectRatio && Number.isFinite(aspectRatio) && aspectRatio > 0.1 && aspectRatio < 10
    ? aspectRatio
    : (width && height && width > 0 && height > 0 ? width / height : 16 / 9);
  ratio = Math.max(0.42, Math.min(2.4, ratio));
  if (ratio < 1) {
    const tileHeight = 256;
    const tileWidth = even(Math.max(112, Math.min(220, tileHeight * ratio)));
    return { tileWidth, tileHeight };
  }
  const tileWidth = 240;
  const tileHeight = even(Math.max(112, Math.min(240, tileWidth / ratio)));
  return { tileWidth, tileHeight };
}

async function getSpritePath(videoPath: string): Promise<string> {
  const dir = getThumbnailDir();
  await mkdir(dir, { recursive: true });
  const hash = createHash('sha1').update(videoPath).digest('hex');
  // v2 按真实宽高比裁切生成，自动绕过旧版固定 16:9 变形缓存
  return path.join(dir, `${hash}_sprite_v2.jpg`);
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
    activeChildren.add(child);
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
      activeChildren.delete(child);
      clearTimeout(timer);
      resolve({ code, stderr });
    };
    const timer = setTimeout(() => {
      stderr += `\nTimeout after ${timeoutMs}ms`;
      try { child.kill(); } catch { /* ignore */ }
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

async function generateSpriteFile(
  videoPath: string,
  duration: number,
  tileWidth: number,
  tileHeight: number,
  finalPath: string,
): Promise<boolean> {
  const tmpPath = `${finalPath}.${randomUUID()}.tmp.jpg`;
  const timestamps = buildSampleTimestamps(duration, FRAME_COUNT);

  const buildArgs = (colorFix: boolean): string[] => {
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
    for (const ts of timestamps) {
      args.push('-ss', String(ts), '-i', videoPath);
    }
    const prefix = colorFix ? 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,' : '';
    const scaleParts = timestamps.map(
      (_, i) => `[${i}:v:0]${prefix}scale=${tileWidth}:${tileHeight}:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=${tileWidth}:${tileHeight},setsar=1[v${i}]`,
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
    await rename(tmpPath, finalPath);
    return true;
  } finally {
    await unlink(tmpPath).catch(() => { /* already moved or absent */ });
  }
}

export async function getHoverPreviewSprite(videoId: number): Promise<HoverPreviewResult> {
  if (!Number.isInteger(videoId)) return { ok: false, error: '无效的视频 ID' };
  const row = getDb()
    .prepare('SELECT path, ext, duration, width, height, aspect_ratio FROM videos WHERE id = ?')
    .get(videoId) as {
      path: string;
      ext: string;
      duration: number | null;
      width: number | null;
      height: number | null;
      aspect_ratio: number | null;
    } | undefined;

  if (!row || !row.path || !isVideoFile(row.path)) {
    return { ok: false, error: '仅支持视频文件预览' };
  }

  let fileStat: fs.Stats;
  try {
    fileStat = await stat(row.path);
    if (!fileStat.isFile()) return { ok: false, error: '文件不存在' };
  } catch {
    return { ok: false, error: '文件当前不可访问' };
  }

  let duration = row.duration ?? 0;
  let width = row.width;
  let height = row.height;
  let aspectRatio = row.aspect_ratio;
  if (!Number.isFinite(duration) || duration <= 0 || !width || !height) {
    try {
      const probed = await probeVideoAsync(row.path);
      if ((!Number.isFinite(duration) || duration <= 0) && probed.duration && probed.duration > 0) {
        duration = probed.duration;
      }
      if (!width && probed.width) width = probed.width;
      if (!height && probed.height) height = probed.height;
      if (!aspectRatio && probed.aspect_ratio) aspectRatio = probed.aspect_ratio;
      if (duration > 0) {
        getDb().prepare('UPDATE videos SET duration = COALESCE(duration, ?) WHERE id = ?').run(duration, videoId);
      }
    } catch {
      /* best effort */
    }
  }
  if (duration <= 2) {
    return { ok: false, error: '视频时长过短，无需多帧预览' };
  }

  const spritePath = await getSpritePath(row.path);
  try {
    if (isValidThumbnailFile(spritePath)) {
      const spriteStat = await stat(spritePath);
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

  const { tileWidth, tileHeight } = computeTileSize(width, height, aspectRatio);

  const task = (async (): Promise<HoverPreviewResult> => {
    const acquired = await acquireSlot();
    if (!acquired) return { ok: false, error: '已取消悬停预览' };
    try {
      const ok = await generateSpriteFile(row.path, duration, tileWidth, tileHeight, spritePath);
      if (!ok || !isValidThumbnailFile(spritePath)) {
        return { ok: false, error: '生成悬停预览帧失败' };
      }
      const spriteStat = await stat(spritePath);
      return {
        ok: true,
        url: toSpriteUrl(spritePath, Math.round(spriteStat.mtimeMs)),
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
