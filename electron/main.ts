import { app, BrowserWindow, dialog, nativeTheme, protocol } from 'electron';
import { spawn } from 'child_process';
import { createReadStream } from 'fs';
import { readFile as readFileAsync, stat as statAsync } from 'fs/promises';
import { join, resolve } from 'path';
import { Readable } from 'stream';
import { WINDOW_MIN_WIDTH } from '../src/layout';
import { getAudioCaptionTask, stopAudioCaptionTask } from './audioCaptionTasks';
import { cancelDuplicateScanTask, isDuplicateScanRunning, setDuplicateScanStateListener } from './duplicateScanTask';
import { closeDatabase, getDb, initDatabase } from './db';
import { maybeRunScheduledDbBackup } from './dbBackup';
import { stopFolderWatchers, syncFolderWatchers } from './folderWatcher';
import { IMAGE_MIME, normalizeComparePathKey, type ActiveTaskRefs, type IpcContext } from './ipc/context';
import { registerCollectionsIpc } from './ipc/collections';
import { registerLibraryIpc } from './ipc/library';
import { registerMediaWorkbenchIpc } from './ipc/mediaWorkbench';
import { registerOrganizeIpc } from './ipc/organize';
import { registerPlaybackIpc } from './ipc/playback';
import { registerSystemIpc } from './ipc/system';
import { attachWindowCrashHandlers, installProcessCrashHandlers, logInfo } from './logger';
import { comicArchiveEntryFromUrl, comicFilePathFromUrl, VIDEO_MIME } from './media';
import { readZipEntryByName } from './zipReader';
import { hideMpvWindow, initMpv, stopMpv, syncMpvWindowBounds } from './mpv';
import { invalidateLibraryPathCache, isPathInImportedLibrary } from './pathGuard';
import { getSetting } from './queries';
import { migrateComicLibrary } from './scanner';
import {
  cancelAutoShutdown,
  getActiveBackgroundTaskTitles,
  setAutoShutdownListener,
  setBackgroundTaskListener,
  setShutdownExecutor,
  upsertBackgroundTask,
} from './taskManager';
import { thumbnailFilePathFromUrl } from './thumbnail';
import { setThumbnailListeners } from './thumbnailQueue';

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

// 允许通过 media://wallpaper / media://compare 流式访问的路径白名单
const allowedWallpaperPaths = new Set<string>();
const allowedComparePaths = new Set<string>();

// 注册特权 scheme：支持 fetch/流式/Range，必须在 app ready 之前、模块顶层调用。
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
let quittingAfterMpvStop = false;
let stopBeforeQuitStarted = false;
let allowCloseWithActiveTasks = false;
let closeConfirmDialogOpen = false;

const activeTasks: ActiveTaskRefs = {
  merge: null,
  compress: null,
  trimScan: null,
  trimBatch: null,
  duplicateScan: null,
};

function notifyLibraryAutoSynced(): void {
  invalidateLibraryPathCache();
  mainWindow?.webContents.send('library-auto-synced');
}

function getActiveBackgroundTaskNames(): string[] {
  const fromManager = getActiveBackgroundTaskTitles();
  if (fromManager.length > 0) return fromManager;
  const tasks: string[] = [];
  if (activeTasks.compress) tasks.push('视频高画质压缩');
  if (activeTasks.merge) tasks.push('视频合并');
  if (activeTasks.trimBatch) tasks.push('片头片尾批量裁剪');
  if (isDuplicateScanRunning()) tasks.push('重复视频查重');
  const captionTask = getAudioCaptionTask();
  if (captionTask && (captionTask.status === 'running' || captionTask.status === 'canceling')) {
    tasks.push('音频转文字识别');
  }
  return tasks;
}

function sendOperationProgress(kind: 'delete' | 'organize', current: number, total: number, detail?: string): void {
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

function createWindow(): void {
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
    const active = getActiveBackgroundTaskNames();
    if (active.length === 0) return;
    event.preventDefault();
    if (closeConfirmDialogOpen || !mainWindow) return;
    closeConfirmDialogOpen = true;
    void dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '仍有后台任务正在进行',
      message: `当前正在运行：${active.join('、')}`,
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

function registerCustomProtocols(): void {
  protocol.handle('thumb', async (request) => {
    const filePath = thumbnailFilePathFromUrl(request.url);
    if (!filePath) return new Response(null, { status: 404 });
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

  // 漫画页图片：支持本地图片路径与 CBZ/ZIP 归档直读（限图片扩展名且位于已导入媒体库或缓存内）
  protocol.handle('comic', async (request) => {
    const archiveTarget = comicArchiveEntryFromUrl(request.url);
    if (archiveTarget) {
      if (!isPathInImportedLibrary(archiveTarget.archivePath)) return new Response(null, { status: 403 });
      try {
        const buffer = await readZipEntryByName(archiveTarget.archivePath, archiveTarget.entryName, 64 * 1024 * 1024);
        if (!buffer) return new Response(null, { status: 404 });
        const ext = archiveTarget.entryName.slice(archiveTarget.entryName.lastIndexOf('.')).toLowerCase();
        return new Response(new Uint8Array(buffer), {
          headers: {
            'Content-Type': IMAGE_MIME[ext] ?? 'application/octet-stream',
            'Content-Length': String(buffer.length),
            'Cache-Control': 'private, max-age=3600',
          },
        });
      } catch {
        return new Response(null, { status: 404 });
      }
    }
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

    if (rangeHeader) {
      const rm = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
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

  // 本地媒体流：wallpaper / compare / stream/<videoId>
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
}

// ---------- 注册领域 IPC 模块 ----------
const ipcContext: IpcContext = {
  defaultUserData,
  getMainWindow: () => mainWindow,
  allowedWallpaperPaths,
  allowedComparePaths,
  activeTasks,
  notifyLibraryAutoSynced,
  sendOperationProgress,
  getActiveBackgroundTaskNames,
  setAllowCloseWithActiveTasks: (allow) => { allowCloseWithActiveTasks = allow; },
  setQuittingAfterMpvStop: (quitting) => { quittingAfterMpvStop = quitting; },
};

registerPlaybackIpc(ipcContext);
registerMediaWorkbenchIpc(ipcContext);
registerOrganizeIpc(ipcContext);
registerCollectionsIpc(ipcContext);
registerLibraryIpc(ipcContext);
registerSystemIpc(ipcContext);

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  registerCustomProtocols();
  initDatabase();
  await migrateComicLibrary();
  nativeTheme.themeSource = getSetting('theme') === 'day' ? 'light' : 'dark';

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

  setBackgroundTaskListener((tasks) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('background-tasks-changed', tasks);
      }
    }
  });

  setDuplicateScanStateListener((state) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('duplicate-scan-state-changed', state);
        if (state.progress) {
          win.webContents.send('duplicate-scan-progress', state.progress);
        }
      }
    }
  });

  setAutoShutdownListener((state) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('auto-shutdown-changed', state);
      }
    }
  });

  setShutdownExecutor(async () => {
    logInfo('shutdown', 'All background tasks completed; initiating Windows shutdown');
    allowCloseWithActiveTasks = true;
    quittingAfterMpvStop = true;
    stopFolderWatchers();
    await Promise.allSettled([stopMpv(), stopAudioCaptionTask()]);
    closeDatabase();
    try {
      const child = spawn('shutdown.exe', ['/s', '/t', '0'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
    } catch (error) {
      logInfo('shutdown', `Failed to spawn shutdown.exe: ${String(error)}`);
    }
    app.quit();
  });

  initMpv(() => mainWindow);
  createWindow();

  if (getSetting('autoWatchFolders') === '1') {
    syncFolderWatchers(true, notifyLibraryAutoSynced);
  }

  const autoBackupTimer = setTimeout(() => {
    void maybeRunScheduledDbBackup().then((created) => {
      if (created) logInfo('db-backup', `Created scheduled backup ${created.fileName}`);
    });
  }, 30_000);
  autoBackupTimer.unref();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (event) => {
  if (quittingAfterMpvStop) return;
  event.preventDefault();
  if (stopBeforeQuitStarted) return;
  stopBeforeQuitStarted = true;
  cancelAutoShutdown();
  stopFolderWatchers();
  activeTasks.trimScan?.abort();
  activeTasks.trimBatch?.abort();
  activeTasks.duplicateScan?.abort();
  cancelDuplicateScanTask();
  activeTasks.merge?.controller.abort();
  activeTasks.compress?.abort();
  void Promise.allSettled([stopMpv(), stopAudioCaptionTask()]).finally(() => {
    quittingAfterMpvStop = true;
    app.quit();
  });
});
