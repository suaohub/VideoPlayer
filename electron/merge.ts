import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { access, stat, lstat, rename, link, copyFile, unlink, writeFile } from 'fs/promises';
import { constants, type Stats } from 'fs';
import { dirname, isAbsolute, join, resolve } from 'path';
import type { MergeProgressInfo } from '../src/types';
import { defaultMergeName, normalizeMergeName } from '../src/mergeNaming';
import { mergeVolume } from '../src/mergeGroups';
import { mergeCompressionCrf, planMergeOutput, validateMergeOutput, type MergeSourceInfo, type MergeInspection, type MergeOutputSettings } from '../src/mergeOutput';

interface Stream {
  codec_type?: string; width?: number; height?: number; duration?: string;
  codec_name?: string; codec_tag_string?: string; profile?: string; level?: number;
  pix_fmt?: string; time_base?: string; avg_frame_rate?: string; r_frame_rate?: string;
  sample_aspect_ratio?: string; sample_fmt?: string; sample_rate?: string;
  channels?: number; channel_layout?: string; extradata_hash?: string; start_time?: string;
  color_range?: string; color_space?: string; color_transfer?: string; color_primaries?: string;
  side_data_list?: Array<{ rotation?: number }>;
  tags?: { rotate?: string };
  disposition?: { attached_pic?: number };
}
interface Probe { streams: Stream[]; format?: { duration?: string } }
export interface Clip { path: string; duration: number; hasAudio: boolean; video: Stream; audio?: Stream; streams: Stream[] }
export interface MergeOptions {
  ffmpeg: string; ffprobe: string; onProgress?: (ratio: number, info?: MergeProgressInfo) => void;
  hevcFfmpegCandidates?: string[];
  protectedPaths?: string[];
  noOverwrite?: boolean;
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  nextOutput?: () => Promise<string>;
  outputSettings?: MergeOutputSettings;
}

const canceled = () => new Error('合并已取消，原片已保留');
const diskFullMessage = '输出目录所在磁盘空间不足，请更换保存位置或释放空间后重试。原视频已保留。';
const diskFullPattern = /no space left on device|disk quota exceeded|(?:not enough space on|the disk is full)/i;

function isDiskFull(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOSPC' || code === 'EDQUOT';
}

function checkCancellation(signal?: AbortSignal) {
  if (signal?.aborted) throw canceled();
}

function escapeChapterMetadata(value: string): string {
  return value.replace(/[=;#\\\r\n]/g, (char) => (char === '\r' || char === '\n' ? ' ' : '\\' + char));
}

function buildChapterMetadata(clips: Clip[]): string {
  const lines = [';FFMETADATA1'];
  let cursorMs = 0;
  for (const [index, clip] of clips.entries()) {
    const startMs = Math.round(cursorMs);
    const clipMs = Math.max(1, Math.round(clip.duration * 1000));
    cursorMs += clipMs;
    const endMs = Math.round(cursorMs);
    const rawName = clip.path.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || `片段 ${index + 1}`;
    lines.push(
      '[CHAPTER]',
      'TIMEBASE=1/1000',
      `START=${startMs}`,
      `END=${endMs}`,
      `title=${escapeChapterMetadata(rawName)}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export async function publishMergeOutput(temporary: string, output: string): Promise<void> {
  try {
    await link(temporary, output);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // exFAT/FAT and some network drives reject hard links, including EISDIR on Windows.
    // COPYFILE_EXCL preserves the same no-overwrite guarantee on those filesystems.
    if (!['EISDIR', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EINVAL', 'EXDEV', 'EACCES'].includes(code ?? '')) throw error;
    await copyFile(temporary, output, constants.COPYFILE_EXCL);
  }
}

export async function chooseMergeOutput(paths: string[], requestedName?: string, outputDirectory?: string): Promise<string> {
  assertMergeVolume(paths);
  const directory = outputDirectory ?? dirname(resolve(paths[0]));
  if (!isAbsolute(directory) || !(await stat(directory).catch(() => null))?.isDirectory()) throw new Error('输出目录不存在或当前不可用，请重新选择');
  const sourceName = paths[0].replace(/^.*[\\/]/, '');
  const name = normalizeMergeName(requestedName ?? defaultMergeName(sourceName));
  for (let suffix = 0; suffix < 10000; suffix++) {
    const candidate = join(directory, suffix ? `${name.slice(0, -4)} (${suffix}).mp4` : name);
    const occupied = await lstat(candidate).then(() => true).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return false; throw error; });
    if (!occupied) return candidate;
  }
  throw new Error('同名文件过多，请修改输出名称');
}

// stdout chunks can split FFmpeg progress records at any byte boundary.
export function createProgressParser(duration: number, onProgress: (ratio: number) => void) {
  let pending = '';
  let last = 0;
  let lastTime = -1;
  return (chunk: string) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? '';
    let advanced = false;
    for (const line of lines) {
      const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line);
      if (!match || duration <= 0) continue;
      const timestamp = Number(match[1]);
      if (!Number.isFinite(timestamp) || timestamp <= lastTime) continue;
      lastTime = timestamp;
      advanced = true;
      const value = Math.min(0.98, timestamp / 1_000_000 / duration);
      if (Number.isFinite(value) && value > last) { last = value; onProgress(value); }
    }
    return advanced;
  };
}

interface RunPolicy {
  signal?: AbortSignal;
  timeoutMs: number;
  stage: string;
  onProgressData?: (chunk: string) => boolean;
}

async function run(binary: string, args: string[], { signal, timeoutMs, stage, onProgressData }: RunPolicy): Promise<string> {
  checkCancellation(signal);
  return new Promise((done, reject) => {
    const child = spawn(binary, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let stopped: Error | undefined;
    const stop = (reason: Error) => {
      if (stopped) return;
      stopped = reason;
      child.kill();
    };
    const abort = () => stop(canceled());
    const timer = setTimeout(() => stop(new Error(`${stage}${onProgressData ? '长时间没有进度' : '超时'}`)), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    const clear = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stopped) return;
      if (onProgressData) { if (onProgressData(chunk) && !stopped) timer.refresh(); }
      else stdout = (stdout + chunk).slice(-2_000_000);
    });
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8000); });
    child.once('error', (error) => { clear(); reject(stopped ?? new Error(`无法启动 ${binary}：${error.message}`)); });
    child.on('close', (code) => {
      clear();
      if (stopped) reject(stopped);
      else if (code !== 0) {
        const error = new Error(`${stage}失败：${stderr.trim().slice(-1400) || 'FFmpeg 退出（' + code + '）'}`);
        reject(onProgressData && diskFullPattern.test(stderr) ? Object.assign(error, { code: 'ENOSPC' }) : error);
      } else done(stdout);
    });
  });
}

interface MergeEncoder { name: string; label: string; args: string[] }
type HevcHardwareProbe = { encoder: MergeEncoder } | { failure: string };
const softwareEncoder: MergeEncoder = { name: 'libx264', label: 'CPU 快速编码', args: ['-c:v', 'libx264', '-preset', 'fast', '-crf', '20'] };
const encoderCache = new Map<string, MergeEncoder>();
const encoderProbeFailures = new Map<string, string>();
const hevcEncoderCache = new Map<string, MergeEncoder>();
const decoderCache = new Set<string>();

async function selectMergeDecoder(binary: string, clip: Clip, encoder: MergeEncoder, signal?: AbortSignal): Promise<string | null> {
  const method = encoder.name.endsWith('_nvenc') ? 'cuda'
    : process.platform === 'win32' && /_(qsv|amf)$/.test(encoder.name) ? 'd3d11va' : null;
  if (!method || !clip.video.codec_name || !clip.video.pix_fmt) return null;
  const key = JSON.stringify([binary, method, clip.video.codec_name, clip.video.profile,
    clip.video.pix_fmt, clip.video.width, clip.video.height]);
  if (decoderCache.has(key)) return method;
  const downloadFormat = /(?:10|12|16)(?:le|be)?$/.test(clip.video.pix_fmt) ? 'p010le' : 'nv12';
  try {
    // Require hardware frames during the probe so software fallback cannot pass it.
    await run(binary, ['-hide_banner', '-nostdin', '-v', 'error', '-hwaccel', method,
      '-hwaccel_output_format', method === 'd3d11va' ? 'd3d11' : method, '-noautorotate',
      '-fflags', '+discardcorrupt', '-err_detect', 'ignore_err', '-protocol_whitelist', 'file', '-i', clip.path,
      '-map', '0:V:0', '-an', '-frames:v', '4', '-vf', `hwdownload,format=${downloadFormat}`,
      '-abort_on', 'empty_output', '-f', 'null', '-'],
    { signal, timeoutMs: 8000, stage: '检测显卡解码' });
    decoderCache.add(key);
    return method;
  } catch {
    checkCancellation(signal);
    return null;
  }
}

async function describeMergeFfmpeg(binary: string, signal?: AbortSignal): Promise<string> {
  try {
    const version = await run(binary, ['-version'], { signal, timeoutMs: 5000, stage: '读取 FFmpeg 版本' });
    const release = /^ffmpeg version (\S+)/.exec(version)?.[1];
    if (release) return `FFmpeg ${release} · ${binary}`;
  } catch { checkCancellation(signal); }
  return binary;
}

function testHardwareEncoder(binary: string, encoder: MergeEncoder, signal?: AbortSignal) {
  // Encoder enumeration alone does not establish driver or hardware availability.
  return run(binary, ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=30',
    '-frames:v', '4', ...encoder.args, '-f', 'null', '-'], { signal, timeoutMs: 8000, stage: '检测显卡编码' });
}

export async function selectMergeEncoder(binary: string, tenBit: boolean, signal?: AbortSignal): Promise<MergeEncoder> {
  checkCancellation(signal);
  // Keep high bit-depth inputs on the existing software path rather than silently reducing them.
  if (tenBit) return softwareEncoder;
  const cached = encoderCache.get(binary);
  if (cached) return cached;
  const candidates: MergeEncoder[] = [
    { name: 'h264_nvenc', label: 'NVIDIA 显卡编码', args: ['-c:v', 'h264_nvenc', '-pix_fmt', 'nv12', '-preset', 'p4', '-tune', 'hq', '-rc', 'vbr', '-cq', '19', '-b:v', '0'] },
    { name: 'h264_qsv', label: 'Intel 显卡编码', args: ['-c:v', 'h264_qsv', '-pix_fmt', 'nv12', '-preset', 'fast', '-global_quality', '19'] },
    { name: 'h264_amf', label: 'AMD 显卡编码', args: ['-c:v', 'h264_amf', '-pix_fmt', 'nv12', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', '19', '-qp_p', '20'] },
  ];
  const failures: string[] = [];
  for (const encoder of candidates) {
    try {
      await testHardwareEncoder(binary, encoder, signal);
      encoderCache.set(binary, encoder);
      encoderProbeFailures.delete(binary);
      return encoder;
    } catch (error) {
      checkCancellation(signal);
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  // Do not cache a software fallback. A transient driver/device failure must
  // be probed again for the next merge task.
  encoderProbeFailures.set(binary, failures[failures.length - 1] || '没有可用的 H.264 显卡编码器');
  return softwareEncoder;
}

async function selectHevcHardwareEncoder(binary: string, tenBit: boolean, quality: number, signal?: AbortSignal): Promise<HevcHardwareProbe> {
  checkCancellation(signal);
  const key = JSON.stringify([binary, tenBit, quality]);
  const cached = hevcEncoderCache.get(key);
  if (cached) return { encoder: cached };
  const pixelFormat = tenBit ? 'p010le' : 'nv12';
  const level = String(quality);
  const candidates: MergeEncoder[] = [
    { name: 'hevc_nvenc', label: 'NVIDIA NVENC · HEVC', args: ['-c:v', 'hevc_nvenc', '-pix_fmt', pixelFormat,
      '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', level, '-b:v', '0', '-spatial-aq', '1'] },
    { name: 'hevc_qsv', label: 'Intel Quick Sync · HEVC', args: ['-c:v', 'hevc_qsv', '-pix_fmt', pixelFormat,
      '-preset', 'medium', '-global_quality', level] },
    { name: 'hevc_amf', label: 'AMD AMF · HEVC', args: ['-c:v', 'hevc_amf', '-pix_fmt', pixelFormat,
      '-quality', 'quality', '-rc', 'cqp', '-qp_i', level, '-qp_p', level] },
  ];
  let failure = '没有可用的 HEVC 显卡编码器';
  for (const encoder of candidates) {
    try {
      await testHardwareEncoder(binary, encoder, signal);
      hevcEncoderCache.set(key, encoder);
      return { encoder };
    } catch (error) {
      checkCancellation(signal);
      if (encoder.name !== 'hevc_nvenc' || !(error instanceof Error)) continue;
      const message = error.message;
      const driverVersion = message.match(/minimum required NVIDIA driver for nvenc is ([\d.]+)/i)?.[1];
      const detail = message.match(/\[hevc_nvenc @ [^\]]+\][ \t]*([^\r\n]+)/i)?.[1]?.trim();
      if (driverVersion) failure = `NVENC 需要 NVIDIA 驱动 ${driverVersion} 或更新版本`;
      else if (message.startsWith('无法启动 ')) failure = '无法启动 FFmpeg';
      else if (message === '检测显卡编码超时') failure = message;
      else if (detail) failure = `NVENC 初始化失败（${detail.slice(0, 160)}）`;
    }
  }
  // Hardware may be temporarily busy or unavailable. Probe again for the next job.
  return { failure };
}

async function probe(path: string, binary: string, signal?: AbortSignal): Promise<Clip> {
  try {
    const info: Probe = JSON.parse(await run(binary, ['-v', 'error', '-protocol_whitelist', 'file', '-show_streams', '-show_format', '-show_data_hash', 'sha256', '-of', 'json', path],
      { signal, timeoutMs: 30000, stage: '读取视频信息' }));
    const video = info.streams?.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
    if (!video || !(video.width! > 0) || !(video.height! > 0)) throw new Error('没有可用的视频轨道');
    const videoDuration = Number(video.duration);
    const formatDuration = Number(info.format?.duration);
    const durationCandidates = [videoDuration, formatDuration].filter((value) => Number.isFinite(value) && value > 0);
    const duration = durationCandidates.length ? Math.max(...durationCandidates) : 0;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法确定视频时长');
    const audio = info.streams.find((stream) => stream.codec_type === 'audio');
    return { path, duration, hasAudio: !!audio, video, audio, streams: info.streams };
  } catch (error) { checkCancellation(signal); throw new Error(`${path}：${error instanceof Error ? error.message : String(error)}`); }
}

function frameRate(value?: string): number {
  const [numerator, denominator = '1'] = (value ?? '').split('/');
  const rate = Number(numerator) / Number(denominator);
  return Number.isFinite(rate) && rate > 0 && rate <= 1000 ? rate : 0;
}

function displaySize(video: Stream): [number, number] {
  const [num, den] = (video.sample_aspect_ratio ?? '1:1').split(':').map(Number);
  const sar = num > 0 && den > 0 ? num / den : 1;
  const width = Math.ceil(video.width! * sar / 2) * 2;
  const height = Math.ceil(video.height! / 2) * 2;
  const rotation = video.side_data_list?.find((item) => item.rotation != null)?.rotation ?? Number(video.tags?.rotate ?? 0);
  return Math.abs(rotation % 180) === 90 ? [height, width] : [width, height];
}

export function chooseMergeSpec(clips: Clip[]) {
  const sizes = clips.map((clip) => displaySize(clip.video));
  const [width, height] = sizes.reduce((best, size) => size[0] * size[1] > best[0] * best[1] ? size : best);
  const rate = clips.reduce((best, clip) => {
    const candidate = frameRate(clip.video.avg_frame_rate) ? clip.video.avg_frame_rate! : clip.video.r_frame_rate || '30';
    return frameRate(candidate) > frameRate(best) ? candidate : best;
  }, '0/1');
  return { width, height, fps: frameRate(rate) || 30, rate: frameRate(rate) ? rate : '30' };
}

// A strict whitelist makes stream copying an optimization, never a compatibility assumption.
export function mergeCopySignature(clip: Clip): string | null {
    const video = clip.video;
    if (!['h264', 'hevc', 'av1'].includes(video.codec_name ?? '') || !video.extradata_hash
      || !video.time_base || !video.pix_fmt || !frameRate(video.avg_frame_rate)
      || video.avg_frame_rate !== video.r_frame_rate
      || /[\r\n]/.test(clip.path)
      || clip.streams.length !== (clip.hasAudio ? 2 : 1)) return null;
    if (clip.audio && (!['aac', 'mp3', 'ac3', 'eac3', 'alac'].includes(clip.audio.codec_name ?? '')
      || !clip.audio.time_base || !clip.audio.sample_rate || !clip.audio.channels)) return null;
    if (clip.audio && ['aac', 'alac'].includes(clip.audio.codec_name ?? '') && !clip.audio.extradata_hash) return null;
    for (const stream of clip.streams) {
      if (!Number.isFinite(Number(stream.start_time)) || Math.abs(Number(stream.start_time)) > 0.05) return null;
      if (!Number.isFinite(Number(stream.duration)) || Math.abs(Number(stream.duration) - clip.duration) > 0.1) return null;
    }
    const keys: Array<keyof Stream> = ['codec_type', 'codec_name', 'codec_tag_string', 'profile', 'level', 'width', 'height', 'pix_fmt',
      'time_base', 'avg_frame_rate', 'r_frame_rate', 'sample_aspect_ratio', 'sample_fmt', 'sample_rate', 'channels', 'channel_layout',
      'extradata_hash', 'color_range', 'color_space', 'color_transfer', 'color_primaries'];
    // Creation dates, handler names and other descriptive tags do not affect decoding.
    // Preserve rotation as an explicit compatibility requirement.
    return JSON.stringify(clip.streams.map((stream) => [
      ...keys.map((key) => stream[key] ?? null),
      stream.side_data_list?.filter((item) => item.rotation != null).map((item) => item.rotation) ?? [],
      stream.tags?.rotate ?? null,
    ]));
}

export function canCopyClips(clips: Clip[]): boolean {
  const first = clips.length > 1 ? mergeCopySignature(clips[0]) : null;
  return first !== null && clips.every((clip) => mergeCopySignature(clip) === first);
}

export function mergeSourceInfo(clip: Clip): MergeSourceInfo {
  const [width, height] = displaySize(clip.video);
  const rate = frameRate(clip.video.avg_frame_rate) ? clip.video.avg_frame_rate! : clip.video.r_frame_rate || '30';
  return { path: clip.path, duration: clip.duration, width, height, fps: frameRate(rate) || 30,
    rate: frameRate(rate) ? rate : '30', codec: clip.video.codec_name ?? 'unknown',
    audioCodec: clip.audio?.codec_name ?? (clip.hasAudio ? 'unknown' : null), audioChannels: clip.audio?.channels ?? 0,
    hdr: ['smpte2084', 'arib-std-b67'].includes(clip.video.color_transfer ?? ''), copyKey: mergeCopySignature(clip) };
}

export async function inspectMergeSources(paths: string[], ffprobe: string, signal?: AbortSignal): Promise<MergeInspection> {
  const result: MergeInspection = { sources: [], failures: [] };
  for (const path of paths) {
    checkCancellation(signal);
    try {
      if (!isAbsolute(path) || !(await stat(path)).isFile()) throw new Error('源视频不存在或无法读取');
      result.sources.push(mergeSourceInfo(await probe(path, ffprobe, signal)));
    } catch (error) {
      checkCancellation(signal);
      result.failures.push({ path, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}

export function concatManifest(clips: Clip[]): string {
  return 'ffconcat version 1.0\n' + clips.map((clip) => `file '${clip.path.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n';
}

export function assertMergeVolume(paths: string[]): void {
  if (!paths.length) throw new Error('至少选择两个不同的视频');
  const volumes = paths.map((path) => mergeVolume(resolve(path)));
  if (volumes.some((volume) => !volume || volume !== volumes[0])) throw new Error('不支持跨盘符合并，请选择同一盘符的视频');
}

export async function validateMergePaths(videoPaths: unknown, signal?: AbortSignal): Promise<string[]> {
  if (!Array.isArray(videoPaths) || videoPaths.some((path) => typeof path !== 'string' || !path.trim())) throw new Error('视频路径无效');
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const path of videoPaths as string[]) {
    const absolute = resolve(path);
    const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
    if (!seen.has(key)) { seen.add(key); paths.push(absolute); }
  }
  if (paths.length < 2) throw new Error('至少选择两个不同的视频');
  for (const path of paths) {
    checkCancellation(signal);
    try {
      if (!(await stat(path)).isFile()) throw new Error('不是普通文件');
      await access(path, constants.R_OK);
    } catch { throw new Error(`源视频不存在或无法读取：${path}`); }
  }
  return paths;
}

export async function mergeVideoFiles(videoPaths: string[], outputPath: string, options: MergeOptions): Promise<string> {
  const requested = options.outputSettings ? validateMergeOutput(options.outputSettings) : undefined;
  const compression = requested?.compression ?? 'off';
  const { signal } = options;
  const paths = await validateMergePaths(videoPaths, signal);
  assertMergeVolume(paths);
  let output = resolve(outputPath);
  const outputKey = process.platform === 'win32' ? output.toLowerCase() : output;
  const protectedPaths = [...new Set([...paths, ...(options.protectedPaths ?? []).map((path) => resolve(path))])];
  for (const path of protectedPaths) {
    if ((process.platform === 'win32' ? path.toLowerCase() : path) === outputKey) throw new Error('输出文件不能覆盖本次任务的原视频或已完成输出');
  }
  const outputInfo = await stat(output).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; return null; });
  if (outputInfo) {
    if (!outputInfo.isFile()) throw new Error('输出路径不是普通文件');
    for (const path of protectedPaths) {
      const inputInfo = await stat(path);
      if (inputInfo.dev === outputInfo.dev && inputInfo.ino === outputInfo.ino) throw new Error('输出文件不能覆盖本次任务的原视频或已完成输出');
    }
  }
  options.onProgress?.(0, { phase: 'checking' });
  const clips: Clip[] = [];
  const snapshots = new Map<string, Stats>();
  for (const [index, path] of paths.entries()) {
    checkCancellation(signal);
    options.onProgress?.(0, { phase: 'checking', checkedClips: index, totalClips: paths.length, currentClip: path, outputPath: output });
    snapshots.set(path, await stat(path));
    clips.push(await probe(path, options.ffprobe, signal));
  }
  const duration = clips.reduce((sum, clip) => sum + clip.duration, 0);
  const sources = clips.map(mergeSourceInfo);
  const plan = requested ? planMergeOutput(sources, requested) : undefined;
  // Old callers keep their existing choice; new workbench exports always send explicit settings.
  const spec = plan?.target ?? chooseMergeSpec(clips);
  const hasHdr = sources.some(source => source.hdr);
  if (hasHdr && !requested?.toneMapHdr) throw new Error('素材包含 HDR，请先确认转换为 SDR 后再合并');
  const temporary = join(dirname(output), `.medianest-merge-${randomUUID()}.mp4`);
  const manifest = `${temporary}.ffconcat`;
  const filterScript = `${temporary}.filter`;
  const chaptersFile = `${temporary}.chapters`;
  let lastProgress = 0;
  let attempt = 0;
  let method: 'copy' | 'encode' = 'encode';
  let note: string | undefined;
  let encoderLabel: string | undefined;
  let decoderLabel: string | undefined;
  let encoderDetails: string[] | undefined;
  let verifiedSpec: Pick<MergeProgressInfo, 'width' | 'height' | 'fps' | 'duration'> | undefined;
  const report = (value: number, phase: MergeProgressInfo['phase']) => {
    lastProgress = Math.max(lastProgress, value);
    options.onProgress?.(lastProgress, { phase, method, ...(verifiedSpec ?? { width: spec.width, height: spec.height, fps: spec.fps, duration }),
      note, encoder: encoderLabel, decoder: decoderLabel, encoderDetails, outputPath: output, attempt });
  };
  const restart = (message: string) => {
    attempt++;
    lastProgress = 0;
    note = [note, message].filter(Boolean).join(' ');
  };
  const processPolicy = (stage: string, phase: 'copying' | 'encoding'): RunPolicy => ({
    signal, timeoutMs: options.idleTimeoutMs ?? 180_000, stage,
    onProgressData: createProgressParser(duration, ratio => report(ratio * 0.95, phase)),
  });
  const verify = async (expectAudio: boolean) => {
    const result = await probe(temporary, options.ffprobe, signal);
    const outputSize = (await stat(temporary)).size;
    const durationTolerance = Math.max(0.25, Math.min(2, duration * 0.001));
    const verificationFailures = [
      !outputSize ? 'empty output' : '',
      result.hasAudio !== expectAudio ? `audio ${result.hasAudio} expected ${expectAudio}` : '',
      compression !== 'off' && result.video.codec_name !== 'hevc' ? `codec ${result.video.codec_name}` : '',
      method === 'encode' && (result.video.width !== spec.width || result.video.height !== spec.height)
        ? `size ${result.video.width}x${result.video.height} expected ${spec.width}x${spec.height}` : '',
      method === 'encode' && frameRate(result.video.avg_frame_rate) > 0 && Math.abs(frameRate(result.video.avg_frame_rate) - spec.fps) > .01
        ? `fps ${result.video.avg_frame_rate} expected ${spec.fps}` : '',
      hasHdr && result.video.color_transfer !== 'bt709' ? `color ${result.video.color_transfer}` : '',
      Math.abs(result.duration - duration) > durationTolerance
        ? `duration ${result.duration} expected ${duration} tolerance ${durationTolerance}` : '',
    ].filter(Boolean);
    if (verificationFailures.length) {
      console.error('[merge] verification failures', verificationFailures);
      throw new Error('合并结果校验失败，原视频和已有输出文件已保留');
    }
    // Sample the beginning, end, and a bounded number of joins without decoding the entire result.
    const offsets = new Set<number>([0, Math.max(0, result.duration - 1.2)]);
    let position = 0;
    const boundaries = clips.slice(0, -1).map(clip => (position += clip.duration));
    const samples = Math.min(method === 'copy' ? 5 : 2, boundaries.length);
    for (let index = 0; index < samples; index++) {
      const boundary = boundaries[Math.min(boundaries.length - 1, Math.floor((index + .5) * boundaries.length / samples))];
      offsets.add(Math.max(0, Math.min(result.duration - 0.6, boundary - 0.4)));
    }
    for (const offset of [...offsets].sort((a, b) => a - b)) {
      await run(options.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-err_detect', 'explode',
        '-abort_on', 'empty_output', '-ss', offset.toFixed(3), '-i', temporary, '-map', '0:V:0', '-map', '0:a:0?', '-t', '1.25', '-f', 'null', '-'],
        { signal, timeoutMs: 45_000, stage: '校验成品 ' + offset.toFixed(1) + ' 秒处' });
    }
    const [width, height] = displaySize(result.video);
    verifiedSpec = { width, height, fps: frameRate(result.video.avg_frame_rate) || frameRate(result.video.r_frame_rate) || spec.fps, duration: result.duration };
  };
  const cleanup = async (path: string) => {
    await unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') console.warn('[merge] 临时文件清理失败', path, error.message); });
  };
  try {
    let copied = false;
    await writeFile(chaptersFile, buildChapterMetadata(clips), { encoding: 'utf8', flag: 'wx' });
    if ((plan ? plan.copy : canCopyClips(clips)) && !hasHdr) {
      method = 'copy';
      report(0.01, 'copying');
      try {
        await writeFile(manifest, concatManifest(clips), { encoding: 'utf8', flag: 'wx' });
        await run(options.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-xerror', '-progress', 'pipe:1', '-nostats',
          '-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file', '-i', manifest,
          '-f', 'ffmetadata', '-i', chaptersFile,
          '-map', '0:V:0', '-map', '0:a:0?', '-map_metadata', '1', '-map_chapters', '1', '-c', 'copy', '-movflags', '+faststart',
          temporary], processPolicy('直接拼接', 'copying'));
        report(0.96, 'verifying');
        await verify(clips[0].hasAudio);
        copied = true;
      } catch (error) {
        checkCancellation(signal);
        if (isDiskFull(error)) throw error;
        restart('直接拼接未通过，已自动改为重新编码。');
        console.warn('[merge] copy fallback', error);
        await cleanup(temporary);
      }
    }
    if (!copied) {
      method = 'encode';
      report(0.01, 'encoding');
      const preserveHighBitDepth = (!requested || (compression !== 'off' && !hasHdr))
        && clips.some(clip => /(?:10|12|16)(?:le|be)?$/.test(clip.video.pix_fmt ?? ''));
      const pixelFormat = preserveHighBitDepth ? 'yuv420p10le' : 'yuv420p';
      const compressionQuality = compression === 'off' ? undefined : mergeCompressionCrf[compression];
      const fallbackEncoder: MergeEncoder = compressionQuality === undefined ? softwareEncoder : {
        name: 'libx265', label: 'HEVC 高画质压缩（CPU）',
        args: ['-c:v', 'libx265', '-preset', 'slow', '-crf', String(compressionQuality)],
      };
      let encoder = fallbackEncoder;
      let encodeBinary = options.ffmpeg;
      const hardwareCandidates = [...new Set([...(options.hevcFfmpegCandidates ?? []), options.ffmpeg])];
      const failures: string[] = [];
      let candidateIndex = 0;
      let ffmpegDescription: string | undefined;
      const tryHardwareEncoder = async (quality?: number) => {
        encoder = fallbackEncoder;
        encodeBinary = options.ffmpeg;
        while (candidateIndex < hardwareCandidates.length) {
          const binary = hardwareCandidates[candidateIndex++];
          let hardware: HevcHardwareProbe;
          if (quality === undefined) {
            const candidate = await selectMergeEncoder(binary, preserveHighBitDepth, signal);
            hardware = candidate === softwareEncoder ? { failure: encoderProbeFailures.get(binary) || '没有可用的 H.264 显卡编码器' } : { encoder: candidate };
          } else {
            hardware = await selectHevcHardwareEncoder(binary, preserveHighBitDepth, quality, signal);
          }
          const description = await describeMergeFfmpeg(binary, signal);
          if ('encoder' in hardware) {
            encoder = hardware.encoder;
            encodeBinary = binary;
            ffmpegDescription = description;
            return;
          }
          failures.push(`${description}：${hardware.failure}`);
        }
        ffmpegDescription = undefined;
      };
      if (compressionQuality === undefined) {
        await tryHardwareEncoder();
      } else if (requested?.compressionEncoder === 'auto') {
        await tryHardwareEncoder(compressionQuality);
        if (encoder === fallbackEncoder) note = [note, '显卡编码初始化失败，已改用 CPU 编码。'].filter(Boolean).join(' ');
      }
      const expectAudio = clips.some(clip => clip.hasAudio);
      const videoInputs = clips.map((clip, index) => {
        const toneMap = sources[index].hdr
          ? 'zscale=transfer=linear:npl=100,format=gbrpf32le,tonemap=tonemap=hable:desat=0,zscale=primaries=bt709:transfer=bt709:matrix=bt709:range=limited,'
          : '';
        const fit = requested?.fit === 'cover'
          ? `scale=${spec.width}:${spec.height}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${spec.width}:${spec.height},setsar=1`
          : `scale=${spec.width}:${spec.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,pad=${spec.width}:${spec.height}:(ow-iw)/2:(oh-ih)/2`;
        return `[${index}:V:0]setpts=PTS-STARTPTS,${toneMap}scale=w='max(2,trunc(iw*if(gt(sar,0),sar,1)/2)*2)':h=ih,setsar=1,${fit},fps=${spec.rate},format=${pixelFormat},trim=duration=${clip.duration},setpts=PTS-STARTPTS[v${index}]`;
      });
      const audioInputs = expectAudio ? clips.map((clip, index) => clip.hasAudio
        ? `[${index}:a:0]aresample=async=1:first_pts=0,aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=${clip.duration},asetpts=PTS-STARTPTS[a${index}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${clip.duration},asetpts=PTS-STARTPTS[a${index}]`) : [];
      const inputs = clips.map((_, index) => `[v${index}]${expectAudio ? '[a' + index + ']' : ''}`).join('');
      const filters = [...videoInputs, ...audioInputs, `${inputs}concat=n=${clips.length}:v=1:a=${Number(expectAudio)}[outv]${expectAudio ? '[outa]' : ''}`].join(';');
      const useFilterFile = filters.length > 8000;
      const graphValue = useFilterFile ? filterScript : filters;
      if (useFilterFile) await writeFile(filterScript, filters, { encoding: 'utf8', flag: 'wx' });
      let hardwareDecodingDisabled = false;
      let decoders: Array<string | null> = [];
      const encode = async (binary: string, selected: MergeEncoder) => {
        decoders = [];
        let hardwareDecoderCount = 0;
        const maxHardwareDecoders = 4;
        for (const clip of clips) {
          if (hardwareDecodingDisabled || hardwareDecoderCount >= maxHardwareDecoders) {
            decoders.push(null);
            continue;
          }
          const decoder = await selectMergeDecoder(binary, clip, selected, signal);
          decoders.push(decoder);
          if (decoder) hardwareDecoderCount++;
        }
        const acceleratedClips = decoders.filter(Boolean).length;
        decoderLabel = acceleratedClips ? `GPU 解码 ${acceleratedClips}/${clips.length} 段` : 'CPU 解码';
        report(lastProgress, 'encoding');
        const graphOption = useFilterFile ? '-/filter_complex' : '-filter_complex';
        const args = [
          '-hide_banner', '-nostdin', '-y', '-v', 'warning', '-progress', 'pipe:1', '-nostats',
          // User clips sometimes contain isolated truncated H.264 NAL units. A
          // strict global -xerror/-err_detect explode aborts the entire group,
          // even when FFmpeg can discard that packet and decode the rest. Keep
          // this tolerance scoped to source inputs; output verification below
          // remains strict so a broken result is never published.
          // Default hardware output downloads frames for the existing scale/concat filters.
          ...paths.flatMap((path, index) => [...(decoders[index] ? ['-hwaccel', decoders[index]!] : []),
            '-fflags', '+discardcorrupt', '-err_detect', 'ignore_err', '-protocol_whitelist', 'file', '-i', path]),
          '-f', 'ffmetadata', '-i', chaptersFile,
          graphOption, graphValue,
          '-map', '[outv]', ...(expectAudio ? ['-map', '[outa]', '-c:a', 'aac', '-b:a', '192k'] : []),
          '-map_chapters', String(paths.length), ...selected.args,
          ...(compression !== 'off' ? ['-tag:v', 'hvc1'] : []),
          ...(requested ? ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'] : []),
          ...(requested && selected.name === 'libx264' ? ['-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709'] : []),
          '-fps_mode', 'cfr', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', temporary,
        ];
        if (process.platform === 'win32' && args.reduce((length, arg) => length + arg.length + 3, binary.length) > 32_000)
          throw new Error('素材过多或文件路径过长，请将片段分批合并');
        const stage = compression === 'off' ? '重新编码' : 'HEVC 压缩';
        try {
          await run(binary, args, processPolicy(stage, 'encoding'));
        } catch (error) {
          checkCancellation(signal);
          // Older FFmpeg versions use the dedicated filter script option.
          if (graphOption !== '-/filter_complex' || !(error instanceof Error)
            || !/Unrecognized option ['"]\/?filter_complex['"]/i.test(error.message)) throw error;
          const optionIndex = args.indexOf(graphOption);
          const legacyArgs = [...args];
          legacyArgs[optionIndex] = '-filter_complex_script';
          await run(binary, legacyArgs, processPolicy(stage, 'encoding'));
        }
        report(0.96, 'verifying');
        await verify(expectAudio);
      };
      for (;;) {
        encoderLabel = encoder.label;
        ffmpegDescription ??= await describeMergeFfmpeg(encodeBinary, signal);
        encoderDetails = [...failures, `${ffmpegDescription}：${encoder.name}`];
        report(lastProgress, 'encoding');
        try {
          await encode(encodeBinary, encoder);
          break;
        } catch (error) {
          checkCancellation(signal);
          if (isDiskFull(error)) throw error;
          if (decoders.some(Boolean)) {
            const detail = error instanceof Error ? error.message : String(error);
            failures.push(`${ffmpegDescription ?? encodeBinary}：${decoderLabel} 处理失败。${detail}`);
            hardwareDecodingDisabled = true;
            await cleanup(temporary);
            restart('显卡解码未通过，已改用 CPU 解码并保留当前编码器重试。');
            continue;
          }
          if (encoder === fallbackEncoder) throw error;
          console.warn('[merge] hardware encoding failed', encoder.name, error);
          await cleanup(temporary);
          if (compressionQuality === undefined) {
            encoderCache.delete(encodeBinary);
          } else {
            hevcEncoderCache.delete(JSON.stringify([encodeBinary, preserveHighBitDepth, compressionQuality]));
          }
          const stage = lastProgress >= 0.96 ? '成品校验失败' : '编码失败';
          const detail = error instanceof Error ? error.message : String(error);
          failures.push(`${ffmpegDescription ?? encodeBinary}：${encoder.name} ${stage}。${detail}`);
          await tryHardwareEncoder(compressionQuality);
          restart(encoder === fallbackEncoder ? '显卡编码未通过，已自动改为 CPU 编码。' : '已改用另一个 FFmpeg 重试显卡编码。');
        }
      }
    }
    for (const [path, before] of snapshots) {
      checkCancellation(signal);
      const after = await stat(path).catch(() => null);
      if (!after || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || before.dev !== after.dev)
        throw new Error(`合并期间源视频发生变化，请确认文件下载或移动完成后重试：${path}`);
    }
    checkCancellation(signal);
    report(0.99, 'publishing');
    // Publish only after verification: failed encoding must not truncate an existing output.
    if (options.noOverwrite) {
      for (let collisions = 0; ; collisions++) {
        checkCancellation(signal);
        try { await publishMergeOutput(temporary, output); break; }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !options.nextOutput || collisions >= 8) throw error;
          output = resolve(await options.nextOutput());
          if (dirname(output) !== dirname(temporary) || protectedPaths.some(path =>
            process.platform === 'win32' ? path.toLowerCase() === output.toLowerCase() : path === output))
            throw new Error('备用输出文件路径无效');
          report(0.99, 'publishing');
        }
      }
    } else await rename(temporary, output);
    report(1, 'complete');
    return output;
  } catch (error) {
    if (isDiskFull(error)) throw Object.assign(new Error(diskFullMessage), { cause: error });
    throw error;
  } finally {
    await cleanup(temporary);
    await cleanup(manifest);
    await cleanup(filterScript);
    await cleanup(chaptersFile);
  }
}
