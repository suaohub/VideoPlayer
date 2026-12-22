import { app } from 'electron';
import { spawnSync, spawn } from 'child_process';
import { setPriority, constants as osConstants } from 'os';
import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { resolveBinary } from './mediaTools';
import { probeMediaMetadata } from './mediaMetadata';
export { resolveBinary } from './mediaTools';

// ---- GPU 硬件加速检测 ----
// Windows 上的优先级：d3d11va（NVIDIA/AMD/Intel 通用）> dxva2（旧版兼容）> 纯 CPU
// 检测结果缓存在模块级别，整个进程只探测一次
// GTX 1060+ 用 NVDEC (cuda)，其次 d3d11va 通用兜底
const HW_PRIORITY = ['cuda', 'd3d11va', 'dxva2'];
let _hwaccel: string | null | undefined = undefined; // undefined = 尚未检测
let _hwaccelPromise: Promise<string | null> | null = null;
// scale_cuda 是否可用只需要验证一次。某些 ffmpeg 构建虽然声明支持 CUDA，
// 但实际运行时并没有对应滤镜；不缓存这个结果会让每个视频都多跑一次失败的 ffmpeg。
let _cudaPipelineSupported: boolean | undefined;
let _cudaDecodeSupported: boolean | undefined;

function detectHwAccelSync(): string | null {
  if (_hwaccel !== undefined) return _hwaccel;
  try {
    const ffmpeg = resolveBinary('ffmpeg');
    const r = spawnSync(ffmpeg, ['-hwaccels', '-hide_banner'], { encoding: 'utf8' });
    const out = (r.stdout ?? '') + (r.stderr ?? '');
    for (const accel of HW_PRIORITY) {
      if (out.toLowerCase().includes(accel)) {
        _hwaccel = accel;
        console.log(`[thumbnail] GPU hw-accel: ${accel}`);
        return accel;
      }
    }
  } catch { /* ignore */ }
  _hwaccel = null;
  console.log('[thumbnail] GPU hw-accel: none, using CPU');
  return null;
}

async function detectHwAccelAsync(): Promise<string | null> {
  if (_hwaccel !== undefined) return _hwaccel;
  if (!_hwaccelPromise) {
    _hwaccelPromise = (async () => {
      const ffmpeg = resolveBinary('ffmpeg');
      const { stdout } = await runProcess(ffmpeg, ['-hwaccels', '-hide_banner']);
      for (const accel of HW_PRIORITY) {
        if (stdout.toLowerCase().includes(accel)) {
          _hwaccel = accel;
          console.log(`[thumbnail] GPU hw-accel: ${accel}`);
          return accel;
        }
      }
      _hwaccel = null;
      console.log('[thumbnail] GPU hw-accel: none, using CPU');
      return null;
    })();
  }
  return _hwaccelPromise;
}

export interface VideoMetadata {
  duration: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number | null;
  video_codec?: string | null;
  video_bit_depth?: number | null;
  audio_codec?: string | null;
  audio_channels?: number | null;
  audio_channel_layout?: string | null;
}

export interface ThumbnailResult extends VideoMetadata {
  thumbnail_path: string | null;
  timestamp?: number;
}

export interface ThumbnailGenerationOptions {
  force?: boolean;
  timestamp?: number;
  signal?: AbortSignal;
  randomTimestamp?: boolean;
  onDiagnostic?: (detail: string) => void;
}

export const THUMBNAIL_TIMEOUT_MS = 30000;

export class ThumbnailTimeoutError extends Error {
  constructor(detail = '') { super('缩略图生成超时：单个视频处理超过 30 秒，已终止并移出本轮队列。' + (detail ? '\n' + detail : '')); this.name = 'ThumbnailTimeoutError'; }
}

function getThumbPath(videoPath: string): string {
  const dir = getThumbnailDir();
  fs.mkdirSync(dir, { recursive: true });

  const hash = createHash('sha1').update(videoPath).digest('hex');
  return path.join(dir, `${hash}.jpg`);
}

export function getThumbnailDir(): string {
  return path.join(app.getPath('userData'), 'thumbnails');
}

export function isValidThumbnailFile(filePath: string): boolean {
  try {
    const info = fs.statSync(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function toThumbUrl(filePath: string): string {
  return `thumb://${path.basename(filePath)}`;
}

// 不再固定截取视频前 10%。同系列视频常有相同片头，固定位置会生成相同缩略图。
// 使用路径哈希得到稳定的分散时间点：同一个文件重启后仍保持一致，不同文件会落在不同位置。
function chooseThumbnailTimestamp(videoPath: string, duration: number | null): number {
  const safeDuration = Number.isFinite(duration) && (duration ?? 0) > 0 ? duration as number : 1;
  const digest = createHash('sha1').update(videoPath).digest();
  const sample = digest.readUInt32BE(0) / 0xffffffff;
  if (safeDuration <= 2) return Math.max(0.1, safeDuration * (0.25 + sample * 0.5));
  const start = Math.min(3, safeDuration * 0.15);
  const end = Math.max(start, safeDuration * 0.85);
  return start + sample * (end - start);
}

export function probeVideo(videoPath: string): VideoMetadata {
  const ffprobe = resolveBinary('ffprobe');
  const result = spawnSync(ffprobe, [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_type,width,height:format=duration',
    '-of', 'json',
    videoPath,
  ], { encoding: 'utf8' });

  if (result.status !== 0 || !result.stdout) {
    console.warn('[thumbnail] ffprobe failed:', videoPath, result.stderr);
    return { duration: null, width: null, height: null, aspect_ratio: null };
  }

  try {
    const data = JSON.parse(result.stdout);
    const stream = data.streams?.find((item: any) => item.codec_type === 'video');
    const width = Number.isFinite(Number(stream?.width)) ? Number(stream.width) : null;
    const height = Number.isFinite(Number(stream?.height)) ? Number(stream.height) : null;
    const duration = Number.isFinite(Number(data.format?.duration)) ? Number(data.format.duration) : null;
    const aspect_ratio = width && height ? width / height : null;
    return { duration, width, height, aspect_ratio };
  } catch (error) {
    console.warn('[thumbnail] ffprobe parse failed:', videoPath, error);
    return { duration: null, width: null, height: null, aspect_ratio: null };
  }
}

export function generateThumbnail(videoPath: string, metadata: VideoMetadata): string | null {
  const outputPath = getThumbPath(videoPath);
  if (isValidThumbnailFile(outputPath)) return toThumbUrl(outputPath);

  const ffmpeg = resolveBinary('ffmpeg');
  const ss = chooseThumbnailTimestamp(videoPath, metadata.duration);
  const hwaccel = detectHwAccelSync();

  // hwArgs: ffmpeg 输入前的硬件选项；vf: 滤镜链
  function run(hwArgs: string[], vf: string): boolean {
    const r = spawnSync(ffmpeg, [
      ...hwArgs, '-y',
      '-ss', String(ss), '-i', videoPath,
      '-frames:v', '1', '-vf', vf, '-q:v', '3', outputPath,
    ], { encoding: 'utf8' });
    return r.status === 0 && isValidThumbnailFile(outputPath);
  }

  if (hwaccel === 'cuda') {
    // ① 完整 CUDA 管线：NVDEC → 帧留在 GPU → scale_cuda → hwdownload
    if (run(['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'], 'scale_cuda=480:-1,hwdownload,format=nv12'))
      return toThumbUrl(outputPath);
    // ② NVDEC 解码 + CPU scale（部分格式/编解码器不支持 scale_cuda）
    if (run(['-hwaccel', 'cuda'], 'scale=480:-1')) return toThumbUrl(outputPath);
    console.warn('[thumbnail] CUDA failed, trying d3d11va:', path.basename(videoPath));
    if (run(['-hwaccel', 'd3d11va'], 'scale=480:-1')) return toThumbUrl(outputPath);
  } else if (hwaccel) {
    if (run(['-hwaccel', hwaccel], 'scale=480:-1')) return toThumbUrl(outputPath);
    console.warn(`[thumbnail] GPU(${hwaccel}) failed, retrying CPU:`, path.basename(videoPath));
  }

  // ④ CPU 兜底
  if (run([], 'scale=480:-1')) return toThumbUrl(outputPath);
  console.warn('[thumbnail] ffmpeg failed:', videoPath);
  return null;
}

export function thumbnailFilePathFromUrl(url: string): string | null {
  if (!url.startsWith('thumb://')) return null;
  const fileName = decodeURIComponent(url.replace('thumb://', '').split(/[?#]/, 1)[0]).replace(/\/+$/, '');
  if (!/^[a-f0-9]{40}(?:_sprite(?:_v\d+)?)?\.jpg$/i.test(fileName)) return null;
  return path.join(app.getPath('userData'), 'thumbnails', fileName);
}

export function normalizeThumbnailUrl(url: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('thumb://')) return url;
  if (!url.startsWith('file:///')) return url;
  return `thumb://${path.basename(decodeURI(url.replace('file:///', '')))}`;
}

export function buildThumbnail(videoPath: string): ThumbnailResult {
  const metadata = probeVideo(videoPath);
  const thumbnail_path = generateThumbnail(videoPath, metadata);
  return { ...metadata, thumbnail_path };
}

// ---------- 异步版（用 spawn，不阻塞主进程事件循环） ----------

// 运行一个子进程，收集 stdout，返回 { code, stdout }
function runProcess(
  bin: string,
  args: string[],
  timeoutMs = 30000,
  signal?: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve({ code: null, stdout: '', stderr: '' }); return; }
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const child = spawn(bin, args, { windowsHide: true });
    if (child.pid != null) {
      try { setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort */ }
    }
    const onAbort = () => { child.kill(); done(null); };
    signal?.addEventListener('abort', onAbort, { once: true });

    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr });
    };

    child.stdout?.on('data', (d) => { stdout += d.toString(); });
    child.stderr?.on('data', (d) => { stderr = (stderr + d.toString()).slice(-12000); });
    child.on('error', (error) => { stderr += error.message; done(null); });
    child.on('close', (code) => done(code));

    timer = setTimeout(() => {
      stderr += '\nProcess timeout after ' + timeoutMs + 'ms';
      child.kill();
      done(null);
    }, timeoutMs);
    if (settled) clearTimeout(timer);
  });
}

export async function probeVideoAsync(videoPath: string, signal?: AbortSignal): Promise<VideoMetadata> {
  // Import/thumbnail work reads basic fields only. Codec generation is an explicit health-center action.
  const metadata = await probeMediaMetadata(videoPath, signal, { basicOnly: true, timeoutMs: THUMBNAIL_TIMEOUT_MS });
  return { duration: metadata?.duration ?? null, width: metadata?.width ?? null,
    height: metadata?.height ?? null, aspect_ratio: metadata?.aspect_ratio ?? null };
}

export async function generateThumbnailAsync(
  videoPath: string,
  metadata: VideoMetadata,
  options: ThumbnailGenerationOptions = {},
): Promise<string | null> {
  options.signal?.throwIfAborted();
  const finalPath = getThumbPath(videoPath);
  if (!options.force && isValidThumbnailFile(finalPath)) return toThumbUrl(finalPath);
  // Publish only a complete frame. A timed-out worker must never leave a cache hit for the next attempt.
  const outputPath = `${finalPath}.${randomUUID()}.tmp.jpg`;

  const ffmpeg = resolveBinary('ffmpeg');
  const ss = options.timestamp ?? chooseThumbnailTimestamp(videoPath, metadata.duration);
  const hwaccel = await detectHwAccelAsync();

  const attempts: string[] = [];
  let colorFallbackAttempted = false;
  const publish = () => {
    options.signal?.throwIfAborted();
    fs.renameSync(outputPath, finalPath);
    return toThumbUrl(finalPath);
  };
  async function run(hwArgs: string[], vf: string, seekSeconds = ss, attemptTimeoutMs = 18000): Promise<{ ok: boolean; stderr: string }> {
    options.signal?.throwIfAborted();
    options.onDiagnostic?.(`FFmpeg: ${ffmpeg}\n截帧: ${seekSeconds}s\n当前尝试: ${hwArgs.join(' ') || 'CPU'}; 滤镜: ${vf}\n${attempts.join('\n')}`);
    const { code, stderr } = await runProcess(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      ...hwArgs, '-y',
      '-ss', String(seekSeconds), '-i', videoPath,
      '-map', '0:v:0', '-an', '-sn', '-dn',
      '-frames:v', '1', '-vf', vf, '-q:v', '3', outputPath,
    ], attemptTimeoutMs, options.signal);
    if (options.signal?.aborted) {
      // 被中断的单帧输出可能不完整，不能在恢复任务时误当缓存命中。
      try { fs.unlinkSync(outputPath); } catch { /* no output yet */ }
      options.signal.throwIfAborted();
    }
    const success = code === 0 && isValidThumbnailFile(outputPath);
    if (!success) {
      attempts.push(`${hwArgs.join(' ') || 'CPU'}@${seekSeconds.toFixed(1)}s: exit=${code}; ${stderr || '未输出有效图片'}`);
      // Some playable files have reserved color tags that recent swscale rejects.
      // Override only the thumbnail's frame metadata before CPU scaling.
      if (!colorFallbackAttempted && /prim:reserved|trc:reserved|csp:reserved/i.test(stderr)) {
        colorFallbackAttempted = true;
        return run([], 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,scale=480:-1', seekSeconds, 8000);
      }
    }
    return { ok: success, stderr };
  }

  try {
    if (hwaccel === 'cuda') {
      // ① 完整 CUDA 管线：NVDEC → 帧留在 GPU → scale_cuda → hwdownload
      if (_cudaPipelineSupported !== false) {
        const res = await run(['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'], 'scale_cuda=480:-1,hwdownload,format=nv12', ss, 5000);
        if (res.ok) {
          _cudaPipelineSupported = true;
          _cudaDecodeSupported = true;
          return publish();
        }
        if (/No such filter|scale_cuda|Device creation failed|Cannot load nvcuda/i.test(res.stderr)) {
          _cudaPipelineSupported = false;
        }
      }
      // ② NVDEC + CPU scale（不支持 scale_cuda 的格式/编解码器）
      if (_cudaDecodeSupported !== false) {
        const res = await run(['-hwaccel', 'cuda'], 'scale=480:-1', ss, 5000);
        if (res.ok) {
          _cudaDecodeSupported = true;
          return publish();
        }
        if (/Device creation failed|Cannot load nvcuda|No CUDA/i.test(res.stderr)) {
          _cudaDecodeSupported = false;
        }
      }
    } else if (hwaccel) {
      if ((await run(['-hwaccel', hwaccel], 'scale=480:-1', ss, 5000)).ok) return publish();
      console.warn(`[thumbnail] GPU(${hwaccel}) failed, retrying CPU:`, path.basename(videoPath));
    }

    // ③ CPU 兜底（原截帧点）
    // Reserve time for software and first-frame fallback within the shared 30-second budget.
    if ((await run([], 'scale=480:-1', ss, 8000)).ok) return publish();
    // ④ 关键帧 / 首帧兜底：避免容器时长不准或固定截帧点落在损坏 GOP 时批量失败、手动随机点却成功
    if (ss > 0.2 && (await run([], 'scale=480:-1', 0, 6000)).ok) return publish();
    if (hwaccel === 'cuda' && (await run(['-hwaccel', 'd3d11va'], 'scale=480:-1', ss, 5000)).ok) return publish();

    console.warn('[thumbnail] ffmpeg failed:', videoPath);
    throw new Error(`FFmpeg: ${ffmpeg}\n输出: ${finalPath}\n截帧: ${ss}s\n${attempts.join('\n')}`);
  } finally {
    try { fs.unlinkSync(outputPath); } catch { /* already published or no output */ }
  }
}

export async function buildThumbnailAsync(
  videoPath: string,
  stored?: VideoMetadata,
  options: ThumbnailGenerationOptions = {},
): Promise<ThumbnailResult> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', onAbort, { once: true });
  if (options.signal?.aborted) onAbort();
  const cancelled = new Promise<never>((_resolve, reject) => {
    const rejectAbort = () => reject(controller.signal.reason ?? new Error('Thumbnail generation cancelled'));
    if (controller.signal.aborted) rejectAbort();
    else controller.signal.addEventListener('abort', rejectAbort, { once: true });
  });
  let diagnostic = '正在读取视频基本信息';
  const timer = setTimeout(() => controller.abort(new ThumbnailTimeoutError(diagnostic)), THUMBNAIL_TIMEOUT_MS);
  try {
    return await Promise.race([cancelled, (async () => {
      controller.signal.throwIfAborted();
      const probed = stored?.duration != null && stored.width != null && stored.height != null
        ? stored : await probeVideoAsync(videoPath, controller.signal);
      controller.signal.throwIfAborted();
      const metadata: VideoMetadata = {
        duration: probed.duration ?? stored?.duration ?? null,
        width: probed.width ?? stored?.width ?? null,
        height: probed.height ?? stored?.height ?? null,
        aspect_ratio: probed.aspect_ratio ?? stored?.aspect_ratio ?? null,
      };
      const duration = metadata.duration ?? 1;
      const min = duration > 2 ? duration * .05 : .1;
      const max = duration > 2 ? Math.max(min, duration * .9) : Math.max(min, duration * .5);
      const timestamp = options.randomTimestamp ? min + Math.random() * (max - min) : options.timestamp;
      const thumbnail_path = await generateThumbnailAsync(videoPath, metadata, { ...options, timestamp, signal: controller.signal,
        onDiagnostic: detail => { diagnostic = detail; options.onDiagnostic?.(detail); } });
      controller.signal.throwIfAborted();
      return { ...metadata, thumbnail_path, timestamp };
    })()]);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}
