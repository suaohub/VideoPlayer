import type { MergeInspection, MergeOutputSettings } from './mergeOutput';
import type { ShortcutMap, ShortcutCheck } from './shortcuts';
import type { ComicBookResult } from './comics';

export interface MergeProgressInfo {
  checkedClips?: number;
  totalClips?: number;
  currentClip?: string;
  attempt?: number;
  encoder?: string;
  decoder?: string;
  encoderDetails?: string[];
  outputPath?: string;
  phase: 'checking' | 'copying' | 'encoding' | 'verifying' | 'publishing' | 'complete';
  method?: 'copy' | 'encode';
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  note?: string;
}

export interface MergeResult { success: boolean; path?: string; error?: string; warning?: string; canceled?: boolean }

export type CompressPreset = 'quality' | 'balanced' | 'smaller';
export type CompressMaxResolution = 'original' | '1080p' | '720p';
export type CompressEncoderPreference = 'auto' | 'cpu';
export type CompressAudioMode = 'copy' | 'aac';
export type CompressOriginalAction = 'keep' | 'mark_delete';

export interface CompressSettings {
  preset: CompressPreset;
  encoder: CompressEncoderPreference;
  maxResolution: CompressMaxResolution;
  audioMode: CompressAudioMode;
  skipAlreadyCompressed: boolean;
  discardIfLarger: boolean;
  originalAction: CompressOriginalAction;
  outputDirectory?: string;
}

export interface CompressProgressInfo {
  phase: 'checking' | 'encoding' | 'verifying' | 'publishing' | 'complete' | 'skipped';
  encoder?: string;
  decoder?: string;
  speed?: string;
  originalSize?: number;
  outputSize?: number;
  outputPath?: string;
  note?: string;
  advice?: string;
  encoderDetails?: string[];
}

export interface CompressResult {
  success: boolean;
  path?: string;
  skipped?: boolean;
  skipReason?: string;
  advice?: string;
  originalSize?: number;
  outputSize?: number;
  originalBitrateMbps?: number;
  outputBitrateMbps?: number;
  originalCodec?: string;
  originalWidth?: number;
  originalHeight?: number;
  outputWidth?: number;
  outputHeight?: number;
  encoder?: string;
  note?: string;
  warning?: string;
  error?: string;
  canceled?: boolean;
}

// 视频记录
export interface Video {
  id: number;
  path: string;
  /** 导入时的原始路径；文件整理移动后仍保留，用于整理预览和再次标记。 */
  source_path?: string | null;
  name: string;
  ext: string;
  size: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number | null;
  thumbnail_path: string | null;
  folder_id: number | null;
  added_at: number;
  mtime: number;
  favorited: number;
  marked_for_deletion: number;
  /** 最近一次标记删除的时间；旧数据可能为空。 */
  marked_for_deletion_at?: number | null;
  video_codec?: string | null;
  video_bit_depth?: number | null;
  audio_codec?: string | null;
  audio_channels?: number | null;
  audio_channel_layout?: string | null;
  metadata_scanned_at?: number | null;
  organize_category_id?: number | null;
  /** 音频是否已有本地字幕 / 歌词（同目录 .lrc/.srt 或应用缓存） */
  has_captions?: boolean;
}

export type LibraryViewMode = 'grid' | 'list';

// 播放断点（按文件路径持久化，视频记录被重新扫描后仍可恢复）
export interface PlaybackProgress {
  path: string;
  position: number;
  duration: number | null;
  last_played_at: number;
  completed: number;
}

// 概览页使用的最近播放条目；文件暂时不在库中时，视频字段可能为空。
export interface RecentPlayback extends PlaybackProgress {
  id: number | null;
  video_id: number | null;
  name: string | null;
  ext: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number | null;
  thumbnail_path: string | null;
  folder_id: number | null;
  added_at: number | null;
  mtime: number | null;
  favorited: number | null;
  marked_for_deletion: number | null;
  marked_for_deletion_at: number | null;
  video_codec?: string | null;
  video_bit_depth?: number | null;
  audio_codec?: string | null;
  audio_channels?: number | null;
  audio_channel_layout?: string | null;
  metadata_scanned_at?: number | null;
  organize_category_id: number | null;
}

// 标签
export interface Tag {
  id: number;
  name: string;
  count: number;
}

export interface OrganizeCategory {
  id: number;
  name: string;
  sort_order: number;
  /** 是否出现在新的快速分类和批量分类操作中；停用不会删除历史标记。 */
  enabled: number;
  created_at?: number;
  enabled_at?: number | null;
  count?: number;
}

export interface MediaCollection {
  id: number;
  name: string;
  description: string;
  sort_order: number;
  item_count: number;
  cover_path: string | null;
  created_at: number;
  updated_at: number;
}

// 文件夹
export interface Folder {
  id: number;
  path: string;
  name: string;
  parent_id: number | null;
  import_root_id: number | null;
  hidden: number;
  locked?: number;
  /** 目录及其子目录中媒体的最早导入时间。 */
  imported_at?: number | null;
  /** 目录及其子目录中媒体文件的总大小（字节）。 */
  total_size?: number;
}

// 主题
export type Theme = 'day' | 'night';

// 全屏模式
export type FullscreenMode = 'app' | 'window' | 'desktop';

// 导入进度
export interface ImportProgress {
  current: number;
  total: number;
  file: string;
  folderPath: string;
}

export interface OperationProgress {
  kind: 'delete' | 'organize';
  current: number;
  total: number;
  detail?: string;
}

export interface ImportSourceSelection {
  canceled: boolean;
  kind: 'files' | 'folders' | 'none';
  paths: string[];
}

export interface RefreshResult {
  success: boolean;
  roots?: number;
  refreshedRoots?: number;
  missingRoots?: string[];
  scannedFiles?: number;
  newFiles?: number;
  deletedFiles?: number;
  error?: string;
}

export interface OrganizeDestination {
  path: string;
  movedCount: number;
  crossDriveFallback: boolean;
}

// 媒体类型分类
export type MediaType = 'all' | 'video' | 'audio' | 'text' | 'comic';
// 媒体分类切换器位置与目录树交互模式：sidebar=侧栏联动（方案 B），toolbar=顶栏筛选（方案 A）
export type MediaNavMode = 'sidebar' | 'toolbar';

// 排序字段与方向
export type SortBy = 'added' | 'name' | 'size' | 'duration' | 'mtime' | 'random';
export type SortDir = 'asc' | 'desc';
// 原始目录树的排序字段。名称排序采用接近 Windows 资源管理器的自然排序。
export type FolderSortBy = 'name' | 'imported' | 'size';

// 视频过滤条件
export interface VideoFilter {
  tagIds?: number[];
  tagMode?: 'or' | 'and';
  folderId?: number | null;   // 单选目录（兼容旧调用）
  folderIds?: number[];       // 多选目录（含各自子目录）
  search?: string;
  favorited?: boolean;
  hideFavorited?: boolean;    // 隐藏收藏文件（普通列表筛选）
  markedForDeletion?: boolean;
  mediaType?: MediaType;
  sortBy?: SortBy;
  sortDir?: SortDir;
  /** 最多返回的记录数；未设置时返回全部匹配项。 */
  limit?: number;
  /** 分页偏移量（需配合 limit 使用）。 */
  offset?: number;
}

export type BackgroundTaskKind = 'compress' | 'merge' | 'trim' | 'caption' | 'thumbnail' | 'duplicate';
export type BackgroundTaskStatus = 'running' | 'paused' | 'canceling' | 'completed' | 'failed' | 'canceled';

export interface AutoShutdownState {
  armed: boolean;
  waitingForTasks: boolean;
  countdownSec: number | null;
  activeTaskCount: number;
}

export type MediaToolName = 'mpv' | 'ffmpeg' | 'ffprobe';
export type MediaToolSource = 'bundled' | 'env' | 'system' | 'missing';

export interface MediaToolInfo {
  name: MediaToolName;
  source: MediaToolSource;
  path: string;
  available: boolean;
  version: string | null;
}

export interface MediaToolchainStatus {
  checkedAt: number;
  allBundled: boolean;
  tools: MediaToolInfo[];
}

export interface BackgroundTaskSummary {
  id: string;
  kind: BackgroundTaskKind;
  title: string;
  detail?: string;
  status: BackgroundTaskStatus;
  progress: number | null;
  current?: number;
  total?: number;
  canNavigate?: boolean;
  canCancel?: boolean;
  startedAt: number;
  updatedAt: number;
}

export interface DbBackupItem {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: number;
  kind: 'auto' | 'manual' | 'prerestore';
}

export interface DbBackupSummary {
  backupDir: string;
  dbSizeBytes: number;
  backups: DbBackupItem[];
}

export type CacheCategoryKey = 'orphanThumbnails' | 'hoverSprites' | 'comicCache' | 'whisperCache';

export interface CacheBucketInfo {
  key: CacheCategoryKey;
  label: string;
  description: string;
  files: number;
  bytes: number;
}

export interface CacheUsageSummary {
  checkedAt: number;
  totalBytes: number;
  totalFiles: number;
  activeThumbnailsBytes: number;
  activeThumbnailsFiles: number;
  buckets: CacheBucketInfo[];
}

// 媒体库健康扫描结果（只读诊断，不会自动修改文件或数据库）
export interface MediaLibraryHealth {
  checkedAt: number;
  totalFiles: number;
  totalBytes: number;
  missingFiles: number;
  missingBytes: number;
  missingThumbnails: number;
  markedForDeletion: number;
  markedForDeletionBytes: number;
  organizePending: number;
  orphanVideoRecords: number;
  emptyFolders: number;
  unmountedDrives: Array<{
    drive: string;
    files: number;
    bytes: number;
  }>;
}

export interface MetadataGenerationProgress {
  total: number;
  completed: number;
  failed: number;
  active: number;
  done: boolean;
  paused: boolean;
  error?: string;
}

export interface HoverPreviewResult {
  ok: boolean;
  url?: string;
  frameCount?: number;
  duration?: number;
  error?: string;
}

export interface DuplicateVideoItem {
  id: number;
  folderId: number | null;
  name: string;
  path: string;
  ext: string;
  size: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  thumbnailPath: string | null;
  mtime: number;
  favorited: boolean;
  markedForDeletion: boolean;
  bitrateMbps: number | null;
  recommendedKeep: boolean;
  keepReason?: string;
}

export interface DuplicateGroup {
  id: string;
  /** 基于组内文件路径集合生成的稳定指纹，用于持久化“非重复/忽略”状态 */
  groupKey: string;
  matchType: 'exact' | 'similar';
  confidence: number;
  reason: string;
  reclaimableBytes: number;
  items: DuplicateVideoItem[];
  ignored?: boolean;
}

export interface DuplicateScanProgress {
  phase: 'loading' | 'hashing' | 'visual' | 'done';
  current: number;
  total: number;
  message: string;
}

export interface DuplicateScanResult {
  scannedVideos: number;
  totalGroups: number;
  exactGroups: number;
  similarGroups: number;
  ignoredGroups?: number;
  totalReclaimableBytes: number;
  scannedAt: number;
  groups: DuplicateGroup[];
  canceled?: boolean;
}

export interface DuplicateScanTaskState {
  running: boolean;
  progress: DuplicateScanProgress | null;
  result: DuplicateScanResult | null;
  error: string;
  startedAt: number | null;
}

// Electron API 类型
export interface ElectronAPI {
  getPlayerShortcuts: () => Promise<ShortcutCheck>;
  checkPlayerShortcuts: (bindings: ShortcutMap) => Promise<ShortcutCheck>;
  savePlayerShortcuts: (bindings: ShortcutMap) => Promise<ShortcutCheck & { success: boolean; appliedToPlayer: boolean; error?: string }>;
  playVideo: (videoPath: string, playlistPaths?: string[]) => Promise<{ success: boolean; error?: string }>;
  openVideoDirectory: (videoPath: string) => Promise<{ success: boolean; error?: string }>;
  openFolderDirectory: (folderPath: string) => Promise<{ success: boolean; missing?: boolean; error?: string }>;
  stopVideo: () => Promise<{ success: boolean }>;
  togglePause: () => Promise<{ success: boolean }>;
  seek: (seconds: number) => Promise<{ success: boolean }>;
  seekRelative: (seconds: number) => Promise<{ success: boolean }>;
  setVolume: (volume: number) => Promise<{ success: boolean }>;
  setSpeed: (speed: number) => Promise<{ success: boolean }>;
  setMute: (muted: boolean) => Promise<{ success: boolean }>;
  getPlaybackProgress: (videoIdOrPath: number | string) => Promise<PlaybackProgress | null>;
  savePlaybackProgress: (
    videoIdOrPath: number | string,
    position: number,
    duration?: number | null,
    completed?: boolean,
  ) => Promise<({ success: true } & PlaybackProgress) | { success: false; error?: string }>;
  clearPlaybackProgress: (videoIdOrPath: number | string) => Promise<{ success: boolean; error?: string }>;
  clearPlaybackHistory: () => Promise<{ success: boolean; deletedCount?: number; error?: string }>;
  getRecentPlayback: (limit?: number) => Promise<RecentPlayback[]>;
  getPlayedMediaPaths: () => Promise<string[]>;
  getMediaUrl: (videoPath: string) => Promise<string>;
  saveWallpaperFrame: (dataUrl: string) => Promise<{ success: boolean; path?: string; error?: string }>;
  onWallpaperCaptured: (cb: (payload: { path: string; dataUrl: string }) => void) => (() => void) | void;
  readTextFile: (filePath: string) => Promise<{ success: boolean; content?: string; encoding?: string; chapters?: Array<{ title: string; offset: number }>; error?: string }>;
  listComicPages: (comicDir: string) => Promise<{ success: boolean; pages: string[]; error?: string }>;
  getComicBook: (directory: string) => Promise<ComicBookResult>;
  getComicReadingCache: (imageUrl: string) => Promise<string | null>;
  getMusicArtwork: (filePath: string) => Promise<string | null>;
  getAudioCaptions: (filePath: string) => Promise<AudioCaptionData>;
  saveAudioCaption: (filePath: string, format: AudioCaptionFormat, content: string, model?: AudioTranscriptionModel | null) => Promise<{ success: boolean; location?: 'sidecar' | 'appdata'; warning?: string; error?: string }>;
  generateAudioCaptions: (filePath: string, language: AudioTranscriptionLanguage, overwriteSidecar?: boolean, model?: AudioTranscriptionModel) => Promise<AudioCaptionData>;
  cancelAudioTranscription: () => Promise<boolean>;
  onAudioTranscriptionProgress: (callback: (progress: AudioTranscriptionProgress) => void) => (() => void) | void;
  startAudioCaptionTask: (request: AudioCaptionTaskRequest) => Promise<{ success: boolean; task?: AudioCaptionTask; error?: string }>;
  appendAudioCaptionTracks: (tracks: { path: string; name: string }[]) => Promise<{ success: boolean; added?: number; task?: AudioCaptionTask; error?: string }>;
  removeAudioCaptionTaskItem: (taskId: string, trackPath: string) => Promise<{ success: boolean; task?: AudioCaptionTask | null; error?: string }>;
  retryAudioCaptionTask: (taskId: string, trackPaths?: string[]) => Promise<{ success: boolean; task?: AudioCaptionTask; error?: string }>;
  inspectAudioCaptionStatuses: (paths: string[]) => Promise<Record<string, AudioCaptionTrackInspection>>;
  simplifyAudioCaptions: (paths: string[]) => Promise<AudioCaptionSimplifyResult>;
  getAudioCaptionTask: () => Promise<AudioCaptionTask | null>;
  cancelAudioCaptionTask: (taskId: string) => Promise<boolean>;
  dismissAudioCaptionTask: (taskId: string) => Promise<boolean>;
  onAudioCaptionTaskChanged: (callback: (task: AudioCaptionTask | null) => void) => (() => void) | void;
  onTimePosition: (cb: (position: number) => void) => (() => void) | void;
  onDuration: (cb: (duration: number) => void) => (() => void) | void;
  onPaused: (cb: (paused: boolean) => void) => (() => void) | void;
  onVolume: (cb: (volume: number) => void) => (() => void) | void;
  onMute: (cb: (muted: boolean) => void) => (() => void) | void;
  onSpeed: (cb: (speed: number) => void) => (() => void) | void;
  onStopped: (cb: () => void) => (() => void) | void;
  onEnded: (cb: () => void) => (() => void) | void;

  selectImportSource: () => Promise<ImportSourceSelection>;
  selectBackgroundImage: () => Promise<{ canceled: boolean; path: string | null }>;
  getBackgroundImageUrl: (imagePath: string) => Promise<string | null>;
  selectFolders: () => Promise<{ canceled: boolean; paths: string[] }>;
  selectOrganizeOutputFolder: () => Promise<{ canceled: boolean; path: string | null }>;
  selectVideoFiles: () => Promise<{ canceled: boolean; paths: string[] }>;
  selectMergeOutputFolder: (defaultPath?: string) => Promise<string | null>;
  markMergedSourcesForDeletion: (sources: { id: number; path: string }[], outputPath: string) => Promise<{ success: boolean; count?: number; error?: string }>;
  inspectMergeSources: (paths: string[]) => Promise<MergeInspection>;
  mergeVideos: (videoPaths: string[], totalDuration?: number, protectedPaths?: string[], outputName?: string, outputDirectory?: string, outputSettings?: MergeOutputSettings) => Promise<MergeResult>;
  cancelMerge: () => Promise<void>;
  onMergeProgress: (cb: (progress: number, info?: MergeProgressInfo) => void) => (() => void) | void;
  compressVideo: (videoId: number, videoPath: string, settings: CompressSettings) => Promise<CompressResult>;
  cancelCompress: () => Promise<void>;
  onCompressProgress: (cb: (progress: number, info?: CompressProgressInfo) => void) => (() => void) | void;
  importFolders: (paths: string[]) => Promise<any[]>;
  importVideoFiles: (paths: string[]) => Promise<any[]>;
  refreshImportedFolders: () => Promise<RefreshResult>;
  getTags: (mediaType?: MediaType) => Promise<Tag[]>;
  getFileAnalysis: () => Promise<import('./fileAnalysis').FileAnalysisData>;
  getHoverPreview: (videoId: number) => Promise<HoverPreviewResult>;
  scanDuplicateVideos: (forceRestart?: boolean) => Promise<DuplicateScanResult>;
  cancelDuplicateScan: () => Promise<void>;
  getDuplicateScanState: () => Promise<DuplicateScanTaskState>;
  syncDuplicateScanMarked: (videoIds: number[]) => Promise<void>;
  setDuplicateGroupIgnored: (groupKey: string, paths: string[], ignored: boolean) => Promise<void>;
  onDuplicateScanProgress: (cb: (progress: DuplicateScanProgress) => void) => (() => void) | void;
  onDuplicateScanStateChanged: (cb: (state: DuplicateScanTaskState) => void) => (() => void) | void;
  scanIntroOutroGroups: (options: TrimScanOptions) => Promise<TrimScanResult>;
  cancelIntroOutroScan: () => Promise<void>;
  onIntroOutroScanProgress: (cb: (progress: TrimScanProgress) => void) => (() => void) | void;
  executeIntroOutroTrimBatch: (request: TrimBatchRequest) => Promise<TrimBatchResult>;
  cancelIntroOutroTrimBatch: () => Promise<void>;
  getVideoSkipMarkers: (paths: string[]) => Promise<Record<string, VideoSkipMarker>>;
  saveVideoSkipMarkers: (entries: Array<{ path: string; introSec: number; outroSec: number }>) => Promise<{ success: boolean; savedCount: number; error?: string }>;
  clearVideoSkipMarkers: (paths: string[]) => Promise<{ success: boolean; deletedCount: number; error?: string }>;
  onIntroOutroTrimProgress: (cb: (progress: TrimBatchProgress) => void) => (() => void) | void;
  allowComparePaths: (paths: string[]) => Promise<{ success: boolean; count: number }>;
  getFolderTree: (mediaType?: MediaType) => Promise<Folder[]>;
  getHiddenFolders: () => Promise<Folder[]>;
  setFolderHidden: (folderId: number, hidden: boolean) => Promise<{ success: boolean; hidden?: boolean; error?: string }>;
  setFolderLocked: (folderId: number, locked: boolean) => Promise<{ success: boolean; locked?: boolean; error?: string }>;
  getVideos: (filter: VideoFilter) => Promise<Video[]>;
  getVideoCount: (mediaType?: MediaType) => Promise<number>;
  getLibraryHealth: () => Promise<MediaLibraryHealth>;
  getCacheUsage: () => Promise<CacheUsageSummary>;
  clearCacheCategory: (key: CacheCategoryKey) => Promise<{ success: boolean; deletedFiles: number; freedBytes: number; error?: string }>;
  generateMetadataFullSpeed: () => Promise<{ total: number }>;
  onMetadataGenerationProgress: (cb: (data: MetadataGenerationProgress) => void) => (() => void) | void;
  generateThumbnails: (boost?: boolean) => Promise<{ success: boolean; progress: ThumbnailProgress }>;
  setThumbnailGenerationBoost: (boost: boolean) => Promise<{ success: boolean; progress: ThumbnailProgress }>;
  getThumbnailProgress: () => Promise<ThumbnailProgress>;
  waitForPlaybackIdle: () => Promise<void>;
  getThumbnailFailures: () => Promise<Array<{ time: number; path: string; reason: string; detail: string }>>;
  clearThumbnailFailures: () => Promise<{ success: boolean }>;
  findVideoByPath: (filePath: string) => Promise<{ id: number; folder_id: number | null; path: string; name: string; ext: string; marked_for_deletion: number | null } | null>;
  regenerateThumbnail: (videoId: number) => Promise<{ success: boolean; error?: string; timestamp?: number; thumbnail_path?: string }>;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => Promise<{ success: boolean }>;
  onImportProgress: (cb: (data: ImportProgress) => void) => (() => void) | void;
  onImportDone: (cb: () => void) => (() => void) | void;
  onThumbnailReady: (cb: (data: ThumbnailReady) => void) => (() => void) | void;
  onThumbnailProgress: (cb: (data: ThumbnailProgress) => void) => (() => void) | void;
  onMediaMetadataReady: (cb: (data: MediaMetadataReady) => void) => (() => void) | void;
  onOperationProgress: (cb: (data: OperationProgress) => void) => (() => void) | void;
  clearCache: () => Promise<{ success: boolean; count?: number; error?: string }>;
  deleteFolder: (folderId: number) => Promise<{ success: boolean; videoCount?: number; thumbCount?: number; error?: string }>;
  deleteFoldersFromDisk: (folderIds: number[]) => Promise<{
    success: boolean;
    deletedFolderCount?: number;
    videoCount?: number;
    thumbCount?: number;
    errors?: string[];
    failedFolderIds?: number[];
    error?: string;
  }>;
  deleteTag: (tagId: number) => Promise<{ success: boolean; error?: string }>;
  toggleFavorite: (videoId: number) => Promise<{ success: boolean; favorited?: boolean; error?: string }>;
  getFavoritedCount: (mediaType?: MediaType) => Promise<number>;
  batchUnfavorite: (videoIds: number[]) => Promise<{ success: boolean; error?: string }>;
  toggleMarkedForDeletion: (videoId: number) => Promise<{ success: boolean; marked?: boolean; error?: string }>;
  getMarkedForDeletionCount: () => Promise<number>;
  batchUnmarkForDeletion: (videoIds: number[]) => Promise<{ success: boolean; error?: string }>;
  batchDeleteVideos: (videoIds: number[]) => Promise<{
    success: boolean;
    deletedCount?: number;
    totalCount?: number;
    deletedFolderCount?: number;
    deletedFolders?: string[];
    errors?: string[];
    folderCleanupErrors?: string[];
    error?: string;
  }>;
  deleteUnfavoritedVideosInFolder: (folderId: number) => Promise<{ success: boolean; deletedCount?: number; totalCount?: number; errors?: string[]; error?: string }>;
  getOrganizeCategories: () => Promise<OrganizeCategory[]>;
  createOrganizeCategory: (name: string) => Promise<{ success: boolean; category?: OrganizeCategory; error?: string }>;
  renameOrganizeCategory: (categoryId: number, name: string) => Promise<{ success: boolean; error?: string }>;
  deleteOrganizeCategory: (categoryId: number) => Promise<{ success: boolean; error?: string }>;
  batchDeleteOrganizeCategories: (categoryIds: number[]) => Promise<{ success: boolean; deletedCount?: number; error?: string }>;
  reorderOrganizeCategories: (categoryIds: number[]) => Promise<{ success: boolean; error?: string }>;
  setOrganizeCategoryEnabled: (categoryId: number, enabled: boolean) => Promise<{ success: boolean; enabled?: boolean; error?: string }>;
  setVideoOrganizeCategory: (videoId: number, categoryId: number | null) => Promise<{ success: boolean; categoryId?: number | null; error?: string }>;
  batchSetVideoOrganizeCategory: (videoIds: number[], categoryId: number | null) => Promise<{ success: boolean; categoryId?: number | null; updatedCount?: number; error?: string }>;
  organizeFolders: (folderIds: number[], destinationRootPath?: string, confirmExisting?: boolean) => Promise<{
    success: boolean;
    requiresConfirmation?: boolean;
    existingDestinations?: string[];
    movedCount?: number;
    skippedCount?: number;
    overwrittenCount?: number;
    /** 配置了集中目录但源文件位于其他盘符时，回退到源目录就地整理的文件数。 */
    crossDriveFallbackCount?: number;
    importedFolders?: number;
    importedFiles?: number;
    /** 整理后源目录中已无剩余内容、被自动删除的文件夹数量。 */
    deletedSourceFolders?: number;
    missingFolders?: string[];
    /** 本次实际写入的整理根目录，按盘符分别列出。 */
    destinations?: OrganizeDestination[];
    errors?: string[];
    error?: string;
  }>;
  exportMarkedForDeletionList: () => Promise<{ success: boolean; path?: string; count?: number; error?: string }>;
  checkRemovableDrives: () => Promise<{ drives: string[]; mounted: string[] }>;
  setTitlebarOverlay: (opts: { color: string; symbolColor: string }) => Promise<void>;
  minimizeWindow: () => Promise<{ success: boolean }>;
  toggleMaximizeWindow: () => Promise<{ success: boolean; maximized: boolean }>;
  closeWindow: (force?: boolean) => Promise<{ success: boolean }>;
  isWindowMaximized: () => Promise<boolean>;
  onWindowMaximized: (cb: () => void) => (() => void) | void;
  onWindowUnmaximized: (cb: () => void) => (() => void) | void;
  setFullscreen: (on: boolean) => Promise<boolean>;
  toggleFullscreen: () => Promise<boolean>;
  getFullscreen: () => Promise<boolean>;
  onFullscreenChanged: (cb: (on: boolean) => void) => (() => void) | void;
  // ---------- 统一后台任务中心 / 数据库备份 / 日志 / 目录自动监听 ----------
  getBackgroundTasks: () => Promise<BackgroundTaskSummary[]>;
  cancelBackgroundTask: (taskId: string) => Promise<{ success: boolean }>;
  dismissBackgroundTask: (taskId: string) => Promise<void>;
  dismissCompletedBackgroundTasks: () => Promise<void>;
  onBackgroundTasksChanged: (cb: (tasks: BackgroundTaskSummary[]) => void) => (() => void) | void;
  getAutoShutdownState: () => Promise<AutoShutdownState>;
  setAutoShutdown: (enabled: boolean) => Promise<AutoShutdownState>;
  cancelAutoShutdown: () => Promise<AutoShutdownState>;
  executeShutdownNow: () => Promise<{ success: boolean; error?: string }>;
  onAutoShutdownChanged: (cb: (state: AutoShutdownState) => void) => (() => void) | void;
  getMediaToolchainStatus: () => Promise<MediaToolchainStatus>;
  getDbBackups: () => Promise<DbBackupSummary>;
  createDbBackup: () => Promise<{ success: boolean; backup?: DbBackupItem; error?: string }>;
  exportDbBackup: () => Promise<{ success: boolean; canceled?: boolean; filePath?: string; sizeBytes?: number; error?: string }>;
  restoreDbBackup: (filePath?: string) => Promise<{ success: boolean; canceled?: boolean; restoredFrom?: string; error?: string }>;
  openDbBackupsDir: () => Promise<{ success: boolean; error?: string }>;
  openLogsDir: () => Promise<{ success: boolean; error?: string }>;
  setFolderWatchEnabled: (enabled: boolean) => Promise<{ success: boolean; enabled: boolean }>;
  onLibraryAutoSynced: (cb: () => void) => (() => void) | void;
  listCollections: () => Promise<MediaCollection[]>;
  createCollection: (name: string, description?: string) => Promise<{ success: boolean; collection?: MediaCollection; error?: string }>;
  renameCollection: (collectionId: number, name: string, description?: string) => Promise<{ success: boolean; collection?: MediaCollection; error?: string }>;
  deleteCollection: (collectionId: number) => Promise<{ success: boolean; error?: string }>;
  addVideosToCollection: (collectionId: number, videoIds: number[]) => Promise<{ success: boolean; addedCount: number; itemCount: number; error?: string }>;
  removeVideosFromCollection: (collectionId: number, videoIds: number[]) => Promise<{ success: boolean; removedCount: number; itemCount: number; error?: string }>;
  getCollectionVideos: (collectionId: number, search?: string) => Promise<Video[]>;
  getVideoCollectionIds: (videoId: number) => Promise<number[]>;
  reorderCollectionItems: (collectionId: number, orderedVideoIds: number[]) => Promise<{ success: boolean; error?: string }>;
}

export type AudioCaptionFormat = 'lrc' | 'srt';
export type AudioTranscriptionLanguage = 'zh' | 'auto' | 'en';
export type AudioTranscriptionModel = 'base' | 'small';
export type AudioCaptionOverwritePolicy = 'skip' | 'upgrade_base' | 'overwrite';
export type AudioCaptionSpeedMode = 'fast' | 'balanced' | 'accurate';
export type AudioCaptionDevicePreference = 'auto' | 'cpu';

export interface AudioTranscriptionProgress {
  filePath?: string;
  phase: 'engine' | 'model' | 'conversion' | 'recognition';
  percent: number | null;
  message: string;
}
export interface AudioCaptionData {
  success: boolean;
  lrc?: string | null;
  srt?: string | null;
  transcriptionModels?: Partial<Record<AudioCaptionFormat, AudioTranscriptionModel>>;
  source?: 'generated' | 'sidecar' | 'empty';
  sidecarLrcExists?: boolean;
  lrcLocation?: 'sidecar' | 'appdata';
  runtimeDevice?: 'gpu' | 'cpu';
  warning?: string;
  error?: string;
}

export interface AudioCaptionTrackInspection {
  path: string;
  hasCaption: boolean;
  sidecarLrcExists: boolean;
  sidecarSrtExists: boolean;
  cachedLrcExists: boolean;
  cachedSrtExists: boolean;
  lrcLocation?: 'sidecar' | 'appdata';
  model?: AudioTranscriptionModel | 'manual';
}

export interface AudioCaptionSimplifyResult {
  success: boolean;
  scanned: number;
  convertedTracks: number;
  convertedFiles: number;
  unchangedTracks: number;
  failed: number;
  errors?: string[];
  error?: string;
}

export interface AudioCaptionTaskRequest {
  mode: 'single' | 'batch';
  tracks: { path: string; name: string }[];
  language: AudioTranscriptionLanguage;
  model: AudioTranscriptionModel;
  overwriteSidecar?: boolean;
  overwritePolicy?: AudioCaptionOverwritePolicy;
  speedMode?: AudioCaptionSpeedMode;
  device?: AudioCaptionDevicePreference;
}

export interface AudioCaptionTaskItem {
  path: string;
  name: string;
  status: 'waiting' | 'running' | 'generated' | 'migrated' | 'skipped' | 'failed' | 'canceled';
  lrcLocation?: 'sidecar' | 'appdata';
  modelUsed?: AudioTranscriptionModel;
  elapsedMs?: number;
  skipReason?: string;
  warning?: string;
  error?: string;
}

export interface AudioCaptionTask {
  id: string;
  mode: 'single' | 'batch';
  language: AudioTranscriptionLanguage;
  model: AudioTranscriptionModel;
  overwritePolicy: AudioCaptionOverwritePolicy;
  speedMode: AudioCaptionSpeedMode;
  device: AudioCaptionDevicePreference;
  runtimeDevice?: 'gpu' | 'cpu';
  status: 'running' | 'canceling' | 'completed' | 'partial' | 'failed' | 'canceled';
  items: AudioCaptionTaskItem[];
  currentIndex: number;
  progress: AudioTranscriptionProgress | null;
}

// 缩略图后台生成事件
export interface ThumbnailReady {
  id: number;
  thumbnail_path: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number | null;
}

export interface ThumbnailProgress {
  batchId: number;
  done: number;
  completed: number;
  failed: number;
  skipped: number;
  total: number;
  active: number;
  pending: number;
  paused: boolean;
  boosted: boolean;
  finished: boolean;
}

export interface MediaMetadataReady {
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
}

// 片头片尾智能分组与批量裁剪
export type TrimSideMode = 'both' | 'intro' | 'outro';
export type TrimCutMode = 'copy' | 'smart';

export interface TrimScanOptions {
  rootFolderPath?: string | null;
  scanSide: TrimSideMode;
  introWindowSec?: number;
  outroWindowSec?: number;
}

export interface TrimScanProgress {
  phase: 'loading' | 'fingerprinting' | 'clustering' | 'done';
  current: number;
  total: number;
  message: string;
  cachedVideos?: number;
  extractedVideos?: number;
}

export interface TrimBackgroundStatus {
  kind: 'scanning' | 'trimming';
  current: number;
  total: number;
  message: string;
}

export interface VideoSkipMarker {
  path: string;
  intro_sec: number;
  outro_sec: number;
  updated_at: number;
}

export interface TrimVideoItem {
  id: number;
  folderId: number | null;
  name: string;
  path: string;
  ext: string;
  size: number;
  duration: number;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  thumbnailPath: string | null;
  mtime: number;
  introOffsetSec: number;
  outroOffsetSec: number;
  similarity: number;
}

export interface TrimPatternGroup {
  id: string;
  kind: TrimSideMode;
  label: string;
  confidence: number;
  suggestedIntroSec: number;
  suggestedOutroSec: number;
  items: TrimVideoItem[];
}

export interface TrimScanResult {
  scannedVideos: number;
  groupedVideos: number;
  totalGroups: number;
  scannedAt: number;
  groups: TrimPatternGroup[];
  canceled?: boolean;
  cachedVideos?: number;
  extractedVideos?: number;
  completedVideos?: number;
}

export interface TrimBatchJobItem {
  videoId: number;
  path: string;
  introCutSec: number;
  outroCutSec: number;
}

export interface TrimBatchRequest {
  items: TrimBatchJobItem[];
  cutMode: TrimCutMode;
  trashOriginal: boolean;
}

export interface TrimBatchProgress {
  current: number;
  total: number;
  videoId: number;
  name: string;
  phase: 'probing' | 'trimming' | 'verifying' | 'replacing' | 'done' | 'error';
  modeUsed?: TrimCutMode;
}

export interface TrimBatchItemResult {
  videoId: number;
  name: string;
  originalPath: string;
  outputPath?: string;
  success: boolean;
  skipped?: boolean;
  error?: string;
  originalSize: number;
  outputSize?: number;
  originalDuration: number;
  outputDuration?: number;
  modeUsed?: TrimCutMode;
  elapsedMs: number;
  originalTrashed?: boolean;
}

export interface TrimBatchResult {
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
  canceled?: boolean;
  results: TrimBatchItemResult[];
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
