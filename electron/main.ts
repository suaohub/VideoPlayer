import { app, BrowserWindow, ipcMain, dialog, protocol, shell, nativeTheme } from 'electron';
import { WINDOW_MIN_WIDTH } from '../src/layout';
import { existsSync, readdirSync, unlinkSync, writeFileSync, mkdirSync, renameSync, copyFileSync, rmSync, rmdirSync, statSync } from 'fs';
import { readFile as readFileAsync, stat as statAsync, unlink as unlinkAsync } from 'fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep, basename } from 'path';
import { initDatabase, getDb } from './db';
import { installProcessCrashHandlers, attachWindowCrashHandlers, getLogDir, logError, logInfo } from './logger';
import { isPathInImportedLibrary, invalidateLibraryPathCache } from './pathGuard';
import {
  cancelBackgroundTask,
  dismissBackgroundTask,
  dismissCompletedBackgroundTasks,
  getActiveBackgroundTaskTitles,
  getBackgroundTasksSnapshot,
  registerBackgroundTaskCanceler,
  setBackgroundTaskListener,
  upsertBackgroundTask,
} from './taskManager';
import {
  createDbBackup,
  exportDbBackupToFile,
  getDbBackupDir,
  listDbBackups,
  maybeRunScheduledDbBackup,
  restoreDbBackupFromFile,
} from './dbBackup';
import { stopFolderWatchers, syncFolderWatchers } from './folderWatcher';
import {
  initMpv, playVideo, stopMpv, togglePause, seek, seekRelative, setVolume, setSpeed, setMute, applyPlayerShortcuts,
  syncMpvWindowBounds, hideMpvWindow, writeWallpaperJpeg,
} from './mpv';
import { backfillMissingThumbnails, importFiles, importFolder, listComicPages, migrateComicLibrary, refreshImportedFolders, refreshImportedSubfolders } from './scanner';
import { comicWorkPath, listComicBook } from './comics';
import { getComicReadingCache } from './comicReadingCache';
import { getMusicArtwork } from './musicArtwork';
import { attachAudioCaptionFlags, cancelAudioTranscription, generateAudioCaptions, getAudioCaptions, inspectAudioCaptionStatuses, saveAudioCaption, simplifyExistingAudioCaptions } from './audioTranscription';
import type { AudioTranscriptionModel, AudioCaptionTask, AudioCaptionTaskRequest } from '../src/types';
import { appendAudioCaptionTracks, startAudioCaptionTask, getAudioCaptionTask, cancelAudioCaptionTask, dismissAudioCaptionTask, removeAudioCaptionTaskItem, retryAudioCaptionTask, stopAudioCaptionTask } from './audioCaptionTasks';
import { thumbnailFilePathFromUrl, getThumbnailDir, buildThumbnailAsync, resolveBinary } from './thumbnail';
import { setThumbnailListeners, setThumbnailGenerationPaused, setThumbnailGenerationBoost, getThumbnailProgress } from './thumbnailQueue';
import { getMediaLibraryHealth } from './health';
import { getCacheUsageSummary, clearCacheCategory } from './cacheManager';
import type { CacheCategoryKey } from '../src/types';
import { generateMetadataFullSpeed } from './thumbnailQueue';
import { waitForPlaybackIdle, suppressCurrentPlaybackPersist } from './mpv';
import { getThumbnailFailures, recordThumbnailFailure, clearThumbnailFailure, clearAllThumbnailFailures } from './thumbnailFailures';
import { getAllTags, getFolderTree, getHiddenFolders, setFolderHidden, setFolderLocked, isFolderLocked, getVideos, getVideoCount, getSetting, setSetting, deleteFolderCascade, getFolderDeleteTargets, deleteTag, toggleFavorite, getFavoritedCount, batchUnfavorite, toggleMarkedForDeletion, getMarkedForDeletionCount, batchUnmarkForDeletion, exportMarkedForDeletionList, getUnfavoritedFileCandidatesInFolder, deleteVideoRecords, getVideoDeleteTargets, getOrganizeCategories, createOrganizeCategory, renameOrganizeCategory, deleteOrganizeCategory, batchDeleteOrganizeCategories, reorderOrganizeCategories, setOrganizeCategoryEnabled, setVideoOrganizeCategory, batchSetVideoOrganizeCategory, getAllOrganizeCandidates, getOrganizeCandidatesInFolders, getOrCreateOrganizeFolder, updateVideoPath, getPlaybackProgress, getPlaybackProgressForVideo, savePlaybackProgress, savePlaybackProgressForVideo, clearPlaybackProgress, clearPlaybackProgressForVideo, getRecentPlayback, VideoFilter } from './queries';
import { isAudioFile, isVideoFile, MediaType, comicFilePathFromUrl, VIDEO_MIME } from './media';
import { createReadStream } from 'fs';
import { Readable } from 'stream';
import { mergeVideoFiles, validateMergePaths, chooseMergeOutput, inspectMergeSources } from './merge';
import { compressVideoFile } from './compress';
import { cancelAllHoverPreviews, getHoverPreviewSprite } from './hoverPreview';
import { scanDuplicateVideos } from './duplicates';
import { scanIntroOutroGroups, executeIntroOutroTrimBatch, clearAllSequenceCache } from './introOutroTrim';
import type { CompressSettings, TrimBatchRequest, TrimScanOptions } from '../src/types';
import type { MergeOutputSettings } from '../src/mergeOutput';
import { clearPlaybackHistory, getFileAnalysis, markMergedSourcesForDeletion, getVideoSkipMarkersByPaths, saveVideoSkipMarkers, clearVideoSkipMarkers } from './queries';
import { measureFileStorage } from './fileStorage';
import { deleteDirectoryVerified } from './deleteDirectory';
import { appendFileSync } from 'node:fs';
import { getPlayerShortcuts, checkPlayerShortcuts, SHORTCUT_SETTING } from './shortcuts';

// Keep the historical data directory so the MediaNest rename preserves existing libraries.
const defaultUserData = join(app.getPath('appData'), 'videoplayer');
app.setPath('userData', defaultUserData);

// Development preview can run in restricted environments where the default
// per-user Electron data directory is not writable.
const customUserDataPath = process.env.MEDIANEST_USER_DATA || process.env.VIDEOPLAYER_USER_DATA;
if (customUserDataPath) {
  app.setPath('userData', customUserDataPath);
}

// 启用滚动诊断日志与未捕获异常保护，并申请单实例锁防止多开争抢 SQLite/mpv。
installProcessCrashHandlers();
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

// 图片扩展名 → MIME，用于 comic:// 协议响应头
const IMAGE_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif',
};

// 允许通过 media://wallpaper 流式访问的壁纸路径白名单（由 get-background-image-url 注册）
const allowedWallpaperPaths = new Set<string>();
// 允许通过 media://compare 流式访问的视频对比路径白名单（由 compress-video 完成后注册）
const allowedComparePaths = new Set<string>();
const normalizeComparePathKey = (filePath: string) => (process.platform === 'win32' ? resolve(filePath).toLowerCase() : resolve(filePath));

// 注册 media:// 为特权 scheme：支持 fetch/流式/Range，供「刷视频」应用内 <video> 播放并可 seek，以及壁纸流式加载。
// 必须在 app ready 之前、模块顶层调用。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'comic',
    privileges: { secure: true, stream: true, supportFetchAPI: true, corsEnabled: true },
  },
  {
    scheme: 'media',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

// CJS 模式下 __dirname 原生可用
declare const __dirname: string;

let mainWindow: BrowserWindow | null = null;
let refreshingImportedFolders = false;
let quittingAfterMpvStop = false;
let stopBeforeQuitStarted = false;
let allowCloseWithActiveTasks = false;
let closeConfirmDialogOpen = false;

function notifyLibraryAutoSynced(): void {
  invalidateLibraryPathCache();
  mainWindow?.webContents.send('library-auto-synced');
}

function getActiveBackgroundTaskNames(): string[] {
  const fromManager = getActiveBackgroundTaskTitles();
  if (fromManager.length > 0) return fromManager;
  const tasks: string[] = [];
  if (activeCompress) tasks.push('视频高画质压缩');
  if (activeMerge) tasks.push('视频合并');
  if (activeTrimBatch) tasks.push('片头片尾批量裁剪');
  const captionTask = getAudioCaptionTask();
  if (captionTask && (captionTask.status === 'running' || captionTask.status === 'canceling')) {
    tasks.push('音频转文字识别');
  }
  return tasks;
}

function sendOperationProgress(kind: 'delete' | 'organize', current: number, total: number, detail?: string) {
  mainWindow?.webContents.send('operation-progress', { kind, current, total, detail });
}

const BOOT_WINDOW_BACKGROUNDS: Record<string, { night: string; day: string }> = {
  classic: { night: '#080b12', day: '#f5f7fb' },
  sakura: { night: '#130b14', day: '#fdf5f8' },
  snow: { night: '#09111c', day: '#f2f8fe' },
  maple: { night: '#150c0a', day: '#fdf6f0' },
  rain: { night: '#091416', day: '#f1f8f8' },
  firefly: { night: '#0a0f1c', day: '#faf7ed' },
  aurora: { night: '#07101b', day: '#f1fbfa' },
  arina: { night: '#140b16', day: '#fef7fa' },
  christmas: { night: '#081511', day: '#fdf9f2' },
  cinema: { night: '#120e0b', day: '#faf5ec' },
  twilight: { night: '#101028', day: '#eff6ff' },
  ink: { night: '#0c1617', day: '#f7f3ea' },
};

function createWindow() {
  const bootTheme = getSetting('theme') === 'day' ? 'day' : 'night';
  const savedPalette = getSetting('themePalette');
  const bootPalette = ['sakura', 'snow', 'maple', 'rain', 'firefly', 'aurora', 'arina', 'christmas', 'cinema', 'twilight', 'ink'].includes(savedPalette ?? '') ? savedPalette! : 'classic';
  const bootQuery = new URLSearchParams({ theme: bootTheme, palette: bootPalette });
  const bootBackground = BOOT_WINDOW_BACKGROUNDS[bootPalette]?.[bootTheme] ?? (bootTheme === 'day' ? '#f5f7fb' : '#080b12');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: WINDOW_MIN_WIDTH,
    frame: false,
    title: 'MediaNest — Local Media Library',
    autoHideMenuBar: true,
    hasShadow: true,
    backgroundColor: bootBackground,
    icon: join(app.getAppPath(), 'assets', 'icon.ico'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  attachWindowCrashHandlers(mainWindow);
  mainWindow.center();

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL(`http://127.0.0.1:5173/?${bootQuery}`);
    if (process.env.MEDIANEST_DEVTOOLS === '1') mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { query: { theme: bootTheme, palette: bootPalette } });
  }

  mainWindow.on('close', (event) => {
    if (allowCloseWithActiveTasks || quittingAfterMpvStop) return;
    const activeTasks = getActiveBackgroundTaskNames();
    if (activeTasks.length === 0) return;
    event.preventDefault();
    if (closeConfirmDialogOpen || !mainWindow) return;
    closeConfirmDialogOpen = true;
    void dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '仍有后台任务正在进行',
      message: `当前正在运行：${activeTasks.join('、')}`,
      detail: '现在退出应用会中止未完成的后台任务，建议等待完成或先最小化到任务栏。确定要强制退出吗？',
      buttons: ['继续在后台运行', '强制退出'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }).then(({ response }) => {
      if (response === 1) {
        allowCloseWithActiveTasks = true;
        mainWindow?.close();
      }
    }).finally(() => {
      closeConfirmDialogOpen = false;
    });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.on('move', syncMpvWindowBounds);
  mainWindow.on('resize', syncMpvWindowBounds);
  mainWindow.on('maximize', syncMpvWindowBounds);
  mainWindow.on('unmaximize', syncMpvWindowBounds);
  mainWindow.on('maximize', () => mainWindow?.webContents.send('window-maximized'));
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window-unmaximized'));
  mainWindow.on('enter-full-screen', () => {
    mainWindow?.webContents.send('fullscreen-changed', true);
    syncMpvWindowBounds();
  });
  mainWindow.on('leave-full-screen', () => {
    mainWindow?.webContents.send('fullscreen-changed', false);
    syncMpvWindowBounds();
  });
  mainWindow.on('restore', syncMpvWindowBounds);
  mainWindow.on('show', syncMpvWindowBounds);
  mainWindow.on('minimize', hideMpvWindow);
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  protocol.handle('thumb', async (request) => {
    const filePath = thumbnailFilePathFromUrl(request.url);
    if (!filePath) {
      return new Response(null, { status: 404 });
    }
    try {
      const data = await readFileAsync(filePath);
      return new Response(new Uint8Array(data), {
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'private, max-age=86400',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  // 漫画页图片：comic:///<encodeURIComponent(路径)> → 读取本地图片（限图片扩展名且位于已导入媒体库或缓存内）
  protocol.handle('comic', async (request) => {
    const filePath = comicFilePathFromUrl(request.url);
    if (!filePath) return new Response(null, { status: 404 });
    if (!isPathInImportedLibrary(filePath)) return new Response(null, { status: 403 });
    let fileSize: number;
    try {
      fileSize = (await statAsync(filePath)).size;
    } catch {
      return new Response(null, { status: 404 });
    }
    const ext = filePath.slice(filePath.lastIndexOf('.')).toLowerCase();
    const stream = createReadStream(filePath);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        'Content-Type': IMAGE_MIME[ext] ?? 'application/octet-stream',
        'Content-Length': String(fileSize),
      },
    });
  });

  const streamVideoWithRange = async (filePath: string, rangeHeader: string | null) => {
    let total: number;
    try {
      const info = await statAsync(filePath);
      if (!info.isFile()) return new Response(null, { status: 404 });
      total = info.size;
    } catch {
      return new Response(null, { status: 404 });
    }

    const ext = filePath.slice(filePath.lastIndexOf('.')).toLowerCase();
    const mime = VIDEO_MIME[ext] ?? 'application/octet-stream';
    const range = rangeHeader;

    if (range) {
      const rm = /bytes=(\d*)-(\d*)/.exec(range);
      let start = rm && rm[1] ? parseInt(rm[1], 10) : 0;
      let end = rm && rm[2] ? parseInt(rm[2], 10) : total - 1;
      if (isNaN(start) || start < 0) start = 0;
      if (isNaN(end) || end >= total) end = total - 1;
      if (start > end || start >= total) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}`, 'Accept-Ranges': 'bytes' },
        });
      }
      const stream = createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        status: 206,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
        },
      });
    }

    const stream = createReadStream(filePath);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
      },
    });
  };

  // 本地媒体流：
  // - media://wallpaper?path=... → 异步流式返回已授权的壁纸文件
  // - media://compare?path=... → 异步 Range 流式返回已授权的压缩对比视频
  // - media://stream/<videoId> → 按 Range 分块返回本地视频文件，支持 seek
  protocol.handle('media', async (request) => {
    if (request.url.startsWith('media://wallpaper')) {
      try {
        const parsed = new URL(request.url);
        const rawPath = parsed.searchParams.get('path');
        if (!rawPath) return new Response(null, { status: 400 });
        const resolvedPath = resolve(rawPath);
        if (!allowedWallpaperPaths.has(resolvedPath)) return new Response(null, { status: 403 });
        const dotIdx = resolvedPath.lastIndexOf('.');
        const ext = dotIdx >= 0 ? resolvedPath.slice(dotIdx).toLowerCase() : '';
        const mime = IMAGE_MIME[ext];
        if (!mime) return new Response(null, { status: 415 });
        const info = await statAsync(resolvedPath);
        if (!info.isFile()) return new Response(null, { status: 404 });
        const stream = createReadStream(resolvedPath);
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(info.size),
            'Cache-Control': 'private, max-age=3600',
          },
        });
      } catch {
        return new Response(null, { status: 404 });
      }
    }

    if (request.url.startsWith('media://compare')) {
      try {
        const parsed = new URL(request.url);
        const rawPath = parsed.searchParams.get('path');
        if (!rawPath) return new Response(null, { status: 400 });
        const resolvedPath = resolve(rawPath);
        if (!allowedComparePaths.has(normalizeComparePathKey(resolvedPath))) return new Response(null, { status: 403 });
        return streamVideoWithRange(resolvedPath, request.headers.get('Range') || request.headers.get('range'));
      } catch {
        return new Response(null, { status: 404 });
      }
    }

    const m = /^media:\/\/stream\/(\d+)/.exec(request.url);
    if (!m) return new Response(null, { status: 400 });
    const id = Number(m[1]);
    let filePath: string | undefined;
    try {
      const row = getDb().prepare('SELECT path FROM videos WHERE id = ?').get(id) as { path?: string } | undefined;
      filePath = row?.path;
    } catch {
      return new Response(null, { status: 500 });
    }
    if (!filePath) return new Response(null, { status: 404 });
    return streamVideoWithRange(filePath, request.headers.get('Range') || request.headers.get('range'));
  });
  initDatabase(); // Windows-only：启动时直接初始化 SQLite 数据库。
  await migrateComicLibrary();
  nativeTheme.themeSource = getSetting('theme') === 'day' ? 'light' : 'dark';

  // 注册缩略图队列事件 → 转发给渲染进程（生成一张就地替换一张卡 + 进度）并同步至统一任务中心
  setThumbnailListeners(
    (payload) => mainWindow?.webContents.send('thumbnail-ready', payload),
    (progress) => {
      mainWindow?.webContents.send('thumbnail-progress', progress);
      if (progress.total > 0) {
        const ratio = Math.min(1, progress.done / progress.total);
        const status = progress.finished
          ? (progress.failed > 0 && progress.completed === 0 ? 'failed' : 'completed')
          : progress.paused
            ? 'paused'
            : 'running';
        upsertBackgroundTask({
          id: 'thumbnail-queue',
          kind: 'thumbnail',
          title: progress.boosted ? '全速生成缩略图' : '生成视频缩略图',
          detail: progress.finished
            ? `已完成 ${progress.completed}/${progress.total}${progress.failed > 0 ? `（失败 ${progress.failed}）` : ''}`
            : `${progress.done}/${progress.total}`,
          status,
          progress: ratio,
          current: progress.done,
          total: progress.total,
          canNavigate: true,
          canCancel: false,
        });
      }
    },
    (payload) => mainWindow?.webContents.send('media-metadata-ready', payload),
  );

  // 统一后台任务状态广播给渲染进程
  setBackgroundTaskListener((tasks) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('background-tasks-changed', tasks);
      }
    }
  });

  initMpv(() => mainWindow);
  createWindow();

  // 若用户启用了「自动监听目录文件变更」，在启动后挂载增量监听。
  if (getSetting('autoWatchFolders') === '1') {
    syncFolderWatchers(true, notifyLibraryAutoSynced);
  }

  // 启动 30 秒后后台静默检查是否需要每日在线快照备份，不拖慢首屏启动。
  const autoBackupTimer = setTimeout(() => {
    void maybeRunScheduledDbBackup().then((created) => {
      if (created) logInfo('db-backup', `Created scheduled backup ${created.fileName}`);
    });
  }, 30_000);
  autoBackupTimer.unref();
  // 不在启动时自动扫描历史缺图，避免单个异常文件让每次启动都显示补图进度。
  // 新导入或内容发生变化的文件会在扫描时入队；历史缺图通过健康中心手动生成。
});

app.on('window-all-closed', () => {
  app.quit();
});

let activeTrimScan: AbortController | null = null;
let activeTrimBatch: AbortController | null = null;

app.on('before-quit', (event) => {
  if (quittingAfterMpvStop) return;
  event.preventDefault();
  if (stopBeforeQuitStarted) return;
  stopBeforeQuitStarted = true;
  stopFolderWatchers();
  activeTrimScan?.abort();
  activeTrimBatch?.abort();
  activeMerge?.controller.abort();
  activeCompress?.abort();
  void Promise.allSettled([stopMpv(), stopAudioCaptionTask()]).finally(() => {
    quittingAfterMpvStop = true;
    app.quit();
  });
});

// ---------- mpv IPC handlers（薄转发，实现见 ./mpv.ts） ----------
ipcMain.handle('get-player-shortcuts', () => checkPlayerShortcuts(getPlayerShortcuts()));
ipcMain.handle('check-player-shortcuts', (_event, bindings: unknown) => checkPlayerShortcuts(bindings));
ipcMain.handle('save-player-shortcuts', (_event, bindings: unknown) => {
  const checked = checkPlayerShortcuts(bindings);
  if (checked.issues.length) return { ...checked, success: false, appliedToPlayer: false };
  const previous = getPlayerShortcuts();
  // Write the config before committing the preference so a filesystem error
  // leaves the previous setting intact. Runtime sections update in IPC order.
  try {
    const appliedToPlayer = applyPlayerShortcuts(checked.bindings, previous);
    setSetting(SHORTCUT_SETTING, JSON.stringify(checked.bindings));
    return { ...checked, success: true, appliedToPlayer };
  } catch (error) {
    return { ...checked, success: false, appliedToPlayer: false, error: String(error) };
  }
});

// ---------- mpv 播放控制 IPC handlers（实现见 ./mpv.ts） ----------

ipcMain.handle('play-video', async (event, videoPath: string, playlistPaths?: string[]) => {
  cancelAllHoverPreviews();
  return playVideo(videoPath, playlistPaths);
});

ipcMain.handle('open-video-directory', async (event, videoPath: string) => {
  // showItemInFolder 会打开文件管理器并选中该文件
  shell.showItemInFolder(videoPath);
  return { success: true };
});

ipcMain.handle('open-folder-directory', async (event, folderPath: string) => {
  try {
    if (!folderPath || !existsSync(folderPath) || !statSync(folderPath).isDirectory()) {
      return { success: false, missing: true, error: '目录不存在或当前磁盘不可用' };
    }
    const error = await shell.openPath(folderPath);
    return error ? { success: false, missing: false, error } : { success: true, missing: false };
  } catch (error) {
    return { success: false, missing: !existsSync(folderPath), error: String(error) };
  }
});

ipcMain.handle('stop-video', async () => {
  await stopMpv();
  return { success: true };
});

ipcMain.handle('toggle-pause', async () => {
  togglePause();
  return { success: true };
});

ipcMain.handle('seek', async (event, seconds: number) => {
  seek(seconds);
  return { success: true };
});

ipcMain.handle('seek-relative', async (event, seconds: number) => {
  seekRelative(seconds);
  return { success: true };
});

ipcMain.handle('set-volume', async (event, volume: number) => {
  setVolume(volume);
  return { success: true };
});

ipcMain.handle('set-speed', async (event, speed: number) => {
  setSpeed(speed);
  return { success: true };
});

ipcMain.handle('set-mute', async (_event, muted: boolean) => {
  setMute(muted);
  return { success: true };
});

// ---------- 播放历史与断点 ----------
// 渲染进程通常传 videoId；mpv 内部则按文件路径写入，因此这里同时兼容两种标识。
ipcMain.handle('get-playback-progress', async (event, videoIdOrPath: number | string) => {
  try {
    if (typeof videoIdOrPath === 'number') {
      return getPlaybackProgressForVideo(videoIdOrPath);
    }
    return getPlaybackProgress(videoIdOrPath);
  } catch (error) {
    console.error('[get-playback-progress] failed:', error);
    return null;
  }
});

ipcMain.handle(
  'save-playback-progress',
  async (
    event,
    videoIdOrPath: number | string,
    position: number,
    duration?: number | null,
    completed?: boolean,
  ) => {
    try {
      const result = typeof videoIdOrPath === 'number'
        ? savePlaybackProgressForVideo(videoIdOrPath, position, duration, completed)
        : savePlaybackProgress(videoIdOrPath, position, duration, completed);
      if (!result) return { success: false, error: '视频记录不存在' };
      return { success: true, ...result };
    } catch (error) {
      console.error('[save-playback-progress] failed:', error);
      return { success: false, error: String(error) };
    }
  },
);

ipcMain.handle('clear-playback-progress', async (event, videoIdOrPath: number | string) => {
  try {
    if (typeof videoIdOrPath === 'number') {
      const row = getDb().prepare('SELECT path FROM videos WHERE id = ?').get(videoIdOrPath) as { path?: string } | undefined;
      if (row?.path) suppressCurrentPlaybackPersist(row.path);
      clearPlaybackProgressForVideo(videoIdOrPath);
    } else {
      suppressCurrentPlaybackPersist(videoIdOrPath);
      clearPlaybackProgress(videoIdOrPath);
    }
    return { success: true };
  } catch (error) {
    console.error('[clear-playback-progress] failed:', error);
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('clear-playback-history', async () => {
  try {
    suppressCurrentPlaybackPersist();
    return { success: true, ...clearPlaybackHistory() };
  }
  catch (error) { return { success: false, error: String(error) }; }
});

ipcMain.handle('get-recent-playback', async (event, limit?: number) => {
  try {
    return getRecentPlayback(limit);
  } catch (error) {
    console.error('[get-recent-playback] failed:', error);
    return [];
  }
});

// ---------- 导入与查询 IPC ----------

// 选择导入来源（文件或文件夹）
ipcMain.handle('select-import-source', async () => {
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
      { name: 'Media files', extensions: ['mp4', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'ts', 'webm', 'm4v', 'mpg', 'mpeg', 'rmvb', '3gp', 'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  return { canceled: result.canceled, kind: 'files', paths: result.filePaths };
});

ipcMain.handle('select-background-image', async () => {
  if (!mainWindow) return { canceled: true, path: null };
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Image files', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'] },
    ],
  });
  return { canceled: result.canceled, path: result.filePaths[0] ?? null };
});

ipcMain.handle('get-background-image-url', async (event, imagePath: string) => {
  try {
    if (!imagePath) return null;
    const resolvedPath = resolve(imagePath);
    const dotIdx = resolvedPath.lastIndexOf('.');
    const ext = dotIdx >= 0 ? resolvedPath.slice(dotIdx).toLowerCase() : '';
    if (!IMAGE_MIME[ext]) return null;
    const info = await statAsync(resolvedPath);
    if (!info.isFile() || info.size > 30 * 1024 * 1024) return null;
    allowedWallpaperPaths.add(resolvedPath);
    return `media://wallpaper/?path=${encodeURIComponent(resolvedPath)}&v=${Math.round(info.mtimeMs)}`;
  } catch (error) {
    console.error('[background] failed to resolve image:', error);
    return null;
  }
});

ipcMain.handle('get-media-url', async (event, videoPath: string) => {
  return `file:///${videoPath.replace(/\\/g, '/')}`;
});

// 渲染进程（ShortsFeed）传来的 dataURL 截帧 → 保存为文件，返回路径
ipcMain.handle('save-wallpaper-frame', async (event, dataUrl: string) => {
  try {
    const m = /^data:image\/\w+;base64,(.+)$/.exec(dataUrl || '');
    if (!m) return { success: false, error: 'bad data url' };
    const file = writeWallpaperJpeg(Buffer.from(m[1], 'base64'));
    return { success: true, path: file };
  } catch (error) {
    console.error('[wallpaper] save frame failed:', error);
    return { success: false, error: String(error) };
  }
});

// 读取文本文件内容，自动识别编码（UTF-8 / GB18030）。
// 先校验库内路径与文件大小，再异步读取，避免误点超大文件卡死主进程或 OOM。
ipcMain.handle('read-text-file', async (_event, filePath: string) => {
  try {
    if (!filePath || !isPathInImportedLibrary(filePath)) {
      return { success: false, error: '该文本不在已导入媒体库范围内' };
    }
    let info;
    try {
      info = await statAsync(filePath);
    } catch {
      return { success: false, error: '文件不存在，所在磁盘可能未挂载' };
    }
    if (!info.isFile()) {
      return { success: false, error: '目标不是可读取的文本文件' };
    }
    // 上限保护：超大文件（>40MB）在读取前拦截，防止整文件载入内存
    if (info.size > 40 * 1024 * 1024) {
      return { success: false, error: '文件过大（>40MB），暂不支持' };
    }
    const buffer = await readFileAsync(filePath);

    let content: string;
    let encoding: string;

    // 1) BOM 检测：带 UTF-8 BOM 直接按 UTF-8
    if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
      content = new TextDecoder('utf-8').decode(buffer.subarray(3));
      encoding = 'utf-8';
    } else if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
      content = new TextDecoder('utf-16le').decode(buffer.subarray(2));
      encoding = 'utf-16le';
    } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
      content = new TextDecoder('utf-16be').decode(buffer.subarray(2));
      encoding = 'utf-16be';
    } else {
      // 2) 无 BOM：先尝试严格 UTF-8，失败（含非法字节序列）则回退 GB18030
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        encoding = 'utf-8';
      } catch {
        content = new TextDecoder('gb18030').decode(buffer);
        encoding = 'gb18030';
      }
    }

    return { success: true, content, encoding };
  } catch (error) {
    console.error('[text] read failed:', error);
    return { success: false, error: String(error) };
  }
});

// 列出一部漫画（文件夹）里的所有页图片，返回自然排序后的 comic:// URL 数组
ipcMain.handle('get-comic-book', async (_event, directory: string) => {
  try {
    if (!directory || !isPathInImportedLibrary(directory)) {
      return { success: false, error: '该作品目录不在已导入媒体库范围内' };
    }
    const source = getDb().prepare(`SELECT COALESCE(root.path, f.path) importRoot FROM videos v
      JOIN folders f ON v.folder_id = f.id LEFT JOIN folders root ON root.id = f.import_root_id WHERE v.path = ?`).get(directory) as { importRoot: string } | undefined;
    const workPath = source ? comicWorkPath(directory, source.importRoot) : directory;
    const book = await listComicBook(workPath, false);
    if (workPath !== directory) book.initialChapterPath = directory;
    return book.chapters.length ? { success: true, book } : { success: false, error: '作品文件夹中没有可阅读的图片' };
  } catch (error) {
    return { success: false, error: `无法读取作品目录，${String(error)}` };
  }
});

ipcMain.handle('get-comic-reading-cache', async (_event, imageUrl: string) => {
  const sourcePath = comicFilePathFromUrl(imageUrl);
  if (!sourcePath) return null;
  try {
    return await getComicReadingCache(sourcePath);
  } catch (error) {
    console.warn('[comic] could not prepare a reading image:', sourcePath, error);
    return null;
  }
});

ipcMain.handle('get-music-artwork', (_event, filePath: string) => getMusicArtwork(filePath));
ipcMain.handle('get-audio-captions', (_event, filePath: string) => getAudioCaptions(app.getPath('userData'), filePath));
ipcMain.handle('save-audio-caption', (_event, filePath: string, format: 'lrc' | 'srt', content: string, model?: AudioTranscriptionModel | null) =>
  saveAudioCaption(app.getPath('userData'), filePath, format, content, model));
ipcMain.handle('generate-audio-captions', (event, filePath: string, language: 'zh' | 'auto' | 'en', overwriteSidecar = false, model: AudioTranscriptionModel = 'base') =>
  generateAudioCaptions(app.getPath('userData'), filePath, language, progress => {
    if (!event.sender.isDestroyed()) event.sender.send('audio-transcription-progress', { ...progress, filePath });
  }, overwriteSidecar, model));
ipcMain.handle('cancel-audio-transcription', () => cancelAudioTranscription());
const broadcastAudioCaptionTask = (nextTask: AudioCaptionTask | null) => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) window.webContents.send('audio-caption-task-changed', nextTask);
  }
  if (!nextTask) {
    dismissBackgroundTask('audio-caption');
    return;
  }
  const totalCount = nextTask.items.length;
  const doneCount = nextTask.items.filter((item) => (
    item.status === 'generated'
    || item.status === 'migrated'
    || item.status === 'skipped'
    || item.status === 'failed'
    || item.status === 'canceled'
  )).length;
  const currentItem = nextTask.items[nextTask.currentIndex];
  const ratio = nextTask.status === 'completed'
    ? 1
    : totalCount > 0
      ? Math.min(1, doneCount / totalCount)
      : null;
  const status = nextTask.status === 'running'
    ? 'running'
    : nextTask.status === 'canceling'
      ? 'canceling'
      : nextTask.status === 'canceled'
        ? 'canceled'
        : nextTask.status === 'failed'
          ? 'failed'
          : 'completed';
  registerBackgroundTaskCanceler(
    'audio-caption',
    status === 'running' || status === 'canceling'
      ? () => { cancelAudioCaptionTask(nextTask.id); }
      : null,
  );
  upsertBackgroundTask({
    id: 'audio-caption',
    kind: 'caption',
    title: '音频转文字识别',
    detail: currentItem?.name
      ? `${currentItem.name}（${doneCount}/${totalCount}）`
      : `${doneCount}/${totalCount}`,
    status,
    progress: ratio,
    current: doneCount,
    total: totalCount,
    canNavigate: true,
  });
};
ipcMain.handle('inspect-audio-caption-statuses', (_event, paths: string[]) => (
  inspectAudioCaptionStatuses(app.getPath('userData'), Array.isArray(paths) ? paths : [])
));
ipcMain.handle('simplify-audio-captions', (_event, paths: string[]) => (
  simplifyExistingAudioCaptions(app.getPath('userData'), Array.isArray(paths) ? paths : [])
));
ipcMain.handle('start-audio-caption-task', (_event, request: AudioCaptionTaskRequest) => (
  startAudioCaptionTask(app.getPath('userData'), request, broadcastAudioCaptionTask)
));
ipcMain.handle('append-audio-caption-tracks', (_event, tracks: { path: string; name: string }[]) => (
  appendAudioCaptionTracks(tracks)
));
ipcMain.handle('remove-audio-caption-task-item', (_event, taskId: string, trackPath: string) => (
  removeAudioCaptionTaskItem(taskId, trackPath)
));
ipcMain.handle('retry-audio-caption-task', (_event, taskId: string, trackPaths?: string[]) => (
  retryAudioCaptionTask(app.getPath('userData'), taskId, broadcastAudioCaptionTask, trackPaths)
));
ipcMain.handle('get-audio-caption-task', () => getAudioCaptionTask());
ipcMain.handle('cancel-audio-caption-task', (_event, taskId: string) => cancelAudioCaptionTask(taskId));
ipcMain.handle('dismiss-audio-caption-task', (_event, taskId: string) => dismissAudioCaptionTask(taskId));

ipcMain.handle('list-comic-pages', async (_event, comicDir: string) => {
  try {
    if (!comicDir || !isPathInImportedLibrary(comicDir)) {
      return { success: false, error: '该漫画文件夹不在已导入媒体库范围内', pages: [] };
    }
    if (!existsSync(comicDir)) {
      return { success: false, error: '漫画文件夹不存在，所在磁盘可能未挂载', pages: [] };
    }
    const pages = listComicPages(comicDir);
    if (pages.length === 0) return { success: false, error: '该文件夹下没有图片', pages: [] };
    return { success: true, pages };
  } catch (error) {
    console.error('[comic] list pages failed:', error);
    return { success: false, error: String(error), pages: [] };
  }
});

// 选择文件夹（可多选）
ipcMain.handle('select-folders', async () => {
  if (!mainWindow) return { canceled: true, paths: [] };
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'multiSelections'],
  });
  return { canceled: result.canceled, paths: result.filePaths };
});

// 选择整理后的集中输出目录
ipcMain.handle('select-organize-output-folder', async () => {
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

ipcMain.handle('select-merge-output-folder', async (_event, defaultPath?: string) => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'], title: '选择合并视频的保存目录', defaultPath,
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
});

ipcMain.handle('mark-merged-sources-for-deletion', async (_event, sources: { id: number; path: string }[], outputPath: string) => {
  try {
    if (!(await statAsync(outputPath).catch(() => null))?.isFile()) throw new Error('找不到合并成品，未移入原片');
    return { success: true, count: markMergedSourcesForDeletion(sources) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

// 选择视频文件（可多选）
ipcMain.handle('select-video-files', async () => {
  if (!mainWindow) return { canceled: true, paths: [] };
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Media files', extensions: ['mp4', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'ts', 'webm', 'm4v', 'mpg', 'mpeg', 'rmvb', '3gp', 'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  return { canceled: result.canceled, paths: result.filePaths };
});

// Only one merge may own the progress channel at a time.
let activeMerge: { sender: Electron.WebContents; controller: AbortController } | null = null;
ipcMain.handle('inspect-merge-sources', async (_event, paths: unknown) => {
  if (!Array.isArray(paths) || paths.length > 500 || paths.some(path => typeof path !== 'string' || !isAbsolute(path)))
    throw new Error('视频路径无效，单次最多检查 500 个片段');
  return inspectMergeSources([...new Set(paths)], resolveBinary('ffprobe'));
});
ipcMain.handle('cancel-merge', (event) => {
  if (activeMerge?.sender === event.sender) activeMerge.controller.abort();
});
ipcMain.handle('merge-videos', async ({ sender }, videoPaths: string[], _totalDuration?: number, protectedPaths?: string[], outputName?: string, outputDirectory?: string, outputSettings?: MergeOutputSettings) => {
  if (!mainWindow) return { success: false, error: '窗口未就绪' };
  if (activeMerge) return { success: false, error: '已有视频合并任务正在进行' };
  const controller = new AbortController();
  const abort = () => controller.abort();
  activeMerge = { sender, controller };
  registerBackgroundTaskCanceler('video-merge', abort);
  upsertBackgroundTask({
    id: 'video-merge',
    kind: 'merge',
    title: '视频合并',
    detail: `共 ${videoPaths.length} 个片段`,
    status: 'running',
    progress: 0,
    canNavigate: true,
  }, true);
  sender.once('destroyed', abort);
  try {
    const paths = await validateMergePaths(videoPaths, controller.signal);
    // Other groups reserve filenames, but an unreadable clip in a different group cannot block this group.
    if (protectedPaths !== undefined && (!Array.isArray(protectedPaths) || protectedPaths.some(path => typeof path !== 'string' || !path.trim()))) throw new Error('视频路径无效');
    const nextOutput = () => chooseMergeOutput(paths, outputName, outputDirectory);
    // A preview can use its own encoder even when the current profile cannot see the per-user tools.
    const appDataUserData = process.env.APPDATA ? join(process.env.APPDATA, 'videoplayer') : '';
    const toolRoots = [
      app.isPackaged ? process.resourcesPath : app.getAppPath(),
      app.getPath('userData'),
      defaultUserData,
      appDataUserData,
    ];
    const systemFfmpeg = resolveBinary('ffmpeg');
    const hevcFfmpegCandidates = process.platform === 'win32' ? [...new Set(toolRoots)]
      .map(directory => join(directory, 'media-tools', 'hevc', 'ffmpeg.exe')).filter(path => existsSync(path)) : [];
    if (systemFfmpeg && existsSync(systemFfmpeg)) hevcFfmpegCandidates.push(systemFfmpeg);
    const uniqueFfmpegCandidates = [...new Set(hevcFfmpegCandidates)];
    const mergeFfmpeg = uniqueFfmpegCandidates[0] ?? systemFfmpeg;
    console.info('[merge] FFmpeg candidates:', uniqueFfmpegCandidates);
    const output = await mergeVideoFiles(paths, await nextOutput(), {
      ffmpeg: mergeFfmpeg, ffprobe: resolveBinary('ffprobe'),
      hevcFfmpegCandidates: uniqueFfmpegCandidates,
      protectedPaths: protectedPaths ?? paths,
      noOverwrite: true,
      signal: controller.signal, nextOutput,
      outputSettings,
      onProgress: (ratio, info) => {
        if (!sender.isDestroyed()) sender.send('merge-progress', ratio, info);
        const phaseLabel = info?.note || info?.phase || `共 ${videoPaths.length} 个片段`;
        upsertBackgroundTask({
          id: 'video-merge',
          kind: 'merge',
          title: '视频合并',
          detail: phaseLabel,
          status: 'running',
          progress: Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : null,
        });
      },
    });
    let warning: string | undefined;
    try {
      importFiles([output]);
      invalidateLibraryPathCache();
      if (!sender.isDestroyed()) sender.send('import-done');
    } catch (error) {
      warning = '合并文件已保存，但导入媒体库失败：' + String(error);
    }
    upsertBackgroundTask({
      id: 'video-merge',
      kind: 'merge',
      title: '视频合并',
      detail: basename(output),
      status: 'completed',
      progress: 1,
    }, true);
    return { success: true, path: output, warning };
  } catch (error) {
    if (controller.signal.aborted) {
      upsertBackgroundTask({ id: 'video-merge', kind: 'merge', title: '视频合并', detail: '已取消', status: 'canceled', progress: null }, true);
      return { success: false, canceled: true };
    }
    logError('merge', 'Video merge failed', error);
    upsertBackgroundTask({
      id: 'video-merge',
      kind: 'merge',
      title: '视频合并',
      detail: error instanceof Error ? error.message : String(error),
      status: 'failed',
      progress: null,
    }, true);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    sender.removeListener('destroyed', abort);
    registerBackgroundTaskCanceler('video-merge', null);
    activeMerge = null;
  }
});

let activeCompress: AbortController | null = null;
ipcMain.handle('cancel-compress', async () => { activeCompress?.abort(); });
ipcMain.handle('compress-video', async (event, videoId: number, videoPath: string, settings: CompressSettings) => {
  if (activeCompress) return { success: false, error: '当前已有压缩任务正在进行，请等待完成或先取消' };
  const controller = new AbortController();
  activeCompress = controller;
  const sender = event.sender;
  const abort = () => controller.abort();
  const compressFileName = basename(videoPath);
  registerBackgroundTaskCanceler('video-compress', abort);
  upsertBackgroundTask({
    id: 'video-compress',
    kind: 'compress',
    title: '视频高画质压缩',
    detail: compressFileName,
    status: 'running',
    progress: 0,
    canNavigate: true,
  }, true);
  sender.once('destroyed', abort);
  try {
    const appDataUserData = process.env.APPDATA ? join(process.env.APPDATA, 'videoplayer') : '';
    const toolRoots = [
      app.isPackaged ? process.resourcesPath : app.getAppPath(),
      app.getPath('userData'),
      defaultUserData,
      appDataUserData,
    ];
    const hevcFfmpegCandidates = process.platform === 'win32'
      ? [...new Set(toolRoots)]
          .map(directory => join(directory, 'media-tools', 'hevc', 'ffmpeg.exe'))
          .filter(path => existsSync(path))
      : [];
    const systemFfmpeg = resolveBinary('ffmpeg');
    const result = await compressVideoFile(videoPath, {
      ffmpeg: systemFfmpeg,
      ffprobe: resolveBinary('ffprobe'),
      hevcFfmpegCandidates,
      settings,
      signal: controller.signal,
      onProgress: (ratio, info) => {
        if (!sender.isDestroyed()) sender.send('compress-progress', ratio, info);
        upsertBackgroundTask({
          id: 'video-compress',
          kind: 'compress',
          title: '视频高画质压缩',
          detail: info?.phase ? `${compressFileName} · ${info.phase}` : compressFileName,
          status: 'running',
          progress: Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : null,
        });
      },
    });
    if (result.success && !result.skipped && result.path) {
      allowedComparePaths.add(normalizeComparePathKey(videoPath));
      allowedComparePaths.add(normalizeComparePathKey(result.path));
      let warning: string | undefined;
      try {
        importFiles([result.path]);
        invalidateLibraryPathCache();
        if (!sender.isDestroyed()) sender.send('import-done');
      } catch (error) {
        warning = '压缩文件已保存，但导入媒体库失败：' + String(error);
      }
      if (settings.originalAction === 'mark_delete' && Number.isFinite(videoId)) {
        try {
          markMergedSourcesForDeletion([{ id: videoId, path: videoPath }]);
        } catch (error) {
          warning = [warning, '原视频移入回收站失败：' + String(error)].filter(Boolean).join('；');
        }
      }
      upsertBackgroundTask({
        id: 'video-compress',
        kind: 'compress',
        title: '视频高画质压缩',
        detail: `${compressFileName} 已完成`,
        status: 'completed',
        progress: 1,
      }, true);
      return { ...result, warning };
    }
    upsertBackgroundTask({
      id: 'video-compress',
      kind: 'compress',
      title: '视频高画质压缩',
      detail: result.canceled ? '已取消' : (result.error ?? `${compressFileName} 已跳过`),
      status: result.canceled ? 'canceled' : result.success ? 'completed' : 'failed',
      progress: result.success ? 1 : null,
    }, true);
    return result;
  } catch (error) {
    if (controller.signal.aborted) {
      upsertBackgroundTask({ id: 'video-compress', kind: 'compress', title: '视频高画质压缩', detail: '已取消', status: 'canceled', progress: null }, true);
      return { success: false, canceled: true };
    }
    logError('compress', 'Video compression failed', error);
    upsertBackgroundTask({
      id: 'video-compress',
      kind: 'compress',
      title: '视频高画质压缩',
      detail: error instanceof Error ? error.message : String(error),
      status: 'failed',
      progress: null,
    }, true);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    sender.removeListener('destroyed', abort);
    registerBackgroundTaskCanceler('video-compress', null);
    activeCompress = null;
  }
});

// 导入文件夹（扫描 + 入库），带进度推送
ipcMain.handle('import-folders', async (event, folderPaths: string[]) => {
  const results = [];
  for (const folderPath of folderPaths) {
    const result = importFolder(folderPath, (current, total, file) => {
      mainWindow?.webContents.send('import-progress', { current, total, file, folderPath });
    });
    results.push(result);
  }
  mainWindow?.webContents.send('import-done');
  invalidateLibraryPathCache();
  if (getSetting('autoWatchFolders') === '1') syncFolderWatchers(true, notifyLibraryAutoSynced);
  return results;
});

// 按已经导入的根目录重新扫描硬盘，发现新增文件并清理已删除记录。
ipcMain.handle('refresh-imported-folders', async () => {
  if (refreshingImportedFolders) {
    return { success: false, error: '正在刷新，请稍候' };
  }

  refreshingImportedFolders = true;
  try {
    setThumbnailGenerationPaused(true);
    const result = await refreshImportedFolders((current, total, file) => {
      mainWindow?.webContents.send('import-progress', {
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

// 导入直接选择的视频文件，带进度推送
ipcMain.handle('import-video-files', async (event, filePaths: string[]) => {
  const result = importFiles(filePaths, (current, total, file) => {
    mainWindow?.webContents.send('import-progress', { current, total, file, folderPath: '' });
  });
  mainWindow?.webContents.send('import-done');
  invalidateLibraryPathCache();
  return [result];
});

// 获取所有标签（可按媒体类型过滤）
ipcMain.handle('get-tags', async (event, mediaType?: MediaType) => {
  return getAllTags(mediaType);
});

ipcMain.handle('get-organize-categories', async () => getOrganizeCategories());

ipcMain.handle('create-organize-category', async (event, name: string) => {
  try {
    return { success: true, category: createOrganizeCategory(name) };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('rename-organize-category', async (event, categoryId: number, name: string) => {
  try {
    renameOrganizeCategory(categoryId, name);
    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('delete-organize-category', async (event, categoryId: number) => {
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

ipcMain.handle('reorder-organize-categories', async (event, categoryIds: number[]) => {
  try {
    reorderOrganizeCategories(categoryIds);
    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('set-organize-category-enabled', async (event, categoryId: number, enabled: boolean) => {
  try {
    setOrganizeCategoryEnabled(categoryId, enabled);
    return { success: true, enabled: Boolean(enabled) };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('set-video-organize-category', async (event, videoId: number, categoryId: number | null) => {
  try {
    setVideoOrganizeCategory(videoId, categoryId);
    return { success: true, categoryId };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('batch-set-video-organize-category', async (event, videoIds: number[], categoryId: number | null) => {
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

const DRIVE_ORGANIZE_FOLDER_NAME = '整理';

function isSamePath(firstPath: string, secondPath: string): boolean {
  const first = resolve(firstPath);
  const second = resolve(secondPath);
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

/**
 * 跨盘时沿用用户配置的整理目录名，例如 D:\\整理 对应 F:\\整理。
 * 这样每个盘符中的整理入口名称一致，也避免用户还要记住一个额外的目录名。
 */
function getDriveOrganizeRoot(sourcePath: string, configuredDestinationRoot?: string): string {
  const existingRoot = join(pathVolumeRoot(sourcePath), DRIVE_ORGANIZE_FOLDER_NAME);
  if (existsSync(existingRoot) && statSync(existingRoot).isDirectory()) return existingRoot;
  const configuredBaseName = configuredDestinationRoot
    ? parse(configuredDestinationRoot).base.trim()
    : '';
  const fallbackName = configuredBaseName || DRIVE_ORGANIZE_FOLDER_NAME;
  return join(pathVolumeRoot(sourcePath), fallbackName);
}

function removeEmptyFolderRecords(folderPaths: string[]): void {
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
function cleanupEmptyVideoFolders(targets: Array<{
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
    // 盘符根目录（如 F:\）不是可清理的普通目录。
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

ipcMain.handle('organize-folders', async (event, folderIds: number[], destinationRootPath?: string, confirmExisting = false) => {
  const resumeWatchAfterOrganize = getSetting('autoWatchFolders') === '1';
  if (resumeWatchAfterOrganize) {
    // 整理过程会大批量移动文件并删空目录，暂停监听避免 Windows 句柄占用与自触发扫盘。
    stopFolderWatchers();
  }
  try {
    const requestedIds = Array.isArray(folderIds)
      ? Array.from(new Set(folderIds.filter((id) => Number.isInteger(id))))
      : [];
    // 空数组表示整理全部已分类视频；非空数组继续兼容按目录范围整理。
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

    // 父目录已选中时，子目录无需重复作为一个独立整理根。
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
    // 空数组表示全库整理，直接按所有分类记录读取，避免受当前目录或外接盘刷新状态影响。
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
      sendOperationProgress('organize', index, candidates.length, candidate.path);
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
        // 集中位置只接收同盘文件；跨盘文件自动在源盘根目录下创建
        // 与集中目录同名的整理目录，避免跨盘复制 + 删除，长时间占用外接硬盘。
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
          // 已经位于目标分类目录时，视为整理完成，清掉待整理标记。
          setVideoOrganizeCategory(candidate.id, null);
          skippedCount++;
          continue;
        }
        if (existsSync(destinationPath)) {
          const destinationInfo = statSync(destinationPath);
          if (destinationInfo.isDirectory()) {
            throw new Error('目标路径是文件夹，无法覆盖');
          }
          // Windows 下 renameSync 不会稳定覆盖已有文件，先显式删除目标文件。
          unlinkSync(destinationPath);
          overwrittenCount++;
        }
        // 目标文件可能仍有旧媒体记录；先清掉旧记录，避免更新新文件路径时触发 UNIQUE 冲突。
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
          // 分类标记代表“待整理”而不是历史标签；移动成功后不应继续出现在健康中心/整理预览。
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
    sendOperationProgress('organize', candidates.length, candidates.length);

    const deletedSourceFolderPaths: string[] = [];
    const sourceCleanupPaths = Array.from(sourceCleanupPathMap.values())
      .sort((first, second) => second.length - first.length);
    for (const sourceFolderPath of sourceCleanupPaths) {
      // 不能删除盘符根目录，也不能碰整理目标目录。
      if (isSamePath(sourceFolderPath, pathVolumeRoot(sourceFolderPath))) continue;
      if (Array.from(organizeFolderPaths).some((targetPath) => isSamePath(sourceFolderPath, targetPath))) continue;
      try {
        if (!existsSync(sourceFolderPath) || !statSync(sourceFolderPath).isDirectory()) continue;
        if (readdirSync(sourceFolderPath).length !== 0) continue;
        rmdirSync(sourceFolderPath);
        deletedSourceFolderPaths.push(sourceFolderPath);
      } catch (error: any) {
        // 目录在检查后被重新写入时，保留它即可；其他失败记录到整理结果中。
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
            mainWindow?.webContents.send('import-progress', {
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
    // refreshImportedSubfolders 会清理普通子目录的数据库记录；被物理删除的导入根
    // 会被它刻意保留，因此这里再按实际删除路径清理一次对应的空记录。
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
      syncFolderWatchers(true, notifyLibraryAutoSynced);
    }
  }
});

ipcMain.handle('get-file-analysis', async () => {
  return measureFileStorage(getFileAnalysis() as import('../src/fileAnalysis').FileAnalysisData);
});

// 卡片悬停多帧预览（按需生成 8 帧横向雪碧图并磁盘缓存）
ipcMain.handle('get-hover-preview', async (_event, videoId: number) => {
  try {
    return await getHoverPreviewSprite(videoId);
  } catch (error) {
    console.error('[get-hover-preview] failed:', error);
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});

// 重复视频智能查重（完全重复 + 疑似同内容不同画质）
let activeDuplicateScan: AbortController | null = null;
ipcMain.handle('cancel-duplicate-scan', async () => {
  activeDuplicateScan?.abort();
});
ipcMain.handle('scan-duplicate-videos', async (event) => {
  if (activeDuplicateScan) {
    activeDuplicateScan.abort();
  }
  const controller = new AbortController();
  activeDuplicateScan = controller;
  const sender = event.sender;
  const onDestroyed = () => controller.abort();
  sender.once('destroyed', onDestroyed);
  try {
    return await scanDuplicateVideos({
      signal: controller.signal,
      onProgress: (progress) => {
        if (!sender.isDestroyed()) sender.send('duplicate-scan-progress', progress);
      },
    });
  } finally {
    sender.removeListener('destroyed', onDestroyed);
    if (activeDuplicateScan === controller) activeDuplicateScan = null;
  }
});

ipcMain.handle('cancel-intro-outro-scan', () => {
  activeTrimScan?.abort();
});
ipcMain.handle('scan-intro-outro-groups', async (event, options: TrimScanOptions) => {
  if (activeTrimScan) {
    activeTrimScan.abort();
  }
  const controller = new AbortController();
  activeTrimScan = controller;
  const sender = event.sender;
  const onDestroyed = () => controller.abort();
  registerBackgroundTaskCanceler('trim-scan', onDestroyed);
  upsertBackgroundTask({
    id: 'trim-scan',
    kind: 'trim',
    title: '片头片尾智能识别',
    detail: '准备扫描视频画面指纹',
    status: 'running',
    progress: 0,
    canNavigate: true,
  }, true);
  sender.once('destroyed', onDestroyed);
  try {
    const result = await scanIntroOutroGroups(options ?? { scanSide: 'both' }, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (!sender.isDestroyed()) sender.send('intro-outro-scan-progress', progress);
        const total = Math.max(1, progress.total);
        upsertBackgroundTask({
          id: 'trim-scan',
          kind: 'trim',
          title: '片头片尾智能识别',
          detail: progress.message || `${progress.current}/${progress.total}`,
          status: 'running',
          progress: progress.total > 0 ? Math.min(1, progress.current / total) : null,
          current: progress.current,
          total: progress.total,
        });
      },
    });
    upsertBackgroundTask({
      id: 'trim-scan',
      kind: 'trim',
      title: '片头片尾智能识别',
      detail: result.canceled ? '已取消' : `已识别 ${result.totalGroups} 组（共 ${result.groupedVideos} 个视频）`,
      status: result.canceled ? 'canceled' : 'completed',
      progress: result.canceled ? null : 1,
    }, true);
    return result;
  } catch (error) {
    upsertBackgroundTask({
      id: 'trim-scan',
      kind: 'trim',
      title: '片头片尾智能识别',
      detail: error instanceof Error ? error.message : String(error),
      status: 'failed',
      progress: null,
    }, true);
    throw error;
  } finally {
    sender.removeListener('destroyed', onDestroyed);
    registerBackgroundTaskCanceler('trim-scan', null);
    if (activeTrimScan === controller) activeTrimScan = null;
  }
});

ipcMain.handle('cancel-intro-outro-trim-batch', () => {
  activeTrimBatch?.abort();
});

ipcMain.handle('get-video-skip-markers', async (_event, paths: string[]) => {
  try {
    return getVideoSkipMarkersByPaths(Array.isArray(paths) ? paths : []);
  } catch (error) {
    console.error('[get-video-skip-markers] failed:', error);
    return {};
  }
});

ipcMain.handle('save-video-skip-markers', async (_event, entries: Array<{ path: string; introSec: number; outroSec: number }>) => {
  try {
    return { success: true, ...saveVideoSkipMarkers(Array.isArray(entries) ? entries : []) };
  } catch (error) {
    console.error('[save-video-skip-markers] failed:', error);
    return { success: false, savedCount: 0, error: String(error) };
  }
});

ipcMain.handle('clear-video-skip-markers', async (_event, paths: string[]) => {
  try {
    return { success: true, ...clearVideoSkipMarkers(Array.isArray(paths) ? paths : []) };
  } catch (error) {
    console.error('[clear-video-skip-markers] failed:', error);
    return { success: false, deletedCount: 0, error: String(error) };
  }
});
ipcMain.handle('execute-intro-outro-trim-batch', async (event, request: TrimBatchRequest) => {
  if (activeTrimBatch) {
    activeTrimBatch.abort();
  }
  const controller = new AbortController();
  activeTrimBatch = controller;
  const sender = event.sender;
  const onDestroyed = () => controller.abort();
  registerBackgroundTaskCanceler('trim-batch', onDestroyed);
  upsertBackgroundTask({
    id: 'trim-batch',
    kind: 'trim',
    title: '片头片尾批量裁剪',
    detail: `共 ${request.items?.length ?? 0} 个视频`,
    status: 'running',
    progress: 0,
    current: 0,
    total: request.items?.length ?? 0,
    canNavigate: true,
  }, true);
  sender.once('destroyed', onDestroyed);
  try {
    const result = await executeIntroOutroTrimBatch(request, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (!sender.isDestroyed()) sender.send('intro-outro-trim-progress', progress);
        const total = Math.max(1, progress.total);
        upsertBackgroundTask({
          id: 'trim-batch',
          kind: 'trim',
          title: '片头片尾批量裁剪',
          detail: `${progress.name}（${progress.current}/${progress.total}）`,
          status: 'running',
          progress: Math.min(1, progress.current / total),
          current: progress.current,
          total: progress.total,
        });
      },
    });
    upsertBackgroundTask({
      id: 'trim-batch',
      kind: 'trim',
      title: '片头片尾批量裁剪',
      detail: result.canceled
        ? '已取消'
        : `成功 ${result.succeeded} / ${result.total}${result.failed > 0 ? `（失败 ${result.failed}）` : ''}`,
      status: result.canceled ? 'canceled' : result.failed > 0 && result.succeeded === 0 ? 'failed' : 'completed',
      progress: result.canceled ? null : 1,
      current: result.succeeded,
      total: result.total,
    }, true);
    return result;
  } finally {
    sender.removeListener('destroyed', onDestroyed);
    registerBackgroundTaskCanceler('trim-batch', null);
    if (activeTrimBatch === controller) activeTrimBatch = null;
  }
});

// 允许媒体库内任意两个视频加入双画面对比白名单（仅限数据库已入库的真实路径）
ipcMain.handle('allow-compare-paths', async (_event, paths: string[]) => {
  if (!Array.isArray(paths)) return { success: false, count: 0 };
  const stmt = getDb().prepare('SELECT 1 FROM videos WHERE path = ? COLLATE NOCASE LIMIT 1');
  let count = 0;
  for (const rawPath of paths) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const resolved = resolve(rawPath);
    if (stmt.get(rawPath) || stmt.get(resolved)) {
      allowedComparePaths.add(normalizeComparePathKey(resolved));
      count += 1;
    }
  }
  return { success: count > 0, count };
});

// 获取目录树（可按媒体类型过滤）
ipcMain.handle('get-folder-tree', async (event, mediaType?: MediaType) => {
  return getFolderTree(mediaType);
});

// 获取显式隐藏的目录，供设置页恢复显示。
ipcMain.handle('get-hidden-folders', async () => {
  return getHiddenFolders();
});

// 设置目录隐藏状态，不触碰磁盘文件、导入记录或缩略图。
ipcMain.handle('set-folder-hidden', async (event, folderId: number, hidden: boolean) => {
  try {
    setFolderHidden(folderId, hidden);
    return { success: true, hidden: Boolean(hidden) };
  } catch (error) {
    console.error('[set-folder-hidden] failed:', error);
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('set-folder-locked', async (event, folderId: number, locked: boolean) => {
  try {
    setFolderLocked(folderId, locked);
    return { success: true, locked: Boolean(locked) };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

// 查询视频列表
ipcMain.handle('get-videos', async (event, filter: VideoFilter = {}) => {
  return attachAudioCaptionFlags(app.getPath('userData'), getVideos(filter));
});

// 获取视频总数（可按媒体类型过滤）
ipcMain.handle('get-video-count', async (event, mediaType?: MediaType) => {
  return getVideoCount(mediaType);
});

// 媒体库健康中心：只读检查数据库记录与本地文件状态，不会自动清理任何内容。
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
ipcMain.handle('find-video-by-path', (_event, filePath: string) => {
  const pathValue = typeof filePath === 'string' ? filePath.trim() : '';
  if (!pathValue) return null;
  const row = getDb()
    .prepare('SELECT id, folder_id, path, name, ext, marked_for_deletion FROM videos WHERE path = ? COLLATE NOCASE')
    .get(pathValue) as { id: number; folder_id: number | null; path: string; name: string; ext: string; marked_for_deletion: number | null } | undefined;
  return row ?? null;
});
ipcMain.handle('get-thumbnail-progress', () => getThumbnailProgress());
ipcMain.handle('set-thumbnail-generation-boost', (_event, boost: boolean) => {
  setThumbnailGenerationBoost(Boolean(boost));
  return { success: true, progress: getThumbnailProgress() };
});
ipcMain.handle('wait-for-playback-idle', () => waitForPlaybackIdle());

ipcMain.handle('generate-thumbnails', async (event, boost = false) => {
  // 健康中心的“生成预览”同时修复已存在但文件已丢失的 thumb:// 记录。
  setThumbnailGenerationBoost(Boolean(boost));
  backfillMissingThumbnails(true);
  return { success: true, progress: getThumbnailProgress() };
});

ipcMain.handle('regenerate-thumbnail', async (event, videoId: number) => {
  const db = getDb();
  const row = db
    .prepare('SELECT path, duration, width, height, aspect_ratio FROM videos WHERE id = ?')
    .get(videoId) as { path: string; duration: number | null; width: number | null; height: number | null; aspect_ratio: number | null } | undefined;

  if (!row) return { success: false, error: '视频记录不存在' };
  if (!existsSync(row.path)) return { success: false, error: '视频文件当前不可用' };
  if (isAudioFile(row.path)) return { success: false, error: '音频文件不需要生成缩略图' };

  try {
    const metadata = await buildThumbnailAsync(row.path,
      { duration: row.duration, width: row.width, height: row.height, aspect_ratio: row.aspect_ratio },
      { force: true, randomTimestamp: true });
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
    mainWindow?.webContents.send('thumbnail-ready', {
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

// 设置读写
ipcMain.handle('get-setting', async (event, key: string) => {
  return getSetting(key);
});

ipcMain.handle('set-setting', async (event, key: string, value: string) => {
  setSetting(key, value);
  if (key === 'theme') nativeTheme.themeSource = value === 'night' ? 'dark' : 'light';
  return { success: true };
});

ipcMain.handle('set-titlebar-overlay', async (event, options: { color: string; symbolColor: string }) => {
  if (mainWindow) {
    mainWindow.setTitleBarOverlay({ ...options, height: 40 });
  }
});

ipcMain.handle('window-minimize', async () => {
  mainWindow?.minimize();
  return { success: true };
});

ipcMain.handle('window-toggle-maximize', async () => {
  if (!mainWindow) return { success: false, maximized: false };
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
  return { success: true, maximized: mainWindow.isMaximized() };
});

ipcMain.handle('window-close', async (_event, force?: boolean) => {
  if (force) allowCloseWithActiveTasks = true;
  mainWindow?.close();
  return { success: true };
});

ipcMain.handle('window-is-maximized', async () => {
  return mainWindow?.isMaximized() ?? false;
});

// OS 级全屏：小说/漫画阅读器进入沉浸模式（隐藏任务栏与标题栏）
ipcMain.handle('set-fullscreen', async (event, on: boolean) => {
  mainWindow?.setFullScreen(on);
  return mainWindow?.isFullScreen() ?? false;
});

ipcMain.handle('toggle-fullscreen', async () => {
  if (!mainWindow) return false;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
  return mainWindow.isFullScreen();
});

ipcMain.handle('get-fullscreen', async () => {
  return mainWindow?.isFullScreen() ?? false;
});

ipcMain.handle('clear-cache', async () => {
  try {
    const db = getDb();

    // 清空数据库：视频、文件夹、标签（保留 settings 主题/卡片大小等偏好）
    // 事务内先解除 folders 自引用 parent_id，确保开启外键约束后也能安全清空。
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
    if (getSetting('autoWatchFolders') === '1') syncFolderWatchers(true, notifyLibraryAutoSynced);

    // 清空缩略图文件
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

// 删除目录（级联删子树 + 视频记录 + 缩略图文件）
ipcMain.handle('delete-folder', async (event, folderId: number) => {
  try {
    if (isFolderLocked(folderId)) return { success: false, error: '目录已锁定，请先解锁后再操作' };
    const { thumbnailUrls, videoCount } = deleteFolderCascade(folderId);
    sendOperationProgress('delete', 0, thumbnailUrls.length, '清理缩略图');
    // 删除对应缩略图文件
    for (const [index, url] of thumbnailUrls.entries()) {
      const file = thumbnailFilePathFromUrl(url);
      if (file && existsSync(file)) {
        try { unlinkSync(file); } catch { /* 忽略单个文件删除失败 */ }
      }
      sendOperationProgress('delete', index + 1, thumbnailUrls.length, '清理缩略图');
    }
    invalidateLibraryPathCache();
    if (getSetting('autoWatchFolders') === '1') syncFolderWatchers(true, notifyLibraryAutoSynced);
    return { success: true, videoCount, thumbCount: thumbnailUrls.length };
  } catch (error) {
    console.error('[delete-folder] failed:', error);
    return { success: false, error: String(error) };
  }
});

// 删除目录及其磁盘内容：只有物理删除成功（或目录本来就不存在）后，才清理导入记录。
ipcMain.handle('delete-folders-from-disk', async (event, folderIds: number[]) => {
  const resumeWatchAfterDelete = getSetting('autoWatchFolders') === '1';
  if (resumeWatchAfterDelete) {
    // Windows 下 fs.watch 持有目录句柄会导致物理删除报 EBUSY，删前先释放监听。
    stopFolderWatchers();
  }
  try {
    const requestedIds = Array.isArray(folderIds)
      ? Array.from(new Set(folderIds.filter((id) => Number.isInteger(id))))
      : [];
    const targets = getFolderDeleteTargets(requestedIds)
      .map((target) => ({ ...target, path: resolve(target.path) }))
      .sort((a, b) => a.path.length - b.path.length);

    // 已选择父目录时，不再重复处理它下面的子目录。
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
      sendOperationProgress('delete', index, effectiveTargets.length, target.path);
      const resolvedTargetPath = resolve(target.path);
      const logDeletion = (status: string, error?: string) => {
        try { appendFileSync(join(app.getPath('userData'), 'folder-deletions.log'), JSON.stringify({ time: new Date().toISOString(), path: resolvedTargetPath, status, error }) + '\n', 'utf8'); } catch { /* Logging must not block deletion. */ }
      };
      // 目录记录不应指向磁盘根目录；禁止误删整块磁盘。
      if (/^[A-Za-z]:\\?$/.test(resolvedTargetPath)) {
        errors.push(`「${target.name}」：不允许删除磁盘根目录。`);
        failedFolderIds.push(target.id);
        continue;
      }

      try {
        logDeletion('started');
        // 使用异步删除，避免递归删除大型目录时阻塞 Electron 主进程。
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
    sendOperationProgress('delete', effectiveTargets.length, effectiveTargets.length);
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
      syncFolderWatchers(true, notifyLibraryAutoSynced);
    }
  }
});

// 删除标签（仅移除标签及关联，保留视频与缩略图）
ipcMain.handle('delete-tag', async (event, tagId: number) => {
  try {
    deleteTag(tagId);
    return { success: true };
  } catch (error) {
    console.error('[delete-tag] failed:', error);
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('toggle-favorite', async (event, videoId: number) => {
  try {
    const result = toggleFavorite(videoId);
    return { success: true, favorited: result.favorited };
  } catch (error) {
    console.error('[toggle-favorite] failed:', error);
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('get-favorited-count', async (event, mediaType?: MediaType) => {
  try {
    return getFavoritedCount(mediaType);
  } catch (error) {
    console.error('[get-favorited-count] failed:', error);
    return 0;
  }
});

ipcMain.handle('batch-unfavorite', async (event, videoIds: number[]) => {
  try {
    batchUnfavorite(videoIds);
    return { success: true };
  } catch (error) {
    console.error('[batch-unfavorite] failed:', error);
    return { success: false, error: String(error) };
  }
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

// 切换视频删除标记
ipcMain.handle('toggle-marked-for-deletion', async (event, videoId: number) => {
  try {
    const result = toggleMarkedForDeletion(videoId);
    return { success: true, marked: result.marked };
  } catch (error) {
    console.error('[toggle-marked-for-deletion] failed:', error);
    return { success: false, error: String(error) };
  }
});

// 获取标记删除视频总数
ipcMain.handle('get-marked-for-deletion-count', async () => {
  try {
    return getMarkedForDeletionCount();
  } catch (error) {
    console.error('[get-marked-for-deletion-count] failed:', error);
    return 0;
  }
});

// 批量恢复（取消删除标记）
ipcMain.handle('batch-unmark-for-deletion', async (event, videoIds: number[]) => {
  try {
    batchUnmarkForDeletion(videoIds);
    return { success: true };
  } catch (error) {
    console.error('[batch-unmark-for-deletion] failed:', error);
    return { success: false, error: String(error) };
  }
});

// 批量彻底删除视频：先完成物理删除，再清理数据库记录。
ipcMain.handle('batch-delete-videos', async (event, videoIds: number[]) => {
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
      sendOperationProgress('delete', index, targetsToDelete.length, target.path);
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
    sendOperationProgress('delete', targetsToDelete.length, targetsToDelete.length);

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

// 删除目录及其子目录内所有未收藏的文件，收藏文件始终跳过。
ipcMain.handle('delete-unfavorited-videos-in-folder', async (event, folderId: number) => {
  try {
    if (isFolderLocked(folderId)) return { success: false, error: '目录已锁定，请先解锁后再操作' };
    const candidates = getUnfavoritedFileCandidatesInFolder(folderId)
      .sort((a, b) => b.path.length - a.path.length);
    const deletedIds: number[] = [];
    const errors: string[] = [];
    const thumbnailPaths = new Map<number, string | null>();

    for (const [index, candidate] of candidates.entries()) {
      sendOperationProgress('delete', index, candidates.length, candidate.path);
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
    sendOperationProgress('delete', candidates.length, candidates.length);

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

// 导出标记删除的文件名列表
ipcMain.handle('export-marked-for-deletion-list', async () => {
  try {
    const names = exportMarkedForDeletionList();
    if (names.length === 0) {
      return { success: false, error: '没有标记删除的文件' };
    }

    // 让用户选择保存位置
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

    // 写入文件
    const content = names.join('\n');
    writeFileSync(result.filePath, content, 'utf-8');

    return { success: true, path: result.filePath, count: names.length };
  } catch (error) {
    console.error('[export-marked-for-deletion-list] failed:', error);
    return { success: false, error: String(error) };
  }
});

// ---------- 统一后台任务中心 IPC ----------
ipcMain.handle('get-background-tasks', () => getBackgroundTasksSnapshot());
ipcMain.handle('cancel-background-task', async (_event, taskId: string) => {
  const ok = await cancelBackgroundTask(taskId);
  return { success: ok };
});
ipcMain.handle('dismiss-background-task', (_event, taskId: string) => {
  dismissBackgroundTask(taskId);
});
ipcMain.handle('dismiss-completed-background-tasks', () => {
  dismissCompletedBackgroundTasks();
});

// ---------- SQLite 在线备份 / 恢复 / 诊断日志 IPC ----------
ipcMain.handle('get-db-backups', async () => listDbBackups());

ipcMain.handle('create-db-backup', async () => {
  try {
    const backup = await createDbBackup('manual');
    logInfo('db-backup', `Created manual backup ${backup.fileName}`);
    return { success: true, backup };
  } catch (error) {
    logError('db-backup', 'Manual backup failed', error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('export-db-backup', async () => {
  if (!mainWindow) return { success: false, error: '窗口未就绪' };
  const stamp = new Date().toISOString().slice(0, 10);
  const picked = await dialog.showSaveDialog(mainWindow, {
    title: '导出 MediaNest 数据库备份',
    defaultPath: `medianest-backup-${stamp}.db`,
    filters: [
      { name: 'SQLite Database', extensions: ['db'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (picked.canceled || !picked.filePath) {
    return { success: false, canceled: true };
  }
  try {
    const exported = await exportDbBackupToFile(picked.filePath);
    logInfo('db-backup', `Exported backup to ${exported.filePath}`);
    return { success: true, ...exported };
  } catch (error) {
    logError('db-backup', 'Export backup failed', error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle('restore-db-backup', async (_event, filePath?: string) => {
  if (!mainWindow) return { success: false, error: '窗口未就绪' };
  let sourcePath = filePath;
  if (!sourcePath) {
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '选择要恢复的 MediaNest 数据库备份',
      defaultPath: getDbBackupDir(),
      properties: ['openFile'],
      filters: [
        { name: 'SQLite Database', extensions: ['db'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || !picked.filePaths[0]) {
      return { success: false, canceled: true };
    }
    sourcePath = picked.filePaths[0];
  }

  const activeTasks = getActiveBackgroundTaskNames();
  if (activeTasks.length > 0) {
    return { success: false, error: `仍有后台任务运行中（${activeTasks.join('、')}），请先等待完成或取消后再恢复数据库` };
  }

  const confirm = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: '确认恢复数据库备份',
    message: `确定要用「${basename(sourcePath)}」覆盖当前媒体库记录吗？`,
    detail: '系统会在覆盖前自动保存一份当前库的保护快照；恢复完成后应用将自动重启生效（不会修改硬盘上的视频文件）。',
    buttons: ['取消', '确认恢复并重启'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (confirm.response !== 1) {
    return { success: false, canceled: true };
  }

  const resumeWatchOnFailure = getSetting('autoWatchFolders') === '1';
  stopFolderWatchers();
  setThumbnailGenerationPaused(true);
  await stopMpv().catch(() => {});
  const restored = await restoreDbBackupFromFile(sourcePath);
  if (!restored.success) {
    setThumbnailGenerationPaused(false);
    if (resumeWatchOnFailure) syncFolderWatchers(true, notifyLibraryAutoSynced);
    return restored;
  }

  logInfo('db-backup', `Restored database from ${restored.restoredFrom}; relaunching`);
  allowCloseWithActiveTasks = true;
  quittingAfterMpvStop = true;
  // 先释放单实例锁，避免 Windows 下重启出的新进程与旧进程竞争互斥锁而静默退出。
  app.releaseSingleInstanceLock();
  app.relaunch();
  app.exit(0);
  return { success: true, restoredFrom: restored.restoredFrom };
});

ipcMain.handle('open-db-backups-dir', async () => {
  try {
    const dir = getDbBackupDir();
    mkdirSync(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return err ? { success: false, error: err } : { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('open-logs-dir', async () => {
  try {
    const dir = getLogDir();
    mkdirSync(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return err ? { success: false, error: err } : { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

// ---------- 本地目录增量自动监听 IPC ----------
ipcMain.handle('set-folder-watch-enabled', (_event, enabled: boolean) => {
  const next = Boolean(enabled);
  setSetting('autoWatchFolders', next ? '1' : '0');
  syncFolderWatchers(next, notifyLibraryAutoSynced);
  return { success: true, enabled: next };
});

