import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { access, copyFile, link, lstat, rename, stat, unlink } from 'fs/promises';
import { constants } from 'fs';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'path';
import type { CompressPreset, CompressProgressInfo, CompressResult, CompressSettings } from '../src/types';
import { estimateBitrateMbps, evaluateCompressibility, formatCodecDisplay } from '../src/compressAdvice';

export const COMPRESS_PRESET_QUALITY = {
  quality: 20,
  balanced: 22,
  smaller: 24,
} as const;

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  bit_rate?: string;
  pix_fmt?: string;
  disposition?: { attached_pic?: number };
}

interface ProbePayload {
  streams?: ProbeStream[];
  format?: { duration?: string; bit_rate?: string };
}

interface EncoderCandidate {
  name: string;
  label: string;
  args: string[];
  isHardware: boolean;
}

export interface CompressOptions {
  ffmpeg: string;
  ffprobe: string;
  hevcFfmpegCandidates?: string[];
  settings: CompressSettings;
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  onProgress?: (ratio: number, info: CompressProgressInfo) => void;
}

const MP4_COPYABLE_AUDIO = new Set(['aac', 'mp3', 'ac3', 'eac3', 'alac']);
const diskFullPattern = /no space left on device|disk quota exceeded|(?:not enough space on|the disk is full)/i;
const encoderProbeCache = new Map<string, EncoderCandidate>();

const canceledError = () => new Error('压缩已取消，原视频已保留');

function isDiskFull(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOSPC' || code === 'EDQUOT';
}

function checkCanceled(signal?: AbortSignal) {
  if (signal?.aborted) throw canceledError();
}

/** 把 FFmpeg 原始的显卡编码报错收敛成用户能看懂的一句话（原始信息仍会写入日志和 encoderDetails）。 */
function summarizeEncoderFailure(raw: string): string {
  const text = raw || '';
  if (/driver does not support|nvenc api version|minimum required nvidia driver/i.test(text)) {
    return '显卡驱动版本过低，更新 NVIDIA 驱动后可启用显卡加速';
  }
  if (/no nvenc capable devices|cannot load (nvcuda|libcuda)|no such device|device not found|nvcuda\.dll/i.test(text)) {
    return '未检测到可用的显卡编码设备';
  }
  if (/out of memory|openencodesessionex failed|too many sessions/i.test(text)) {
    return '显卡编码会话或显存不足';
  }
  if (/unknown encoder|encoder .* not found|unrecognized option/i.test(text)) {
    return '当前 FFmpeg 不包含该显卡编码器';
  }
  return '显卡编码器初始化失败';
}

function createProgressParser(duration: number, onProgress: (ratio: number, speed?: string) => void) {
  let pending = '';
  let last = 0;
  let lastTime = -1;
  let lastSpeed: string | undefined;
  return (chunk: string) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? '';
    let advanced = false;
    for (const line of lines) {
      const speedMatch = /^speed=\s*([\d.]+x)$/i.exec(line.trim());
      if (speedMatch) {
        lastSpeed = speedMatch[1];
        continue;
      }
      const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line);
      if (!match || duration <= 0) continue;
      const timestamp = Number(match[1]);
      if (!Number.isFinite(timestamp) || timestamp <= lastTime) continue;
      lastTime = timestamp;
      advanced = true;
      const value = Math.min(0.98, timestamp / 1_000_000 / duration);
      if (Number.isFinite(value) && value > last) {
        last = value;
        onProgress(value, lastSpeed);
      }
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

function run(binary: string, args: string[], { signal, timeoutMs, stage, onProgressData }: RunPolicy): Promise<string> {
  checkCanceled(signal);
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
    const abort = () => stop(canceledError());
    const timer = setTimeout(
      () => stop(new Error(`${stage}${onProgressData ? '长时间没有进度' : '超时'}`)),
      timeoutMs,
    );
    signal?.addEventListener('abort', abort, { once: true });
    const clear = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stopped) return;
      if (onProgressData) {
        if (onProgressData(chunk) && !stopped) timer.refresh();
      } else {
        stdout = (stdout + chunk).slice(-2_000_000);
      }
    });
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.once('error', (error) => {
      clear();
      reject(stopped ?? new Error(`无法启动 ${binary}：${error.message}`));
    });
    child.on('close', (code) => {
      clear();
      if (stopped) {
        reject(stopped);
      } else if (code !== 0) {
        const error = new Error(`${stage}失败：${stderr.trim().slice(-1400) || `FFmpeg 退出（${code}）`}`);
        reject(onProgressData && diskFullPattern.test(stderr) ? Object.assign(error, { code: 'ENOSPC' }) : error);
      } else {
        done(stdout);
      }
    });
  });
}

async function probeVideo(filePath: string, ffprobe: string, signal?: AbortSignal) {
  const raw = await run(
    ffprobe,
    ['-v', 'error', '-protocol_whitelist', 'file', '-show_streams', '-show_format', '-of', 'json', filePath],
    { signal, timeoutMs: 30_000, stage: '读取视频信息' },
  );
  const info = JSON.parse(raw) as ProbePayload;
  const video = info.streams?.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!video || !(video.width && video.width > 0) || !(video.height && video.height > 0)) {
    throw new Error('没有可用的视频轨道');
  }
  const durations = [Number(video.duration), Number(info.format?.duration)].filter((v) => Number.isFinite(v) && v > 0);
  const duration = durations.length ? Math.max(...durations) : 0;
  if (!duration) throw new Error('无法确定视频时长');
  const audio = info.streams?.find((stream) => stream.codec_type === 'audio');
  const streamBitrate = Number(video.bit_rate);
  const formatBitrate = Number(info.format?.bit_rate);
  const bitrateBps = Number.isFinite(streamBitrate) && streamBitrate > 0
    ? streamBitrate
    : Number.isFinite(formatBitrate) && formatBitrate > 0
      ? formatBitrate
      : null;
  return { video, audio, duration, bitrateBps };
}

function testHardwareEncoder(binary: string, encoder: EncoderCandidate, signal?: AbortSignal) {
  return run(
    binary,
    [
      '-hide_banner', '-nostdin', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=30',
      '-frames:v', '4',
      ...encoder.args,
      '-f', 'null', '-',
    ],
    { signal, timeoutMs: 8000, stage: '检测显卡编码' },
  );
}

function buildCpuEncoder(tenBit: boolean, quality: number, preset: CompressPreset): EncoderCandidate {
  const x265Preset = preset === 'smaller' ? 'faster' : 'fast';
  return {
    name: 'libx265',
    label: 'CPU HEVC 编码',
    args: ['-c:v', 'libx265', '-pix_fmt', tenBit ? 'yuv420p10le' : 'yuv420p', '-preset', x265Preset, '-crf', String(quality)],
    isHardware: false,
  };
}

function stripPixFmtArgs(args: string[]): string[] {
  const result: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-pix_fmt') {
      i++;
      continue;
    }
    result.push(args[i]);
  }
  return result;
}

async function selectHevcEncoder(
  binaries: string[],
  tenBit: boolean,
  quality: number,
  preset: CompressPreset,
  preferCpu: boolean,
  signal?: AbortSignal,
): Promise<{ binary: string; encoder: EncoderCandidate; failures: string[] }> {
  const cpuFallback = buildCpuEncoder(tenBit, quality, preset);
  if (preferCpu) {
    return { binary: binaries[0], encoder: cpuFallback, failures: [] };
  }

  const level = String(quality);
  const pixelFormats = tenBit ? ['p010le', 'nv12'] : ['nv12'];
  const failures: string[] = [];
  const qsvPreset = preset === 'quality' ? 'medium' : preset === 'smaller' ? 'veryfast' : 'fast';
  const amfQuality = preset === 'quality' ? 'quality' : preset === 'smaller' ? 'speed' : 'balanced';

  for (const binary of binaries) {
    for (const pixelFormat of pixelFormats) {
      const cacheKey = `${binary}::${pixelFormat}::${level}::${preset}`;
      const cached = encoderProbeCache.get(cacheKey);
      if (cached) {
        return { binary, encoder: cached, failures };
      }

      const nvencCandidates: EncoderCandidate[] = preset === 'quality'
        ? [
            {
              name: 'hevc_nvenc',
              label: 'NVIDIA NVENC · HEVC',
              args: ['-c:v', 'hevc_nvenc', '-pix_fmt', pixelFormat, '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', level, '-b:v', '0', '-spatial-aq', '1'],
              isHardware: true,
            },
            {
              name: 'hevc_nvenc',
              label: 'NVIDIA NVENC · HEVC',
              args: ['-c:v', 'hevc_nvenc', '-pix_fmt', pixelFormat, '-preset', 'p4', '-rc', 'vbr', '-cq', level, '-b:v', '0'],
              isHardware: true,
            },
          ]
        : [
            {
              name: 'hevc_nvenc',
              label: 'NVIDIA NVENC · HEVC',
              args: ['-c:v', 'hevc_nvenc', '-pix_fmt', pixelFormat, '-preset', 'p4', '-rc', 'vbr', '-cq', level, '-b:v', '0'],
              isHardware: true,
            },
            {
              name: 'hevc_nvenc',
              label: 'NVIDIA NVENC · HEVC',
              args: ['-c:v', 'hevc_nvenc', '-pix_fmt', pixelFormat, '-preset', 'fast', '-rc', 'vbr', '-cq', level, '-b:v', '0'],
              isHardware: true,
            },
          ];

      const candidates: EncoderCandidate[] = [
        ...nvencCandidates,
        {
          name: 'hevc_qsv',
          label: 'Intel Quick Sync · HEVC',
          args: ['-c:v', 'hevc_qsv', '-pix_fmt', pixelFormat, '-preset', qsvPreset, '-global_quality', level],
          isHardware: true,
        },
        {
          name: 'hevc_amf',
          label: 'AMD AMF · HEVC',
          args: ['-c:v', 'hevc_amf', '-pix_fmt', pixelFormat, '-quality', amfQuality, '-rc', 'cqp', '-qp_i', level, '-qp_p', level],
          isHardware: true,
        },
      ];

      for (const candidate of candidates) {
        try {
          await testHardwareEncoder(binary, candidate, signal);
          encoderProbeCache.set(cacheKey, candidate);
          return { binary, encoder: candidate, failures };
        } catch (error) {
          checkCanceled(signal);
          const message = error instanceof Error ? error.message : String(error);
          failures.push(`${candidate.name} (${pixelFormat})：${message.slice(0, 160)}`);
        }
      }
    }
  }

  return { binary: binaries[0], encoder: cpuFallback, failures };
}

async function chooseCompressOutputPath(sourcePath: string, outputDirectory?: string): Promise<string> {
  const dir = outputDirectory && outputDirectory.trim() ? resolve(outputDirectory.trim()) : dirname(sourcePath);
  if (!isAbsolute(dir) || !(await stat(dir).catch(() => null))?.isDirectory()) {
    throw new Error('输出目录不存在或当前不可用，请重新选择');
  }
  const ext = extname(sourcePath);
  const stem = basename(sourcePath, ext) || 'video';
  for (let suffix = 0; suffix < 10000; suffix++) {
    const fileName = suffix === 0 ? `${stem}_HEVC.mp4` : `${stem}_HEVC (${suffix}).mp4`;
    const candidate = join(dir, fileName);
    const occupied = await lstat(candidate).then(() => true).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (!occupied) return candidate;
  }
  throw new Error('同名输出文件过多，请更换输出目录');
}

async function publishOutput(temporary: string, output: string): Promise<void> {
  try {
    await link(temporary, output);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!['EISDIR', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EINVAL', 'EXDEV', 'EACCES'].includes(code ?? '')) {
      throw error;
    }
    await copyFile(temporary, output, constants.COPYFILE_EXCL);
  }
}

function computeTargetDimensions(
  width: number,
  height: number,
  maxResolution: CompressSettings['maxResolution'],
): { width: number; height: number } | null {
  if (maxResolution === 'original') return null;
  const maxLongEdge = maxResolution === '1080p' ? 1920 : 1280;
  const maxShortEdge = maxResolution === '1080p' ? 1080 : 720;
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  if (longEdge <= maxLongEdge && shortEdge <= maxShortEdge) return null;
  const scale = Math.min(maxLongEdge / longEdge, maxShortEdge / shortEdge);
  const targetW = Math.max(2, Math.floor((width * scale) / 2) * 2);
  const targetH = Math.max(2, Math.floor((height * scale) / 2) * 2);
  return { width: targetW, height: targetH };
}

type DecodeMode = 'cuda-full' | 'cuda-download' | 'd3d11va' | 'cpu';

export async function compressVideoFile(sourcePath: string, options: CompressOptions): Promise<CompressResult> {
  const { signal, settings } = options;
  const inputPath = resolve(sourcePath);
  checkCanceled(signal);

  const info = await stat(inputPath).catch(() => null);
  if (!info || !info.isFile()) {
    throw new Error('源视频不存在或无法读取');
  }
  await access(inputPath, constants.R_OK).catch(() => {
    throw new Error('源视频不可读，请检查文件权限');
  });
  const originalSize = info.size;

  const report = (ratio: number, payload: Partial<CompressProgressInfo> & { phase: CompressProgressInfo['phase'] }) => {
    options.onProgress?.(ratio, {
      originalSize,
      ...payload,
    });
  };

  report(0, { phase: 'checking' });
  const probed = await probeVideo(inputPath, options.ffprobe, signal);
  const codecName = (probed.video.codec_name ?? '').toLowerCase();
  const originalCodec = formatCodecDisplay(codecName);
  const originalWidth = probed.video.width!;
  const originalHeight = probed.video.height!;
  const targetDims = computeTargetDimensions(originalWidth, originalHeight, settings.maxResolution);

  // 智能判断是否值得压缩（结合编码、分辨率、实测码率与当前压缩档位），能压/不能压均给出明确提示
  const assessment = evaluateCompressibility(
    {
      codec: codecName,
      width: originalWidth,
      height: originalHeight,
      sizeBytes: originalSize,
      durationSec: probed.duration,
      bitrateBps: probed.bitrateBps,
    },
    settings,
  );
  const originalBitrateMbps = assessment.bitrateMbps ?? undefined;

  if (!assessment.shouldCompress) {
    report(1, { phase: 'skipped', note: assessment.reason, advice: assessment.reason });
    return {
      success: true,
      skipped: true,
      skipReason: assessment.reason,
      advice: assessment.reason,
      originalSize,
      outputSize: originalSize,
      originalBitrateMbps,
      originalCodec,
      originalWidth,
      originalHeight,
    };
  }

  const outputPath = await chooseCompressOutputPath(inputPath, settings.outputDirectory);
  const temporary = join(dirname(outputPath), `.medianest-compress-${randomUUID()}.mp4`);
  const cleanupTemp = async () => {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') console.warn('[compress] cleanup failed:', temporary, error.message);
    });
  };

  const quality = COMPRESS_PRESET_QUALITY[settings.preset] ?? 22;
  const tenBit = /(?:10|12|16)(?:le|be)?$/.test(probed.video.pix_fmt ?? '');
  const candidateBinaries = [...new Set([...(options.hevcFfmpegCandidates ?? []), options.ffmpeg])];
  const selected = await selectHevcEncoder(
    candidateBinaries,
    tenBit,
    quality,
    settings.preset,
    settings.encoder === 'cpu',
    signal,
  );

  let activeBinary = selected.binary;
  let activeEncoder = selected.encoder;
  const failures = [...selected.failures];
  let note: string | undefined;
  if (settings.encoder === 'auto' && !activeEncoder.isHardware) {
    if (failures.length) console.warn('[compress] HEVC hardware encoder probing failed:', failures);
    note = failures.length
      ? `未命中 HEVC 显卡编码器，已改用 CPU（${summarizeEncoderFailure(failures[0])}）`
      : '未检测到可用 HEVC 显卡编码器，已自动使用 CPU 编码。';
  }

  const audioCodec = (probed.audio?.codec_name ?? '').toLowerCase();
  const canCopyAudio = Boolean(probed.audio) && settings.audioMode === 'copy' && MP4_COPYABLE_AUDIO.has(audioCodec);
  const audioArgs = !probed.audio
    ? ['-an']
    : canCopyAudio
      ? ['-c:a', 'copy']
      : ['-c:a', 'aac', '-b:a', '192k'];

  // NVENC 优先走全链路显存零拷贝（cuda decode -> scale_cuda -> hevc_nvenc），避免 PCIe 往返拖慢速度
  let decodeMode: DecodeMode = activeEncoder.name.endsWith('_nvenc')
    ? 'cuda-full'
    : process.platform === 'win32' && /_(qsv|amf)$/.test(activeEncoder.name)
      ? 'd3d11va'
      : 'cpu';

  const runEncodeAttempt = async () => {
    const isFullCuda = decodeMode === 'cuda-full' && activeEncoder.name.endsWith('_nvenc');
    const decoderLabel = isFullCuda
      ? 'GPU 显存直通 (CUDA)'
      : decodeMode === 'cuda-download'
        ? 'GPU 解码 (CUDA)'
        : decodeMode === 'd3d11va'
          ? 'GPU 解码 (D3D11VA)'
          : 'CPU 解码';

    report(0.01, {
      phase: 'encoding',
      encoder: activeEncoder.label,
      decoder: decoderLabel,
      outputPath,
      note,
      advice: assessment.reason,
      encoderDetails: [...failures, `${activeBinary}：${activeEncoder.name}`],
    });

    const hwInputArgs = isFullCuda
      ? ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda']
      : decodeMode === 'cuda-download'
        ? ['-hwaccel', 'cuda']
        : decodeMode === 'd3d11va'
          ? ['-hwaccel', 'd3d11va']
          : [];

    const vfArg = targetDims
      ? ['-vf', isFullCuda
          ? `scale_cuda=${targetDims.width}:${targetDims.height}`
          : `scale=${targetDims.width}:${targetDims.height}`]
      : [];

    // 全链路 CUDA 模式下帧已经在显存表面中，无需强制 -pix_fmt 触发软件转换
    const encoderArgs = isFullCuda ? stripPixFmtArgs(activeEncoder.args) : activeEncoder.args;

    const args = [
      '-hide_banner', '-nostdin', '-y', '-v', 'warning',
      '-progress', 'pipe:1', '-nostats',
      ...hwInputArgs,
      '-fflags', '+discardcorrupt', '-err_detect', 'ignore_err',
      '-protocol_whitelist', 'file',
      '-i', inputPath,
      '-map', '0:V:0',
      ...(probed.audio ? ['-map', '0:a:0'] : []),
      '-map_metadata', '0',
      '-map_chapters', '0',
      ...vfArg,
      ...encoderArgs,
      '-tag:v', 'hvc1',
      ...audioArgs,
      '-movflags', '+faststart',
      temporary,
    ];

    await run(activeBinary, args, {
      signal,
      timeoutMs: options.idleTimeoutMs ?? 180_000,
      stage: '视频压缩',
      onProgressData: createProgressParser(probed.duration, (ratio, speed) => {
        report(ratio * 0.95, {
          phase: 'encoding',
          encoder: activeEncoder.label,
          decoder: decoderLabel,
          speed,
          outputPath,
          note,
          advice: assessment.reason,
        });
      }),
    });
  };

  try {
    for (;;) {
      try {
        await runEncodeAttempt();
        break;
      } catch (error) {
        checkCanceled(signal);
        if (isDiskFull(error)) {
          throw new Error('输出目录所在磁盘空间不足，请清理空间或更换目录后重试。原视频已保留。');
        }
        await cleanupTemp();
        const detail = error instanceof Error ? error.message : String(error);
        if (decodeMode === 'cuda-full') {
          decodeMode = 'cuda-download';
          failures.push(`CUDA 显存直通未通过，回退常规 GPU 解码：${detail.slice(0, 160)}`);
          continue;
        }
        if (decodeMode !== 'cpu') {
          decodeMode = 'cpu';
          failures.push(`GPU 解码失败，已切回 CPU 解码：${detail.slice(0, 160)}`);
          continue;
        }
        if (activeEncoder.isHardware) {
          failures.push(`${activeEncoder.name} 编码失败，已回退 CPU：${detail.slice(0, 160)}`);
          activeBinary = options.ffmpeg;
          activeEncoder = buildCpuEncoder(tenBit, quality, settings.preset);
          note = `显卡编码未通过，已回退 CPU（${detail.slice(0, 120)}）`;
          continue;
        }
        throw error;
      }
    }

    report(0.96, { phase: 'verifying', encoder: activeEncoder.label, outputPath, note, advice: assessment.reason });
    const resultInfo = await stat(temporary);
    if (resultInfo.size <= 0) {
      throw new Error('压缩产物为空，已取消保存');
    }
    const verified = await probeVideo(temporary, options.ffprobe, signal);
    const tolerance = Math.max(0.5, Math.min(3, probed.duration * 0.01));
    if (Math.abs(verified.duration - probed.duration) > tolerance) {
      throw new Error('压缩产物时长异常，已自动舍弃并保留原片');
    }

    const outputBitrateMbps = estimateBitrateMbps({
      sizeBytes: resultInfo.size,
      durationSec: verified.duration,
      bitrateBps: verified.bitrateBps,
    }) ?? undefined;
    const outputWidth = verified.video.width ?? targetDims?.width ?? originalWidth;
    const outputHeight = verified.video.height ?? targetDims?.height ?? originalHeight;

    // 防越压越大保护：未明显节省空间（节省不足 5%）则舍弃临时成品
    if (settings.discardIfLarger && !targetDims && resultInfo.size >= originalSize * 0.95) {
      await cleanupTemp();
      const reason = resultInfo.size >= originalSize
        ? '实测压缩后体积未减小，已自动舍弃成品并保留原片'
        : '实测节省空间不足 5%，已自动舍弃成品并保留原片';
      report(1, { phase: 'skipped', encoder: activeEncoder.label, outputSize: resultInfo.size, note: reason, advice: assessment.reason });
      return {
        success: true,
        skipped: true,
        skipReason: reason,
        advice: assessment.reason,
        originalSize,
        outputSize: resultInfo.size,
        originalBitrateMbps,
        outputBitrateMbps,
        originalCodec,
        originalWidth,
        originalHeight,
        encoder: activeEncoder.label,
      };
    }

    report(0.99, { phase: 'publishing', encoder: activeEncoder.label, outputSize: resultInfo.size, outputPath, note, advice: assessment.reason });
    if (dirname(outputPath) === dirname(temporary)) {
      await rename(temporary, outputPath);
    } else {
      await publishOutput(temporary, outputPath);
      await cleanupTemp();
    }

    report(1, { phase: 'complete', encoder: activeEncoder.label, outputSize: resultInfo.size, outputPath, note, advice: assessment.reason });
    return {
      success: true,
      path: outputPath,
      advice: assessment.reason,
      originalSize,
      outputSize: resultInfo.size,
      originalBitrateMbps,
      outputBitrateMbps,
      originalCodec,
      originalWidth,
      originalHeight,
      outputWidth,
      outputHeight,
      encoder: activeEncoder.label,
      note,
    };
  } finally {
    await cleanupTemp();
  }
}
