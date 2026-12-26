import { open, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { inflateRaw as inflateRawCallback } from 'node:zlib';

const inflateRaw = promisify(inflateRawCallback);

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CD_HEADER_SIG = 0x02014b50;
const LOCAL_HEADER_SIG = 0x04034b50;

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
}

interface CachedIndex {
  key: string;
  entries: ZipEntry[];
}

const MAX_CACHED_ARCHIVES = 24;
const indexCache = new Map<string, CachedIndex>();

function decodeEntryName(raw: Buffer, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder('utf-8').decode(raw);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(raw);
    } catch {
      return raw.toString('latin1');
    }
  }
}

export function normalizeZipEntryPath(rawName: string): string | null {
  const replaced = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!replaced) return null;
  const parts = replaced.split('/');
  const clean: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') return null;
    clean.push(part);
  }
  return clean.length > 0 ? clean.join('/') : null;
}

function readBigUInt64AsNumber(buf: Buffer, offset: number): number {
  const value = buf.readBigUInt64LE(offset);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('ZIP64 offset exceeds safe integer range');
  }
  return Number(value);
}

function parseZip64Extra(
  extra: Buffer,
  needUncompressed: boolean,
  needCompressed: boolean,
  needOffset: boolean,
): { uncompressedSize?: number; compressedSize?: number; localHeaderOffset?: number } {
  let pos = 0;
  while (pos + 4 <= extra.length) {
    const headerId = extra.readUInt16LE(pos);
    const dataSize = extra.readUInt16LE(pos + 2);
    pos += 4;
    if (pos + dataSize > extra.length) break;
    if (headerId === 0x0001) {
      let cur = pos;
      const out: { uncompressedSize?: number; compressedSize?: number; localHeaderOffset?: number } = {};
      if (needUncompressed && cur + 8 <= pos + dataSize) {
        out.uncompressedSize = readBigUInt64AsNumber(extra, cur);
        cur += 8;
      }
      if (needCompressed && cur + 8 <= pos + dataSize) {
        out.compressedSize = readBigUInt64AsNumber(extra, cur);
        cur += 8;
      }
      if (needOffset && cur + 8 <= pos + dataSize) {
        out.localHeaderOffset = readBigUInt64AsNumber(extra, cur);
      }
      return out;
    }
    pos += dataSize;
  }
  return {};
}

export async function listZipEntries(archivePath: string): Promise<ZipEntry[]> {
  const absPath = resolve(archivePath);
  const info = await stat(absPath);
  if (!info.isFile() || info.size < 22) {
    throw new Error('无效的压缩包文件');
  }
  const cacheKey = `${info.size}:${info.mtimeMs}`;
  const cached = indexCache.get(absPath);
  if (cached && cached.key === cacheKey) {
    indexCache.delete(absPath);
    indexCache.set(absPath, cached);
    return cached.entries;
  }

  const handle = await open(absPath, 'r');
  try {
    const tailLen = Math.min(info.size, 65557);
    const tailStart = info.size - tailLen;
    const tail = Buffer.alloc(tailLen);
    await handle.read(tail, 0, tailLen, tailStart);

    let eocdPos = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG) {
        const commentLen = tail.readUInt16LE(i + 20);
        if (i + 22 + commentLen <= tailLen) {
          eocdPos = i;
          break;
        }
      }
    }
    if (eocdPos < 0) {
      throw new Error('无法定位 ZIP 中央目录结束标记');
    }

    let entryCount = tail.readUInt16LE(eocdPos + 10);
    let cdSize = tail.readUInt32LE(eocdPos + 12);
    let cdOffset = tail.readUInt32LE(eocdPos + 16);

    // 处理 ZIP64 扩展中央目录定位
    if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const locatorPos = eocdPos - 20;
      if (locatorPos >= 0 && tail.readUInt32LE(locatorPos) === ZIP64_LOCATOR_SIG) {
        const zip64EocdOffset = readBigUInt64AsNumber(tail, locatorPos + 8);
        const zip64Buf = Buffer.alloc(56);
        await handle.read(zip64Buf, 0, 56, zip64EocdOffset);
        if (zip64Buf.readUInt32LE(0) === ZIP64_EOCD_SIG) {
          entryCount = readBigUInt64AsNumber(zip64Buf, 32);
          cdSize = readBigUInt64AsNumber(zip64Buf, 40);
          cdOffset = readBigUInt64AsNumber(zip64Buf, 48);
        }
      }
    }

    if (cdOffset + cdSize > info.size || cdSize > 64 * 1024 * 1024) {
      throw new Error('ZIP 中央目录范围异常');
    }

    const cdBuf = Buffer.alloc(cdSize);
    await handle.read(cdBuf, 0, cdSize, cdOffset);

    const entries: ZipEntry[] = [];
    let pos = 0;
    while (pos + 46 <= cdBuf.length && entries.length < entryCount + 64) {
      if (cdBuf.readUInt32LE(pos) !== CD_HEADER_SIG) break;
      const flags = cdBuf.readUInt16LE(pos + 8);
      const method = cdBuf.readUInt16LE(pos + 10);
      let compressedSize = cdBuf.readUInt32LE(pos + 20);
      let uncompressedSize = cdBuf.readUInt32LE(pos + 24);
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      let localHeaderOffset = cdBuf.readUInt32LE(pos + 42);

      const headerEnd = pos + 46 + nameLen + extraLen + commentLen;
      if (headerEnd > cdBuf.length) break;

      const rawName = cdBuf.subarray(pos + 46, pos + 46 + nameLen);
      const decodedName = decodeEntryName(rawName, (flags & 0x0800) !== 0);
      const isDirectory = decodedName.endsWith('/') || decodedName.endsWith('\\');

      if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
        const extra = cdBuf.subarray(pos + 46 + nameLen, pos + 46 + nameLen + extraLen);
        const z64 = parseZip64Extra(
          extra,
          uncompressedSize === 0xffffffff,
          compressedSize === 0xffffffff,
          localHeaderOffset === 0xffffffff,
        );
        if (z64.uncompressedSize != null) uncompressedSize = z64.uncompressedSize;
        if (z64.compressedSize != null) compressedSize = z64.compressedSize;
        if (z64.localHeaderOffset != null) localHeaderOffset = z64.localHeaderOffset;
      }

      const cleanName = normalizeZipEntryPath(decodedName);
      if (cleanName && !cleanName.startsWith('__MACOSX/')) {
        entries.push({
          name: cleanName,
          method,
          compressedSize,
          uncompressedSize,
          localHeaderOffset,
          isDirectory,
        });
      }
      pos = headerEnd;
    }

    if (indexCache.size >= MAX_CACHED_ARCHIVES) {
      const oldest = indexCache.keys().next().value;
      if (oldest) indexCache.delete(oldest);
    }
    indexCache.set(absPath, { key: cacheKey, entries });
    return entries;
  } finally {
    await handle.close();
  }
}

export async function readZipEntry(
  archivePath: string,
  entry: ZipEntry,
  maxUncompressedBytes = 32 * 1024 * 1024,
): Promise<Buffer> {
  if (entry.isDirectory) return Buffer.alloc(0);
  if (entry.uncompressedSize > maxUncompressedBytes) {
    throw new Error(`压缩包条目过大（>${Math.round(maxUncompressedBytes / 1024 / 1024)}MB）`);
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Error(`暂不支持的 ZIP 压缩算法（method=${entry.method}）`);
  }

  const handle = await open(resolve(archivePath), 'r');
  try {
    const localHeader = Buffer.alloc(30);
    await handle.read(localHeader, 0, 30, entry.localHeaderOffset);
    if (localHeader.readUInt32LE(0) !== LOCAL_HEADER_SIG) {
      throw new Error('ZIP 本地文件头校验失败');
    }
    const nameLen = localHeader.readUInt16LE(26);
    const extraLen = localHeader.readUInt16LE(28);
    const dataOffset = entry.localHeaderOffset + 30 + nameLen + extraLen;

    const compressed = Buffer.alloc(entry.compressedSize);
    if (entry.compressedSize > 0) {
      const { bytesRead } = await handle.read(compressed, 0, entry.compressedSize, dataOffset);
      if (bytesRead < entry.compressedSize) {
        throw new Error('ZIP 条目数据不完整');
      }
    }

    if (entry.method === 0) return compressed;
    const inflated = await inflateRaw(compressed, { maxOutputLength: maxUncompressedBytes });
    return Buffer.isBuffer(inflated) ? inflated : Buffer.from(inflated);
  } finally {
    await handle.close();
  }
}

export async function readZipEntryByName(
  archivePath: string,
  entryName: string,
  maxUncompressedBytes = 32 * 1024 * 1024,
): Promise<Buffer | null> {
  const normalized = normalizeZipEntryPath(entryName);
  if (!normalized) return null;
  const entries = await listZipEntries(archivePath);
  const exact = entries.find((item) => !item.isDirectory && item.name === normalized);
  const target = exact ?? entries.find((item) => !item.isDirectory && item.name.toLowerCase() === normalized.toLowerCase());
  if (!target) return null;
  return readZipEntry(archivePath, target, maxUncompressedBytes);
}
