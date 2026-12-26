import { spawn } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import { constants as osConstants, setPriority } from 'os';
import { open, mkdir, rename, stat, unlink, writeFile } from 'fs/promises';
import { extname, join } from 'path';
import { app } from 'electron';
import { isComicArchiveFile, isImageFile, comicImageUrl } from './media';
import { resolveBinary } from './mediaTools';
import { readZipEntryByName } from './zipReader';

const MAX_READING_IMAGE_EDGE = 2400;
const JPEG_START_OF_FRAME = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const PNG_ANIMATION_CHUNK = Buffer.from('acTL');
const pendingRequests = new Map<string, Promise<string | null>>();
const skippedSources = new Set<string>();
const queue: Array<{
  sourcePath: string;
  cachePath: string;
  key: string;
  sourceSize: number;
  sourceMtimeMs: number;
  outputFormat: 'jpg' | 'png';
  resolve: (url: string | null) => void;
}> = [];
let activeJob = false;

function cacheDirectory(): string {
  return join(app.getPath('userData'), 'comic-reading-cache');
}

function runProcess(binary: string, args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };
    const timer = setTimeout(() => {
      child.kill();
      stderr += `\n处理超时（${timeoutMs}ms）`;
      finish(null);
    }, timeoutMs);
    if (child.pid != null) {
      try { setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort */ }
    }
    child.stdout?.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-2000); });
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8000); });
    child.on('error', error => { stderr += error.message; finish(null); });
    child.on('close', code => finish(code));
  });
}

function jpegDimensions(header: Buffer): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 4 < header.length) {
    while (offset < header.length && header[offset] !== 0xff) offset++;
    while (offset < header.length && header[offset] === 0xff) offset++;
    const marker = header[offset++];
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 1 >= header.length) return null;
    const segmentLength = header.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > header.length) return null;
    if (JPEG_START_OF_FRAME.has(marker) && offset + 7 < header.length) {
      return { height: header.readUInt16BE(offset + 3), width: header.readUInt16BE(offset + 5) };
    }
    offset += segmentLength;
  }
  return null;
}

function webpDimensions(header: Buffer): { width: number; height: number; animated?: boolean } | null {
  if (header.toString('ascii', 12, 16) === 'VP8X' && header.length >= 30) {
    const width = 1 + header[24] + (header[25] << 8) + (header[26] << 16);
    const height = 1 + header[27] + (header[28] << 8) + (header[29] << 16);
    return { width, height, animated: (header[20] & 0x02) !== 0 };
  }
  if (header.toString('ascii', 12, 16) === 'VP8L' && header.length >= 25 && header[20] === 0x2f) {
    const width = 1 + header[21] + ((header[22] & 0x3f) << 8);
    const height = 1 + ((header[22] >> 6) & 0x03) + (header[23] << 2) + ((header[24] & 0x0f) << 10);
    return { width, height };
  }
  if (header.toString('ascii', 12, 16) === 'VP8 ' && header.length >= 30
      && header[23] === 0x9d && header[24] === 0x01 && header[25] === 0x2a) {
    return { width: header.readUInt16LE(26) & 0x3fff, height: header.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

async function imageDimensions(filePath: string): Promise<{ width: number; height: number; animated?: boolean } | null> {
  const headerFile = await open(filePath, 'r').catch(() => null);
  if (!headerFile) return null;
  const extension = extname(filePath).toLowerCase();
  let headerLength = extension === '.jpeg' || extension === '.jpg' ? 16 * 1024
    : extension === '.png' ? 4096 : 64;
  let header = Buffer.alloc(headerLength);
  let bytesRead = 0;
  try {
    ({ bytesRead } = await headerFile.read(header, 0, header.length, 0));
    header = header.subarray(0, bytesRead);
    let dimensions = extension === '.jpg' || extension === '.jpeg' ? jpegDimensions(header) : null;
    while (!dimensions && (extension === '.jpg' || extension === '.jpeg')
        && bytesRead === headerLength && headerLength < 1024 * 1024) {
      headerLength = Math.min(headerLength * 4, 1024 * 1024);
      header = Buffer.alloc(headerLength);
      ({ bytesRead } = await headerFile.read(header, 0, header.length, 0));
      header = header.subarray(0, bytesRead);
      dimensions = jpegDimensions(header);
    }
    if (dimensions) return dimensions;
  } finally {
    await headerFile.close();
  }

  if (extension === '.png' && header.length >= 24 && header.toString('ascii', 12, 16) === 'IHDR') {
    if (header.includes(PNG_ANIMATION_CHUNK)) return { width: header.readUInt32BE(16), height: header.readUInt32BE(20), animated: true };
    return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
  }
  if (extension === '.bmp' && header.length >= 26 && header.toString('ascii', 0, 2) === 'BM') {
    return { width: Math.abs(header.readInt32LE(18)), height: Math.abs(header.readInt32LE(22)) };
  }
  if (extension === '.webp' && header.length >= 30 && header.toString('ascii', 0, 4) === 'RIFF') {
    return webpDimensions(header);
  }
  if (!['.avif'].includes(extension)) return null;

  const result = await runProcess(resolveBinary('ffprobe'), [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
    '-of', 'csv=s=x:p=0', filePath,
  ], 12000);
  const match = /(?:^|\n)(\d+)x(\d+)(?:\r?\n|$)/.exec(result.stdout);
  if (result.code !== 0 || !match) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

async function createCache(job: (typeof queue)[number]): Promise<string | null> {
  await mkdir(cacheDirectory(), { recursive: true });
  const dimensions = await imageDimensions(job.sourcePath);
  if (!dimensions || dimensions.animated || Math.max(dimensions.width, dimensions.height) <= MAX_READING_IMAGE_EDGE) {
    skippedSources.add(job.key);
    return null;
  }

  const currentSource = await stat(job.sourcePath).catch(() => null);
  if (!currentSource || currentSource.size !== job.sourceSize || currentSource.mtimeMs !== job.sourceMtimeMs) return null;

  const temporaryPath = `${job.cachePath}.${randomUUID()}.tmp.${job.outputFormat}`;
  const filter = `scale=w='min(${MAX_READING_IMAGE_EDGE},iw)':h='min(${MAX_READING_IMAGE_EDGE},ih)':force_original_aspect_ratio=decrease`;
  const formatOptions = job.outputFormat === 'jpg' ? ['-q:v', '2'] : ['-compression_level', '9'];

  try {
    const result = await runProcess(resolveBinary('ffmpeg'), [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', job.sourcePath,
      '-map', '0:v:0', '-frames:v', '1', '-an', '-sn', '-dn', '-vf', filter,
      ...formatOptions, temporaryPath,
    ], 30000);
    if (result.code !== 0) {
      skippedSources.add(job.key);
      return null;
    }

    const [output, latestSource] = await Promise.all([
      stat(temporaryPath).catch(() => null),
      stat(job.sourcePath).catch(() => null),
    ]);
    if (!output?.isFile() || output.size === 0
        || !latestSource || latestSource.size !== job.sourceSize || latestSource.mtimeMs !== job.sourceMtimeMs) {
      skippedSources.add(job.key);
      return null;
    }

    if (output.size >= job.sourceSize) {
      skippedSources.add(job.key);
      return null;
    }

    await rename(temporaryPath, job.cachePath);
    return comicImageUrl(job.cachePath);
  } catch (error) {
    console.warn('[comic] reading cache failed:', job.sourcePath, error);
    skippedSources.add(job.key);
    return null;
  } finally {
    await unlink(temporaryPath).catch(() => {});
  }
}

function runNextJob(): void {
  if (activeJob) return;
  const job = queue.shift();
  if (!job) return;
  activeJob = true;
  void createCache(job).then(job.resolve, () => job.resolve(null)).finally(() => {
    pendingRequests.delete(job.key);
    activeJob = false;
    runNextJob();
  });
}

export async function getComicReadingCache(sourcePath: string): Promise<string | null> {
  if (typeof sourcePath !== 'string' || !isImageFile(sourcePath) || extname(sourcePath).toLowerCase() === '.gif') return null;
  const source = await stat(sourcePath).catch(() => null);
  if (!source?.isFile()) return null;

  const key = createHash('sha256')
    .update(sourcePath).update('\0').update(String(source.size)).update('\0').update(String(source.mtimeMs))
    .update('\0').update(String(MAX_READING_IMAGE_EDGE)).digest('hex');
  if (skippedSources.has(key)) return null;

  const outputFormat = ['.jpg', '.jpeg'].includes(extname(sourcePath).toLowerCase()) ? 'jpg' : 'png';
  const cachePath = join(cacheDirectory(), `${key}.${outputFormat}`);
  const cached = await stat(cachePath).catch(() => null);
  if (cached?.isFile() && cached.size > 0) return comicImageUrl(cachePath);

  const existing = pendingRequests.get(key);
  if (existing) return existing;

  const result = new Promise<string | null>(resolve => {
    queue.push({
      sourcePath, cachePath, key, sourceSize: source.size, sourceMtimeMs: source.mtimeMs, outputFormat, resolve,
    });
  });
  pendingRequests.set(key, result);
  runNextJob();
  return result;
}

export async function getComicArchiveReadingCache(archivePath: string, entryName: string): Promise<string | null> {
  if (!isComicArchiveFile(archivePath) || !isImageFile(entryName) || extname(entryName).toLowerCase() === '.gif') return null;
  const archiveInfo = await stat(archivePath).catch(() => null);
  if (!archiveInfo?.isFile()) return null;

  const key = createHash('sha256')
    .update('archive').update('\0').update(archivePath).update('\0').update(entryName)
    .update('\0').update(String(archiveInfo.size)).update('\0').update(String(archiveInfo.mtimeMs))
    .update('\0').update(String(MAX_READING_IMAGE_EDGE)).digest('hex');
  if (skippedSources.has(key)) return null;

  const entryExt = extname(entryName).toLowerCase();
  const outputFormat = ['.jpg', '.jpeg'].includes(entryExt) ? 'jpg' : 'png';
  const cachePath = join(cacheDirectory(), `${key}.${outputFormat}`);
  const cached = await stat(cachePath).catch(() => null);
  if (cached?.isFile() && cached.size > 0) return comicImageUrl(cachePath);

  const existing = pendingRequests.get(key);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    await mkdir(cacheDirectory(), { recursive: true });
    const raw = await readZipEntryByName(archivePath, entryName, 64 * 1024 * 1024).catch(() => null);
    if (!raw || raw.length === 0) {
      skippedSources.add(key);
      return null;
    }
    const tempSource = join(cacheDirectory(), `${key}.${randomUUID()}.src${entryExt}`);
    const temporaryPath = `${cachePath}.${randomUUID()}.tmp.${outputFormat}`;
    try {
      await writeFile(tempSource, raw);
      const dimensions = await imageDimensions(tempSource);
      if (!dimensions || dimensions.animated || Math.max(dimensions.width, dimensions.height) <= MAX_READING_IMAGE_EDGE) {
        skippedSources.add(key);
        return null;
      }
      const filter = `scale=w='min(${MAX_READING_IMAGE_EDGE},iw)':h='min(${MAX_READING_IMAGE_EDGE},ih)':force_original_aspect_ratio=decrease`;
      const formatOptions = outputFormat === 'jpg' ? ['-q:v', '2'] : ['-compression_level', '9'];
      const result = await runProcess(resolveBinary('ffmpeg'), [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', tempSource,
        '-map', '0:v:0', '-frames:v', '1', '-an', '-sn', '-dn', '-vf', filter,
        ...formatOptions, temporaryPath,
      ], 30000);
      if (result.code !== 0) {
        skippedSources.add(key);
        return null;
      }
      const output = await stat(temporaryPath).catch(() => null);
      if (!output?.isFile() || output.size === 0 || output.size >= raw.length) {
        skippedSources.add(key);
        return null;
      }
      await rename(temporaryPath, cachePath);
      return comicImageUrl(cachePath);
    } catch {
      skippedSources.add(key);
      return null;
    } finally {
      await unlink(tempSource).catch(() => {});
      await unlink(temporaryPath).catch(() => {});
    }
  })().finally(() => {
    pendingRequests.delete(key);
  });

  pendingRequests.set(key, task);
  return task;
}
