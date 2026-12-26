import { basename, extname, posix, resolve } from 'node:path';
import type { ComicBook } from '../src/comics';
import { compareComicNames } from './comics';
import { comicArchiveImageUrl, isImageFile } from './media';
import { listZipEntries } from './zipReader';

const NON_COMIC_EXE_RE = /\.(?:exe|dll|msi|bat|cmd|ps1|sh|jar|class|py|js|ts|tsx|jsx|c|cpp|h|go|rs|so|dylib|apk|ipa|iso|dmg)$/i;

interface ArchiveImageGroup {
  dirKey: string;
  entries: string[];
}

function groupArchiveImages(imageNames: string[]): ArchiveImageGroup[] {
  const byDir = new Map<string, string[]>();
  for (const name of imageNames) {
    const dir = posix.dirname(name);
    const key = dir === '.' ? '' : dir;
    const list = byDir.get(key) ?? [];
    list.push(name);
    byDir.set(key, list);
  }

  // 若所有图片都位于同一个顶层目录内且存在子章节目录，去掉冗余顶层目录前缀便于展示章节名
  const dirKeys = [...byDir.keys()].sort(compareComicNames);
  return dirKeys.map((dirKey) => ({
    dirKey,
    entries: (byDir.get(dirKey) ?? []).sort(compareComicNames),
  }));
}

function commonTopFolder(dirKeys: string[]): string {
  const nonEmpty = dirKeys.filter(Boolean);
  if (nonEmpty.length === 0) return '';
  const firstParts = nonEmpty[0].split('/');
  if (firstParts.length < 2) return '';
  const prefix = firstParts[0];
  return nonEmpty.every((key) => key === prefix || key.startsWith(`${prefix}/`)) ? prefix : '';
}

/**
 * 仅读取 ZIP 中央目录判断归档是否为可阅读漫画压缩包，并返回封面条目与总页数。
 * - `.cbz`：只要包含至少 1 张图片即可识别。
 * - `.zip`：需包含图片、无可执行/源码文件，且图片数不少于非图片文件，避免普通软件压缩包误入漫画库。
 */
export async function inspectComicArchive(
  archivePath: string,
): Promise<{ firstEntry: string; pageCount: number } | null> {
  try {
    const entries = await listZipEntries(archivePath);
    const files = entries.filter((item) => !item.isDirectory);
    if (files.length === 0) return null;

    const ext = extname(archivePath).toLowerCase();
    const images: string[] = [];
    let nonImageFiles = 0;

    for (const file of files) {
      const base = posix.basename(file.name);
      if (base.startsWith('.') || /^thumbs\.db$/i.test(base) || /^desktop\.ini$/i.test(base)) continue;
      if (isImageFile(file.name)) {
        images.push(file.name);
      } else {
        if (ext === '.zip' && NON_COMIC_EXE_RE.test(file.name)) return null;
        nonImageFiles += 1;
      }
    }

    if (images.length === 0) return null;
    if (ext === '.zip' && nonImageFiles > images.length) return null;

    const groups = groupArchiveImages(images);
    const readable = groups.length > 1 ? groups.filter((g) => g.dirKey !== '') : groups;
    const ordered = readable.length > 0 ? readable : groups;
    const firstEntry = ordered[0]?.entries[0];
    if (!firstEntry) return null;
    return {
      firstEntry,
      pageCount: ordered.reduce((sum, g) => sum + g.entries.length, 0),
    };
  } catch {
    return null;
  }
}

/**
 * 解析 `.cbz` / `.zip` 漫画压缩包为标准 ComicBook 结构（按内部目录自然排序分组章节）。
 */
export async function listComicArchiveBook(archivePath: string): Promise<ComicBook> {
  const absPath = resolve(archivePath);
  const entries = await listZipEntries(absPath);
  const imageNames = entries
    .filter((item) => !item.isDirectory && isImageFile(item.name))
    .map((item) => item.name);

  const groups = groupArchiveImages(imageNames);
  const readable = groups.length > 1 ? groups.filter((g) => g.dirKey !== '') : groups;
  const effective = readable.length > 0 ? readable : groups;
  const topPrefix = commonTopFolder(effective.map((g) => g.dirKey));

  const chapters: ComicBook['chapters'] = effective.map((group) => {
    let displayName = group.dirKey || '正文';
    if (topPrefix && displayName.startsWith(`${topPrefix}/`)) {
      displayName = displayName.slice(topPrefix.length + 1) || '正文';
    }
    return {
      path: `${absPath}#${group.dirKey || 'root'}`,
      name: displayName,
      pages: group.entries.map((entry) => comicArchiveImageUrl(absPath, entry)),
    };
  });

  return {
    path: absPath,
    name: basename(absPath, extname(absPath)),
    chapters,
  };
}

export async function getComicArchiveCoverUrl(archivePath: string): Promise<string | null> {
  const inspected = await inspectComicArchive(archivePath);
  if (!inspected) return null;
  return comicArchiveImageUrl(resolve(archivePath), inspected.firstEntry);
}
