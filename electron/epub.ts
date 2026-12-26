import { posix } from 'node:path';
import { compareComicNames } from './comics';
import { comicArchiveImageUrl, IMAGE_EXTS } from './media';
import { listZipEntries, normalizeZipEntryPath, readZipEntry, type ZipEntry } from './zipReader';

export interface EpubChapter {
  title: string;
  offset: number;
}

export interface EpubReadResult {
  content: string;
  chapters: EpubChapter[];
  title?: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  ensp: ' ',
  emsp: '　',
  thinsp: ' ',
};

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

function parseXmlAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

function resolveRelativeZipPath(baseDir: string, href: string): string | null {
  const noHash = href.split('#', 1)[0].split('?', 1)[0].trim();
  if (!noHash || /^[a-z]+:/i.test(noHash)) return null;
  let decoded = noHash;
  try { decoded = decodeURIComponent(noHash); } catch { /* keep raw */ }
  const joined = baseDir ? posix.normalize(posix.join(baseDir, decoded)) : posix.normalize(decoded);
  return normalizeZipEntryPath(joined);
}

function decodeTextBuffer(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3));
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('gb18030').decode(buf);
  }
}

function extractParagraphsFromXhtml(xhtml: string): { heading: string | null; paragraphs: string[] } {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xhtml);
  let source = bodyMatch ? bodyMatch[1] : xhtml;
  source = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|svg|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(source);
  const rawHeading = headingMatch
    ? decodeXmlEntities(headingMatch[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    : '';
  const heading = rawHeading && rawHeading.length <= 60 ? rawHeading : null;

  const textWithBreaks = source
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|h[1-6]|li|blockquote|section|article|tr|dd|dt|pre)>/gi, '\n')
    .replace(/<(?:p|div|h[1-6]|li|blockquote|section|article|tr|dd|dt|pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const paragraphs = decodeXmlEntities(textWithBreaks)
    .split(/\r?\n/)
    .map((line) => line.replace(/[\t\f\v ]+/g, ' ').replace(/^[ \u3000]+|[ \u3000]+$/g, ''))
    .filter((line) => line.length > 0);

  return { heading, paragraphs };
}

function parseNcxTitles(ncxXml: string, ncxDir: string): Map<string, string> {
  const titles = new Map<string, string>();
  const re = /<navPoint\b[\s\S]*?<navLabel\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>[\s\S]*?<content\b([^>]+)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(ncxXml)) !== null) {
    const label = decodeXmlEntities(match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const attrs = parseXmlAttrs(match[2]);
    const target = attrs.src ? resolveRelativeZipPath(ncxDir, attrs.src) : null;
    if (label && target && !titles.has(target.toLowerCase())) {
      titles.set(target.toLowerCase(), label);
    }
  }
  return titles;
}

function parseNavTitles(navXhtml: string, navDir: string): Map<string, string> {
  const titles = new Map<string, string>();
  const tocNav = /<nav\b[^>]*epub:type\s*=\s*["'][^"']*toc[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(navXhtml)?.[1]
    ?? /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(navXhtml)?.[1]
    ?? navXhtml;
  const re = /<a\b([^>]+)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tocNav)) !== null) {
    const attrs = parseXmlAttrs(match[1]);
    const label = decodeXmlEntities(match[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const target = attrs.href ? resolveRelativeZipPath(navDir, attrs.href) : null;
    if (label && target && !titles.has(target.toLowerCase())) {
      titles.set(target.toLowerCase(), label);
    }
  }
  return titles;
}

/**
 * 解析标准 EPUB（EPUB 2 / EPUB 3）为纯文本段落流与章节偏移目录，供 TextReader 直接渲染。
 */
export async function readEpubFile(filePath: string): Promise<EpubReadResult> {
  const entries = await listZipEntries(filePath);
  const entryMap = new Map<string, ZipEntry>();
  for (const entry of entries) {
    if (!entry.isDirectory) entryMap.set(entry.name.toLowerCase(), entry);
  }
  const getEntryText = async (zipPath: string | null): Promise<string | null> => {
    if (!zipPath) return null;
    const found = entryMap.get(zipPath.toLowerCase());
    if (!found) return null;
    const buf = await readZipEntry(filePath, found, 16 * 1024 * 1024);
    return decodeTextBuffer(buf);
  };

  // 1. 定位 OPF 根包路径
  const containerXml = await getEntryText('META-INF/container.xml');
  let opfPath: string | null = null;
  if (containerXml) {
    const rootMatch = /<rootfile\b([^>]+)\/?>/i.exec(containerXml);
    if (rootMatch) {
      const attrs = parseXmlAttrs(rootMatch[1]);
      opfPath = attrs['full-path'] ? normalizeZipEntryPath(attrs['full-path']) : null;
    }
  }
  if (!opfPath) {
    opfPath = entries.find((e) => !e.isDirectory && e.name.toLowerCase().endsWith('.opf'))?.name ?? null;
  }

  let bookTitle: string | undefined;
  let spinePaths: string[] = [];
  const tocTitles = new Map<string, string>();
  let navDocPath: string | null = null;

  // 2. 解析 OPF manifest / spine / TOC
  const opfXml = opfPath ? await getEntryText(opfPath) : null;
  if (opfXml && opfPath) {
    const opfDir = posix.dirname(opfPath) === '.' ? '' : posix.dirname(opfPath);
    const titleMatch = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opfXml);
    if (titleMatch) {
      const cleanTitle = decodeXmlEntities(titleMatch[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (cleanTitle) bookTitle = cleanTitle;
    }

    const manifest = new Map<string, { path: string; mediaType: string; properties: string }>();
    const itemRe = /<item\b([^>]+)\/?>/gi;
    let itemMatch: RegExpExecArray | null;
    let ncxPath: string | null = null;
    while ((itemMatch = itemRe.exec(opfXml)) !== null) {
      const attrs = parseXmlAttrs(itemMatch[1]);
      if (!attrs.id || !attrs.href) continue;
      const resolved = resolveRelativeZipPath(opfDir, attrs.href);
      if (!resolved) continue;
      const mediaType = (attrs['media-type'] ?? '').toLowerCase();
      const properties = (attrs.properties ?? '').toLowerCase();
      manifest.set(attrs.id, { path: resolved, mediaType, properties });
      if (properties.split(/\s+/).includes('nav')) navDocPath = resolved;
      if (mediaType === 'application/x-dtbncx+xml' || resolved.toLowerCase().endsWith('.ncx')) ncxPath = resolved;
    }

    const spineMatch = /<spine\b([^>]*)>([\s\S]*?)<\/spine>/i.exec(opfXml);
    if (spineMatch) {
      const spineAttrs = parseXmlAttrs(spineMatch[1]);
      if (!ncxPath && spineAttrs.toc && manifest.has(spineAttrs.toc)) {
        ncxPath = manifest.get(spineAttrs.toc)!.path;
      }
      const refRe = /<itemref\b([^>]+)\/?>/gi;
      let refMatch: RegExpExecArray | null;
      while ((refMatch = refRe.exec(spineMatch[2])) !== null) {
        const attrs = parseXmlAttrs(refMatch[1]);
        if (attrs.linear === 'no') continue;
        const item = attrs.idref ? manifest.get(attrs.idref) : undefined;
        if (!item) continue;
        // 跳过纯目录导航页以免正文重复铺满目录链接
        if (navDocPath && item.path.toLowerCase() === navDocPath.toLowerCase() && manifest.size > 2) continue;
        spinePaths.push(item.path);
      }
    }

    if (navDocPath) {
      const navText = await getEntryText(navDocPath);
      if (navText) {
        const navDir = posix.dirname(navDocPath) === '.' ? '' : posix.dirname(navDocPath);
        for (const [k, v] of parseNavTitles(navText, navDir)) tocTitles.set(k, v);
      }
    }
    if (tocTitles.size === 0 && ncxPath) {
      const ncxText = await getEntryText(ncxPath);
      if (ncxText) {
        const ncxDir = posix.dirname(ncxPath) === '.' ? '' : posix.dirname(ncxPath);
        for (const [k, v] of parseNcxTitles(ncxText, ncxDir)) tocTitles.set(k, v);
      }
    }
  }

  // 兜底：若 OPF 缺失或 spine 为空，按自然序收集所有 XHTML/HTML 正文文档
  if (spinePaths.length === 0) {
    spinePaths = entries
      .filter((e) => !e.isDirectory && /\.(?:xhtml|html|htm)$/i.test(e.name))
      .map((e) => e.name)
      .sort(compareComicNames);
  }

  // 3. 逐章提取纯文本并记录精确章节字符偏移
  const blocks: string[] = [];
  const chapters: EpubChapter[] = [];
  let cursor = 0;
  let totalChars = 0;
  const MAX_TOTAL_CHARS = 25_000_000;

  const appendBlock = (line: string): number => {
    const startOffset = cursor;
    if (blocks.length > 0) {
      cursor += 2; // '\n\n'
    }
    const lineStart = blocks.length > 0 ? cursor : startOffset;
    blocks.push(line);
    cursor = lineStart + line.length;
    totalChars += line.length;
    return lineStart;
  };

  for (const docPath of spinePaths) {
    if (totalChars >= MAX_TOTAL_CHARS) break;
    const raw = await getEntryText(docPath);
    if (!raw) continue;
    const { heading, paragraphs } = extractParagraphsFromXhtml(raw);
    if (paragraphs.length === 0) continue;

    const tocTitle = tocTitles.get(docPath.toLowerCase()) ?? heading;
    if (tocTitle) {
      const firstPara = paragraphs[0];
      const normalizedFirst = firstPara.replace(/\s+/g, '');
      const normalizedTitle = tocTitle.replace(/\s+/g, '');
      if (normalizedFirst === normalizedTitle || normalizedFirst.startsWith(normalizedTitle)) {
        const offset = appendBlock(firstPara);
        chapters.push({ title: tocTitle, offset });
        for (let i = 1; i < paragraphs.length; i++) appendBlock(paragraphs[i]);
      } else {
        const offset = appendBlock(tocTitle);
        chapters.push({ title: tocTitle, offset });
        for (const para of paragraphs) appendBlock(para);
      }
    } else {
      for (const para of paragraphs) appendBlock(para);
    }
  }

  if (blocks.length === 0) {
    throw new Error('EPUB 中未提取到可阅读的正文内容');
  }

  return {
    content: blocks.join('\n\n'),
    chapters,
    title: bookTitle,
  };
}

function isSupportedCoverImage(entryName: string): boolean {
  const dot = entryName.lastIndexOf('.');
  if (dot < 0) return false;
  return IMAGE_EXTS.has(entryName.slice(dot).toLowerCase());
}

/**
 * 解析 EPUB 书籍封面在归档内的图片路径（兼容 EPUB 3 cover-image 与 EPUB 2 meta[name="cover"]）。
 */
export async function getEpubCoverEntry(filePath: string): Promise<string | null> {
  let entries: ZipEntry[];
  try {
    entries = await listZipEntries(filePath);
  } catch {
    return null;
  }
  const entryMap = new Map<string, ZipEntry>();
  for (const entry of entries) {
    if (!entry.isDirectory) entryMap.set(entry.name.toLowerCase(), entry);
  }
  const getEntryText = async (zipPath: string | null): Promise<string | null> => {
    if (!zipPath) return null;
    const found = entryMap.get(zipPath.toLowerCase());
    if (!found) return null;
    const buf = await readZipEntry(filePath, found, 4 * 1024 * 1024);
    return decodeTextBuffer(buf);
  };
  const resolveExistingImage = (candidatePath: string | null): string | null => {
    if (!candidatePath) return null;
    const found = entryMap.get(candidatePath.toLowerCase());
    if (!found || !isSupportedCoverImage(found.name)) return null;
    return found.name;
  };

  const containerXml = await getEntryText('META-INF/container.xml');
  let opfPath: string | null = null;
  if (containerXml) {
    const rootMatch = /<rootfile\b([^>]+)\/?>/i.exec(containerXml);
    if (rootMatch) {
      const attrs = parseXmlAttrs(rootMatch[1]);
      opfPath = attrs['full-path'] ? normalizeZipEntryPath(attrs['full-path']) : null;
    }
  }
  if (!opfPath) {
    opfPath = entries.find((e) => !e.isDirectory && e.name.toLowerCase().endsWith('.opf'))?.name ?? null;
  }

  const opfXml = opfPath ? await getEntryText(opfPath) : null;
  if (opfXml && opfPath) {
    const opfDir = posix.dirname(opfPath) === '.' ? '' : posix.dirname(opfPath);
    const manifest = new Map<string, { path: string; mediaType: string; properties: string }>();
    const itemRe = /<item\b([^>]+)\/?>/gi;
    let itemMatch: RegExpExecArray | null;
    let epub3CoverPath: string | null = null;
    let coverIdCandidatePath: string | null = null;

    while ((itemMatch = itemRe.exec(opfXml)) !== null) {
      const attrs = parseXmlAttrs(itemMatch[1]);
      if (!attrs.id || !attrs.href) continue;
      const resolved = resolveRelativeZipPath(opfDir, attrs.href);
      if (!resolved) continue;
      const mediaType = (attrs['media-type'] ?? '').toLowerCase();
      const properties = (attrs.properties ?? '').toLowerCase();
      manifest.set(attrs.id, { path: resolved, mediaType, properties });

      if (!epub3CoverPath && properties.split(/\s+/).includes('cover-image')) {
        epub3CoverPath = resolveExistingImage(resolved);
      }
      if (!coverIdCandidatePath && /(?:^|[-_])cover(?:[-_]?image)?$/i.test(attrs.id)) {
        coverIdCandidatePath = resolveExistingImage(resolved);
      }
    }
    if (epub3CoverPath) return epub3CoverPath;

    // EPUB 2: <meta name="cover" content="cover-img-id" />
    const metaRe = /<meta\b([^>]+)\/?>/gi;
    let metaMatch: RegExpExecArray | null;
    while ((metaMatch = metaRe.exec(opfXml)) !== null) {
      const attrs = parseXmlAttrs(metaMatch[1]);
      if ((attrs.name ?? '').toLowerCase() !== 'cover' || !attrs.content) continue;
      const manifestItem = manifest.get(attrs.content);
      if (manifestItem) {
        const directImg = resolveExistingImage(manifestItem.path);
        if (directImg) return directImg;
        // 某些 EPUB 2 将 cover 指向封面 XHTML 页，尝试提取其中首张图片
        if (/\.(?:xhtml|html|htm)$/i.test(manifestItem.path)) {
          const coverHtml = await getEntryText(manifestItem.path);
          if (coverHtml) {
            const coverDir = posix.dirname(manifestItem.path) === '.' ? '' : posix.dirname(manifestItem.path);
            const imgTag = /<(?:img|image)\b([^>]+)\/?>/i.exec(coverHtml);
            if (imgTag) {
              const imgAttrs = parseXmlAttrs(imgTag[1]);
              const href = imgAttrs.src ?? imgAttrs['xlink:href'] ?? imgAttrs.href;
              const resolved = href ? resolveRelativeZipPath(coverDir, href) : null;
              const found = resolveExistingImage(resolved);
              if (found) return found;
            }
          }
        }
      } else {
        const directPath = resolveExistingImage(resolveRelativeZipPath(opfDir, attrs.content));
        if (directPath) return directPath;
      }
    }

    if (coverIdCandidatePath) return coverIdCandidatePath;
  }

  // 兜底：按文件名查找带 cover 字样的图片条目
  const fallback = entries
    .filter((e) => !e.isDirectory && !e.name.startsWith('__MACOSX/') && isSupportedCoverImage(e.name))
    .find((e) => /(?:^|\/|[-_])cover(?:[-_.]|$)/i.test(e.name));
  return fallback ? fallback.name : null;
}

export async function getEpubCoverUrl(filePath: string): Promise<string | null> {
  const entry = await getEpubCoverEntry(filePath);
  return entry ? comicArchiveImageUrl(filePath, entry) : null;
}
