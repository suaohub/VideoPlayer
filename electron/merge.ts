import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { access, stat, lstat, rename, link, copyFile, unlink, writeFile } from 'fs/promises';
import { constants } from 'fs';
import { dirname, join, resolve } from 'path';
import type { MergeProgressInfo } from '../src/types';
import { defaultMergeName, normalizeMergeName } from '../src/mergeNaming';
import { mergeVolume } from '../src/mergeGroups';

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
  protectedPaths?: string[];
  noOverwrite?: boolean;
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

export async function chooseMergeOutput(paths: string[], requestedName?: string): Promise<string> {
  assertMergeVolume(paths);
  const directory = dirname(resolve(paths[0]));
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
  return (chunk: string) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? '';
    for (const line of lines) {
      const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line);
      if (!match || duration <= 0) continue;
      const value = Math.min(0.98, Number(match[1]) / 1_000_000 / duration);
      if (Number.isFinite(value) && value > last) { last = value; onProgress(value); }
    }
  };
}

async function run(binary: string, args: string[], onData?: (chunk: string) => void, timeoutMs?: number): Promise<string> {
  return new Promise((done, reject) => {
    const child = spawn(binary, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs) : undefined;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (onData) onData(chunk); else stdout = (stdout + chunk).slice(-2_000_000);
    });
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8000); });
    child.on('error', (error) => { clearTimeout(timer); reject(new Error(`无法启动 ${binary}：${error.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('读取视频信息超时'));
      else if (code !== 0) reject(new Error(stderr.slice(-1200) || `视频处理失败（${code}）`));
      else done(stdout);
    });
  });
}

interface MergeEncoder { name: string; label: string; args: string[] }
const softwareEncoder: MergeEncoder = { name: 'libx264', label: 'CPU 快速编码', args: ['-c:v', 'libx264', '-preset', 'fast', '-crf', '20'] };
const encoderCache = new Map<string, Promise<MergeEncoder>>();

export async function selectMergeEncoder(binary: string, tenBit: boolean): Promise<MergeEncoder> {
  // Keep high bit-depth inputs on the existing software path rather than silently reducing them.
  if (tenBit) return softwareEncoder;
  let pending = encoderCache.get(binary);
  if (!pending) {
    pending = (async () => {
      const candidates: MergeEncoder[] = [
        { name: 'h264_nvenc', label: 'NVIDIA 显卡编码', args: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-tune', 'hq', '-rc', 'vbr', '-cq', '19', '-b:v', '0'] },
        { name: 'h264_qsv', label: 'Intel 显卡编码', args: ['-c:v', 'h264_qsv', '-preset', 'fast', '-global_quality', '19'] },
        { name: 'h264_amf', label: 'AMD 显卡编码', args: ['-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', '19', '-qp_p', '20'] },
      ];
      for (const encoder of candidates) {
        try {
          // Encoder enumeration alone does not establish driver or hardware availability.
          await run(binary, ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=128x128:r=30',
            '-frames:v', '4', '-pix_fmt', 'yuv420p', ...encoder.args, '-f', 'null', '-'], undefined, 8000);
          return encoder;
        } catch { /* Try the next adapter, then CPU. */ }
      }
      return softwareEncoder;
    })();
    encoderCache.set(binary, pending);
  }
  return pending;
}

async function probe(path: string, binary: string): Promise<Clip> {
  try {
    const info: Probe = JSON.parse(await run(binary, ['-v', 'error', '-show_streams', '-show_format', '-show_data_hash', 'sha256', '-of', 'json', path], undefined, 30000));
    const video = info.streams?.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
    if (!video || !(video.width! > 0) || !(video.height! > 0)) throw new Error('没有可用的视频轨道');
    const videoDuration = Number(video.duration);
    const duration = Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : Number(info.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法确定视频时长');
    const audio = info.streams.find((stream) => stream.codec_type === 'audio');
    return { path, duration, hasAudio: !!audio, video, audio, streams: info.streams };
  } catch (error) { throw new Error(`${path}：${error instanceof Error ? error.message : String(error)}`); }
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
export function canCopyClips(clips: Clip[]): boolean {
  const signature = (clip: Clip) => {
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
  };
  const first = clips.length > 1 ? signature(clips[0]) : null;
  return first !== null && clips.every((clip) => signature(clip) === first);
}

export function concatManifest(clips: Clip[]): string {
  return 'ffconcat version 1.0\n' + clips.map((clip) => `file '${clip.path.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n';
}

export function assertMergeVolume(paths: string[]): void {
  if (!paths.length) throw new Error('至少选择两个不同的视频');
  const volumes = paths.map((path) => mergeVolume(resolve(path)));
  if (volumes.some((volume) => !volume || volume !== volumes[0])) throw new Error('不支持跨盘符合并，请选择同一盘符的视频');
}

export async function validateMergePaths(videoPaths: unknown): Promise<string[]> {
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
    try {
      if (!(await stat(path)).isFile()) throw new Error('不是普通文件');
      await access(path, constants.R_OK);
    } catch { throw new Error(`源视频不存在或无法读取：${path}`); }
  }
  return paths;
}

export async function mergeVideoFiles(videoPaths: string[], outputPath: string, options: MergeOptions): Promise<string> {
  assertMergeVolume(videoPaths);
  const paths = await validateMergePaths(videoPaths);
  const output = resolve(outputPath);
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
  for (const path of paths) clips.push(await probe(path, options.ffprobe));
  const duration = clips.reduce((sum, clip) => sum + clip.duration, 0);
  const spec = chooseMergeSpec(clips);
  const temporary = join(dirname(output), `.medianest-merge-${randomUUID()}.mp4`);
  const manifest = `${temporary}.ffconcat`;
  let lastProgress = 0;
  let method: 'copy' | 'encode' = 'encode';
  let note: string | undefined;
  let encoderLabel: string | undefined;
  const report = (value: number, phase: MergeProgressInfo['phase']) => {
    lastProgress = Math.max(lastProgress, value);
    options.onProgress?.(lastProgress, { phase, method, width: spec.width, height: spec.height, fps: spec.fps, duration, note, encoder: encoderLabel });
  };
  const verify = async (expectAudio: boolean, decodeOutput = true) => {
    const result = await probe(temporary, options.ffprobe);
    if (!(await stat(temporary)).size || result.hasAudio !== expectAudio
      || Math.abs(result.duration - duration) > Math.max(0.25, Math.min(2, duration * 0.001))) {
      throw new Error('合并结果校验失败，原视频和已有输出文件已保留');
    }
    // Stream-copy output is already made from validated input streams. Decode only a short
    // sample here; reading the entire merged file a second time defeats the speed advantage.
    {
      await run(options.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-err_detect', 'explode',
        '-i', temporary, '-map', '0:V:0', '-map', '0:a:0?', ...(decodeOutput ? [] : ['-t', '2']), '-f', 'null', '-']);
    }
  };
  const cleanup = async (path: string) => {
    await unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') console.warn('[merge] 临时文件清理失败', path, error.message); });
  };
  try {
    let copied = false;
    if (canCopyClips(clips)) {
      method = 'copy';
      report(0.01, 'copying');
      try {
        await writeFile(manifest, concatManifest(clips), { encoding: 'utf8', flag: 'wx' });
        await run(options.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats',
          '-f', 'concat', '-safe', '0', '-i', manifest, '-map', '0:V:0', '-map', '0:a:0?', '-c', 'copy',
          temporary], createProgressParser(duration, (value) => report(value * 0.95, 'copying')));
        report(0.96, 'verifying');
        await verify(clips[0].hasAudio, false);
        copied = true;
      } catch (error) {
        note = '直接拼接未通过，已自动改为重新编码。';
        console.warn('[merge] copy fallback', error);
        await cleanup(temporary);
      }
    }
    if (!copied) {
      method = 'encode';
      report(0.01, 'encoding');
      const pixelFormat = clips.some((clip) => /(?:10|12|16)(?:le|be)?$/.test(clip.video.pix_fmt ?? '')) ? 'yuv420p10le' : 'yuv420p';
      let encoder = await selectMergeEncoder(options.ffmpeg, pixelFormat !== 'yuv420p');
      encoderLabel = encoder.label;
      report(lastProgress, 'encoding');
      const videoInputs = clips.map((clip, index) => `[${index}:V:0]scale=w='max(2,trunc(iw*if(gt(sar,0),sar,1)/2)*2)':h=ih,setsar=1,scale=${spec.width}:${spec.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${spec.width}:${spec.height}:(ow-iw)/2:(oh-ih)/2,fps=${spec.rate},format=${pixelFormat},trim=duration=${clip.duration},setpts=PTS-STARTPTS[v${index}]`);
      const audioInputs = clips.map((clip, index) => clip.hasAudio
        ? `[${index}:a:0]aresample=async=1:first_pts=0,aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=${clip.duration},asetpts=PTS-STARTPTS[a${index}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${clip.duration},asetpts=PTS-STARTPTS[a${index}]`);
      const inputs = clips.map((_, index) => `[v${index}][a${index}]`).join('');
      const filters = [...videoInputs, ...audioInputs, `${inputs}concat=n=${clips.length}:v=1:a=1[outv][outa]`].join(';');
      const encode = (selected: MergeEncoder) => run(options.ffmpeg, [
        '-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats',
        ...paths.flatMap((path) => ['-i', path]), '-filter_complex', filters,
        '-map', '[outv]', '-map', '[outa]', ...selected.args,
        '-c:a', 'aac', '-b:a', '192k', '-fps_mode', 'cfr', '-avoid_negative_ts', 'make_zero',
        '-movflags', '+faststart', temporary,
      ], createProgressParser(duration, (ratio) => report(ratio * 0.95, 'encoding')));
      try {
        await encode(encoder);
      } catch (error) {
        if (encoder.name === 'libx264') throw error;
        console.warn('[merge] hardware encoding failed, retrying CPU', encoder.name, error);
        encoderCache.set(options.ffmpeg, Promise.resolve(softwareEncoder));
        await cleanup(temporary);
        encoder = softwareEncoder;
        encoderLabel = encoder.label;
        note = [note, '显卡编码不可用，已自动改为 CPU 编码。'].filter(Boolean).join(' ');
        report(lastProgress, 'encoding');
        await encode(encoder);
      }
      report(0.96, 'verifying');
      await verify(true);
    }
    report(0.99, 'verifying');
    // Publish only after verification: failed encoding must not truncate an existing output.
    if (options.noOverwrite) {
      await publishMergeOutput(temporary, output);
    } else await rename(temporary, output);
    report(1, 'complete');
    return output;
  } finally {
    await cleanup(temporary);
    await cleanup(manifest);
  }
}
