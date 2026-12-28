import { contextBridge, ipcRenderer } from 'electron';
import type { MergeOutputSettings } from '../src/mergeOutput';
import type { VideoFilter, MergeProgressInfo, CompressProgressInfo, CompressSettings, AudioCaptionFormat, AudioTranscriptionLanguage, AudioTranscriptionModel, AudioTranscriptionProgress, DuplicateScanProgress, TrimBatchProgress, TrimBatchRequest, TrimScanOptions, TrimScanProgress } from '../src/types';
import type { AudioCaptionTask, AudioCaptionTaskRequest } from '../src/types';
import type { ShortcutMap } from '../src/shortcuts';

contextBridge.exposeInMainWorld('electronAPI', {
  getPlayerShortcuts: () => ipcRenderer.invoke('get-player-shortcuts'),
  checkPlayerShortcuts: (bindings: ShortcutMap) => ipcRenderer.invoke('check-player-shortcuts', bindings),
  savePlayerShortcuts: (bindings: ShortcutMap) => ipcRenderer.invoke('save-player-shortcuts', bindings),
  // ---------- 播放控制 ----------
  playVideo: (videoPath: string, playlistPaths?: string[]) => ipcRenderer.invoke('play-video', videoPath, playlistPaths),
  openVideoDirectory: (videoPath: string) => ipcRenderer.invoke('open-video-directory', videoPath),
  openFolderDirectory: (folderPath: string) => ipcRenderer.invoke('open-folder-directory', folderPath),
  stopVideo: () => ipcRenderer.invoke('stop-video'),
  togglePause: () => ipcRenderer.invoke('toggle-pause'),
  seek: (seconds: number) => ipcRenderer.invoke('seek', seconds),
  seekRelative: (seconds: number) => ipcRenderer.invoke('seek-relative', seconds),
  setVolume: (volume: number) => ipcRenderer.invoke('set-volume', volume),
  setSpeed: (speed: number) => ipcRenderer.invoke('set-speed', speed),
  setMute: (muted: boolean) => ipcRenderer.invoke('set-mute', muted),
  getPlaybackProgress: (videoIdOrPath: number | string) => ipcRenderer.invoke('get-playback-progress', videoIdOrPath),
  savePlaybackProgress: (
    videoIdOrPath: number | string,
    position: number,
    duration?: number | null,
    completed?: boolean,
  ) => ipcRenderer.invoke('save-playback-progress', videoIdOrPath, position, duration, completed),
  clearPlaybackProgress: (videoIdOrPath: number | string) => ipcRenderer.invoke('clear-playback-progress', videoIdOrPath),
  clearPlaybackHistory: () => ipcRenderer.invoke('clear-playback-history'),
  getRecentPlayback: (limit?: number) => ipcRenderer.invoke('get-recent-playback', limit),
  getPlayedMediaPaths: () => ipcRenderer.invoke('get-played-media-paths'),
  getMediaUrl: (videoPath: string) => ipcRenderer.invoke('get-media-url', videoPath),
  saveWallpaperFrame: (dataUrl: string) => ipcRenderer.invoke('save-wallpaper-frame', dataUrl),
  onWallpaperCaptured: (callback: (payload: { path: string; dataUrl: string }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, payload: { path: string; dataUrl: string }) => callback(payload);
    ipcRenderer.on('wallpaper-captured', listener);
    return () => ipcRenderer.removeListener('wallpaper-captured', listener);
  },
  readTextFile: (filePath: string) => ipcRenderer.invoke('read-text-file', filePath),
  listComicPages: (comicDir: string) => ipcRenderer.invoke('list-comic-pages', comicDir),
  getComicBook: (directory: string) => ipcRenderer.invoke('get-comic-book', directory),
  getComicReadingCache: (imageUrl: string) => ipcRenderer.invoke('get-comic-reading-cache', imageUrl),
  getMusicArtwork: (filePath: string) => ipcRenderer.invoke('get-music-artwork', filePath),
  getAudioCaptions: (filePath: string) => ipcRenderer.invoke('get-audio-captions', filePath),
  saveAudioCaption: (filePath: string, format: AudioCaptionFormat, content: string, model?: AudioTranscriptionModel | null) => ipcRenderer.invoke('save-audio-caption', filePath, format, content, model),
  generateAudioCaptions: (filePath: string, language: AudioTranscriptionLanguage, overwriteSidecar?: boolean, model?: AudioTranscriptionModel) => ipcRenderer.invoke('generate-audio-captions', filePath, language, overwriteSidecar, model),
  cancelAudioTranscription: () => ipcRenderer.invoke('cancel-audio-transcription'),
  startAudioCaptionTask: (request: AudioCaptionTaskRequest) => ipcRenderer.invoke('start-audio-caption-task', request),
  appendAudioCaptionTracks: (tracks: { path: string; name: string }[]) => ipcRenderer.invoke('append-audio-caption-tracks', tracks),
  removeAudioCaptionTaskItem: (taskId: string, trackPath: string) => ipcRenderer.invoke('remove-audio-caption-task-item', taskId, trackPath),
  retryAudioCaptionTask: (taskId: string, trackPaths?: string[]) => ipcRenderer.invoke('retry-audio-caption-task', taskId, trackPaths),
  inspectAudioCaptionStatuses: (paths: string[]) => ipcRenderer.invoke('inspect-audio-caption-statuses', paths),
  simplifyAudioCaptions: (paths: string[]) => ipcRenderer.invoke('simplify-audio-captions', paths),
  getAudioCaptionTask: () => ipcRenderer.invoke('get-audio-caption-task'),
  cancelAudioCaptionTask: (taskId: string) => ipcRenderer.invoke('cancel-audio-caption-task', taskId),
  dismissAudioCaptionTask: (taskId: string) => ipcRenderer.invoke('dismiss-audio-caption-task', taskId),
  onAudioCaptionTaskChanged: (callback: (task: AudioCaptionTask | null) => void) => {
    const listener = (_: Electron.IpcRendererEvent, task: AudioCaptionTask | null) => callback(task);
    ipcRenderer.on('audio-caption-task-changed', listener);
    return () => ipcRenderer.removeListener('audio-caption-task-changed', listener);
  },
  onAudioTranscriptionProgress: (callback: (progress: AudioTranscriptionProgress) => void) => {
    const listener = (_: Electron.IpcRendererEvent, progress: AudioTranscriptionProgress) => callback(progress);
    ipcRenderer.on('audio-transcription-progress', listener);
    return () => ipcRenderer.removeListener('audio-transcription-progress', listener);
  },

  onTimePosition: (callback: (position: number) => void) => {
    const listener = (_: Electron.IpcRendererEvent, position: number) => callback(position);
    ipcRenderer.on('mpv-timeposition', listener);
    return () => ipcRenderer.removeListener('mpv-timeposition', listener);
  },
  onDuration: (callback: (duration: number) => void) => {
    const listener = (_: Electron.IpcRendererEvent, duration: number) => callback(duration);
    ipcRenderer.on('mpv-duration', listener);
    return () => ipcRenderer.removeListener('mpv-duration', listener);
  },
  onPaused: (callback: (paused: boolean) => void) => {
    const listener = (_: Electron.IpcRendererEvent, paused: boolean) => callback(paused);
    ipcRenderer.on('mpv-paused', listener);
    return () => ipcRenderer.removeListener('mpv-paused', listener);
  },
  onVolume: (callback: (volume: number) => void) => {
    const listener = (_: Electron.IpcRendererEvent, volume: number) => callback(volume);
    ipcRenderer.on('mpv-volume', listener);
    return () => ipcRenderer.removeListener('mpv-volume', listener);
  },
  onMute: (callback: (muted: boolean) => void) => {
    const listener = (_: Electron.IpcRendererEvent, muted: boolean) => callback(muted);
    ipcRenderer.on('mpv-mute', listener);
    return () => ipcRenderer.removeListener('mpv-mute', listener);
  },
  onSpeed: (callback: (speed: number) => void) => {
    const listener = (_: Electron.IpcRendererEvent, speed: number) => callback(speed);
    ipcRenderer.on('mpv-speed', listener);
    return () => ipcRenderer.removeListener('mpv-speed', listener);
  },
  onStopped: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('mpv-stopped', listener);
    return () => ipcRenderer.removeListener('mpv-stopped', listener);
  },
  onEnded: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('mpv-ended', listener);
    return () => ipcRenderer.removeListener('mpv-ended', listener);
  },

  // ---------- 导入与查询 ----------
  selectImportSource: () => ipcRenderer.invoke('select-import-source'),
  selectBackgroundImage: () => ipcRenderer.invoke('select-background-image'),
  getBackgroundImageUrl: (imagePath: string) => ipcRenderer.invoke('get-background-image-url', imagePath),
  selectFolders: () => ipcRenderer.invoke('select-folders'),
  selectOrganizeOutputFolder: () => ipcRenderer.invoke('select-organize-output-folder'),
  selectVideoFiles: () => ipcRenderer.invoke('select-video-files'),
  selectMergeOutputFolder: (defaultPath?: string) => ipcRenderer.invoke('select-merge-output-folder', defaultPath),
  markMergedSourcesForDeletion: (sources: { id: number; path: string }[], outputPath: string) => ipcRenderer.invoke('mark-merged-sources-for-deletion', sources, outputPath),
  inspectMergeSources: (paths: string[]) => ipcRenderer.invoke('inspect-merge-sources', paths),
  mergeVideos: (videoPaths: string[], totalDuration?: number, protectedPaths?: string[], outputName?: string, outputDirectory?: string, outputSettings?: MergeOutputSettings) => ipcRenderer.invoke('merge-videos', videoPaths, totalDuration, protectedPaths, outputName, outputDirectory, outputSettings),
  cancelMerge: () => ipcRenderer.invoke('cancel-merge'),
  onMergeProgress: (callback: (progress: number, info?: MergeProgressInfo) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: number, info?: MergeProgressInfo) => callback(progress, info);
    ipcRenderer.on('merge-progress', listener);
    return () => ipcRenderer.removeListener('merge-progress', listener);
  },
  compressVideo: (videoId: number, videoPath: string, settings: CompressSettings) => ipcRenderer.invoke('compress-video', videoId, videoPath, settings),
  cancelCompress: () => ipcRenderer.invoke('cancel-compress'),
  onCompressProgress: (callback: (progress: number, info?: CompressProgressInfo) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: number, info?: CompressProgressInfo) => callback(progress, info);
    ipcRenderer.on('compress-progress', listener);
    return () => ipcRenderer.removeListener('compress-progress', listener);
  },
  importFolders: (paths: string[]) => ipcRenderer.invoke('import-folders', paths),
  importVideoFiles: (paths: string[]) => ipcRenderer.invoke('import-video-files', paths),
  refreshImportedFolders: () => ipcRenderer.invoke('refresh-imported-folders'),
  getTags: (mediaType?: string) => ipcRenderer.invoke('get-tags', mediaType),
  getOrganizeCategories: () => ipcRenderer.invoke('get-organize-categories'),
  getHiddenFolders: () => ipcRenderer.invoke('get-hidden-folders'),
  setFolderHidden: (folderId: number, hidden: boolean) => ipcRenderer.invoke('set-folder-hidden', folderId, hidden),
  setFolderLocked: (folderId: number, locked: boolean) => ipcRenderer.invoke('set-folder-locked', folderId, locked),
  createOrganizeCategory: (name: string) => ipcRenderer.invoke('create-organize-category', name),
  renameOrganizeCategory: (categoryId: number, name: string) => ipcRenderer.invoke('rename-organize-category', categoryId, name),
  deleteOrganizeCategory: (categoryId: number) => ipcRenderer.invoke('delete-organize-category', categoryId),
  batchDeleteOrganizeCategories: (categoryIds: number[]) => ipcRenderer.invoke('batch-delete-organize-categories', categoryIds),
  reorderOrganizeCategories: (categoryIds: number[]) => ipcRenderer.invoke('reorder-organize-categories', categoryIds),
  setOrganizeCategoryEnabled: (categoryId: number, enabled: boolean) => ipcRenderer.invoke('set-organize-category-enabled', categoryId, enabled),
  setVideoOrganizeCategory: (videoId: number, categoryId: number | null) => ipcRenderer.invoke('set-video-organize-category', videoId, categoryId),
  batchSetVideoOrganizeCategory: (videoIds: number[], categoryId: number | null) => ipcRenderer.invoke(
    'batch-set-video-organize-category',
    videoIds,
    categoryId,
  ),
  organizeFolders: (folderIds: number[], destinationRootPath?: string, confirmExisting?: boolean) => ipcRenderer.invoke(
    'organize-folders',
    folderIds,
    destinationRootPath,
    confirmExisting,
  ),
  getFileAnalysis: () => ipcRenderer.invoke('get-file-analysis'),
  getHoverPreview: (videoId: number) => ipcRenderer.invoke('get-hover-preview', videoId),
  scanDuplicateVideos: (forceRestart?: boolean) => ipcRenderer.invoke('scan-duplicate-videos', Boolean(forceRestart)),
  cancelDuplicateScan: () => ipcRenderer.invoke('cancel-duplicate-scan'),
  getDuplicateScanState: () => ipcRenderer.invoke('get-duplicate-scan-state'),
  syncDuplicateScanMarked: (videoIds: number[]) => ipcRenderer.invoke('sync-duplicate-scan-marked', videoIds),
  setDuplicateGroupIgnored: (groupKey: string, paths: string[], ignored: boolean) =>
    ipcRenderer.invoke('set-duplicate-group-ignored', groupKey, paths, Boolean(ignored)),
  onDuplicateScanProgress: (callback: (progress: DuplicateScanProgress) => void) => {
    const listener = (_: Electron.IpcRendererEvent, progress: DuplicateScanProgress) => callback(progress);
    ipcRenderer.on('duplicate-scan-progress', listener);
    return () => ipcRenderer.removeListener('duplicate-scan-progress', listener);
  },
  onDuplicateScanStateChanged: (callback: (state: import('../src/types').DuplicateScanTaskState) => void) => {
    const listener = (_: Electron.IpcRendererEvent, state: import('../src/types').DuplicateScanTaskState) => callback(state);
    ipcRenderer.on('duplicate-scan-state-changed', listener);
    return () => ipcRenderer.removeListener('duplicate-scan-state-changed', listener);
  },
  scanIntroOutroGroups: (options: TrimScanOptions) => ipcRenderer.invoke('scan-intro-outro-groups', options),
  cancelIntroOutroScan: () => ipcRenderer.invoke('cancel-intro-outro-scan'),
  onIntroOutroScanProgress: (callback: (progress: TrimScanProgress) => void) => {
    const listener = (_: Electron.IpcRendererEvent, progress: TrimScanProgress) => callback(progress);
    ipcRenderer.on('intro-outro-scan-progress', listener);
    return () => ipcRenderer.removeListener('intro-outro-scan-progress', listener);
  },
  executeIntroOutroTrimBatch: (request: TrimBatchRequest) => ipcRenderer.invoke('execute-intro-outro-trim-batch', request),
  cancelIntroOutroTrimBatch: () => ipcRenderer.invoke('cancel-intro-outro-trim-batch'),
  getVideoSkipMarkers: (paths: string[]) => ipcRenderer.invoke('get-video-skip-markers', paths),
  saveVideoSkipMarkers: (entries: Array<{ path: string; introSec: number; outroSec: number }>) => ipcRenderer.invoke('save-video-skip-markers', entries),
  clearVideoSkipMarkers: (paths: string[]) => ipcRenderer.invoke('clear-video-skip-markers', paths),
  onIntroOutroTrimProgress: (callback: (progress: TrimBatchProgress) => void) => {
    const listener = (_: Electron.IpcRendererEvent, progress: TrimBatchProgress) => callback(progress);
    ipcRenderer.on('intro-outro-trim-progress', listener);
    return () => ipcRenderer.removeListener('intro-outro-trim-progress', listener);
  },
  allowComparePaths: (paths: string[]) => ipcRenderer.invoke('allow-compare-paths', paths),
  getFolderTree: (mediaType?: string) => ipcRenderer.invoke('get-folder-tree', mediaType),
  getVideos: (filter: VideoFilter) => ipcRenderer.invoke('get-videos', filter),
  getVideoCount: (mediaType?: string) => ipcRenderer.invoke('get-video-count', mediaType),
  getLibraryHealth: () => ipcRenderer.invoke('get-library-health'),
  getCacheUsage: () => ipcRenderer.invoke('get-cache-usage'),
  clearCacheCategory: (key: import('../src/types').CacheCategoryKey) => ipcRenderer.invoke('clear-cache-category', key),
  generateMetadataFullSpeed: () => ipcRenderer.invoke('generate-metadata-full-speed'),
  onMetadataGenerationProgress: (callback: (data: any) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: any) => callback(data);
    ipcRenderer.on('metadata-generation-progress', listener);
    return () => ipcRenderer.removeListener('metadata-generation-progress', listener);
  },
  generateThumbnails: (boost = false) => ipcRenderer.invoke('generate-thumbnails', Boolean(boost)),
  setThumbnailGenerationBoost: (boost: boolean) => ipcRenderer.invoke('set-thumbnail-generation-boost', Boolean(boost)),
  getThumbnailFailures: () => ipcRenderer.invoke('get-thumbnail-failures'),
  clearThumbnailFailures: () => ipcRenderer.invoke('clear-thumbnail-failures'),
  findVideoByPath: (filePath: string) => ipcRenderer.invoke('find-video-by-path', filePath),
  getThumbnailProgress: () => ipcRenderer.invoke('get-thumbnail-progress'),
  waitForPlaybackIdle: () => ipcRenderer.invoke('wait-for-playback-idle'),
  regenerateThumbnail: (videoId: number) => ipcRenderer.invoke('regenerate-thumbnail', videoId),
  getSetting: (key: string) => ipcRenderer.invoke('get-setting', key),
  setSetting: (key: string, value: string) => ipcRenderer.invoke('set-setting', key, value),
  clearCache: () => ipcRenderer.invoke('clear-cache'),
  deleteFolder: (folderId: number) => ipcRenderer.invoke('delete-folder', folderId),
  deleteFoldersFromDisk: (folderIds: number[]) => ipcRenderer.invoke('delete-folders-from-disk', folderIds),
  deleteTag: (tagId: number) => ipcRenderer.invoke('delete-tag', tagId),
  toggleFavorite: (videoId: number) => ipcRenderer.invoke('toggle-favorite', videoId),
  getFavoritedCount: (mediaType?: string) => ipcRenderer.invoke('get-favorited-count', mediaType),
  batchUnfavorite: (videoIds: number[]) => ipcRenderer.invoke('batch-unfavorite', videoIds),
  toggleMarkedForDeletion: (videoId: number) => ipcRenderer.invoke('toggle-marked-for-deletion', videoId),
  getMarkedForDeletionCount: () => ipcRenderer.invoke('get-marked-for-deletion-count'),
  batchUnmarkForDeletion: (videoIds: number[]) => ipcRenderer.invoke('batch-unmark-for-deletion', videoIds),
  batchDeleteVideos: (videoIds: number[]) => ipcRenderer.invoke('batch-delete-videos', videoIds),
  deleteUnfavoritedVideosInFolder: (folderId: number) => ipcRenderer.invoke('delete-unfavorited-videos-in-folder', folderId),
  exportMarkedForDeletionList: () => ipcRenderer.invoke('export-marked-for-deletion-list'),
  checkRemovableDrives: () => ipcRenderer.invoke('check-removable-drives'),
  setTitlebarOverlay: (opts: { color: string; symbolColor: string }) => ipcRenderer.invoke('set-titlebar-overlay', opts),
  minimizeWindow: () => ipcRenderer.invoke('window-minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window-toggle-maximize'),
  closeWindow: (force?: boolean) => ipcRenderer.invoke('window-close', force),
  isWindowMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  onWindowMaximized: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('window-maximized', listener);
    return () => ipcRenderer.removeListener('window-maximized', listener);
  },
  onWindowUnmaximized: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('window-unmaximized', listener);
    return () => ipcRenderer.removeListener('window-unmaximized', listener);
  },
  setFullscreen: (on: boolean) => ipcRenderer.invoke('set-fullscreen', on),
  toggleFullscreen: () => ipcRenderer.invoke('toggle-fullscreen'),
  getFullscreen: () => ipcRenderer.invoke('get-fullscreen'),
  onFullscreenChanged: (callback: (on: boolean) => void) => {
    const listener = (_: Electron.IpcRendererEvent, on: boolean) => callback(on);
    ipcRenderer.on('fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('fullscreen-changed', listener);
  },

  onImportProgress: (callback: (data: { current: number; total: number; file: string; folderPath: string }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { current: number; total: number; file: string; folderPath: string }) => callback(data);
    ipcRenderer.on('import-progress', listener);
    return () => ipcRenderer.removeListener('import-progress', listener);
  },
  onImportDone: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('import-done', listener);
    return () => ipcRenderer.removeListener('import-done', listener);
  },

  onThumbnailReady: (callback: (data: { id: number; thumbnail_path: string | null; duration: number | null; width: number | null; height: number | null; aspect_ratio: number | null }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: any) => callback(data);
    ipcRenderer.on('thumbnail-ready', listener);
    return () => ipcRenderer.removeListener('thumbnail-ready', listener);
  },
  onThumbnailProgress: (callback: (data: import('../src/types').ThumbnailProgress) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: import('../src/types').ThumbnailProgress) => callback(data);
    ipcRenderer.on('thumbnail-progress', listener);
    return () => ipcRenderer.removeListener('thumbnail-progress', listener);
  },
  onMediaMetadataReady: (callback: (data: {
    id: number;
    duration: number | null;
    width: number | null;
    height: number | null;
    aspect_ratio: number | null;
    video_codec: string | null;
    video_bit_depth: number | null;
    audio_codec: string | null;
    audio_channels: number | null;
    audio_channel_layout: string | null;
  }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: any) => callback(data);
    ipcRenderer.on('media-metadata-ready', listener);
    return () => ipcRenderer.removeListener('media-metadata-ready', listener);
  },
  onOperationProgress: (callback: (data: { kind: 'delete' | 'organize'; current: number; total: number; detail?: string }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { kind: 'delete' | 'organize'; current: number; total: number; detail?: string }) => callback(data);
    ipcRenderer.on('operation-progress', listener);
    return () => ipcRenderer.removeListener('operation-progress', listener);
  },

  // ---------- 统一后台任务中心 / 数据库备份 / 日志 / 目录自动监听 ----------
  getBackgroundTasks: () => ipcRenderer.invoke('get-background-tasks'),
  cancelBackgroundTask: (taskId: string) => ipcRenderer.invoke('cancel-background-task', taskId),
  dismissBackgroundTask: (taskId: string) => ipcRenderer.invoke('dismiss-background-task', taskId),
  dismissCompletedBackgroundTasks: () => ipcRenderer.invoke('dismiss-completed-background-tasks'),
  onBackgroundTasksChanged: (callback: (tasks: import('../src/types').BackgroundTaskSummary[]) => void) => {
    const listener = (_: Electron.IpcRendererEvent, tasks: import('../src/types').BackgroundTaskSummary[]) => callback(tasks);
    ipcRenderer.on('background-tasks-changed', listener);
    return () => ipcRenderer.removeListener('background-tasks-changed', listener);
  },
  getAutoShutdownState: () => ipcRenderer.invoke('get-auto-shutdown-state'),
  setAutoShutdown: (enabled: boolean) => ipcRenderer.invoke('set-auto-shutdown', enabled),
  cancelAutoShutdown: () => ipcRenderer.invoke('cancel-auto-shutdown'),
  executeShutdownNow: () => ipcRenderer.invoke('execute-shutdown-now'),
  getMediaToolchainStatus: () => ipcRenderer.invoke('get-media-toolchain-status'),
  onAutoShutdownChanged: (callback: (state: import('../src/types').AutoShutdownState) => void) => {
    const listener = (_: Electron.IpcRendererEvent, state: import('../src/types').AutoShutdownState) => callback(state);
    ipcRenderer.on('auto-shutdown-changed', listener);
    return () => ipcRenderer.removeListener('auto-shutdown-changed', listener);
  },
  getDbBackups: () => ipcRenderer.invoke('get-db-backups'),
  createDbBackup: () => ipcRenderer.invoke('create-db-backup'),
  exportDbBackup: () => ipcRenderer.invoke('export-db-backup'),
  restoreDbBackup: (filePath?: string) => ipcRenderer.invoke('restore-db-backup', filePath),
  openDbBackupsDir: () => ipcRenderer.invoke('open-db-backups-dir'),
  openLogsDir: () => ipcRenderer.invoke('open-logs-dir'),
  setFolderWatchEnabled: (enabled: boolean) => ipcRenderer.invoke('set-folder-watch-enabled', enabled),
  onLibraryAutoSynced: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('library-auto-synced', listener);
    return () => ipcRenderer.removeListener('library-auto-synced', listener);
  },

  // ---------- 跨目录自定义合集与歌单 ----------
  listCollections: () => ipcRenderer.invoke('list-collections'),
  createCollection: (name: string, description?: string) => ipcRenderer.invoke('create-collection', name, description),
  renameCollection: (collectionId: number, name: string, description?: string) => ipcRenderer.invoke('rename-collection', collectionId, name, description),
  deleteCollection: (collectionId: number) => ipcRenderer.invoke('delete-collection', collectionId),
  addVideosToCollection: (collectionId: number, videoIds: number[]) => ipcRenderer.invoke('add-videos-to-collection', collectionId, videoIds),
  removeVideosFromCollection: (collectionId: number, videoIds: number[]) => ipcRenderer.invoke('remove-videos-from-collection', collectionId, videoIds),
  getCollectionVideos: (collectionId: number, search?: string) => ipcRenderer.invoke('get-collection-videos', collectionId, search),
  getVideoCollectionIds: (videoId: number) => ipcRenderer.invoke('get-video-collection-ids', videoId),
  reorderCollectionItems: (collectionId: number, orderedVideoIds: number[]) => ipcRenderer.invoke('reorder-collection-items', collectionId, orderedVideoIds),
});
