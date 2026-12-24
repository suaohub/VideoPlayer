import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, readdirSync, statSync } from 'node:fs';
import {
  access, mkdir, readdir, readFile, rename, rm, stat, writeFile,
} from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { dirname, extname, join, parse } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import OpenCC from 'opencc-js/t2cn';
import { isAudioFile } from './media';
import { resolveBinary } from './mediaTools';
import type {
  AudioCaptionData,
  AudioCaptionDevicePreference,
  AudioCaptionFormat,
  AudioCaptionSimplifyResult,
  AudioCaptionSpeedMode,
  AudioCaptionTrackInspection,
  AudioTranscriptionLanguage,
  AudioTranscriptionModel,
  AudioTranscriptionProgress,
} from '../src/types';

const ENGINE_VERSION = '1.8.3';
type EngineVariant = 'cpu' | 'cuda';
const ENGINE_SPECS: Record<EngineVariant, {
  dirName: string;
  url: string;
  sha256: string;
  requiredFiles: string[];
  label: string;
}> = {
  cpu: {
    dirName: `whisper-${ENGINE_VERSION}-win-x64`,
    url: `https://github.com/ggml-org/whisper.cpp/releases/download/v${ENGINE_VERSION}/whisper-bin-x64.zip`,
    sha256: 'd824b1e37599f882b396e73f1ee0bfd5d0529f700314c48311dcbd00b803321d',
    requiredFiles: ['whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu.dll'],
    label: '本地识别引擎',
  },
  cuda: {
    dirName: `whisper-${ENGINE_VERSION}-cublas-12.4.0-win-x64`,
    url: `https://github.com/ggml-org/whisper.cpp/releases/download/v${ENGINE_VERSION}/whisper-cublas-12.4.0-bin-x64.zip`,
    sha256: 'c12a563333d3c3707be70754dc0e87c1cb58aa6333a87055bbcf9b524488dfb0',
    requiredFiles: ['whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu.dll', 'ggml-cuda.dll'],
    label: '本地 GPU 识别引擎（CUDA 12.4，约 439 MB）',
  },
};
const MODEL_REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1';
const MODELS: Record<AudioTranscriptionModel, { filename: string; url: string; sha256: string; size: number; label: string }> = {
  base: {
    filename: 'ggml-base.bin',
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-base.bin`,
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    size: 147_951_465,
    label: '标准模型（约 148 MB）',
  },
  small: {
    filename: 'ggml-small.bin',
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/ggml-small.bin`,
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
    size: 487_601_967,
    label: '高精度模型（约 488 MB）',
  },
};
const DIRECT_AUDIO_EXTENSIONS = new Set(['.flac', '.mp3', '.ogg', '.oga', '.wav']);
const GPU_BACKEND_DLLS = ['ggml-cuda.dll', 'ggml-vulkan.dll', 'ggml-sycl.dll', 'ggml-opencl.dll'];

type CaptionModelRecord = { hash: string; model: AudioTranscriptionModel };
type CaptionProvenance = Partial<Record<AudioCaptionFormat, CaptionModelRecord>>;
type CaptionProvenanceFile = Record<string, CaptionProvenance>;

type ActiveJob = { controller: AbortController; child: ChildProcess | null };
let activeJob: ActiveJob | null = null;
let provenanceWriteQueue: Promise<void> = Promise.resolve();
let sessionGpuAvailable: boolean | null = null;
let traditionalToSimplifiedConverter: ((text: string) => string) | null = null;

function toSimplifiedChinese(text: string): string {
  if (!text) return text;
  if (!traditionalToSimplifiedConverter) {
    const converter: (input: string) => string = OpenCC.Converter({ from: 't', to: 'cn' });
    traditionalToSimplifiedConverter = converter;
    return converter(text);
  }
  return traditionalToSimplifiedConverter(text);
}

function pathsForAudio(userDataPath: string, audioPath: string) {
  const audioStat = stat(audioPath);
  return audioStat.then((details) => {
    const identity = createHash('sha256')
      .update(`${audioPath.toLowerCase()}\0${details.size}\0${details.mtimeMs}`)
      .digest('hex');
    const captionsDirectory = join(userDataPath, 'audio-captions');
    return {
      captionsDirectory,
      identity,
      lrc: join(captionsDirectory, `${identity}.lrc`),
      srt: join(captionsDirectory, `${identity}.srt`),
    };
  });
}

export function attachAudioCaptionFlags<T extends { path: string; size?: number | null; mtime?: number | null }>(
  userDataPath: string,
  items: T[],
): Array<T & { has_captions?: boolean }> {
  const hasAnyAudio = items.some((item) => isAudioFile(item.path));
  if (!hasAnyAudio) return items;

  const captionsDirectory = join(userDataPath, 'audio-captions');
  const cachedFiles = new Set<string>();
  try {
    for (const entry of readdirSync(captionsDirectory)) {
      const lower = entry.toLowerCase();
      if (lower.endsWith('.lrc') || lower.endsWith('.srt')) cachedFiles.add(lower);
    }
  } catch { /* captions directory may not exist yet */ }

  const sidecarByDir = new Map<string, Set<string>>();
  const getSidecarBasenames = (dir: string): Set<string> => {
    const key = dir.toLowerCase();
    const existing = sidecarByDir.get(key);
    if (existing) return existing;
    const basenames = new Set<string>();
    try {
      for (const entry of readdirSync(dir)) {
        const ext = extname(entry).toLowerCase();
        if (ext === '.lrc' || ext === '.srt') {
          basenames.add(entry.slice(0, -ext.length).toLowerCase());
        }
      }
    } catch { /* directory may be offline or inaccessible */ }
    sidecarByDir.set(key, basenames);
    return basenames;
  };

  return items.map((item) => {
    if (!isAudioFile(item.path)) return item;
    const parsed = parse(item.path);
    if (getSidecarBasenames(parsed.dir).has(parsed.name.toLowerCase())) {
      return { ...item, has_captions: true };
    }
    if (cachedFiles.size > 0) {
      try {
        const details = statSync(item.path);
        const identity = createHash('sha256')
          .update(`${item.path.toLowerCase()}\0${details.size}\0${details.mtimeMs}`)
          .digest('hex');
        if (cachedFiles.has(`${identity}.lrc`) || cachedFiles.has(`${identity}.srt`)) {
          return { ...item, has_captions: true };
        }
      } catch { /* file may be missing or offline */ }
    }
    return { ...item, has_captions: false };
  });
}

export async function inspectAudioCaptionStatuses(
  userDataPath: string,
  paths: string[],
): Promise<Record<string, AudioCaptionTrackInspection>> {
  const result: Record<string, AudioCaptionTrackInspection> = {};
  if (!Array.isArray(paths) || paths.length === 0) return result;

  const captionsDirectory = join(userDataPath, 'audio-captions');
  const cachedFiles = new Set<string>();
  try {
    const entries = await readdir(captionsDirectory);
    for (const entry of entries) {
      const lower = entry.toLowerCase();
      if (lower.endsWith('.lrc') || lower.endsWith('.srt')) cachedFiles.add(lower);
    }
  } catch { /* captions directory may not exist yet */ }

  const provenance = await readCaptionProvenance(userDataPath);
  const sidecarByDir = new Map<string, Promise<{ lrc: Set<string>; srt: Set<string> }>>();
  const getSidecars = (dir: string) => {
    const key = dir.toLowerCase();
    const existing = sidecarByDir.get(key);
    if (existing) return existing;
    const pending = (async () => {
      const sets = { lrc: new Set<string>(), srt: new Set<string>() };
      try {
        const entries = await readdir(dir);
        for (const entry of entries) {
          const ext = extname(entry).toLowerCase();
          if (ext === '.lrc') sets.lrc.add(entry.slice(0, -4).toLowerCase());
          else if (ext === '.srt') sets.srt.add(entry.slice(0, -4).toLowerCase());
        }
      } catch { /* directory may be offline or inaccessible */ }
      return sets;
    })();
    sidecarByDir.set(key, pending);
    return pending;
  };

  const validPaths = paths.filter((audioPath) => typeof audioPath === 'string' && isAudioFile(audioPath));
  const CONCURRENCY = 32;
  let cursor = 0;

  const worker = async () => {
    while (cursor < validPaths.length) {
      const audioPath = validPaths[cursor++];
      const parsed = parse(audioPath);
      const baseLower = parsed.name.toLowerCase();
      const dirSidecars = await getSidecars(parsed.dir);
      const sidecarLrcExists = dirSidecars.lrc.has(baseLower);
      const sidecarSrtExists = dirSidecars.srt.has(baseLower);

      let cachedLrcExists = false;
      let cachedSrtExists = false;
      let identity: string | null = null;
      try {
        const details = await stat(audioPath);
        identity = createHash('sha256')
          .update(`${audioPath.toLowerCase()}\0${details.size}\0${details.mtimeMs}`)
          .digest('hex');
        cachedLrcExists = cachedFiles.has(`${identity}.lrc`);
        cachedSrtExists = cachedFiles.has(`${identity}.srt`);
      } catch { /* file may be missing or offline */ }

      const hasCaption = sidecarLrcExists || sidecarSrtExists || cachedLrcExists || cachedSrtExists;
      const lrcLocation: 'sidecar' | 'appdata' | undefined = sidecarLrcExists
        ? 'sidecar'
        : cachedLrcExists
          ? 'appdata'
          : undefined;

      let model: AudioTranscriptionModel | 'manual' | undefined;
      if (hasCaption) {
        const provEntry = identity ? provenance[identity] : undefined;
        const recorded = provEntry?.lrc?.model ?? provEntry?.srt?.model;
        model = recorded === 'base' || recorded === 'small' ? recorded : 'manual';
      }

      result[audioPath] = {
        path: audioPath,
        hasCaption,
        sidecarLrcExists,
        sidecarSrtExists,
        cachedLrcExists,
        cachedSrtExists,
        lrcLocation,
        model,
      };
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, validPaths.length) }, () => worker()));
  return result;
}

export async function simplifyExistingAudioCaptions(
  userDataPath: string,
  audioPaths: string[],
): Promise<AudioCaptionSimplifyResult> {
  if (!Array.isArray(audioPaths) || audioPaths.length === 0) {
    return {
      success: true,
      scanned: 0,
      convertedTracks: 0,
      convertedFiles: 0,
      unchangedTracks: 0,
      failed: 0,
    };
  }

  const seen = new Set<string>();
  const uniquePaths: string[] = [];
  for (const rawPath of audioPaths) {
    if (typeof rawPath !== 'string' || !isAudioFile(rawPath)) continue;
    const key = rawPath.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniquePaths.push(rawPath);
  }

  const provenance = await readCaptionProvenance(userDataPath);
  let convertedTracks = 0;
  let convertedFiles = 0;
  let unchangedTracks = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const audioPath of uniquePaths) {
    const parsed = parse(audioPath);
    const candidates: Array<{ format: AudioCaptionFormat; path: string }> = [
      { format: 'lrc', path: join(parsed.dir, `${parsed.name}.lrc`) },
      { format: 'srt', path: join(parsed.dir, `${parsed.name}.srt`) },
    ];

    let cache: { identity: string; lrc: string; srt: string } | null = null;
    try {
      cache = await pathsForAudio(userDataPath, audioPath);
      candidates.push(
        { format: 'lrc', path: cache.lrc },
        { format: 'srt', path: cache.srt },
      );
    } catch { /* audio file may be offline; still try sidecar files */ }

    const existingProvenance = cache ? provenance[cache.identity] : undefined;
    const provenanceUpdates: Partial<Record<AudioCaptionFormat, CaptionModelRecord>> = {};
    let trackHadCaption = false;
    let trackConverted = false;
    let trackFailed = false;

    for (const candidate of candidates) {
      try {
        const content = await readOptional(candidate.path);
        if (content === null) continue;
        trackHadCaption = true;
        const converted = toSimplifiedChinese(content);
        if (converted === content) continue;
        await writeAtomically(candidate.path, converted);
        convertedFiles += 1;
        trackConverted = true;
        const prevRecord = existingProvenance?.[candidate.format];
        if (prevRecord && prevRecord.hash === captionHash(content)) {
          provenanceUpdates[candidate.format] = {
            hash: captionHash(converted),
            model: prevRecord.model,
          };
        }
      } catch (error) {
        trackFailed = true;
        if (errors.length < 20) {
          errors.push(`${parsed.base} (${candidate.format.toUpperCase()}): ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }

    if (cache && Object.keys(provenanceUpdates).length > 0) {
      try {
        await writeCaptionProvenance(userDataPath, cache.identity, provenanceUpdates);
      } catch { /* provenance update failure should not revert converted files */ }
    }

    if (trackConverted) convertedTracks += 1;
    else if (trackHadCaption && !trackFailed) unchangedTracks += 1;
    if (trackFailed) failed += 1;
  }

  return {
    success: failed === 0,
    scanned: uniquePaths.length,
    convertedTracks,
    convertedFiles,
    unchangedTracks,
    failed,
    errors: errors.length > 0 ? errors : undefined,
  };
}

function ensureAudioPath(audioPath: string) {
  if (typeof audioPath !== 'string' || !isAudioFile(audioPath)) {
    throw new Error('请选择音乐库中的音频文件');
  }
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function readCaptionFile(path: string, location: 'sidecar' | 'appdata') {
  try {
    const [content, details] = await Promise.all([readFile(path, 'utf8'), stat(path)]);
    return { content, location, modifiedAt: details.mtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function latestCaptionFile<T extends { modifiedAt: number }>(cached: T | null, sidecar: T | null): T | null {
  if (!cached) return sidecar;
  if (!sidecar) return cached;
  return cached.modifiedAt > sidecar.modifiedAt ? cached : sidecar;
}

async function writeAtomically(destination: string, content: string) {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, 'utf8');
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

function captionHash(content: string) {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

async function readCaptionProvenance(userDataPath: string): Promise<CaptionProvenanceFile> {
  try {
    const value: unknown = JSON.parse(await readFile(join(userDataPath, 'audio-captions', 'provenance.json'), 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as CaptionProvenanceFile : {};
  } catch {
    return {};
  }
}

async function writeCaptionProvenance(
  userDataPath: string,
  identity: string,
  updates: Partial<Record<AudioCaptionFormat, CaptionModelRecord | null>>,
) {
  const write = provenanceWriteQueue.then(async () => {
    const directory = join(userDataPath, 'audio-captions');
    const manifest = await readCaptionProvenance(userDataPath);
    const entry = { ...manifest[identity] };
    for (const [format, record] of Object.entries(updates) as [AudioCaptionFormat, CaptionModelRecord | null][]) {
      if (record) entry[format] = record;
      else delete entry[format];
    }
    if (Object.keys(entry).length) manifest[identity] = entry;
    else delete manifest[identity];
    await mkdir(directory, { recursive: true });
    await writeAtomically(join(directory, 'provenance.json'), JSON.stringify(manifest));
  });
  provenanceWriteQueue = write.catch(() => {});
  return write;
}

function modelForCaption(
  manifest: CaptionProvenanceFile,
  identity: string,
  format: AudioCaptionFormat,
  content: string | null,
): AudioTranscriptionModel | undefined {
  if (!content) return undefined;
  const record = manifest[identity]?.[format];
  return record?.hash === captionHash(content) && (record.model === 'base' || record.model === 'small')
    ? record.model
    : undefined;
}

export async function getAudioCaptions(userDataPath: string, audioPath: string): Promise<AudioCaptionData> {
  try {
    ensureAudioPath(audioPath);
    await access(audioPath);
    const cache = await pathsForAudio(userDataPath, audioPath);
    const parsed = parse(audioPath);
    const sidecarLrc = join(parsed.dir, `${parsed.name}.lrc`);
    const sidecarSrt = join(parsed.dir, `${parsed.name}.srt`);
    const [cachedLrc, cachedSrt, localLrc, localSrt] = await Promise.all([
      readCaptionFile(cache.lrc, 'appdata'), readCaptionFile(cache.srt, 'appdata'),
      readCaptionFile(sidecarLrc, 'sidecar'), readCaptionFile(sidecarSrt, 'sidecar'),
    ]);
    const lrcFile = latestCaptionFile(cachedLrc, localLrc);
    const srtFile = latestCaptionFile(cachedSrt, localSrt);
    const provenance = await readCaptionProvenance(userDataPath);
    const transcriptionModels: AudioCaptionData['transcriptionModels'] = {};
    const lrcModel = modelForCaption(provenance, cache.identity, 'lrc', lrcFile?.content ?? null);
    const srtModel = modelForCaption(provenance, cache.identity, 'srt', srtFile?.content ?? null);
    if (lrcModel) transcriptionModels.lrc = lrcModel;
    if (srtModel) transcriptionModels.srt = srtModel;
    const hasGenerated = cachedLrc !== null || cachedSrt !== null;
    const hasSidecar = localLrc !== null || localSrt !== null;
    return {
      success: true,
      lrc: lrcFile?.content ?? null,
      srt: srtFile?.content ?? null,
      transcriptionModels,
      source: lrcFile?.location === 'sidecar' || srtFile?.location === 'sidecar' ? 'sidecar' : hasGenerated ? 'generated' : hasSidecar ? 'sidecar' : 'empty',
      sidecarLrcExists: localLrc !== null,
      lrcLocation: lrcFile?.location,
    };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function saveAudioCaption(
  userDataPath: string,
  audioPath: string,
  format: AudioCaptionFormat,
  content: string,
  model?: AudioTranscriptionModel | null,
): Promise<{ success: boolean; location?: 'sidecar' | 'appdata'; warning?: string; error?: string }> {
  try {
    ensureAudioPath(audioPath);
    if (format !== 'lrc' && format !== 'srt') throw new Error('字幕格式无效');
    if (typeof content !== 'string' || content.length > 5_000_000) throw new Error('字幕内容超出可保存范围');
    await access(audioPath);
    const cache = await pathsForAudio(userDataPath, audioPath);
    let location: 'sidecar' | 'appdata' = 'appdata';
    let warning: string | undefined;
    if (format === 'lrc') {
      const parsed = parse(audioPath);
      try {
        await writeAtomically(join(parsed.dir, `${parsed.name}.lrc`), content);
        location = 'sidecar';
      } catch (sidecarError) {
        await mkdir(cache.captionsDirectory, { recursive: true });
        await writeAtomically(cache.lrc, content);
        warning = `音频文件夹不可写，歌词已保存在 MediaNest 数据目录。${sidecarError instanceof Error ? ` ${sidecarError.message}` : ''}`;
      }
    } else {
      await mkdir(cache.captionsDirectory, { recursive: true });
      await writeAtomically(cache[format], content);
    }
    if (model !== undefined) {
      try {
        await writeCaptionProvenance(userDataPath, cache.identity, {
          [format]: model ? { hash: captionHash(content), model } : null,
        });
      } catch (error) {
        warning = [warning, `字幕已保存，但模型来源记录失败：${error instanceof Error ? error.message : String(error)}`].filter(Boolean).join(' ');
      }
    }
    return { success: true, location, warning };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function downloadFile(
  url: string,
  destination: string,
  expectedSha256: string,
  signal: AbortSignal,
  onProgress: (percent: number | null) => void,
  redirects = 0,
): Promise<void> {
  return new Promise((resolveDownload, rejectDownload) => {
    if (signal.aborted) {
      rejectDownload(new Error('已取消下载'));
      return;
    }
    if (redirects > 5) {
      rejectDownload(new Error('下载地址重定向次数过多'));
      return;
    }
    const requestUrl = new URL(url);
    if (requestUrl.protocol !== 'https:') {
      rejectDownload(new Error('识别组件只能通过 HTTPS 下载'));
      return;
    }
    const partialPath = `${destination}.${randomUUID()}.part`;
    let settled = false;
    let output: ReturnType<typeof createWriteStream> | null = null;
    const finishWithError = (error: Error) => {
      if (settled) return;
      settled = true;
      output?.destroy();
      void rm(partialPath, { force: true }).finally(() => rejectDownload(error));
    };
    const request = httpsRequest(requestUrl, { headers: { 'User-Agent': 'MediaNest/1.0' } }, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        downloadFile(new URL(response.headers.location, requestUrl).toString(), destination, expectedSha256, signal, onProgress, redirects + 1)
          .then(resolveDownload, rejectDownload);
        return;
      }
      if (status !== 200) {
        response.resume();
        finishWithError(new Error(`下载失败，服务器返回 HTTP ${status}`));
        return;
      }
      const expectedBytes = Number(response.headers['content-length']) || 0;
      let receivedBytes = 0;
      const hash = createHash('sha256');
      output = createWriteStream(partialPath, { flags: 'wx' });
      response.on('data', (chunk: Buffer) => {
        hash.update(chunk);
        receivedBytes += chunk.length;
        onProgress(expectedBytes > 0 ? Math.min(100, receivedBytes / expectedBytes * 100) : null);
      });
      response.on('error', finishWithError);
      output.on('error', finishWithError);
      output.on('finish', () => {
        if (settled) return;
        const actualHash = hash.digest('hex');
        if (actualHash !== expectedSha256) {
          finishWithError(new Error(`下载文件校验失败（${receivedBytes} 字节，SHA-256 ${actualHash}）`));
          return;
        }
        output?.close(async () => {
          try {
            await rename(partialPath, destination);
            settled = true;
            onProgress(100);
            resolveDownload();
          } catch (error) {
            finishWithError(error instanceof Error ? error : new Error(String(error)));
          }
        });
      });
      response.pipe(output);
    });
    const abort = () => request.destroy(new Error('已取消下载'));
    signal.addEventListener('abort', abort, { once: true });
    request.setTimeout(30_000, () => request.destroy(new Error('下载超时，请检查网络后重试')));
    request.on('error', (error) => finishWithError(error));
    request.on('close', () => signal.removeEventListener('abort', abort));
    request.end();
  });
}

function runCommand(command: string, args: string[], signal: AbortSignal): Promise<{ code: number; stderr: string }> {
  return new Promise((resolveCommand, rejectCommand) => {
    if (signal.aborted) {
      rejectCommand(new Error('任务已取消'));
      return;
    }
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    if (activeJob) activeJob.child = child;
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-20_000);
    });
    const abort = () => child.kill();
    signal.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => {
      signal.removeEventListener('abort', abort);
      rejectCommand(error);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort);
      if (activeJob?.child === child) activeJob.child = null;
      resolveCommand({ code: code ?? -1, stderr });
    });
  });
}

function hasNvidiaGpu(): boolean {
  if (process.platform !== 'win32') return false;
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  return existsSync(join(systemRoot, 'System32', 'nvcuda.dll'));
}

async function isEngineInstalled(installDirectory: string, requiredFiles: string[]): Promise<boolean> {
  try {
    await Promise.all(requiredFiles.map(name => access(join(installDirectory, name))));
    return true;
  } catch {
    return false;
  }
}

async function ensureEngineVariant(
  userDataPath: string,
  variant: EngineVariant,
  signal: AbortSignal,
  onProgress: (progress: AudioTranscriptionProgress) => void,
): Promise<string> {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('本地语音识别当前需要 Windows x64 版本');
  }
  const spec = ENGINE_SPECS[variant];
  const root = join(userDataPath, 'media-tools', 'whisper');
  const installDirectory = join(root, spec.dirName);
  const executable = join(installDirectory, 'whisper-cli.exe');
  if (await isEngineInstalled(installDirectory, spec.requiredFiles)) {
    return executable;
  }

  await mkdir(root, { recursive: true });
  const token = randomUUID();
  const archivePath = join(root, `.whisper-${variant}-${token}.zip`);
  const stagingDirectory = join(root, `.staging-${variant}-${token}`);
  await mkdir(stagingDirectory, { recursive: true });
  try {
    const downloadingMessage = `正在下载${spec.label}`;
    onProgress({ phase: 'engine', percent: 0, message: downloadingMessage });
    await downloadFile(spec.url, archivePath, spec.sha256, signal, percent => {
      onProgress({ phase: 'engine', percent, message: downloadingMessage });
    });
    onProgress({ phase: 'engine', percent: null, message: `正在解压${spec.label}` });
    const extractResult = await runCommand('tar', ['-xf', archivePath, '-C', stagingDirectory], signal);
    if (extractResult.code !== 0) throw new Error(`解压识别引擎失败：${extractResult.stderr.slice(-1200)}`);

    const releaseDirectory = join(stagingDirectory, 'Release');
    const extractedDirectory = existsSync(join(releaseDirectory, 'whisper-cli.exe'))
      ? releaseDirectory
      : stagingDirectory;
    for (const name of spec.requiredFiles) {
      await access(join(extractedDirectory, name));
    }
    await rm(installDirectory, { recursive: true, force: true });
    await rename(extractedDirectory, installDirectory);
    return executable;
  } finally {
    await Promise.all([
      rm(archivePath, { force: true }).catch(() => {}),
      rm(stagingDirectory, { recursive: true, force: true }).catch(() => {}),
    ]);
  }
}

async function ensureEngine(
  userDataPath: string,
  devicePreference: AudioCaptionDevicePreference,
  signal: AbortSignal,
  onProgress: (progress: AudioTranscriptionProgress) => void,
): Promise<string> {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('本地语音识别当前需要 Windows x64 版本');
  }
  const wantCuda = devicePreference === 'auto' && sessionGpuAvailable !== false && hasNvidiaGpu();
  if (wantCuda) {
    try {
      return await ensureEngineVariant(userDataPath, 'cuda', signal, onProgress);
    } catch (error) {
      if (signal.aborted) throw error;
      sessionGpuAvailable = false;
      onProgress({ phase: 'engine', percent: 0, message: 'GPU 引擎准备失败，已自动切换 CPU 引擎' });
      return ensureEngineVariant(userDataPath, 'cpu', signal, onProgress);
    }
  }
  return ensureEngineVariant(userDataPath, 'cpu', signal, onProgress);
}

async function ensureModel(userDataPath: string, model: AudioTranscriptionModel, signal: AbortSignal, onProgress: (progress: AudioTranscriptionProgress) => void) {
  const modelInfo = MODELS[model];
  const modelDirectory = join(userDataPath, 'media-tools', 'whisper', 'models');
  const modelPath = join(modelDirectory, modelInfo.filename);
  try {
    if ((await stat(modelPath)).size === modelInfo.size) return modelPath;
  } catch {
    // Download the model below when it is not installed yet.
  }
  await mkdir(modelDirectory, { recursive: true });
  const message = `正在下载${modelInfo.label}`;
  onProgress({ phase: 'model', percent: 0, message });
  await downloadFile(modelInfo.url, modelPath, modelInfo.sha256, signal, percent => {
    onProgress({ phase: 'model', percent, message });
  });
  return modelPath;
}

async function resolveInputAudio(audioPath: string, workingDirectory: string, signal: AbortSignal, onProgress: (progress: AudioTranscriptionProgress) => void) {
  if (DIRECT_AUDIO_EXTENSIONS.has(extname(audioPath).toLowerCase())) return audioPath;
  const convertedPath = join(workingDirectory, 'input.wav');
  onProgress({ phase: 'conversion', percent: null, message: '正在准备音频格式' });
  const result = await runCommand(resolveBinary('ffmpeg'), [
    '-hide_banner', '-nostdin', '-y', '-v', 'error', '-i', audioPath,
    '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', convertedPath,
  ], signal);
  if (result.code !== 0) {
    throw new Error(`音频格式转换失败${result.stderr ? `：${result.stderr.slice(-1200)}` : ''}`);
  }
  return convertedPath;
}

function beamArgsForSpeedMode(speedMode: AudioCaptionSpeedMode): { beamSize: string; bestOf: string } {
  if (speedMode === 'fast') return { beamSize: '1', bestOf: '1' };
  if (speedMode === 'accurate') return { beamSize: '5', bestOf: '5' };
  return { beamSize: '3', bestOf: '3' };
}

function hasGpuBackendDll(executablePath: string): boolean {
  const installDir = dirname(executablePath);
  return GPU_BACKEND_DLLS.some((dll) => existsSync(join(installDir, dll)));
}

function runWhisperCli(
  executable: string,
  args: string[],
  job: ActiveJob,
  signal: AbortSignal,
  label: string,
  onProgress: (progress: AudioTranscriptionProgress) => void,
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolveResult, rejectResult) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    job.child = child;
    let stderr = '';
    let pendingText = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderr = (stderr + text).slice(-20_000);
      pendingText = (pendingText + text).slice(-2_000);
      const progressMatch = /progress\s*=\s*(\d+)%/i.exec(pendingText);
      if (progressMatch) {
        onProgress({ phase: 'recognition', percent: Number(progressMatch[1]), message: label });
        pendingText = pendingText.slice(progressMatch.index + progressMatch[0].length);
      }
    });
    const abort = () => child.kill();
    signal.addEventListener('abort', abort, { once: true });
    child.on('error', error => {
      signal.removeEventListener('abort', abort);
      rejectResult(error);
    });
    child.on('close', code => {
      signal.removeEventListener('abort', abort);
      job.child = null;
      resolveResult({ code: code ?? -1, stderr });
    });
  });
}

export async function generateAudioCaptions(
  userDataPath: string,
  audioPath: string,
  language: AudioTranscriptionLanguage,
  onProgress: (progress: AudioTranscriptionProgress) => void,
  overwriteSidecar = false,
  model: AudioTranscriptionModel = 'base',
  options?: { speedMode?: AudioCaptionSpeedMode; device?: AudioCaptionDevicePreference },
): Promise<AudioCaptionData> {
  if (activeJob) return { success: false, error: '已有音频识别任务正在运行' };
  if (!['zh', 'auto', 'en'].includes(language)) return { success: false, error: '识别语言选项无效' };
  if (!['base', 'small'].includes(model)) return { success: false, error: '识别精度选项无效' };
  const speedMode: AudioCaptionSpeedMode = options?.speedMode && ['fast', 'balanced', 'accurate'].includes(options.speedMode)
    ? options.speedMode
    : 'balanced';
  const devicePreference: AudioCaptionDevicePreference = options?.device === 'cpu' ? 'cpu' : 'auto';

  const job: ActiveJob = { controller: new AbortController(), child: null };
  activeJob = job;
  const { signal } = job.controller;
  const workingDirectory = join(userDataPath, 'audio-captions', `.working-${randomUUID()}`);
  try {
    ensureAudioPath(audioPath);
    await access(audioPath);
    const audioDetails = parse(audioPath);
    const sidecarLrc = join(audioDetails.dir, `${audioDetails.name}.lrc`);
    const existingSidecarLrc = await readOptional(sidecarLrc);
    if (existingSidecarLrc !== null && !overwriteSidecar) {
      return { success: false, error: '同一文件夹中已存在同名 LRC 歌词文件，请确认覆盖后重新生成。' };
    }
    await mkdir(workingDirectory, { recursive: true });
    onProgress({ phase: 'engine', percent: 0, message: '正在检查本地识别引擎' });
    const executable = await ensureEngine(userDataPath, devicePreference, signal, onProgress);
    const modelPath = await ensureModel(userDataPath, model, signal, onProgress);
    const inputPath = await resolveInputAudio(audioPath, workingDirectory, signal, onProgress);
    signal.throwIfAborted();

    const outputBase = join(workingDirectory, 'captions');
    const { beamSize, bestOf } = beamArgsForSpeedMode(speedMode);
    const threadCount = String(Math.max(2, Math.min(12, Math.floor((Number(process.env.NUMBER_OF_PROCESSORS) || 4) * 0.75))));
    const baseArgs = [
      '-m', modelPath,
      '-f', inputPath,
      '-l', language,
      '-bs', beamSize,
      '-bo', bestOf,
      '-t', threadCount,
      '-osrt', '-olrc', '-of', outputBase, '-pp',
    ];

    const tryGpu = devicePreference === 'auto' && sessionGpuAvailable !== false && hasGpuBackendDll(executable);
    let runtimeDevice: 'gpu' | 'cpu' = tryGpu ? 'gpu' : 'cpu';
    onProgress({
      phase: 'recognition',
      percent: 0,
      message: runtimeDevice === 'gpu' ? '正在本机识别语音（GPU 加速）' : '正在本机识别语音（CPU）',
    });

    let result = await runWhisperCli(
      executable,
      runtimeDevice === 'gpu' ? baseArgs : [...baseArgs, '-ng'],
      job,
      signal,
      runtimeDevice === 'gpu' ? '正在本机识别语音（GPU 加速）' : '正在本机识别语音（CPU）',
      onProgress,
    );

    if (runtimeDevice === 'gpu' && result.code !== 0 && !signal.aborted) {
      sessionGpuAvailable = false;
      runtimeDevice = 'cpu';
      await Promise.all([
        rm(`${outputBase}.lrc`, { force: true }).catch(() => {}),
        rm(`${outputBase}.srt`, { force: true }).catch(() => {}),
      ]);
      onProgress({ phase: 'recognition', percent: 0, message: 'GPU 不可用，已自动切换 CPU 识别' });
      const cpuExecutable = await ensureEngineVariant(userDataPath, 'cpu', signal, onProgress);
      result = await runWhisperCli(
        cpuExecutable,
        [...baseArgs, '-ng'],
        job,
        signal,
        '正在本机识别语音（CPU）',
        onProgress,
      );
    } else if (runtimeDevice === 'gpu' && result.code === 0) {
      sessionGpuAvailable = true;
    }

    if (signal.aborted) return { success: false, error: '识别任务已取消' };
    if (result.code !== 0) {
      throw new Error(`语音识别失败${result.stderr ? `：${result.stderr.slice(-1400)}` : ''}`);
    }

    const [rawLrc, rawSrt] = await Promise.all([
      readFile(`${outputBase}.lrc`, 'utf8'),
      readFile(`${outputBase}.srt`, 'utf8'),
    ]);
    const shouldSimplify = language === 'zh' || language === 'auto';
    const lrc = shouldSimplify ? toSimplifiedChinese(rawLrc) : rawLrc;
    const srt = shouldSimplify ? toSimplifiedChinese(rawSrt) : rawSrt;
    const cache = await pathsForAudio(userDataPath, audioPath);
    await mkdir(cache.captionsDirectory, { recursive: true });
    let lrcLocation: 'sidecar' | 'appdata';
    try {
      await writeAtomically(sidecarLrc, lrc);
      lrcLocation = 'sidecar';
    } catch {
      await writeAtomically(cache.lrc, lrc);
      lrcLocation = 'appdata';
    }
    await writeAtomically(cache.srt, srt);
    let provenanceWarning: string | undefined;
    try {
      await writeCaptionProvenance(userDataPath, cache.identity, {
        lrc: { hash: captionHash(lrc), model },
        srt: { hash: captionHash(srt), model },
      });
    } catch (error) {
      provenanceWarning = `字幕已生成，但模型来源记录失败：${error instanceof Error ? error.message : String(error)}`;
    }
    onProgress({ phase: 'recognition', percent: 100, message: '字幕与歌词已生成' });
    return {
      success: true,
      lrc,
      srt,
      transcriptionModels: { lrc: model, srt: model },
      source: lrcLocation === 'sidecar' ? 'sidecar' : 'generated',
      sidecarLrcExists: lrcLocation === 'sidecar',
      lrcLocation,
      runtimeDevice,
      warning: provenanceWarning,
    };
  } catch (error) {
    if (signal.aborted) return { success: false, error: '识别任务已取消' };
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await rm(workingDirectory, { recursive: true, force: true }).catch(() => {});
    if (activeJob === job) activeJob = null;
  }
}

export function cancelAudioTranscription() {
  if (!activeJob) return false;
  activeJob.controller.abort();
  activeJob.child?.kill();
  return true;
}
