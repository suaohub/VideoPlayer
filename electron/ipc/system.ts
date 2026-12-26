import { app, dialog, ipcMain, nativeTheme, shell } from 'electron';
import { mkdirSync } from 'fs';
import { basename } from 'path';
import {
  createDbBackup,
  exportDbBackupToFile,
  getDbBackupDir,
  listDbBackups,
  restoreDbBackupFromFile,
} from '../dbBackup';
import { stopFolderWatchers, syncFolderWatchers } from '../folderWatcher';
import { getLogDir, logError, logInfo } from '../logger';
import { inspectMediaToolchain } from '../mediaTools';
import { stopMpv } from '../mpv';
import { getSetting, setSetting } from '../queries';
import {
  cancelAutoShutdown,
  cancelBackgroundTask,
  dismissBackgroundTask,
  dismissCompletedBackgroundTasks,
  executeAutoShutdownNow,
  getAutoShutdownState,
  getBackgroundTasksSnapshot,
  setAutoShutdownEnabled,
} from '../taskManager';
import { setThumbnailGenerationPaused } from '../thumbnailQueue';
import type { IpcContext } from './context';

export function registerSystemIpc(ctx: IpcContext): void {
  // ---------- 设置与窗口控制 ----------
  ipcMain.handle('get-setting', async (_event, key: string) => getSetting(key));

  ipcMain.handle('set-setting', async (_event, key: string, value: string) => {
    setSetting(key, value);
    if (key === 'theme') nativeTheme.themeSource = value === 'night' ? 'dark' : 'light';
    return { success: true };
  });

  ipcMain.handle('set-titlebar-overlay', async (_event, options: { color: string; symbolColor: string }) => {
    const mainWindow = ctx.getMainWindow();
    if (mainWindow) {
      mainWindow.setTitleBarOverlay({ ...options, height: 40 });
    }
  });

  ipcMain.handle('window-minimize', async () => {
    ctx.getMainWindow()?.minimize();
    return { success: true };
  });

  ipcMain.handle('window-toggle-maximize', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return { success: false, maximized: false };
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return { success: true, maximized: mainWindow.isMaximized() };
  });

  ipcMain.handle('window-close', async (_event, force?: boolean) => {
    if (force) ctx.setAllowCloseWithActiveTasks(true);
    ctx.getMainWindow()?.close();
    return { success: true };
  });

  ipcMain.handle('window-is-maximized', async () => ctx.getMainWindow()?.isMaximized() ?? false);

  ipcMain.handle('set-fullscreen', async (_event, on: boolean) => {
    const mainWindow = ctx.getMainWindow();
    mainWindow?.setFullScreen(on);
    return mainWindow?.isFullScreen() ?? false;
  });

  ipcMain.handle('toggle-fullscreen', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return false;
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('get-fullscreen', async () => ctx.getMainWindow()?.isFullScreen() ?? false);

  // ---------- 统一后台任务中心 ----------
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
  ipcMain.handle('get-auto-shutdown-state', () => getAutoShutdownState());
  ipcMain.handle('set-auto-shutdown', (_event, enabled: boolean) => setAutoShutdownEnabled(Boolean(enabled)));
  ipcMain.handle('cancel-auto-shutdown', () => cancelAutoShutdown());
  ipcMain.handle('execute-shutdown-now', async () => {
    try {
      const ok = await executeAutoShutdownNow();
      return { success: ok };
    } catch (error) {
      logError('shutdown', 'Execute auto-shutdown failed', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('get-media-toolchain-status', () => inspectMediaToolchain());

  // ---------- SQLite 在线备份 / 恢复 / 诊断日志 ----------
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
    const mainWindow = ctx.getMainWindow();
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
    const mainWindow = ctx.getMainWindow();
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

    const activeTasks = ctx.getActiveBackgroundTaskNames();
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
      if (resumeWatchOnFailure) syncFolderWatchers(true, ctx.notifyLibraryAutoSynced);
      return restored;
    }

    logInfo('db-backup', `Restored database from ${restored.restoredFrom}; relaunching`);
    ctx.setAllowCloseWithActiveTasks(true);
    ctx.setQuittingAfterMpvStop(true);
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

  // ---------- 本地目录增量自动监听 ----------
  ipcMain.handle('set-folder-watch-enabled', (_event, enabled: boolean) => {
    const next = Boolean(enabled);
    setSetting('autoWatchFolders', next ? '1' : '0');
    syncFolderWatchers(next, ctx.notifyLibraryAutoSynced);
    return { success: true, enabled: next };
  });
}
