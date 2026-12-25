import { dialog, ipcMain } from 'electron';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync } from 'fs';
import { isAbsolute, join, parse, relative, resolve, sep } from 'path';
import { getDb } from '../db';
import { stopFolderWatchers, syncFolderWatchers } from '../folderWatcher';
import { isVideoFile } from '../media';
import { invalidateLibraryPathCache } from '../pathGuard';
import {
  batchDeleteOrganizeCategories,
  batchSetVideoOrganizeCategory,
  createOrganizeCategory,
  deleteOrganizeCategory,
  deleteVideoRecords,
  getAllOrganizeCandidates,
  getOrCreateOrganizeFolder,
  getOrganizeCandidatesInFolders,
  getOrganizeCategories,
  getSetting,
  isFolderLocked,
  renameOrganizeCategory,
  reorderOrganizeCategories,
  setOrganizeCategoryEnabled,
  setVideoOrganizeCategory,
  updateVideoPath,
} from '../queries';
import { refreshImportedSubfolders } from '../scanner';
import { thumbnailFilePathFromUrl } from '../thumbnail';
import { setThumbnailGenerationPaused } from '../thumbnailQueue';
import type { IpcContext } from './context';

const DRIVE_ORGANIZE_FOLDER_NAME = '整理';

function isPathWithin(childPath: string, parentPath: string): boolean {
  const relativePath = relative(resolve(parentPath), resolve(childPath));
  return relativePath === ''
    || (!isAbsolute(relativePath) && relativePath !== '..' && !relativePath.startsWith(`..${sep}`));
}

function pathVolumeKey(filePath: string): string {
  return parse(resolve(filePath)).root.toLowerCase();
}

function pathVolumeRoot(filePath: string): string {
  return parse(resolve(filePath)).root;
}

function isSamePath(firstPath: string, secondPath: string): boolean {
  const first = resolve(firstPath);
  const second = resolve(secondPath);
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

function getDriveOrganizeRoot(sourcePath: string, configuredDestinationRoot?: string): string {
  const existingRoot = join(pathVolumeRoot(sourcePath), DRIVE_ORGANIZE_FOLDER_NAME);
  if (existsSync(existingRoot) && statSync(existingRoot).isDirectory()) return existingRoot;
  const configuredBaseName = configuredDestinationRoot
    ? parse(configuredDestinationRoot).base.trim()
    : '';
  const fallbackName = configuredBaseName || DRIVE_ORGANIZE_FOLDER_NAME;
  return join(pathVolumeRoot(sourcePath), fallbackName);
}

export function removeEmptyFolderRecords(folderPaths: string[]): void {
  if (folderPaths.length === 0) return;
  const db = getDb();
  const uniquePaths = Array.from(new Map(
    folderPaths
      .map((folderPath) => resolve(folderPath))
      .map((folderPath) => [process.platform === 'win32' ? folderPath.toLowerCase() : folderPath, folderPath] as const),
  ).values()).sort((first, second) => second.length - first.length);
  const remove = db.transaction(() => {
    for (const folderPath of uniquePaths) {
      const folder = db.prepare(`
        SELECT id
        FROM folders
        WHERE path = ? COLLATE NOCASE
        LIMIT 1
      `).get(folderPath) as { id: number } | undefined;
      if (!folder) continue;
      const hasVideos = db.prepare('SELECT 1 FROM videos WHERE folder_id = ? LIMIT 1').get(folder.id);
      if (hasVideos) continue;
      const hasChildren = db.prepare('SELECT 1 FROM folders WHERE parent_id = ? LIMIT 1').get(folder.id);
      if (hasChildren) continue;
      db.prepare('DELETE FROM hidden_folder_paths WHERE path = ? COLLATE NOCASE').run(folderPath);
      db.prepare('DELETE FROM folders WHERE id = ?').run(folder.id);
    }
  });
  remove();
}

/**
 * 删除视频后，只清理本次成功删除的视频所属目录。
 * 只要目录实际变为空目录就可以清理；磁盘根目录始终保留，避免误删整个盘符。
 */
export function cleanupEmptyVideoFolders(targets: Array<{
  folder_path: string | null;
  folder_is_import_root: number;
}>): { deletedFolders: string[]; errors: string[] } {
  const folderCandidates = Array.from(new Map(
    targets
      .filter((target) => Boolean(target.folder_path))
      .map((target) => {
        const folderPath = resolve(target.folder_path as string);
        const key = process.platform === 'win32' ? folderPath.toLowerCase() : folderPath;
        return [key, folderPath] as const;
      }),
  ).values()).sort((first, second) => second.length - first.length);
  const deletedFolders: string[] = [];
  const errors: string[] = [];

  for (const folderPath of folderCandidates) {
    if (isSamePath(folderPath, pathVolumeRoot(folderPath))) continue;
    if (!existsSync(folderPath)) continue;

    try {
      if (!statSync(folderPath).isDirectory()) continue;
      if (readdirSync(folderPath).length !== 0) continue;
      rmdirSync(folderPath);
      if (existsSync(folderPath)) {
        errors.push(`${folderPath}: 删除后文件夹仍然存在，可能被其他程序占用`);
        continue;
      }
      deletedFolders.push(folderPath);
    } catch (error) {
      errors.push(`${folderPath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (deletedFolders.length > 0) {
    removeEmptyFolderRecords(deletedFolders);
  }
  return { deletedFolders, errors };
}

export function registerOrganizeIpc(ctx: IpcContext): void {
  ipcMain.handle('select-organize-output-folder', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return { canceled: true, path: null };
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: '选择整理输出目录',
    });
    return {
      canceled: result.canceled,
      path: result.canceled ? null : (result.filePaths[0] ?? null),
    };
  });

  ipcMain.handle('get-organize-categories', async () => getOrganizeCategories());

  ipcMain.handle('create-organize-category', async (_event, name: string) => {
    try {
      return { success: true, category: createOrganizeCategory(name) };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('rename-organize-category', async (_event, categoryId: number, name: string) => {
    try {
      renameOrganizeCategory(categoryId, name);
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('delete-organize-category', async (_event, categoryId: number) => {
    try {
      deleteOrganizeCategory(categoryId);
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('batch-delete-organize-categories', async (_event, categoryIds: number[]) => {
    try {
      const deletedCount = batchDeleteOrganizeCategories(Array.isArray(categoryIds) ? categoryIds : []);
      return { success: true, deletedCount };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('reorder-organize-categories', async (_event, categoryIds: number[]) => {
    try {
      reorderOrganizeCategories(categoryIds);
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('set-organize-category-enabled', async (_event, categoryId: number, enabled: boolean) => {
    try {
      setOrganizeCategoryEnabled(categoryId, enabled);
      return { success: true, enabled: Boolean(enabled) };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('set-video-organize-category', async (_event, videoId: number, categoryId: number | null) => {
    try {
      setVideoOrganizeCategory(videoId, categoryId);
      return { success: true, categoryId };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('batch-set-video-organize-category', async (_event, videoIds: number[], categoryId: number | null) => {
    try {
      const updatedCount = batchSetVideoOrganizeCategory(
        Array.isArray(videoIds) ? videoIds : [],
        categoryId,
      );
      return { success: true, categoryId, updatedCount };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('organize-folders', async (_event, folderIds: number[], destinationRootPath?: string, confirmExisting = false) => {
    const resumeWatchAfterOrganize = getSetting('autoWatchFolders') === '1';
    if (resumeWatchAfterOrganize) {
      stopFolderWatchers();
    }
    try {
      const requestedIds = Array.isArray(folderIds)
        ? Array.from(new Set(folderIds.filter((id) => Number.isInteger(id))))
        : [];
      const selectedFolders = requestedIds.length > 0
        ? (() => {
          const idPlaceholders = requestedIds.map(() => '?').join(',');
          return getDb().prepare(`
            SELECT id, path
            FROM folders
            WHERE id IN (${idPlaceholders})
          `).all(...requestedIds) as Array<{ id: number; path: string }>;
        })()
        : getDb().prepare(`
          SELECT id, path
          FROM folders
          WHERE parent_id IS NULL
          ORDER BY path COLLATE NOCASE
        `).all() as Array<{ id: number; path: string }>;
      if (selectedFolders.length === 0) {
        return { success: false, error: requestedIds.length > 0 ? '整理目录不存在' : '没有可整理的媒体目录' };
      }

      const sourceFolders = selectedFolders
        .map((folder) => ({ ...folder, path: resolve(folder.path) }))
        .sort((a, b) => a.path.length - b.path.length)
        .filter((folder, index, all) => (
          !all.slice(0, index).some((parent) => isPathWithin(folder.path, parent.path))
        ));
      const sourceFolderIds = sourceFolders.map((folder) => folder.id);
      const cleanupBoundaryPaths = sourceFolders.map((folder) => resolve(folder.path));
      const sourceCleanupPathMap = new Map<string, string>();
      const addSourceCleanupPathChain = (sourcePath: string) => {
        let currentPath = resolve(sourcePath);
        const boundaryPath = cleanupBoundaryPaths
          .filter((rootPath) => isPathWithin(currentPath, rootPath))
          .sort((first, second) => second.length - first.length)[0];
        while (true) {
          const pathKey = process.platform === 'win32' ? currentPath.toLowerCase() : currentPath;
          sourceCleanupPathMap.set(pathKey, currentPath);
          if (!boundaryPath || isSamePath(currentPath, boundaryPath)) break;
          const parentPath = resolve(currentPath, '..');
          if (isSamePath(parentPath, currentPath)) break;
          currentPath = parentPath;
        }
      };
      const configuredDestinationRoot = destinationRootPath?.trim()
        ? resolve(destinationRootPath)
        : undefined;
      const configuredDestinationVolume = configuredDestinationRoot
        ? pathVolumeKey(configuredDestinationRoot)
        : undefined;
      const candidates = requestedIds.length === 0
        ? getAllOrganizeCandidates()
        : getOrganizeCandidatesInFolders(sourceFolderIds);
      if (!confirmExisting) {
        const existingDestinations = new Set<string>();
        for (const candidate of candidates) {
          if (!candidate.category_id || !candidate.category_name || !isVideoFile(candidate.path) || !existsSync(candidate.path)) continue;
          const sourceFolder = requestedIds.length === 0
            ? { id: candidate.folder_id, path: candidate.folder_path }
            : sourceFolders.find((folder) => isPathWithin(candidate.folder_path, folder.path));
          if (!sourceFolder) continue;
          const sameVolumeAsDestination = configuredDestinationRoot !== undefined
            && configuredDestinationVolume === pathVolumeKey(candidate.path);
          const effectiveDestinationRoot = sameVolumeAsDestination
            ? configuredDestinationRoot
            : getDriveOrganizeRoot(candidate.path, configuredDestinationRoot);
          if (existsSync(effectiveDestinationRoot)) {
            existingDestinations.add(effectiveDestinationRoot);
          }
        }
        if (existingDestinations.size > 0) {
          return {
            success: false,
            requiresConfirmation: true,
            existingDestinations: Array.from(existingDestinations).sort(),
          };
        }
      }
      const folderCache = new Map<string, { id: number; path: string }>();
      const organizeFolderPaths = new Set<string>();
      const errors: string[] = [];
      const destinationMoves = new Map<string, { path: string; movedCount: number; crossDriveFallback: boolean }>();
      let crossDriveFallbackCount = 0;
      let movedCount = 0;
      let overwrittenCount = 0;
      let skippedCount = 0;

      for (const [index, candidate] of candidates.entries()) {
        ctx.sendOperationProgress('organize', index, candidates.length, candidate.path);
        if (!candidate.category_id || !candidate.category_name || !isVideoFile(candidate.path)) {
          skippedCount++;
          continue;
        }
        const sourceFolder = requestedIds.length === 0
          ? { id: candidate.folder_id, path: candidate.folder_path }
          : sourceFolders.find((folder) => isPathWithin(candidate.folder_path, folder.path));
        if (!sourceFolder) {
          skippedCount++;
          errors.push(`${candidate.path}: 找不到所属整理目录`);
          continue;
        }
        if (isFolderLocked(sourceFolder.id)) {
          skippedCount++;
          errors.push(`${candidate.path}: 所属目录已锁定`);
          continue;
        }
        if (!existsSync(candidate.path)) {
          skippedCount++;
          errors.push(`${candidate.path}: 文件不存在`);
          continue;
        }
        try {
          const sameVolumeAsDestination = configuredDestinationRoot !== undefined
            && configuredDestinationVolume === pathVolumeKey(candidate.path);
          const effectiveDestinationRoot = sameVolumeAsDestination
            ? configuredDestinationRoot
            : getDriveOrganizeRoot(candidate.path, configuredDestinationRoot);
          if (configuredDestinationRoot && !sameVolumeAsDestination) {
            crossDriveFallbackCount++;
          }
          const cacheKey = `${effectiveDestinationRoot.toLowerCase()}:${candidate.category_id}`;
          let target = folderCache.get(cacheKey);
          if (!target) {
            if (sourceFolder.id == null) throw new Error('找不到视频所属目录记录');
            target = getOrCreateOrganizeFolder(sourceFolder.id, candidate.category_id, effectiveDestinationRoot);
            folderCache.set(cacheKey, target);
            mkdirSync(target.path, { recursive: true });
          }
          organizeFolderPaths.add(target.path);
          const destinationPath = join(target.path, candidate.name);
          if (isSamePath(destinationPath, candidate.path)) {
            setVideoOrganizeCategory(candidate.id, null);
            skippedCount++;
            continue;
          }
          if (existsSync(destinationPath)) {
            const destinationInfo = statSync(destinationPath);
            if (destinationInfo.isDirectory()) {
              throw new Error('目标路径是文件夹，无法覆盖');
            }
            unlinkSync(destinationPath);
            overwrittenCount++;
          }
          const existingDestination = getDb().prepare(`
            SELECT id
            FROM videos
            WHERE path = ? COLLATE NOCASE AND id <> ?
            LIMIT 1
          `).get(destinationPath, candidate.id) as { id: number } | undefined;
          if (existingDestination) {
            const removed = deleteVideoRecords([existingDestination.id]);
            for (const url of removed.thumbnailUrls) {
              const file = thumbnailFilePathFromUrl(url);
              if (file && existsSync(file)) {
                try { unlinkSync(file); } catch { /* 旧缩略图清理失败不阻断整理 */ }
              }
            }
          }
          try {
            renameSync(candidate.path, destinationPath);
          } catch (error: any) {
            if (error?.code !== 'EXDEV') throw error;
            copyFileSync(candidate.path, destinationPath);
            unlinkSync(candidate.path);
          }
          try {
            updateVideoPath(candidate.id, destinationPath, target.id);
            setVideoOrganizeCategory(candidate.id, null);
          } catch (error) {
            try {
              if (existsSync(destinationPath)) renameSync(destinationPath, candidate.path);
            } catch { /* 尽力回滚文件移动 */ }
            throw error;
          }
          movedCount++;
          addSourceCleanupPathChain(candidate.folder_path);
          const destinationKey = effectiveDestinationRoot.toLowerCase();
          const destination = destinationMoves.get(destinationKey) ?? {
            path: effectiveDestinationRoot,
            movedCount: 0,
            crossDriveFallback: Boolean(configuredDestinationRoot && !sameVolumeAsDestination),
          };
          destination.movedCount++;
          destinationMoves.set(destinationKey, destination);
        } catch (error) {
          errors.push(`${candidate.path}: ${error}`);
        }
      }
      ctx.sendOperationProgress('organize', candidates.length, candidates.length);

      const deletedSourceFolderPaths: string[] = [];
      const sourceCleanupPaths = Array.from(sourceCleanupPathMap.values())
        .sort((first, second) => second.length - first.length);
      for (const sourceFolderPath of sourceCleanupPaths) {
        if (isSamePath(sourceFolderPath, pathVolumeRoot(sourceFolderPath))) continue;
        if (Array.from(organizeFolderPaths).some((targetPath) => isSamePath(sourceFolderPath, targetPath))) continue;
        try {
          if (!existsSync(sourceFolderPath) || !statSync(sourceFolderPath).isDirectory()) continue;
          if (readdirSync(sourceFolderPath).length !== 0) continue;
          rmdirSync(sourceFolderPath);
          deletedSourceFolderPaths.push(sourceFolderPath);
        } catch (error: any) {
          if (error?.code !== 'ENOENT' && error?.code !== 'ENOTEMPTY') {
            errors.push(`${sourceFolderPath}: 删除空源文件夹失败：${error?.message ?? error}`);
          }
        }
      }

      let importedFolders = 0;
      let importedFiles = 0;
      let missingFolders: string[] = [];
      if (organizeFolderPaths.size > 0) {
        setThumbnailGenerationPaused(true);
        try {
          const refreshResult = refreshImportedSubfolders(
            Array.from(organizeFolderPaths),
            (current, total, file) => {
              ctx.getMainWindow()?.webContents.send('import-progress', {
                current,
                total,
                file,
                folderPath: '',
              });
            },
            sourceFolders.map((folder) => folder.path),
          );
          importedFolders = refreshResult.refreshedFolders;
          importedFiles = refreshResult.newFiles;
          missingFolders = refreshResult.missingFolders;
        } finally {
          setThumbnailGenerationPaused(false);
        }
      }
      removeEmptyFolderRecords(deletedSourceFolderPaths);
      invalidateLibraryPathCache();

      return {
        success: true,
        movedCount,
        skippedCount,
        overwrittenCount,
        crossDriveFallbackCount,
        importedFolders,
        importedFiles,
        deletedSourceFolders: deletedSourceFolderPaths.length,
        missingFolders: missingFolders.length > 0 ? missingFolders : undefined,
        destinations: Array.from(destinationMoves.values()),
        errors: errors.length ? errors : undefined,
      };
    } catch (error) {
      console.error('[organize-folders] failed:', error);
      return { success: false, error: String(error) };
    } finally {
      if (resumeWatchAfterOrganize) {
        syncFolderWatchers(true, ctx.notifyLibraryAutoSynced);
      }
    }
  });
}
