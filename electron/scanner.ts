import * as fs from 'fs';
import * as path from 'path';
import { getDb } from './db';
import { normalizeThumbnailUrl, thumbnailFilePathFromUrl } from './thumbnail';
import { enqueueThumbnails, enqueueMissingThumbnails } from './thumbnailQueue';
import { isSupportedMediaFile, isImageFile, isComicArchiveFile, isEpubFile, COMIC_EXT, comicImageUrl } from './media';
import { compareComicNames, groupComicFolders, comicWorkPath, listComicBook, type ComicImageFolder } from './comics';
import { getComicArchiveCoverUrl, inspectComicArchive } from './comicArchive';
import { getEpubCoverUrl } from './epub';

// 首批优先生成缩略图的数量（首屏尽快出真图，其余静默补）
const PRIORITY_COUNT = 100;

export interface ScanResult {
  importRootPath: string;
  totalVideos: number;
  newVideos: number;
  folders: number;
  tags: number;
}

export interface RefreshResult {
  roots: number;
  refreshedRoots: number;
  missingRoots: string[];
  scannedFiles: number;
  newFiles: number;
  deletedFiles: number;
  deletedThumbnailUrls: string[];
}

export interface ImportedSubfoldersResult {
  folders: number;
  refreshedFolders: number;
  missingFolders: string[];
  scannedFiles: number;
  newFiles: number;
}

// 扫描进度回调
export type ProgressCallback = (current: number, total: number, currentFile: string) => void;

export function isVideoFile(filePath: string): boolean {
  return isSupportedMediaFile(filePath);
}

// Windows keeps several system-managed directories at the root of a drive.
// They are not user media folders and must never be indexed into the library.
const IGNORED_SYSTEM_DIRECTORIES = new Set([
  '$recycle.bin',
  'system volume information',
  'recovery',
  'config.msi',
]);

function isIgnoredDirectory(name: string): boolean {
  return name.startsWith('.') || IGNORED_SYSTEM_DIRECTORIES.has(name.trim().toLowerCase());
}

// 递归收集目录下所有视频文件的路径
function collectVideoFiles(dir: string, results: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    console.warn('[scanner] Cannot read dir:', dir, e);
    return results;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (isIgnoredDirectory(entry.name)) continue;
      collectVideoFiles(fullPath, results);
    } else if (entry.isFile()) {
      if (isSupportedMediaFile(fullPath)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

// 文件名自然排序：让 2.jpg 排在 10.jpg 前面（漫画页顺序关键）
export function naturalCompare(a: string, b: string): number {
  return compareComicNames(a, b);
}

export type ComicFolder = ComicImageFolder;

// Collect image-bearing directories before grouping numbered chapters by work.
function collectComicFolders(dir: string, results: ComicFolder[] = []): ComicFolder[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    console.warn('[scanner] Cannot read dir:', dir, e);
    return results;
  }

  const images: string[] = [];
  for (const entry of entries) {
    if (entry.isFile() && isImageFile(entry.name)) images.push(entry.name);
    else if (entry.isDirectory() && !isIgnoredDirectory(entry.name)) {
      collectComicFolders(path.join(dir, entry.name), results);
    }
  }
  if (images.length > 0) {
    images.sort(naturalCompare);
    results.push({ dir, firstImage: path.join(dir, images[0]), pageCount: images.length });
  }
  return results;
}

// Refresh runs in Electron's main process, so its directory walk must use async I/O.
// Yield periodically inside unusually large flat folders as well.
async function collectMediaFilesForRefresh(root: string): Promise<{ files: string[]; comics: ComicFolder[] }> {
  const files: string[] = [];
  const comics: ComicFolder[] = [];
  const pending = [root];
  let visited = 0;

  while (pending.length > 0) {
    const dir = pending.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
      console.warn('[scanner] Cannot read dir:', dir, error);
      continue;
    }

    const images: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!isIgnoredDirectory(entry.name)) pending.push(fullPath);
      } else if (entry.isFile()) {
        if (isSupportedMediaFile(fullPath)) files.push(fullPath);
        else if (path.extname(entry.name).toLowerCase() === '.zip') {
          if (await inspectComicArchive(fullPath)) files.push(fullPath);
        }
        if (isImageFile(entry.name)) images.push(entry.name);
      }
      if (++visited % 256 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    }
    if (images.length > 0) {
      images.sort(naturalCompare);
      comics.push({ dir, firstImage: path.join(dir, images[0]), pageCount: images.length });
    }
  }

  return { files, comics: groupComicFolders(comics, root) };
}

async function importScannedFolderResponsive(
  importRootPath: string,
  files: string[],
  comics: ComicFolder[],
  onProgress: ProgressCallback,
): Promise<number> {
  let newFiles = 0;
  const batchSize = 200;
  for (let offset = 0; offset < files.length; offset += batchSize) {
    const batch = files.slice(offset, offset + batchSize);
    const result = importVideoFiles(importRootPath, batch, (current, _total, file) => {
      onProgress(offset + current, files.length, file);
    });
    newFiles += result.newVideos;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  // Establish the root even when it contains only comics or no supported files.
  const db = getDb();
  const rootId = (db.prepare('SELECT id FROM folders WHERE path = ?').get(importRootPath) as { id: number } | undefined)?.id
    ?? ensureFolder(importRootPath, importRootPath, null);
  for (let offset = 0; offset < comics.length; offset += batchSize) {
    newFiles += importComicFolders(importRootPath, comics.slice(offset, offset + batchSize), rootId);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return newFiles;
}

// 列出一个漫画文件夹里的所有图片（自然排序），返回可加载的 comic:// URL 数组
export function listComicPages(comicDir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(comicDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile() && isImageFile(e.name))
    .map((e) => e.name)
    .sort(naturalCompare)
    .map((name) => comicImageUrl(path.join(comicDir, name)));
}

// 确保文件夹记录存在，返回 folder_id（递归创建父级）
function ensureFolder(
  folderPath: string,
  importRootPath: string,
  importRootId: number | null
): number {
  const db = getDb();
  const existing = (process.platform === 'win32'
    ? db.prepare('SELECT id FROM folders WHERE path = ? COLLATE NOCASE').get(folderPath)
    : db.prepare('SELECT id FROM folders WHERE path = ?').get(folderPath)) as { id: number } | undefined;
  if (existing) {
    const hidden = db.prepare('SELECT 1 FROM hidden_folder_paths WHERE path = ?').get(folderPath);
    if (hidden) {
      db.prepare('UPDATE folders SET hidden = 1 WHERE id = ?').run(existing.id);
    }
    return existing.id;
  }

  // 计算父级
  const parentPath = path.dirname(folderPath);
  let parentId: number | null = null;
  // 只在导入根目录范围内向上建父级
  if (folderPath !== importRootPath && isPathInsideRoot(parentPath, importRootPath)) {
    parentId = ensureFolder(parentPath, importRootPath, importRootId);
  }

  const name = path.basename(folderPath);
  const hidden = db.prepare('SELECT 1 FROM hidden_folder_paths WHERE path = ?').get(folderPath) ? 1 : 0;
  const info = db.prepare(
    'INSERT INTO folders (path, name, parent_id, import_root_id, hidden) VALUES (?, ?, ?, ?, ?)'
  ).run(folderPath, name, parentId, importRootId, hidden);

  return info.lastInsertRowid as number;
}

// 确保标签存在，返回 tag_id
function ensureTag(name: string): number {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as { id: number } | undefined;
  if (existing) return existing.id;
  const info = db.prepare('INSERT INTO tags (name) VALUES (?)').run(name);
  return info.lastInsertRowid as number;
}

function importVideoFiles(importRootPath: string, videoFiles: string[], onProgress?: ProgressCallback): ScanResult {
  const db = getDb();

  // 建立导入根文件夹记录；若该目录已是已有目录树的子目录，保留其原有 import_root_id，避免单文件入库破坏目录归属
  const rootId = ensureFolder(importRootPath, importRootPath, null);
  db.prepare('UPDATE folders SET import_root_id = COALESCE(import_root_id, ?) WHERE id = ? AND parent_id IS NULL').run(rootId, rootId);

  let newVideos = 0;
  const insertVideo = db.prepare(`
    INSERT OR IGNORE INTO videos (path, source_path, name, ext, size, folder_id, added_at, mtime)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateVideo = db.prepare(`
    UPDATE videos
    SET source_path = COALESCE(source_path, ?), name = ?, ext = ?, size = ?, folder_id = ?, mtime = ?
    WHERE path = ?
  `);
  const getVideoId = db.prepare('SELECT id FROM videos WHERE path = ?');
  const getExistingVideo = db.prepare('SELECT id, size, mtime, thumbnail_path FROM videos WHERE path = ?');
  const linkTag = db.prepare('INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)');
  const importedVideoIds: number[] = [];
  const comicArchiveTargets: Array<{ id: number; path: string }> = [];
  const epubCoverTargets: Array<{ id: number; path: string }> = [];

  // 用事务批量插入，性能更好
  const runImport = db.transaction(() => {
    for (let i = 0; i < videoFiles.length; i++) {
      const filePath = videoFiles[i];
      onProgress?.(i + 1, videoFiles.length, path.basename(filePath));

      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }

      const dir = path.dirname(filePath);
      const folderId = ensureFolder(dir, importRootPath, rootId);

      const name = path.basename(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const existing = getExistingVideo.get(filePath) as {
        id: number;
        size: number | null;
        mtime: number | null;
        thumbnail_path: string | null;
      } | undefined;
      const changed = Boolean(existing && (existing.size !== stat.size || existing.mtime !== Math.floor(stat.mtimeMs)));

      const result = insertVideo.run(
        filePath, filePath, name, ext, stat.size, folderId, Date.now(), Math.floor(stat.mtimeMs)
      );

      if (result.changes > 0) newVideos++;
      updateVideo.run(filePath, name, ext, stat.size, folderId, Math.floor(stat.mtimeMs), filePath);

      if (changed) {
        if (existing?.thumbnail_path) {
          const thumbnailFile = thumbnailFilePathFromUrl(existing.thumbnail_path);
          if (thumbnailFile && fs.existsSync(thumbnailFile)) {
            try { fs.unlinkSync(thumbnailFile); } catch { /* 缩略图清理失败不阻断重新生成 */ }
          }
        }
        db.prepare(`
          UPDATE videos
          SET thumbnail_path = NULL, duration = NULL, width = NULL, height = NULL, aspect_ratio = NULL,
              video_codec = NULL, video_bit_depth = NULL, audio_codec = NULL, audio_channels = NULL,
              audio_channel_layout = NULL, metadata_scanned_at = NULL
          WHERE path = ?
        `).run(filePath);
      }

      // 获取 video id
      const videoRow = getVideoId.get(filePath) as { id: number };
      // 刷新时只处理新增或内容发生变化的媒体。
      // 历史缺图记录由启动补图或健康中心手动生成处理，避免每次点刷新都重复入队。
      if (!existing || changed) importedVideoIds.push(videoRow.id);
      if (isComicArchiveFile(filePath) && (!existing || changed || !existing.thumbnail_path)) {
        comicArchiveTargets.push({ id: videoRow.id, path: filePath });
      } else if (isEpubFile(filePath) && (!existing || changed || !existing.thumbnail_path)) {
        epubCoverTargets.push({ id: videoRow.id, path: filePath });
      }

      // 扁平化标签：把该文件相对导入根的所有子目录名作为标签
      const relative = path.relative(importRootPath, dir);
      if (relative) {
        const parts = relative.split(path.sep).filter(Boolean);
        for (const part of parts) {
          const tagId = ensureTag(part);
          linkTag.run(videoRow.id, tagId);
        }
      }
    }
  });

  runImport();
  // 缩略图改为后台异步队列生成（非阻塞）：前 PRIORITY_COUNT 个优先出图
  enqueueThumbnails(importedVideoIds, importedVideoIds.slice(0, PRIORITY_COUNT));
  if (comicArchiveTargets.length > 0) {
    void populateComicArchiveCovers(comicArchiveTargets);
  }
  if (epubCoverTargets.length > 0) {
    void populateEpubCovers(epubCoverTargets);
  }

  // 统计
  const totalVideos = (db.prepare('SELECT COUNT(*) as c FROM videos').get() as { c: number }).c;
  const folderCount = (db.prepare('SELECT COUNT(*) as c FROM folders').get() as { c: number }).c;
  const tagCount = (db.prepare('SELECT COUNT(*) as c FROM tags').get() as { c: number }).c;

  return {
    importRootPath,
    totalVideos,
    newVideos,
    folders: folderCount,
    tags: tagCount,
  };
}

// 后台异步补齐所有缺缩略图/元数据的视频（非阻塞）。
// 先把历史遗留的 file:/// 缩略图路径迁移为 thumb:// 协议，再把缺图的入队。
export function backfillMissingThumbnails(includeBroken = false) {
  const db = getDb();
  const existing = db.prepare(`
    SELECT id, thumbnail_path FROM videos
    WHERE thumbnail_path LIKE 'file:///%'
  `).all() as { id: number; thumbnail_path: string }[];
  const update = db.prepare('UPDATE videos SET thumbnail_path = ? WHERE id = ?');
  for (const row of existing) {
    update.run(normalizeThumbnailUrl(row.thumbnail_path), row.id);
  }
  const missingArchives = db.prepare(`
    SELECT id, path FROM videos
    WHERE LOWER(ext) IN ('.cbz', '.zip')
      AND (thumbnail_path IS NULL OR thumbnail_path = '')
  `).all() as Array<{ id: number; path: string }>;
  if (missingArchives.length > 0) {
    void populateComicArchiveCovers(missingArchives);
  }
  const missingEpubCovers = db.prepare(`
    SELECT id, path FROM videos
    WHERE LOWER(ext) = '.epub'
      AND (thumbnail_path IS NULL OR thumbnail_path = '')
  `).all() as Array<{ id: number; path: string }>;
  if (missingEpubCovers.length > 0) {
    void populateEpubCovers(missingEpubCovers);
  }
  enqueueMissingThumbnails([], includeBroken);
}

async function populateComicArchiveCovers(targets: Array<{ id: number; path: string }>): Promise<void> {
  const db = getDb();
  const update = db.prepare('UPDATE videos SET thumbnail_path = ? WHERE id = ?');
  for (const target of targets) {
    try {
      const coverUrl = await getComicArchiveCoverUrl(target.path);
      if (coverUrl) update.run(coverUrl, target.id);
    } catch {
      // 归档损坏或磁盘离线时跳过
    }
  }
}

async function populateEpubCovers(targets: Array<{ id: number; path: string }>): Promise<void> {
  const db = getDb();
  const update = db.prepare('UPDATE videos SET thumbnail_path = ? WHERE id = ?');
  for (const target of targets) {
    try {
      const coverUrl = await getEpubCoverUrl(target.path);
      if (coverUrl) update.run(coverUrl, target.id);
    } catch {
      // 归档损坏或磁盘离线时跳过
    }
  }
}

// 导入漫画文件夹：每个含图片的文件夹作为一条 .comic 记录，缩略图直接指向首图（不走 ffmpeg 队列）
function importComicFolders(importRootPath: string, comics: ComicFolder[], rootId: number): number {
  const db = getDb();
  let newComics = 0;
  const insertComic = db.prepare(`
    INSERT OR IGNORE INTO videos (path, source_path, name, ext, size, thumbnail_path, folder_id, added_at, mtime)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateComic = db.prepare(`
    UPDATE videos
    SET source_path = COALESCE(source_path, ?), name = ?, ext = ?, size = ?, thumbnail_path = ?, folder_id = ?, mtime = ?
    WHERE path = ?
  `);
  const getId = db.prepare('SELECT id FROM videos WHERE path = ?');
  const linkTag = db.prepare('INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)');

  const run = db.transaction(() => {
    for (const comic of comics) {
      let stat: fs.Stats;
      try {
        stat = fs.statSync(comic.dir);
      } catch {
        continue;
      }
      // Keep the work attached to its own directory so directory visibility,
      // locking and navigation continue to apply after consolidating chapters.
      const folderId = ensureFolder(comic.dir, importRootPath, rootId);
      const name = path.basename(comic.dir);
      const result = insertComic.run(
        comic.dir, comic.dir, name, COMIC_EXT, comic.pageCount, comicImageUrl(comic.firstImage),
        folderId, Date.now(), Math.floor(stat.mtimeMs),
      );
      if (result.changes > 0) newComics++;
      updateComic.run(
        comic.dir,
        name,
        COMIC_EXT,
        comic.pageCount,
        comicImageUrl(comic.firstImage),
        folderId,
        Math.floor(stat.mtimeMs),
        comic.dir,
      );

      const row = getId.get(comic.dir) as { id: number } | undefined;
      if (!row) continue;
      mergeLegacyComicChapters(row.id, comic);
      // 扁平化标签：漫画文件夹相对导入根的各级目录名（含漫画名本身）
      const relative = path.relative(importRootPath, comic.dir);
      if (relative) {
        for (const part of relative.split(path.sep).filter(Boolean)) {
          linkTag.run(row.id, ensureTag(part));
        }
      }
    }
  });
  run();
  return newComics;
}

function mergeLegacyComicChapters(bookId: number, book: ComicFolder) {
  const db = getDb();
  let precedingPages = 0;
  let latestPlayed = (db.prepare('SELECT last_played_at FROM playback_history WHERE path = ?').get(book.dir) as { last_played_at: number } | undefined)?.last_played_at ?? 0;
  for (const chapter of book.chapters ?? []) {
    const old = db.prepare('SELECT id, favorited, added_at FROM videos WHERE path = ? AND id != ?').get(chapter.dir, bookId) as { id: number; favorited: number; added_at: number } | undefined;
    if (old) {
      db.prepare('UPDATE videos SET favorited = MAX(favorited, ?), added_at = MIN(added_at, ?) WHERE id = ?').run(old.favorited, old.added_at, bookId);
      db.prepare('INSERT OR IGNORE INTO video_tags (video_id, tag_id) SELECT ?, tag_id FROM video_tags WHERE video_id = ?').run(bookId, old.id);
      db.prepare('INSERT OR IGNORE INTO video_organize_categories (video_id, category_id) SELECT ?, category_id FROM video_organize_categories WHERE video_id = ?').run(bookId, old.id);
      const history = db.prepare('SELECT position, last_played_at FROM playback_history WHERE path = ?').get(chapter.dir) as { position: number; last_played_at: number } | undefined;
      const saved = db.prepare('SELECT value FROM settings WHERE key = ?').get(`comic:pos:${old.id}`) as { value: string } | undefined;
      if ((history?.last_played_at ?? (saved ? 1 : 0)) > latestPlayed) {
        const page = Math.min(chapter.pageCount - 1, Math.max(0, Number(saved?.value ?? history?.position) || 0));
        db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(`comic:pos:${bookId}`, JSON.stringify({ chapterPath: chapter.dir, page }));
        latestPlayed = history?.last_played_at ?? 1;
        db.prepare('INSERT OR REPLACE INTO playback_history (path, position, duration, last_played_at, completed) VALUES (?, ?, ?, ?, 0)').run(book.dir, precedingPages + page, book.pageCount, latestPlayed);
      }
      db.prepare('DELETE FROM video_tags WHERE video_id = ?').run(old.id);
      db.prepare('DELETE FROM video_organize_categories WHERE video_id = ?').run(old.id);
      db.prepare('DELETE FROM videos WHERE id = ?').run(old.id);
      db.prepare('DELETE FROM settings WHERE key = ?').run(`comic:pos:${old.id}`);
      db.prepare('DELETE FROM playback_history WHERE path = ?').run(chapter.dir);
    }
    precedingPages += chapter.pageCount;
  }
}

// Consolidate chapter records already imported by earlier releases. Work in
// small asynchronous directory scans before the normal library query runs.
export async function migrateComicLibrary() {
  const db = getDb();
  const rows = db.prepare(`SELECT v.path, COALESCE(root.path, f.path) AS importRoot
    FROM videos v JOIN folders f ON v.folder_id = f.id
    LEFT JOIN folders root ON root.id = f.import_root_id WHERE v.ext = ?`).all(COMIC_EXT) as Array<{ path: string; importRoot: string }>;
  const works = new Map<string, string>();
  for (const row of rows) {
    const work = comicWorkPath(row.path, row.importRoot);
    if (work !== row.path) works.set(work, row.importRoot);
  }
  for (const [directory, importRoot] of works) {
    try {
      const book = await listComicBook(directory, false);
      if (!book.chapters.length) continue;
      const chapters = book.chapters.map(chapter => ({ dir: chapter.path, firstImage: decodeURIComponent(chapter.pages[0].slice('comic:///'.length)), pageCount: chapter.pages.length }));
      const rootId = ensureFolder(importRoot, importRoot, null);
      importComicFolders(importRoot, [{ dir: directory, firstImage: chapters[0].firstImage, pageCount: chapters.reduce((total, chapter) => total + chapter.pageCount, 0), chapters }], rootId);
    } catch (error) {
      console.warn('[comic] legacy chapters unavailable:', directory, error);
    }
  }
}

function importScannedFolder(
  importRootPath: string,
  videoFiles: string[],
  comics: ComicFolder[],
  onProgress?: ProgressCallback,
): ScanResult {
  const result = importVideoFiles(importRootPath, videoFiles, onProgress);

  if (comics.length > 0) {
    const db = getDb();
    const rootRow = db.prepare('SELECT id FROM folders WHERE path = ?').get(importRootPath) as { id: number } | undefined;
    const rootId = rootRow?.id ?? ensureFolder(importRootPath, importRootPath, null);
    const newComics = importComicFolders(importRootPath, comics, rootId);
    result.newVideos += newComics;
    result.totalVideos = (db.prepare('SELECT COUNT(*) as c FROM videos').get() as { c: number }).c;
    result.folders = (db.prepare('SELECT COUNT(*) as c FROM folders').get() as { c: number }).c;
    result.tags = (db.prepare('SELECT COUNT(*) as c FROM tags').get() as { c: number }).c;
  }
  return result;
}

// 导入一个文件夹（视频/音频/小说 + 漫画）
export function importFolder(importRootPath: string, onProgress?: ProgressCallback): ScanResult {
  console.log('[scanner] Importing folder:', importRootPath);

  const videoFiles = collectVideoFiles(importRootPath);
  const comics = groupComicFolders(collectComicFolders(importRootPath), importRootPath);
  console.log('[scanner] Found', videoFiles.length, 'media files and', comics.length, 'comic folders');

  return importScannedFolder(importRootPath, videoFiles, comics, onProgress);
}

function isPathInsideRoot(targetPath: string, rootPath: string): boolean {
  const target = path.resolve(targetPath);
  const root = path.resolve(rootPath);
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function pathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function cleanupStaleRecords(importRootPath: string, validComicPaths: Set<string>) {
  const db = getDb();
  const like = importRootPath + path.sep + '%';
  const rows = db.prepare(`
    SELECT id, path, ext, thumbnail_path
    FROM videos
    WHERE path = ? OR path LIKE ?
  `).all(importRootPath, like) as Array<{
    id: number;
    path: string;
    ext: string | null;
    thumbnail_path: string | null;
  }>;

  const stale = rows.filter((row) => {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(row.path);
    } catch {
      return true;
    }
    if (row.ext?.toLowerCase() === COMIC_EXT) {
      return !stat.isDirectory() || !validComicPaths.has(pathKey(row.path));
    }
    return !stat.isFile();
  });
  if (stale.length === 0) return { deletedFiles: 0, deletedThumbnailUrls: [] as string[] };

  const ids = stale.map((row) => row.id);
  const thumbnailUrls = stale
    .map((row) => row.thumbnail_path)
    .filter(Boolean) as string[];
  const tx = db.transaction(() => {
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500);
      const placeholders = batch.map(() => '?').join(',');
      db.prepare(`DELETE FROM video_organize_categories WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM video_tags WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM videos WHERE id IN (${placeholders})`).run(...batch);
    }
    db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM video_tags)').run();
  });
  tx();

  return { deletedFiles: stale.length, deletedThumbnailUrls: thumbnailUrls };
}

async function cleanupStaleRecordsResponsive(importRootPath: string, validComicPaths: Set<string>) {
  const db = getDb();
  const like = (importRootPath + path.sep).replace(/[!%_]/g, (ch) => `!${ch}`) + '%';
  const rows = db.prepare(`
    SELECT id, path, ext, thumbnail_path FROM videos WHERE path = ? OR path LIKE ? ESCAPE '!'
  `).all(importRootPath, like) as Array<{ id: number; path: string; ext: string | null; thumbnail_path: string | null }>;
  const stale: typeof rows = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    try {
      const stat = await fs.promises.stat(row.path);
      if (row.ext?.toLowerCase() === COMIC_EXT
        ? (!stat.isDirectory() || !validComicPaths.has(pathKey(row.path)))
        : !stat.isFile()) stale.push(row);
    } catch {
      stale.push(row);
    }
    if ((index + 1) % 200 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const thumbnailUrls = stale.map((row) => row.thumbnail_path).filter(Boolean) as string[];
  const ids = stale.map((row) => row.id);
  for (let offset = 0; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    const placeholders = batch.map(() => '?').join(',');
    db.transaction(() => {
      db.prepare(`DELETE FROM video_organize_categories WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM video_tags WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM videos WHERE id IN (${placeholders})`).run(...batch);
    })();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  if (ids.length > 0) db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM video_tags)').run();
  return { deletedFiles: stale.length, deletedThumbnailUrls: thumbnailUrls };
}

// 整理后文件可能已经移出原导入根目录。对已挂载磁盘上的失效记录也做一次清理；
// 未挂载磁盘上的记录保留，避免用户只是暂时拔出了移动硬盘就丢失库内信息。
function cleanupMissingRecordsOnMountedVolumes() {
  const db = getDb();
  const rows = db.prepare('SELECT id, path, thumbnail_path FROM videos').all() as Array<{
    id: number;
    path: string;
    thumbnail_path: string | null;
  }>;
  const stale = rows.filter((row) => {
    if (!path.isAbsolute(row.path)) return false;
    try {
      if (fs.existsSync(row.path)) return false;
      const root = path.parse(row.path).root;
      return Boolean(root && fs.existsSync(root));
    } catch {
      return false;
    }
  });
  if (stale.length === 0) return { deletedFiles: 0, deletedThumbnailUrls: [] as string[] };

  const ids = stale.map((row) => row.id);
  const thumbnailUrls = stale.map((row) => row.thumbnail_path).filter(Boolean) as string[];
  const tx = db.transaction(() => {
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500);
      const placeholders = batch.map(() => '?').join(',');
      db.prepare(`DELETE FROM video_organize_categories WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM video_tags WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM videos WHERE id IN (${placeholders})`).run(...batch);
    }
    db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM video_tags)').run();
  });
  tx();
  return { deletedFiles: stale.length, deletedThumbnailUrls: thumbnailUrls };
}

async function cleanupMissingRecordsOnMountedVolumesResponsive() {
  const db = getDb();
  const rows = db.prepare('SELECT id, path, thumbnail_path FROM videos').all() as Array<{
    id: number; path: string; thumbnail_path: string | null;
  }>;
  const stale: typeof rows = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (path.isAbsolute(row.path)) {
      try {
        if (!await fs.promises.access(row.path).then(() => true, () => false)) {
          const root = path.parse(row.path).root;
          if (root && fs.existsSync(root)) stale.push(row);
        }
      } catch { /* keep uncertain paths */ }
    }
    if ((index + 1) % 200 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const ids = stale.map((row) => row.id);
  const thumbnailUrls = stale.map((row) => row.thumbnail_path).filter(Boolean) as string[];
  for (let offset = 0; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    const placeholders = batch.map(() => '?').join(',');
    db.transaction(() => {
      db.prepare(`DELETE FROM video_organize_categories WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM video_tags WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM videos WHERE id IN (${placeholders})`).run(...batch);
    })();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  if (ids.length > 0) db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM video_tags)').run();
  return { deletedFiles: stale.length, deletedThumbnailUrls: thumbnailUrls };
}

function cleanupEmptyFolders(importRootPaths: Set<string>) {
  const db = getDb();
  const allFolders = db.prepare(`
    SELECT id, path
    FROM folders
    ORDER BY length(path) DESC
  `).all() as Array<{ id: number; path: string }>;
  const rootPaths = Array.from(importRootPaths);

  const candidates = allFolders.filter((folder) => (
    rootPaths.some((rootPath) => isPathInsideRoot(folder.path, rootPath))
  ));

  const removeEmpty = db.transaction(() => {
    for (const folder of candidates) {
      if (importRootPaths.has(pathKey(folder.path))) continue;
      const hasFiles = db.prepare('SELECT 1 FROM videos WHERE folder_id = ? LIMIT 1').get(folder.id);
      if (hasFiles) continue;
      const hasChildren = db.prepare('SELECT 1 FROM folders WHERE parent_id = ? LIMIT 1').get(folder.id);
      if (hasChildren) continue;
      db.prepare('DELETE FROM hidden_folder_paths WHERE path = ?').run(folder.path);
      db.prepare('DELETE FROM folders WHERE id = ?').run(folder.id);
    }
  });
  removeEmpty();
}

// 根据数据库中保存的导入根目录重新扫描硬盘，增量发现新增文件并清理已删除记录。
// 同路径记录只更新文件元数据，不触碰收藏、删除标记和整理分类。
export async function refreshImportedFolders(onProgress?: ProgressCallback): Promise<RefreshResult> {
  const db = getDb();
  const roots = db.prepare(`
    SELECT id, path
    FROM folders
    WHERE id = import_root_id OR (import_root_id IS NULL AND parent_id IS NULL)
    ORDER BY length(path) ASC
  `).all() as Array<{ id: number; path: string }>;

  const rootCandidates = Array.from(
    new Map(
      roots.map((root) => [path.resolve(root.path), { ...root, resolvedPath: path.resolve(root.path) }]),
    ).values(),
  ).sort((a, b) => a.resolvedPath.length - b.resolvedPath.length);
  // 如果同时导入了父目录和子目录，父目录扫描已经覆盖子目录，避免重复扫描和重复生成缩略图。
  const uniqueRoots = rootCandidates.filter((root, index) => (
    !rootCandidates.slice(0, index).some((parent) => (
      isPathInsideRoot(root.resolvedPath, parent.resolvedPath)
    ))
  ));
  const rootPaths = new Set(uniqueRoots.map((root) => pathKey(root.resolvedPath)));
  const missingRoots: string[] = [];
  let refreshedRoots = 0;
  let scannedFiles = 0;
  let newFiles = 0;
  let deletedFiles = 0;
  const deletedThumbnailUrls: string[] = [];
  const scanPlans: Array<{
    root: typeof uniqueRoots[number];
    files: string[];
    comics: ComicFolder[];
  }> = [];

  for (const root of uniqueRoots) {
    try {
      const rootStat = await fs.promises.stat(root.path).catch(() => null);
      if (!rootStat?.isDirectory()) {
        missingRoots.push(root.path);
        continue;
      }
      scanPlans.push({
        root,
        ...await collectMediaFilesForRefresh(root.path),
      });
    } catch {
      missingRoots.push(root.path);
    }
  }

  const progressTotal = scanPlans.reduce((total, plan) => total + plan.files.length, 0);
  let progressCurrent = 0;

  for (const plan of scanPlans) {
    const { root, files, comics } = plan;
    const imported = await importScannedFolderResponsive(root.path, files, comics, (current, _total, file) => {
      onProgress?.(progressCurrent + current, progressTotal, file);
    });
    progressCurrent += files.length;
    scannedFiles += files.length + comics.length;
    newFiles += imported;
    refreshedRoots++;

    const validComicPaths = new Set(comics.map((comic) => pathKey(comic.dir)));
    const cleanup = await cleanupStaleRecordsResponsive(root.path, validComicPaths);
    deletedFiles += cleanup.deletedFiles;
    deletedThumbnailUrls.push(...cleanup.deletedThumbnailUrls);
  }

  const movedPathCleanup = await cleanupMissingRecordsOnMountedVolumesResponsive();
  deletedFiles += movedPathCleanup.deletedFiles;
  deletedThumbnailUrls.push(...movedPathCleanup.deletedThumbnailUrls);

  cleanupEmptyFolders(rootPaths);
  return {
    roots: uniqueRoots.length,
    refreshedRoots,
    missingRoots,
    scannedFiles,
    newFiles,
    deletedFiles,
    deletedThumbnailUrls,
  };
}

// 只扫描已有导入根目录下的指定子目录。
// 这些目录沿用原导入根目录，不会被登记成新的独立导入根目录。
export function refreshImportedSubfolders(
  folderPaths: string[],
  onProgress?: ProgressCallback,
  cleanupRootPaths: string[] = [],
): ImportedSubfoldersResult {
  const db = getDb();
  const uniquePaths = Array.from(
    new Map(
      folderPaths
        .map((folderPath) => path.resolve(folderPath))
        .map((folderPath) => [pathKey(folderPath), folderPath] as const),
    ).values(),
  ).sort((a, b) => a.length - b.length);

  // 目录之间存在包含关系时，只扫描外层目录，避免重复导入和重复生成缩略图。
  const effectivePaths = uniquePaths.filter((folderPath, index) => (
    !uniquePaths.slice(0, index).some((parentPath) => (
      isPathInsideRoot(folderPath, parentPath)
    ))
  ));

  const scanPlans: Array<{
    folderPath: string;
    importRootPath: string;
    files: string[];
    comics: ComicFolder[];
  }> = [];
  const missingFolders: string[] = [];

  for (const folderPath of effectivePaths) {
    const folder = db.prepare(`
      SELECT f.path, root.path as import_root_path
      FROM folders f
      LEFT JOIN folders root ON root.id = f.import_root_id
      WHERE f.path = ?
    `).get(folderPath) as { path: string; import_root_path: string | null } | undefined;

    if (!folder?.import_root_path) {
      missingFolders.push(folderPath);
      continue;
    }

    try {
      if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
        missingFolders.push(folderPath);
        continue;
      }
      const comicScope = comicWorkPath(folderPath, folder.import_root_path);
      scanPlans.push({
        folderPath,
        importRootPath: folder.import_root_path,
        files: collectVideoFiles(folderPath),
        comics: groupComicFolders(collectComicFolders(comicScope), folder.import_root_path),
      });
    } catch {
      missingFolders.push(folderPath);
    }
  }

  const progressTotal = scanPlans.reduce((total, plan) => total + plan.files.length, 0);
  let progressCurrent = 0;
  let scannedFiles = 0;
  let newFiles = 0;

  for (const plan of scanPlans) {
    const result = importScannedFolder(plan.importRootPath, plan.files, plan.comics, (current, _total, file) => {
      onProgress?.(progressCurrent + current, progressTotal, file);
    });
    progressCurrent += plan.files.length;
    scannedFiles += plan.files.length + plan.comics.length;
    newFiles += result.newVideos;
  }

  cleanupEmptyFolders(new Set(
    [
      ...scanPlans.map((plan) => pathKey(plan.importRootPath)),
      ...cleanupRootPaths.map((rootPath) => pathKey(rootPath)),
    ],
  ));
  return {
    folders: effectivePaths.length,
    refreshedFolders: scanPlans.length,
    missingFolders,
    scannedFiles,
    newFiles,
  };
}

// 导入用户直接选择的视频文件
export function importFiles(filePaths: string[], onProgress?: ProgressCallback): ScanResult {
  const videoFiles = filePaths.filter(isVideoFile);
  console.log('[scanner] Importing files:', videoFiles.length);

  const groups = new Map<string, string[]>();
  for (const filePath of videoFiles) {
    const dir = path.dirname(filePath);
    const files = groups.get(dir) ?? [];
    files.push(filePath);
    groups.set(dir, files);
  }

  let completed = 0;
  const results: ScanResult[] = [];
  for (const [dir, files] of groups.entries()) {
    const result = importVideoFiles(dir, files, (groupCurrent, _groupTotal, file) => {
      onProgress?.(completed + groupCurrent, videoFiles.length, file);
    });
    completed += files.length;
    results.push(result);
  }

  const last = results[results.length - 1];
  return last ?? {
    importRootPath: process.cwd(),
    totalVideos: 0,
    newVideos: 0,
    folders: 0,
    tags: 0,
  };
}
