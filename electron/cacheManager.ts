import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, rm, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { getDb } from './db';
import { thumbnailFilePathFromUrl } from './thumbnail';
import { getAudioCaptionTask } from './audioCaptionTasks';
import type { CacheBucketInfo, CacheCategoryKey, CacheUsageSummary } from '../src/types';

const SPRITE_FILE_RE = /^[a-f0-9]{40}_sprite(?:_v\d+)?\.jpg$/i;
const THUMB_FILE_RE = /^[a-f0-9]{40}\.jpg$/i;

interface DirStats {
  files: number;
  bytes: number;
}

async function measureDirectoryRecursive(dirPath: string): Promise<DirStats> {
  let files = 0;
  let bytes = 0;
  let entries: Dirent[];
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    return { files: 0, bytes: 0 };
  }
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const sub = await measureDirectoryRecursive(fullPath);
      files += sub.files;
      bytes += sub.bytes;
    } else if (entry.isFile()) {
      try {
        const info = await stat(fullPath);
        files += 1;
        bytes += info.size;
      } catch { /* file vanished */ }
    }
  }
  return { files, bytes };
}

function getReferencedThumbnailFileNames(): Set<string> {
  const referenced = new Set<string>();
  const rows = getDb()
    .prepare('SELECT path, thumbnail_path FROM videos')
    .all() as Array<{ path: string; thumbnail_path: string | null }>;

  for (const row of rows) {
    if (row.path) {
      const hash = createHash('sha1').update(row.path).digest('hex').toLowerCase();
      referenced.add(`${hash}.jpg`);
    }
    if (row.thumbnail_path?.startsWith('thumb://')) {
      const resolved = thumbnailFilePathFromUrl(row.thumbnail_path);
      if (resolved) {
        const name = resolved.split(/[\\/]/).pop()?.toLowerCase();
        if (name) referenced.add(name);
      }
    }
  }
  return referenced;
}

async function scanThumbnailsDir(thumbDir: string): Promise<{
  activeFiles: number;
  activeBytes: number;
  orphanFiles: string[];
  orphanBytes: number;
  spriteFiles: string[];
  spriteBytes: number;
}> {
  const referenced = getReferencedThumbnailFileNames();
  let activeFiles = 0;
  let activeBytes = 0;
  const orphanFiles: string[] = [];
  let orphanBytes = 0;
  const spriteFiles: string[] = [];
  let spriteBytes = 0;

  let entries: Dirent[];
  try {
    entries = await readdir(thumbDir, { withFileTypes: true });
  } catch {
    return { activeFiles, activeBytes, orphanFiles, orphanBytes, spriteFiles, spriteBytes };
  }

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = join(thumbDir, entry.name);
    let size = 0;
    try {
      size = (await stat(fullPath)).size;
    } catch {
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (SPRITE_FILE_RE.test(lower)) {
      spriteFiles.push(fullPath);
      spriteBytes += size;
    } else if (lower.includes('.tmp.')) {
      orphanFiles.push(fullPath);
      orphanBytes += size;
    } else if (THUMB_FILE_RE.test(lower)) {
      if (referenced.has(lower)) {
        activeFiles += 1;
        activeBytes += size;
      } else {
        orphanFiles.push(fullPath);
        orphanBytes += size;
      }
    }
  }

  return { activeFiles, activeBytes, orphanFiles, orphanBytes, spriteFiles, spriteBytes };
}

async function findStaleTempPaths(userDataPath: string): Promise<{ paths: string[]; files: number; bytes: number }> {
  const paths: string[] = [];
  let files = 0;
  let bytes = 0;
  const captionTask = getAudioCaptionTask();
  const captionActive = captionTask?.status === 'running' || captionTask?.status === 'canceling';
  if (captionActive) return { paths, files, bytes };

  const checks: Array<{ dir: string; match: (name: string) => boolean }> = [
    { dir: join(userDataPath, 'audio-captions'), match: (n) => n.startsWith('.working-') },
    { dir: join(userDataPath, 'media-tools', 'whisper'), match: (n) => n.startsWith('.staging-') || (n.startsWith('.whisper-') && n.endsWith('.zip')) },
  ];

  for (const { dir, match } of checks) {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!match(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      paths.push(fullPath);
      if (entry.isDirectory()) {
        const sub = await measureDirectoryRecursive(fullPath);
        files += Math.max(1, sub.files);
        bytes += sub.bytes;
      } else if (entry.isFile()) {
        try {
          bytes += (await stat(fullPath)).size;
          files += 1;
        } catch { /* ignore */ }
      }
    }
  }
  return { paths, files, bytes };
}

export async function getCacheUsageSummary(): Promise<CacheUsageSummary> {
  const userDataPath = app.getPath('userData');
  const thumbDir = join(userDataPath, 'thumbnails');
  const comicCacheDir = join(userDataPath, 'comic-reading-cache');
  const whisperDir = join(userDataPath, 'media-tools', 'whisper');

  const [thumbScan, staleTemps, comicStats, whisperStats] = await Promise.all([
    scanThumbnailsDir(thumbDir),
    findStaleTempPaths(userDataPath),
    measureDirectoryRecursive(comicCacheDir),
    measureDirectoryRecursive(whisperDir),
  ]);

  const orphanCount = thumbScan.orphanFiles.length + staleTemps.files;
  const orphanBytes = thumbScan.orphanBytes + staleTemps.bytes;

  const buckets: CacheBucketInfo[] = [
    {
      key: 'orphanThumbnails',
      label: '孤儿缩略图与临时残片',
      description: '已删除视频遗留的缩略图、中断生成的临时文件与残余工作目录，清理零副作用。',
      files: orphanCount,
      bytes: orphanBytes,
    },
    {
      key: 'hoverSprites',
      label: '悬停预览雪碧图缓存',
      description: '鼠标悬停预览视频进度时生成的拼接长图；清理后再次悬停会自动按需重新生成。',
      files: thumbScan.spriteFiles.length,
      bytes: thumbScan.spriteBytes,
    },
    {
      key: 'comicCache',
      label: '漫画读图优化缓存',
      description: '漫画阅读器为加速翻页生成的预处理图片缓存；清理后再次阅读会自动重建。',
      files: comicStats.files,
      bytes: comicStats.bytes,
    },
    {
      key: 'whisperCache',
      label: '本地语音识别引擎与模型',
      description: '音频转文字下载的 Whisper CUDA/CPU 引擎与语音模型；清理后再次识别会自动重新下载。',
      files: whisperStats.files,
      bytes: whisperStats.bytes,
    },
  ];

  const totalBytes = thumbScan.activeBytes + buckets.reduce((sum, b) => sum + b.bytes, 0);
  const totalFiles = thumbScan.activeFiles + buckets.reduce((sum, b) => sum + b.files, 0);

  return {
    checkedAt: Date.now(),
    totalBytes,
    totalFiles,
    activeThumbnailsBytes: thumbScan.activeBytes,
    activeThumbnailsFiles: thumbScan.activeFiles,
    buckets,
  };
}

export async function clearCacheCategory(
  key: CacheCategoryKey,
): Promise<{ success: boolean; deletedFiles: number; freedBytes: number; error?: string }> {
  const userDataPath = app.getPath('userData');
  const thumbDir = join(userDataPath, 'thumbnails');

  if (key === 'orphanThumbnails') {
    const [thumbScan, staleTemps] = await Promise.all([
      scanThumbnailsDir(thumbDir),
      findStaleTempPaths(userDataPath),
    ]);
    let deletedFiles = 0;
    let freedBytes = 0;
    for (const filePath of thumbScan.orphanFiles) {
      try {
        const size = (await stat(filePath)).size;
        await unlink(filePath);
        deletedFiles += 1;
        freedBytes += size;
      } catch { /* already gone */ }
    }
    for (const tempPath of staleTemps.paths) {
      try {
        const info = await stat(tempPath);
        const stats = info.isDirectory() ? await measureDirectoryRecursive(tempPath) : { files: 1, bytes: info.size };
        await rm(tempPath, { recursive: true, force: true });
        deletedFiles += Math.max(1, stats.files);
        freedBytes += stats.bytes;
      } catch { /* ignore */ }
    }
    return { success: true, deletedFiles, freedBytes };
  }

  if (key === 'hoverSprites') {
    const thumbScan = await scanThumbnailsDir(thumbDir);
    let deletedFiles = 0;
    let freedBytes = 0;
    for (const filePath of thumbScan.spriteFiles) {
      try {
        const size = (await stat(filePath)).size;
        await unlink(filePath);
        deletedFiles += 1;
        freedBytes += size;
      } catch { /* already gone */ }
    }
    return { success: true, deletedFiles, freedBytes };
  }

  if (key === 'comicCache') {
    const comicCacheDir = join(userDataPath, 'comic-reading-cache');
    const before = await measureDirectoryRecursive(comicCacheDir);
    await rm(comicCacheDir, { recursive: true, force: true });
    return { success: true, deletedFiles: before.files, freedBytes: before.bytes };
  }

  if (key === 'whisperCache') {
    const captionTask = getAudioCaptionTask();
    if (captionTask && (captionTask.status === 'running' || captionTask.status === 'canceling')) {
      return { success: false, deletedFiles: 0, freedBytes: 0, error: '音频转文字任务正在运行，请先停止后再清理引擎与模型' };
    }
    const whisperDir = join(userDataPath, 'media-tools', 'whisper');
    const before = await measureDirectoryRecursive(whisperDir);
    await rm(whisperDir, { recursive: true, force: true });
    return { success: true, deletedFiles: before.files, freedBytes: before.bytes };
  }

  return { success: false, deletedFiles: 0, freedBytes: 0, error: '未知的缓存分类' };
}
