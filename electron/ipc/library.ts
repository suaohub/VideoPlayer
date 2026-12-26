import { app, dialog, ipcMain } from 'electron';
import { existsSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { appendFileSync } from 'node:fs';
import { unlink as unlinkAsync } from 'fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'path';
import type { CacheCategoryKey } from '../../src/types';
import { attachAudioCaptionFlags } from '../audioTranscription';
import { clearCacheCategory, getCacheUsageSummary } from '../cacheManager';
import { getDb } from '../db';
import { deleteDirectoryVerified } from '../deleteDirectory';
import { stopFolderWatchers, syncFolderWatchers } from '../folderWatcher';
import { getMediaLibraryHealth } from '../health';
import { clearAllSequenceCache } from '../introOutroTrim';
import { isAudioFile, type MediaType } from '../media';
import { invalidateLibraryPathCache } from '../pathGuard';
import {
  batchUnfavorite,
  batchUnmarkForDeletion,
  deleteFolderCascade,
  deleteTag,
  deleteVideoRecords,
  exportMarkedForDeletionList,
  getAllTags,
  getFavoritedCount,
  getFolderDeleteTargets,
  getFolderTree,
  getHiddenFolders,
  getMarkedForDeletionCount,
  getSetting,
  getUnfavoritedFileCandidatesInFolder,
  getVideoCount,
  getVideoDeleteTargets,
  getVideos,
  isFolderLocked,
  setFolderHidden,
  setFolderLocked,
  toggleFavorite,
  toggleMarkedForDeletion,
  type VideoFilter,
} from '../queries';
import {
  backfillMissingThumbnails,
  importFiles,
  importFolder,
  refreshImportedFolders,
} from '../scanner';
import { buildThumbnailAsync, getThumbnailDir, thumbnailFilePathFromUrl } from '../thumbnail';
import {
  clearAllThumbnailFailures,
  clearThumbnailFailure,
  getThumbnailFailures,
  recordThumbnailFailure,
} from '../thumbnailFailures';
import {
  generateMetadataFullSpeed,
  getThumbnailProgress,
  setThumbnailGenerationBoost,
  setThumbnailGenerationPaused,
} from '../thumbnailQueue';
import type { IpcContext } from './context';
import { cleanupEmptyVideoFolders } from './organize';

let refreshingImportedFolders = false;

export function registerLibraryIpc(ctx: IpcContext): void {
  // ---------- 导入与刷新 ----------
  ipcMain.handle('select-import-source', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return { canceled: true, kind: 'none', paths: [] };

    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['导入视频文件', '导入文件夹', '取消'],
      defaultId: 0,
      cancelId: 2,
      title: '导入媒体',
      message: '请选择导入方式',
      detail: '选择“导入视频文件”可以看到并多选视频；选择“导入文件夹”会扫描整个文件夹。',
    });

    if (choice.response === 2) return { canceled: true, kind: 'none', paths: [] };
    if (choice.response === 1) {
      const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory', 'multiSelections'],
      });
      return { canceled: result.canceled, kind: 'folders', paths: result.filePaths };
    }

    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Media files', extensions: ['mp4', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'ts', 'webm', 'm4v', 'mpg', 'mpeg', 'rmvb', '3gp', 'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma', 'txt', 'epub', 'cbz'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return { canceled: result.canceled, kind: 'files', paths: result.filePaths };
  });

  ipcMain.handle('select-folders', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return { canceled: true, paths: [] };
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'multiSelections'],
    });
    return { canceled: result.canceled, paths: result.filePaths };
  });

  ipcMain.handle('select-video-files', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return { canceled: true, paths: [] };
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Media files', extensions: ['mp4', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'ts', 'webm', 'm4v', 'mpg', 'mpeg', 'rmvb', '3gp', 'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma', 'txt', 'epub', 'cbz'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return { canceled: result.canceled, paths: result.filePaths };
  });

  ipcMain.handle('import-folders', async (_event, folderPaths: string[]) => {
    const results = [];
    for (const folderPath of folderPaths) {
      const result = importFolder(folderPath, (current, total, file) => {
        ctx.getMainWindow()?.webContents.send('import-progress', { current, total, file, folderPath });
      });
      results.push(result);
    }
    ctx.getMainWindow()?.webContents.send('import-done');
    invalidateLibraryPathCache();
    if (getSetting('autoWatchFolders') === '1') syncFolderWatchers(true, ctx.notifyLibraryAutoSynced);
    return results;
  });

  ipcMain.handle('refresh-imported-folders', async () => {
    if (refreshingImportedFolders) {
      return { success: false, error: '正在刷新，请稍候' };
    }

    refreshingImportedFolders = true;
    try {
      setThumbnailGenerationPaused(true);
      const result = await refreshImportedFolders((current, total, file) => {
        ctx.getMainWindow()?.webContents.send('import-progress', {
          current,
          total,
          file,
          folderPath: '',
        });
      });

      for (const url of result.deletedThumbnailUrls) {
        const file = thumbnailFilePathFromUrl(url);
        if (file && existsSync(file)) {
          try { unlinkSync(file); } catch { /* 缩略图清理失败不阻断刷新 */ }
        }
      }

      return { success: true, ...result };
    } catch (error) {
      console.error('[refresh-imported-folders] failed:', error);
      return { success: false, error: String(error) };
    } finally {
      setThumbnailGenerationPaused(false);
      refreshingImportedFolders = false;
    }
  });

  ipcMain.handle('import-video-files', async (_event, filePaths: string[]) => {
    const result = importFiles(filePaths, (current, total, file) => {
      ctx.getMainWindow()?.webContents.send('import-progress', { current, total, file, folderPath: '' });
    });
    ctx.getMainWindow()?.webContents.send('import-done');
    invalidateLibraryPathCache();
    return [result];
  });

  // ---------- 查询与目录状态 ----------
  ipcMain.handle('get-tags', async (_event, mediaType?: MediaType) => getAllTags(mediaType));
  ipcMain.handle('get-folder-tree', async (_event, mediaType?: MediaType) => getFolderTree(mediaType));
  ipcMain.handle('get-hidden-folders', async () => getHiddenFolders());

  ipcMain.handle('set-folder-hidden', async (_event, folderId: number, hidden: boolean) => {
    try {
      setFolderHidden(folderId, hidden);
      return { success: true, hidden: Boolean(hidden) };
    } catch (error) {
      console.error('[set-folder-hidden] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('set-folder-locked', async (_event, folderId: number, locked: boolean) => {
    try {
      setFolderLocked(folderId, locked);
      return { success: true, locked: Boolean(locked) };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('get-videos', async (_event, filter: VideoFilter = {}) => {
    return attachAudioCaptionFlags(app.getPath('userData'), getVideos(filter));
  });

  ipcMain.handle('get-video-count', async (_event, mediaType?: MediaType) => getVideoCount(mediaType));

  ipcMain.handle('find-video-by-path', (_event, filePath: string) => {
    const pathValue = typeof filePath === 'string' ? filePath.trim() : '';
    if (!pathValue) return null;
    const row = getDb()
      .prepare('SELECT id, folder_id, path, name, ext, marked_for_deletion FROM videos WHERE path = ? COLLATE NOCASE')
      .get(pathValue) as { id: number; folder_id: number | null; path: string; name: string; ext: string; marked_for_deletion: number | null } | undefined;
    return row ?? null;
  });

  ipcMain.handle('check-removable-drives', async () => {
    const db = getDb();
    const rows = db.prepare(`
      SELECT DISTINCT SUBSTR(path, 1, 3) as drive
      FROM videos
      WHERE path LIKE '_:%'
    `).all() as { drive: string }[];

    const drives = rows.map(r => r.drive.toUpperCase());
    const mounted = drives.filter(d => existsSync(d));
    return { drives, mounted };
  });

  // ---------- 健康中心、缓存、缩略图与元数据 ----------
  ipcMain.handle('get-library-health', async () => {
    try {
      return getMediaLibraryHealth();
    } catch (error) {
      console.error('[get-library-health] failed:', error);
      throw error;
    }
  });

  ipcMain.handle('get-cache-usage', async () => {
    try {
      return await getCacheUsageSummary();
    } catch (error) {
      console.error('[get-cache-usage] failed:', error);
      throw error;
    }
  });

  ipcMain.handle('clear-cache-category', async (_event, key: CacheCategoryKey) => {
    try {
      return await clearCacheCategory(key);
    } catch (error) {
      console.error('[clear-cache-category] failed:', error);
      return { success: false, deletedFiles: 0, freedBytes: 0, error: String(error) };
    }
  });

  ipcMain.handle('generate-metadata-full-speed', (event) => {
    const sender = event.sender;
    const batch = generateMetadataFullSpeed((progress) => {
      if (!sender.isDestroyed()) sender.send('metadata-generation-progress', progress);
    });
    void batch.completion.catch((error) => {
      if (!sender.isDestroyed()) sender.send('metadata-generation-progress', {
        total: batch.total, completed: 0, failed: batch.total, active: 0, done: true, paused: false,
        error: error instanceof Error ? error.message : String(error),
      });
    });
    return { total: batch.total };
  });

  ipcMain.handle('get-thumbnail-failures', () => {
    const find = getDb().prepare('SELECT 1 FROM videos WHERE path = ? COLLATE NOCASE');
    return getThumbnailFailures(filePath => Boolean(find.get(filePath)));
  });

  ipcMain.handle('clear-thumbnail-failures', () => {
    clearAllThumbnailFailures();
    return { success: true };
  });

  ipcMain.handle('get-thumbnail-progress', () => getThumbnailProgress());

  ipcMain.handle('set-thumbnail-generation-boost', (_event, boost: boolean) => {
    setThumbnailGenerationBoost(Boolean(boost));
    return { success: true, progress: getThumbnailProgress() };
  });

  ipcMain.handle('generate-thumbnails', async (_event, boost = false) => {
    setThumbnailGenerationBoost(Boolean(boost));
    backfillMissingThumbnails(true);
    return { success: true, progress: getThumbnailProgress() };
  });

  ipcMain.handle('regenerate-thumbnail', async (_event, videoId: number) => {
    const db = getDb();
    const row = db
      .prepare('SELECT path, duration, width, height, aspect_ratio FROM videos WHERE id = ?')
      .get(videoId) as { path: string; duration: number | null; width: number | null; height: number | null; aspect_ratio: number | null } | undefined;

    if (!row) return { success: false, error: '视频记录不存在' };
    if (!existsSync(row.path)) return { success: false, error: '视频文件当前不可用' };
    if (isAudioFile(row.path)) return { success: false, error: '音频文件不需要生成缩略图' };

    try {
      const metadata = await buildThumbnailAsync(
        row.path,
        { duration: row.duration, width: row.width, height: row.height, aspect_ratio: row.aspect_ratio },
        { force: true, randomTimestamp: true },
      );
      const thumbnailPath = metadata.thumbnail_path;
      const timestamp = metadata.timestamp;

      if (!thumbnailPath) return { success: false, error: '缩略图生成失败' };

      db.prepare(`
        UPDATE videos
        SET thumbnail_path = ?,
            duration = COALESCE(?, duration),
            width = COALESCE(?, width),
            height = COALESCE(?, height),
            aspect_ratio = COALESCE(?, aspect_ratio)
        WHERE id = ?
      `).run(
        thumbnailPath,
        metadata.duration,
        metadata.width,
        metadata.height,
        metadata.aspect_ratio,
        videoId,
      );

      const refreshedThumbnailPath = `${thumbnailPath}?v=${Date.now()}`;
      ctx.getMainWindow()?.webContents.send('thumbnail-ready', {
        id: videoId,
        thumbnail_path: refreshedThumbnailPath,
        duration: metadata.duration,
        width: metadata.width,
        height: metadata.height,
        aspect_ratio: metadata.aspect_ratio,
      });

      clearThumbnailFailure(row.path);
      return { success: true, timestamp, thumbnail_path: refreshedThumbnailPath };
    } catch (error) {
      console.error('[regenerate-thumbnail] failed:', error);
      const current = db.prepare('SELECT path FROM videos WHERE id = ?').get(videoId) as { path: string } | undefined;
      if (current?.path === row.path) recordThumbnailFailure(row.path, error instanceof Error ? error.message : String(error));
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('clear-cache', async () => {
    try {
      const db = getDb();
      db.transaction(() => {
        db.prepare('DELETE FROM video_tags').run();
        db.prepare('DELETE FROM video_organize_categories').run();
        db.prepare('DELETE FROM playback_history').run();
        clearAllSequenceCache();
        db.prepare('DELETE FROM videos').run();
        db.prepare('DELETE FROM hidden_folder_paths').run();
        db.prepare('UPDATE folders SET parent_id = NULL').run();
        db.prepare('DELETE FROM folders').run();
        db.prepare('DELETE FROM tags').run();
      })();
      invalidateLibraryPathCache();
      if (getSetting('autoWatchFolders') === '1') syncFolderWatchers(true, ctx.notifyLibraryAutoSynced);

      const thumbDir = getThumbnailDir();
      let thumbCount = 0;
      if (existsSync(thumbDir)) {
        const files = readdirSync(thumbDir);
        for (const file of files) {
          unlinkSync(join(thumbDir, file));
        }
        thumbCount = files.length;
      }

      return { success: true, count: thumbCount };
    } catch (error) {
      console.error('[clear-cache] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  // ---------- 收藏、标签与删除/回收站 ----------
  ipcMain.handle('delete-folder', async (_event, folderId: number) => {
    try {
      if (isFolderLocked(folderId)) return { success: false, error: '目录已锁定，请先解锁后再操作' };
      const { thumbnailUrls, videoCount } = deleteFolderCascade(folderId);
      ctx.sendOperationProgress('delete', 0, thumbnailUrls.length, '清理缩略图');
      for (const [index, url] of thumbnailUrls.entries()) {
        const file = thumbnailFilePathFromUrl(url);
        if (file && existsSync(file)) {
          try { unlinkSync(file); } catch { /* 忽略单个文件删除失败 */ }
        }
        ctx.sendOperationProgress('delete', index + 1, thumbnailUrls.length, '清理缩略图');
      }
      invalidateLibraryPathCache();
      if (getSetting('autoWatchFolders') === '1') syncFolderWatchers(true, ctx.notifyLibraryAutoSynced);
      return { success: true, videoCount, thumbCount: thumbnailUrls.length };
    } catch (error) {
      console.error('[delete-folder] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('delete-folders-from-disk', async (_event, folderIds: number[]) => {
    const resumeWatchAfterDelete = getSetting('autoWatchFolders') === '1';
    if (resumeWatchAfterDelete) {
      stopFolderWatchers();
    }
    try {
      const requestedIds = Array.isArray(folderIds)
        ? Array.from(new Set(folderIds.filter((id) => Number.isInteger(id))))
        : [];
      const targets = getFolderDeleteTargets(requestedIds)
        .map((target) => ({ ...target, path: resolve(target.path) }))
        .sort((a, b) => a.path.length - b.path.length);

      const effectiveTargets = targets.filter((target, index) => (
        !targets.slice(0, index).some((parent) => {
          const childPath = relative(parent.path, target.path);
          return childPath === '' || (!isAbsolute(childPath) && childPath !== '..' && !childPath.startsWith(`..${sep}`));
        })
      ));
      if (effectiveTargets.some((target) => isFolderLocked(target.id))) {
        return { success: false, errors: ['所选目录或其上级目录已锁定，请先解锁后再删除。'], failedFolderIds: effectiveTargets.map((target) => target.id) };
      }
      const errors: string[] = [];
      const failedFolderIds: number[] = [];
      let deletedFolderCount = 0;
      let videoCount = 0;
      let thumbCount = 0;

      for (const [index, target] of effectiveTargets.entries()) {
        ctx.sendOperationProgress('delete', index, effectiveTargets.length, target.path);
        const resolvedTargetPath = resolve(target.path);
        const logDeletion = (status: string, error?: string) => {
          try { appendFileSync(join(app.getPath('userData'), 'folder-deletions.log'), JSON.stringify({ time: new Date().toISOString(), path: resolvedTargetPath, status, error }) + '\n', 'utf8'); } catch { /* Logging must not block deletion. */ }
        };
        if (/^[A-Za-z]:\\?$/.test(resolvedTargetPath)) {
          errors.push(`「${target.name}」：不允许删除磁盘根目录。`);
          failedFolderIds.push(target.id);
          continue;
        }

        try {
          logDeletion('started');
          await deleteDirectoryVerified(resolvedTargetPath);
          logDeletion('disk-verified-absent');
          const result = deleteFolderCascade(target.id, true);
          for (const url of result.thumbnailUrls) {
            const file = thumbnailFilePathFromUrl(url);
            if (file) {
              try { await unlinkAsync(file); } catch { /* 缩略图删除失败不阻断目录记录清理 */ }
            }
          }
          deletedFolderCount++;
          videoCount += result.videoCount;
          thumbCount += result.thumbnailUrls.length;
          logDeletion('completed');
        } catch (error) {
          logDeletion('failed', error instanceof Error ? error.message : String(error));
          failedFolderIds.push(target.id);
          errors.push(`「${target.name}」：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      ctx.sendOperationProgress('delete', effectiveTargets.length, effectiveTargets.length);
      invalidateLibraryPathCache();

      return {
        success: errors.length === 0,
        deletedFolderCount,
        videoCount,
        thumbCount,
        errors,
        failedFolderIds,
      };
    } catch (error) {
      console.error('[delete-folders-from-disk] failed:', error);
      return { success: false, errors: [], failedFolderIds: [], error: String(error) };
    } finally {
      if (resumeWatchAfterDelete) {
        syncFolderWatchers(true, ctx.notifyLibraryAutoSynced);
      }
    }
  });

  ipcMain.handle('delete-tag', async (_event, tagId: number) => {
    try {
      deleteTag(tagId);
      return { success: true };
    } catch (error) {
      console.error('[delete-tag] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('toggle-favorite', async (_event, videoId: number) => {
    try {
      const result = toggleFavorite(videoId);
      return { success: true, favorited: result.favorited };
    } catch (error) {
      console.error('[toggle-favorite] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('get-favorited-count', async (_event, mediaType?: MediaType) => {
    try {
      return getFavoritedCount(mediaType);
    } catch (error) {
      console.error('[get-favorited-count] failed:', error);
      return 0;
    }
  });

  ipcMain.handle('batch-unfavorite', async (_event, videoIds: number[]) => {
    try {
      batchUnfavorite(videoIds);
      return { success: true };
    } catch (error) {
      console.error('[batch-unfavorite] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('toggle-marked-for-deletion', async (_event, videoId: number) => {
    try {
      const result = toggleMarkedForDeletion(videoId);
      return { success: true, marked: result.marked };
    } catch (error) {
      console.error('[toggle-marked-for-deletion] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('get-marked-for-deletion-count', async () => {
    try {
      return getMarkedForDeletionCount();
    } catch (error) {
      console.error('[get-marked-for-deletion-count] failed:', error);
      return 0;
    }
  });

  ipcMain.handle('batch-unmark-for-deletion', async (_event, videoIds: number[]) => {
    try {
      batchUnmarkForDeletion(videoIds);
      return { success: true };
    } catch (error) {
      console.error('[batch-unmark-for-deletion] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('batch-delete-videos', async (_event, videoIds: number[]) => {
    try {
      const targets = getVideoDeleteTargets(videoIds);
      if (targets.some((target) => target.folder_id != null && isFolderLocked(target.folder_id))) {
        return { success: false, error: '所选文件所在目录已锁定，请先解锁后再删除' };
      }
      let deletedCount = 0;
      const errors: string[] = [];
      const deletedIds: number[] = [];
      const deletedThumbnailUrls: string[] = [];
      const targetsToDelete = [...targets].sort((a, b) => b.path.length - a.path.length);
      for (const [index, target] of targetsToDelete.entries()) {
        ctx.sendOperationProgress('delete', index, targetsToDelete.length, target.path);
        try {
          if (existsSync(target.path)) {
            const info = statSync(target.path);
            if (info.isDirectory()) {
              rmSync(target.path, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
            } else {
              unlinkSync(target.path);
            }
          }
          if (existsSync(target.path)) throw new Error('删除后文件仍然存在，可能被其他程序占用');
          deletedCount++;
          deletedIds.push(target.id);
          if (target.thumbnail_path) deletedThumbnailUrls.push(target.thumbnail_path);
        } catch (error) {
          errors.push(`${target.path}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      ctx.sendOperationProgress('delete', targetsToDelete.length, targetsToDelete.length);

      const { thumbnailUrls } = deleteVideoRecords(deletedIds);
      for (const url of new Set([...deletedThumbnailUrls, ...thumbnailUrls])) {
        const file = thumbnailFilePathFromUrl(url);
        if (file && existsSync(file)) {
          try { unlinkSync(file); } catch { /* 缩略图删除失败不阻断记录清理 */ }
        }
      }
      const folderCleanup = cleanupEmptyVideoFolders(
        targets.filter((target) => deletedIds.includes(target.id)),
      );

      return {
        success: true,
        deletedCount,
        totalCount: targets.length,
        deletedFolderCount: folderCleanup.deletedFolders.length,
        deletedFolders: folderCleanup.deletedFolders.length > 0 ? folderCleanup.deletedFolders : undefined,
        errors: errors.length > 0 ? errors : undefined,
        folderCleanupErrors: folderCleanup.errors.length > 0 ? folderCleanup.errors : undefined,
      };
    } catch (error) {
      console.error('[batch-delete-videos] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('delete-unfavorited-videos-in-folder', async (_event, folderId: number) => {
    try {
      if (isFolderLocked(folderId)) return { success: false, error: '目录已锁定，请先解锁后再操作' };
      const candidates = getUnfavoritedFileCandidatesInFolder(folderId)
        .sort((a, b) => b.path.length - a.path.length);
      const deletedIds: number[] = [];
      const errors: string[] = [];
      const thumbnailPaths = new Map<number, string | null>();

      for (const [index, candidate] of candidates.entries()) {
        ctx.sendOperationProgress('delete', index, candidates.length, candidate.path);
        try {
          if (!existsSync(candidate.path)) {
            errors.push(`${candidate.path}: 文件不存在`);
            continue;
          }
          const info = statSync(candidate.path);
          if (info.isDirectory()) {
            rmSync(candidate.path, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
          } else {
            unlinkSync(candidate.path);
          }
          deletedIds.push(candidate.id);
          thumbnailPaths.set(candidate.id, candidate.thumbnail_path);
        } catch (error) {
          errors.push(`${candidate.path}: ${error}`);
        }
      }
      ctx.sendOperationProgress('delete', candidates.length, candidates.length);

      const { thumbnailUrls, deletedCount } = deleteVideoRecords(deletedIds);
      const thumbnails = new Set([
        ...Array.from(thumbnailPaths.values()).filter(Boolean) as string[],
        ...thumbnailUrls,
      ]);
      for (const url of thumbnails) {
        const file = thumbnailFilePathFromUrl(url);
        if (file && existsSync(file)) {
          try { unlinkSync(file); } catch { /* 忽略单个缩略图删除失败 */ }
        }
      }

      return {
        success: true,
        deletedCount,
        totalCount: candidates.length,
        errors: errors.length > 0 ? errors : undefined,
      };
    } catch (error) {
      console.error('[delete-unfavorited-videos-in-folder] failed:', error);
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('export-marked-for-deletion-list', async () => {
    try {
      const names = exportMarkedForDeletionList();
      if (names.length === 0) {
        return { success: false, error: '没有标记删除的文件' };
      }

      const mainWindow = ctx.getMainWindow();
      if (!mainWindow) return { success: false, error: 'no window' };
      const result = await dialog.showSaveDialog(mainWindow, {
        defaultPath: `marked-for-deletion-${Date.now()}.txt`,
        filters: [
          { name: 'Text files', extensions: ['txt'] },
          { name: 'All files', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, error: 'canceled' };
      }

      const content = names.join('\n');
      writeFileSync(result.filePath, content, 'utf-8');

      return { success: true, path: result.filePath, count: names.length };
    } catch (error) {
      console.error('[export-marked-for-deletion-list] failed:', error);
      return { success: false, error: String(error) };
    }
  });
}
