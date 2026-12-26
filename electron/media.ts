import * as path from 'path';
import { VIDEO_EXTS } from '../src/media';
export { VIDEO_EXTS };

// 浏览器 <video> 能直接解码的容器（保守取值），用于「刷视频」应用内播放
export const PLAYABLE_VIDEO_EXTS = new Set([
  '.mp4', '.m4v', '.webm', '.mov', '.ogv',
]);

// 视频扩展名 → <video> 用的 MIME 类型
export const VIDEO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.webm': 'video/webm',
  '.mov': 'video/quicktime', '.ogv': 'video/ogg',
};

export function isPlayableInBrowser(filePath: string): boolean {
  return PLAYABLE_VIDEO_EXTS.has(path.extname(filePath).toLowerCase());
}

export const AUDIO_EXTS = new Set([
  '.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wma',
]);

export const TEXT_EXTS = new Set([
  '.txt', '.epub',
]);

// 漫画页图片支持的扩展名
export const IMAGE_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif',
]);

// 一部漫画在库里用一条 videos 记录表示：文件夹漫画 ext 为 .comic，压缩包漫画为 .cbz / .zip
export const COMIC_EXT = '.comic';
export const COMIC_ARCHIVE_EXTS = new Set(['.cbz', '.zip']);

export function isVideoFile(filePath: string): boolean {
  return VIDEO_EXTS.has(path.extname(filePath).toLowerCase());
}

export function isAudioFile(filePath: string): boolean {
  return AUDIO_EXTS.has(path.extname(filePath).toLowerCase());
}

export function isTextFile(filePath: string): boolean {
  return TEXT_EXTS.has(path.extname(filePath).toLowerCase());
}

export function isImageFile(filePath: string): boolean {
  return IMAGE_EXTS.has(path.extname(filePath).toLowerCase());
}

export function isComicArchiveFile(filePath: string): boolean {
  return COMIC_ARCHIVE_EXTS.has(path.extname(filePath).toLowerCase());
}

export function isEpubFile(filePath: string): boolean {
  return path.extname(filePath).toLowerCase() === '.epub';
}

// 一条库记录是否为漫画（文件夹 .comic 或压缩包 .cbz/.zip）
export function isComicExt(ext: string | null | undefined): boolean {
  const normalized = (ext ?? '').toLowerCase();
  return normalized === COMIC_EXT || COMIC_ARCHIVE_EXTS.has(normalized);
}

export function isSupportedMediaFile(filePath: string): boolean {
  if (path.basename(filePath).startsWith('.medianest-merge-')) return false;
  return isVideoFile(filePath)
    || isAudioFile(filePath)
    || isTextFile(filePath)
    || path.extname(filePath).toLowerCase() === '.cbz';
}

export type MediaType = 'all' | 'video' | 'audio' | 'text' | 'comic';

// 某个分类对应的扩展名列表（'all' 返回空数组表示不过滤）
export function extsForType(type: MediaType): string[] {
  if (type === 'video') return [...VIDEO_EXTS];
  if (type === 'audio') return [...AUDIO_EXTS];
  if (type === 'text') return [...TEXT_EXTS];
  if (type === 'comic') return [COMIC_EXT, ...COMIC_ARCHIVE_EXTS];
  return [];
}

// 把本地图片绝对路径编码为可在渲染进程 <img> 里加载的 comic:// URL
export function comicImageUrl(filePath: string): string {
  return `comic:///${encodeURIComponent(filePath.replace(/\\/g, '/'))}`;
}

// 把 CBZ/ZIP 漫画压缩包内的图片条目编码为 comic:// URL
export function comicArchiveImageUrl(archivePath: string, entryName: string): string {
  const normalizedArchive = archivePath.replace(/\\/g, '/');
  const normalizedEntry = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
  return `comic:///archive?file=${encodeURIComponent(normalizedArchive)}&entry=${encodeURIComponent(normalizedEntry)}`;
}

// 从 comic:///archive?... 解析压缩包路径与内部图片条目（校验扩展名并阻止目录穿越）
export function comicArchiveEntryFromUrl(url: string): { archivePath: string; entryName: string } | null {
  if (!url.startsWith('comic:///archive?')) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const rawFile = parsed.searchParams.get('file');
  const rawEntry = parsed.searchParams.get('entry');
  if (!rawFile || !rawEntry) return null;
  const archivePath = rawFile.replace(/\//g, path.sep);
  if (!isComicArchiveFile(archivePath) && !isEpubFile(archivePath)) return null;
  const cleanParts = rawEntry.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
  if (cleanParts.length === 0 || cleanParts.some((part) => part === '..' || part === '.')) return null;
  const entryName = cleanParts.join('/');
  if (!IMAGE_EXTS.has(path.extname(entryName).toLowerCase())) return null;
  return { archivePath, entryName };
}

// 从 comic:// URL 还原本地文件路径（仅允许图片扩展名，防止越权读取任意文件）
export function comicFilePathFromUrl(url: string): string | null {
  if (!url.startsWith('comic:///') || url.startsWith('comic:///archive?')) return null;
  const encoded = url.slice('comic:///'.length).split(/[?#]/, 1)[0];
  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  const normalized = decoded.replace(/\//g, path.sep);
  if (!IMAGE_EXTS.has(path.extname(normalized).toLowerCase())) return null;
  return normalized;
}
