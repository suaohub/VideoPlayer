import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { existsSync, statSync } from 'fs';
import { readFile as readFileAsync, stat as statAsync } from 'fs/promises';
import { resolve } from 'path';
import type { AudioCaptionTask, AudioCaptionTaskRequest, AudioTranscriptionModel } from '../../src/types';
import {
  appendAudioCaptionTracks,
  cancelAudioCaptionTask,
  dismissAudioCaptionTask,
  getAudioCaptionTask,
  removeAudioCaptionTaskItem,
  retryAudioCaptionTask,
  startAudioCaptionTask,
} from '../audioCaptionTasks';
import {
  cancelAudioTranscription,
  generateAudioCaptions,
  getAudioCaptions,
  inspectAudioCaptionStatuses,
  saveAudioCaption,
  simplifyExistingAudioCaptions,
} from '../audioTranscription';
import { listComicArchiveBook } from '../comicArchive';
import { getComicArchiveReadingCache, getComicReadingCache } from '../comicReadingCache';
import { comicWorkPath, listComicBook } from '../comics';
import { getDb } from '../db';
import { readEpubFile } from '../epub';
import { cancelAllHoverPreviews } from '../hoverPreview';
import { comicArchiveEntryFromUrl, comicFilePathFromUrl, isComicArchiveFile } from '../media';
import {
  applyPlayerShortcuts,
  playVideo,
  seek,
  seekRelative,
  setMute,
  setSpeed,
  setVolume,
  stopMpv,
  suppressCurrentPlaybackPersist,
  togglePause,
  waitForPlaybackIdle,
  writeWallpaperJpeg,
} from '../mpv';
import { getMusicArtwork } from '../musicArtwork';
import { isPathInImportedLibrary } from '../pathGuard';
import {
  clearPlaybackHistory,
  clearPlaybackProgress,
  clearPlaybackProgressForVideo,
  getPlaybackProgress,
  getPlaybackProgressForVideo,
  getPlayedMediaPaths,
  getRecentPlayback,
  savePlaybackProgress,
  savePlaybackProgressForVideo,
  setSetting,
} from '../queries';
import { listComicPages } from '../scanner';
import { checkPlayerShortcuts, getPlayerShortcuts, SHORTCUT_SETTING } from '../shortcuts';
import {
  dismissBackgroundTask,
  registerBackgroundTaskCanceler,
  upsertBackgroundTask,
} from '../taskManager';
import { IMAGE_MIME, type IpcContext } from './context';

export function registerPlaybackIpc(ctx: IpcContext): void {
  // ---------- mpv 快捷键与播放控制 ----------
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

  ipcMain.handle('play-video', async (_event, videoPath: string, playlistPaths?: string[]) => {
    cancelAllHoverPreviews();
    return playVideo(videoPath, playlistPaths);
  });

  ipcMain.handle('open-video-directory', async (_event, videoPath: string) => {
    shell.showItemInFolder(videoPath);
    return { success: true };
  });

  ipcMain.handle('open-folder-directory', async (_event, folderPath: string) => {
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

  ipcMain.handle('seek', async (_event, seconds: number) => {
    seek(seconds);
    return { success: true };
  });

  ipcMain.handle('seek-relative', async (_event, seconds: number) => {
    seekRelative(seconds);
    return { success: true };
  });

  ipcMain.handle('set-volume', async (_event, volume: number) => {
    setVolume(volume);
    return { success: true };
  });

  ipcMain.handle('set-speed', async (_event, speed: number) => {
    setSpeed(speed);
    return { success: true };
  });

  ipcMain.handle('set-mute', async (_event, muted: boolean) => {
    setMute(muted);
    return { success: true };
  });

  ipcMain.handle('wait-for-playback-idle', () => waitForPlaybackIdle());

  // ---------- 播放历史与断点 ----------
  ipcMain.handle('get-playback-progress', async (_event, videoIdOrPath: number | string) => {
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
      _event,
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

  ipcMain.handle('clear-playback-progress', async (_event, videoIdOrPath: number | string) => {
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
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });

  ipcMain.handle('get-recent-playback', async (_event, limit?: number) => {
    try {
      return getRecentPlayback(limit);
    } catch (error) {
      console.error('[get-recent-playback] failed:', error);
      return [];
    }
  });

  ipcMain.handle('get-played-media-paths', async () => {
    try {
      return getPlayedMediaPaths();
    } catch (error) {
      console.error('[get-played-media-paths] failed:', error);
      return [];
    }
  });

  // ---------- 壁纸与媒体 URL ----------
  ipcMain.handle('select-background-image', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return { canceled: true, path: null };
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        { name: 'Image files', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'] },
      ],
    });
    return { canceled: result.canceled, path: result.filePaths[0] ?? null };
  });

  ipcMain.handle('get-background-image-url', async (_event, imagePath: string) => {
    try {
      if (!imagePath) return null;
      const resolvedPath = resolve(imagePath);
      const dotIdx = resolvedPath.lastIndexOf('.');
      const ext = dotIdx >= 0 ? resolvedPath.slice(dotIdx).toLowerCase() : '';
      if (!IMAGE_MIME[ext]) return null;
      const info = await statAsync(resolvedPath);
      if (!info.isFile() || info.size > 30 * 1024 * 1024) return null;
      ctx.allowedWallpaperPaths.add(resolvedPath);
      return `media://wallpaper/?path=${encodeURIComponent(resolvedPath)}&v=${Math.round(info.mtimeMs)}`;
    } catch (error) {
      console.error('[background] failed to resolve image:', error);
      return null;
    }
  });

  ipcMain.handle('get-media-url', async (_event, videoPath: string) => {
    return `file:///${videoPath.replace(/\\/g, '/')}`;
  });

  ipcMain.handle('save-wallpaper-frame', async (_event, dataUrl: string) => {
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

  // ---------- 文本 / 漫画 / 音频与字幕 ----------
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
      if (filePath.toLowerCase().endsWith('.epub')) {
        if (info.size > 120 * 1024 * 1024) {
          return { success: false, error: 'EPUB 文件过大（>120MB），暂不支持' };
        }
        const epub = await readEpubFile(filePath);
        return { success: true, content: epub.content, encoding: 'epub', chapters: epub.chapters };
      }
      if (info.size > 40 * 1024 * 1024) {
        return { success: false, error: '文件过大（>40MB），暂不支持' };
      }
      const buffer = await readFileAsync(filePath);

      let content: string;
      let encoding: string;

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

  ipcMain.handle('get-comic-book', async (_event, directory: string) => {
    try {
      if (!directory || !isPathInImportedLibrary(directory)) {
        return { success: false, error: '该作品目录不在已导入媒体库范围内' };
      }
      if (isComicArchiveFile(directory)) {
        const book = await listComicArchiveBook(directory);
        return book.chapters.length ? { success: true, book } : { success: false, error: '压缩包中没有可阅读的图片' };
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
    const archiveTarget = comicArchiveEntryFromUrl(imageUrl);
    if (archiveTarget) {
      if (!isPathInImportedLibrary(archiveTarget.archivePath)) return null;
      try {
        return await getComicArchiveReadingCache(archiveTarget.archivePath, archiveTarget.entryName);
      } catch (error) {
        console.warn('[comic] could not prepare archive reading image:', archiveTarget.archivePath, error);
        return null;
      }
    }
    const sourcePath = comicFilePathFromUrl(imageUrl);
    if (!sourcePath) return null;
    try {
      return await getComicReadingCache(sourcePath);
    } catch (error) {
      console.warn('[comic] could not prepare a reading image:', sourcePath, error);
      return null;
    }
  });

  ipcMain.handle('list-comic-pages', async (_event, comicDir: string) => {
    try {
      if (!comicDir || !isPathInImportedLibrary(comicDir)) {
        return { success: false, error: '该漫画文件夹不在已导入媒体库范围内', pages: [] };
      }
      if (!existsSync(comicDir)) {
        return { success: false, error: '漫画文件夹不存在，所在磁盘可能未挂载', pages: [] };
      }
      if (isComicArchiveFile(comicDir)) {
        const book = await listComicArchiveBook(comicDir);
        const pages = book.chapters.flatMap((chapter) => chapter.pages);
        if (pages.length === 0) return { success: false, error: '该压缩包内没有图片', pages: [] };
        return { success: true, pages };
      }
      const pages = listComicPages(comicDir);
      if (pages.length === 0) return { success: false, error: '该文件夹下没有图片', pages: [] };
      return { success: true, pages };
    } catch (error) {
      console.error('[comic] list pages failed:', error);
      return { success: false, error: String(error), pages: [] };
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
}
