import { readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isImageFile, comicImageUrl } from './media';
import type { ComicBook } from '../src/comics';

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const chineseDigits = '零〇一二三四五六七八九十百千万两';
const chapterPattern = new RegExp(`^(?:第[\\d${chineseDigits}]+[章话回节卷集部]|(?:chapter|chap|ch|vol)[\\s._-]*\\d+|[\\d${chineseDigits}]+(?:[\\s._-]|$))`, 'i');

export function isChapterDirectory(name: string): boolean {
  return chapterPattern.test(name.trim());
}

function chineseNumber(value: string): number {
  let total = 0;
  let digit = 0;
  const digits = '零一二三四五六七八九';
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  for (const character of value.replace(/〇/g, '零').replace(/两/g, '二')) {
    const index = digits.indexOf(character);
    if (index >= 0) digit = index;
    else if (units[character] === 10000) { total = (total + digit) * 10000; digit = 0; }
    else if (units[character]) { total += (digit || 1) * units[character]; digit = 0; }
  }
  return total + digit;
}

export function compareComicNames(left: string, right: string): number {
  const normalize = (value: string) => value.replace(new RegExp(`[${chineseDigits}]+`, 'g'), match => String(chineseNumber(match)));
  return collator.compare(normalize(left), normalize(right));
}

export interface ComicImageFolder {
  dir: string;
  firstImage: string;
  pageCount: number;
  chapters?: ComicImageFolder[];
}

// A chapter directory belongs to the preceding work directory. Restrict the
// lookup to the imported root so an explicitly imported chapter stays scoped.
export function comicWorkPath(imageDirectory: string, importRoot: string): string {
  const parts = relative(importRoot, imageDirectory).split(sep).filter(Boolean);
  if (parts[0] === '..') return imageDirectory;
  const chapter = parts.findIndex(isChapterDirectory);
  return chapter >= 0 ? join(importRoot, ...parts.slice(0, chapter)) : imageDirectory;
}

export function groupComicFolders(folders: ComicImageFolder[], importRoot: string): ComicImageFolder[] {
  const groups = new Map<string, ComicImageFolder[]>();
  for (const folder of folders) {
    const work = comicWorkPath(folder.dir, importRoot);
    const group = groups.get(work) ?? [];
    group.push(folder);
    groups.set(work, group);
  }
  return [...groups].map(([dir, entries]) => {
    const chapters = entries.filter(entry => entry.dir !== dir).sort((a, b) => compareComicNames(relative(dir, a.dir), relative(dir, b.dir)));
    const readable = chapters.length ? chapters : entries;
    return { dir, firstImage: readable[0].firstImage, pageCount: readable.reduce((total, entry) => total + entry.pageCount, 0), chapters: readable };
  });
}

export async function listComicBook(directory: string, detectParent = true): Promise<ComicBook> {
  let workPath = resolve(directory);
  let initialChapterPath: string | undefined;
  if (detectParent && isChapterDirectory(basename(workPath))) {
    initialChapterPath = workPath;
    workPath = dirname(workPath);
  }
  const chapters: ComicBook['chapters'] = [];
  async function visit(current: string) {
    const entries = await readdir(current, { withFileTypes: true });
    const children = entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !['$recycle.bin', 'system volume information', 'recovery', 'config.msi'].includes(entry.name.toLowerCase()) && !entry.isSymbolicLink())
      .sort((a, b) => compareComicNames(a.name, b.name));
    const images = entries.filter(entry => entry.isFile() && isImageFile(entry.name))
      .sort((a, b) => compareComicNames(a.name, b.name));
    if (images.length) chapters.push({ path: current, name: relative(workPath, current) || '正文', pages: images.map(entry => comicImageUrl(join(current, entry.name))) });
    for (const child of children) await visit(join(current, child.name));
  }
  await visit(workPath);
  // Images directly under the work folder serve as a cover when chapters exist.
  const readable = chapters.length > 1 ? chapters.filter(chapter => chapter.path !== workPath) : chapters;
  return { path: workPath, name: basename(workPath), chapters: readable, initialChapterPath };
}
