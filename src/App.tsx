import { startTransition, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { flushSync } from 'react-dom';
import './themes.css';
import { revealApplication, setBootStage } from './bootTransition';
import { SIDEBAR_MIN_WIDTH, CONTENT_MIN_WIDTH, clampSidebarWidth } from './layout';
import { Video, Folder, Theme, ImportProgress, OperationProgress, VideoFilter, MediaType, MediaNavMode, SortBy, SortDir, FolderSortBy, OrganizeCategory, RecentPlayback, MediaLibraryHealth, LibraryViewMode, MetadataGenerationProgress, ThumbnailProgress, TrimBackgroundStatus, BackgroundTaskKind, BackgroundTaskSummary } from './types';
import { api, IS_MOCK } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TaskCenter } from './components/TaskCenter';
import { Toolbar } from './components/Toolbar';
import { LibraryToolbar } from './components/LibraryToolbar';
import { ToolbarMenu } from './components/ToolbarMenu';
import { FolderTree } from './components/FolderTree';
import { OrganizePreviewTree } from './components/OrganizePreviewTree';
import { SettingsModal } from './components/SettingsModal';
import { VideoGrid } from './components/VideoGrid';
import { MusicPlayer } from './components/MusicPlayer';
import { AudioCaptionTaskPanel, AudioCaptionTaskStatus } from './components/AudioCaptionTaskPanel';
import { AudioCaptionView } from './components/AudioCaptionView';
import { audioCaptionTaskCounts, isAudioCaptionTaskActive } from './audioCaptionTasks';
import type { AudioCaptionTask } from './types';
import { TextReader } from './components/TextReader';
import { ComicReader } from './components/ComicReader';
import { ShortsFeed } from './components/ShortsFeed';
import { MarkedForDeletionManager } from './components/MarkedForDeletionManager';
import { LibraryHealth } from './components/LibraryHealth';
import { Overview } from './components/Overview';
import { FileAnalysis } from './components/FileAnalysis';
import { formatBytes } from './formatBytes';
import { VideoMergeView } from './components/VideoMergeView';
import { VideoCompressView, type CompressBackgroundStatus } from './components/VideoCompressView';
import { IntroOutroTrimView } from './components/IntroOutroTrimView';
import type { MergeTaskState } from './components/MergeTaskStatus';
import { isMergeVideo, mergeVolume, selectedMergeVolume, type MergeRequest } from './mergeGroups';
import { normalizeMergeName } from './mergeNaming';
import { mergePathKey } from './mergeOutput';
import { VideoMergeTaskPanel, type MergeTaskGroup } from './components/VideoMergeTaskPanel';
import { useAppFeedback } from './components/AppFeedback';
import { isAudioFile, isTextFile, isComicExt, isPlayableInBrowser, isVideoFile } from './media';
import { readThemePalette, type ThemePalette } from './themePalettes';
import { ThemeScene } from './components/ThemeScene';
import { ChristmasOverlay, ChristmasSidebarCard, type ChristmasLightMode } from './components/ChristmasInteractive';
import {
  ThemeInteractiveOverlay,
  ThemeInteractiveSidebarCard,
  getPoeticFxModeLabel,
  isPoeticInteractivePalette,
  type ThemeFxIntensity,
} from './components/ThemeInteractive';
import { Activity, ArrowDown, ArrowDownUp, ArrowUp, AudioLines, BookOpen, ChevronDown, Clock3, Eye, FileVideo, Film, FolderOpen, HardDrive, Heart, Home, Images, Info, LayoutGrid, ListChecks, Loader2, Minimize2, Music2, PanelLeftClose, Search, SkipForward, Trash2 } from 'lucide-react';
import './themePalettes.css';

// 卡片大小（列宽 px）范围，滑块与滚轮缩放共用
export const CARD_MIN = 120;
export const CARD_MAX = 420;

export type TransparencyAreas = {
  toolbar: boolean;
  sidebar: boolean;
  content: boolean;
  overview: boolean;
};

const DEFAULT_TRANSPARENCY_AREAS: TransparencyAreas = {
  toolbar: true,
  sidebar: true,
  content: true,
  overview: true,
};

function normalizeFsPath(value: string): string {
  return String(value || '').replace(/\//g, '\\').replace(/[\\]+$/, '');
}

function fsPathRoot(value: string): string {
  const normalized = String(value || '').replace(/\//g, '\\');
  const drive = normalized.match(/^([A-Za-z]:)(?:\\|$)/);
  if (drive) return `${drive[1]}\\`;
  return normalized.startsWith('\\') ? '\\' : '/';
}

function fsPathJoin(parent: string, child: string): string {
  const separator = parent.includes('\\') ? '\\' : '/';
  return `${parent.replace(/[\\/]+$/, '')}${separator}${child}`;
}

function organizeFolderName(outputPath: string | null): string {
  if (!outputPath) return 'MediaNest整理';
  const normalized = normalizeFsPath(outputPath);
  const segments = normalized.split('\\').filter(Boolean);
  const last = segments[segments.length - 1] ?? '';
  return /^[A-Za-z]:$/.test(last) ? 'MediaNest整理' : last || 'MediaNest整理';
}

function sameFsPath(first: string, second: string): boolean {
  return normalizeFsPath(first).toLowerCase() === normalizeFsPath(second).toLowerCase();
}

function expectedOrganizePath(
  video: Video,
  categories: OrganizeCategory[],
  outputPath: string | null,
): string | null {
  if (video.organize_category_id == null) return null;
  const category = categories.find((item) => item.id === video.organize_category_id);
  if (!category) return null;

  const sourcePath = normalizeFsPath(video.source_path || video.path);
  const sourceRoot = fsPathRoot(sourcePath);
  const fallbackFolderName = organizeFolderName(outputPath);
  const targetRoot = outputPath && fsPathRoot(outputPath).toLowerCase() === sourceRoot.toLowerCase()
    ? normalizeFsPath(outputPath)
    : sourceRoot === '/'
      ? '/MediaNest整理'
      : fsPathJoin(sourceRoot, fallbackFolderName);
  return fsPathJoin(fsPathJoin(targetRoot, category.name), video.name);
}

function isOrganizedVideo(
  video: Video,
  categories: OrganizeCategory[],
  outputPath: string | null,
): boolean {
  const targetPath = expectedOrganizePath(video, categories, outputPath);
  // 整理移动会保留 source_path；只要当前路径已经不同于原始路径，
  // 就说明文件已经离开待整理状态。这个判断也覆盖跨盘回退等情况。
  if (video.source_path && !sameFsPath(video.path, video.source_path)) {
    return true;
  }
  if (targetPath && sameFsPath(video.path, targetPath)) {
    return true;
  }
  if (video.organize_category_id == null) return false;
  const category = categories.find((item) => item.id === video.organize_category_id);
  if (!category) return false;
  const sourcePath = normalizeFsPath(video.source_path || video.path);
  const sourceRoot = fsPathRoot(sourcePath);
  const fallbackFolderName = organizeFolderName(outputPath);
  const targetRoot = outputPath && fsPathRoot(outputPath).toLowerCase() === sourceRoot.toLowerCase()
    ? normalizeFsPath(outputPath)
    : sourceRoot === '/'
      ? '/MediaNest整理'
      : fsPathJoin(sourceRoot, fallbackFolderName);
  const categoryRoot = fsPathJoin(targetRoot, category.name).toLowerCase();
  const currentPath = normalizeFsPath(video.path).toLowerCase();
  return currentPath === categoryRoot || currentPath.startsWith(`${categoryRoot}\\`);
}

function needsOrganizingVideo(
  video: Video,
  categories: OrganizeCategory[],
  outputPath: string | null,
): boolean {
  if (video.organize_category_id == null) return false;
  const targetPath = expectedOrganizePath(video, categories, outputPath);
  return targetPath != null && !sameFsPath(video.path, targetPath);
}

function App() {
  const { confirm: confirmDialog, choose, notify } = useAppFeedback();
  const ask = useCallback((title: string, message: string, tone: 'info' | 'warning' | 'danger' = 'warning', confirmLabel?: string) => (
    confirmDialog({ title, message, tone, confirmLabel: confirmLabel ?? (tone === 'danger' ? '永久删除' : '继续') })
  ), [confirmDialog]);

  // 数据
  const [videos, setVideos] = useState<Video[]>([]);
  // 当前目录/筛选范围内是否有被标记删除的视频。常规列表隐藏这些卡片，
  // 但目录状态仍需提示用户回收站中还有文件，避免误以为目录为空。
  const [markedVideosInView, setMarkedVideosInView] = useState(0);
  const [regeneratingThumbnailIds, setRegeneratingThumbnailIds] = useState<Set<number>>(new Set());
  const [folders, setFolders] = useState<Folder[]>([]);
  const [hiddenFolders, setHiddenFolders] = useState<Folder[]>([]);
  const [videoCount, setVideoCount] = useState(0);

  // 过滤状态
  const [selectedFolderIds, setSelectedFolderIds] = useState<number[]>([]);
  // 媒体类型分类（支持在设置中心切换：sidebar=左侧目录树上方联动 / toolbar=右侧工具栏独立筛选）
  const [mediaType, setMediaType] = useState<MediaType>('video');
  const [mediaNavMode, setMediaNavMode] = useState<MediaNavMode>('sidebar');
  const [audioCaptionFilter, setAudioCaptionFilter] = useState<'all' | 'with' | 'without'>('all');
  const [search, setSearch] = useState('');
  const [showFavorited, setShowFavorited] = useState(false);
  const [showFavoritedInList, setShowFavoritedInList] = useState(true);
  const [categoryTooltipEnabled, setCategoryTooltipEnabled] = useState(true);
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(true);
  const [favoritedCount, setFavoritedCount] = useState(0);
  const [markedForDeletionCount, setMarkedForDeletionCount] = useState(0);
  // 固定布局模式下，标记删除只隐藏卡片，不从布局数据中移除。
  const [fixedLayoutMode, setFixedLayoutMode] = useState(false);
  const [locallyHiddenVideoIds, setLocallyHiddenVideoIds] = useState<Set<number>>(new Set());
  // 排序
  const [sortBy, setSortBy] = useState<SortBy>('added');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const [folderSortBy, setFolderSortBy] = useState<FolderSortBy>('name');
  const [folderSortDir, setFolderSortDir] = useState<SortDir>('asc');

  // UI 状态
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.dataset.theme === 'day' ? 'day' : 'night');
  const [themePalette, setThemePalette] = useState<ThemePalette>(() => readThemePalette(document.documentElement.dataset.palette));
  const [xmasLightMode, setXmasLightMode] = useState<ChristmasLightMode>('twinkle');
  const [xmasSleighRunId, setXmasSleighRunId] = useState(0);
  const [xmasBurst, setXmasBurst] = useState<{ id: number; x?: number; y?: number } | null>(null);
  const xmasBurstIdRef = useRef(0);
  useEffect(() => {
    if (themePalette === 'christmas') {
      document.documentElement.dataset.xmasMode = xmasLightMode;
    } else {
      delete document.documentElement.dataset.xmasMode;
    }
  }, [themePalette, xmasLightMode]);
  const triggerXmasBurst = useCallback((x?: number, y?: number, wish?: string) => {
    xmasBurstIdRef.current += 1;
    setXmasBurst({ id: xmasBurstIdRef.current, x, y });
    if (wish) notify(wish, 'success');
  }, [notify]);
  const cycleXmasLightMode = useCallback(() => {
    const next: ChristmasLightMode = xmasLightMode === 'twinkle' ? 'hearth' : xmasLightMode === 'hearth' ? 'blizzard' : 'twinkle';
    setXmasLightMode(next);
    const label = next === 'twinkle' ? '缤纷彩灯' : next === 'hearth' ? '壁炉暖金' : '圣诞飞雪';
    notify(`圣诞氛围已切换为「${label}」`, 'info');
  }, [xmasLightMode, notify]);

  // 其余 7 套诗意主题的统一互动状态（彩蛋飞行物 / 粒子爆发 / 氛围档位）
  const [poeticFxMode, setPoeticFxMode] = useState<ThemeFxIntensity>('normal');
  const [poeticSummonRunId, setPoeticSummonRunId] = useState(0);
  const [poeticBurst, setPoeticBurst] = useState<{ id: number; x?: number; y?: number } | null>(null);
  const poeticBurstIdRef = useRef(0);
  useEffect(() => {
    setPoeticBurst(null);
    setPoeticSummonRunId(0);
  }, [themePalette]);
  useEffect(() => {
    if (isPoeticInteractivePalette(themePalette)) {
      document.documentElement.dataset.themeFx = poeticFxMode;
    } else {
      delete document.documentElement.dataset.themeFx;
    }
  }, [themePalette, poeticFxMode]);
  const triggerPoeticBurst = useCallback((x?: number, y?: number, wish?: string) => {
    poeticBurstIdRef.current += 1;
    setPoeticBurst({ id: poeticBurstIdRef.current, x, y });
    if (wish) notify(wish, 'success');
  }, [notify]);
  const cyclePoeticFxMode = useCallback(() => {
    if (!isPoeticInteractivePalette(themePalette)) return;
    const next: ThemeFxIntensity = poeticFxMode === 'normal' ? 'vivid' : poeticFxMode === 'vivid' ? 'calm' : 'normal';
    setPoeticFxMode(next);
    notify(getPoeticFxModeLabel(themePalette, next), 'info');
  }, [themePalette, poeticFxMode, notify]);
  const runThemeTransition = useCallback((apply: () => void) => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const viewTransition = (document as Document & {
      startViewTransition?: (callback: () => void) => unknown;
    }).startViewTransition;
    if (viewTransition && !reducedMotion) {
      viewTransition.call(document, () => {
        flushSync(apply);
      });
      return;
    }
    if (reducedMotion) {
      apply();
      return;
    }
    document.documentElement.classList.add('theme-transitioning');
    apply();
    window.setTimeout(() => document.documentElement.classList.remove('theme-transitioning'), 320);
  }, []);
  const changeTheme = useCallback((nextTheme: Theme) => {
    if (nextTheme === theme) return;
    runThemeTransition(() => {
      document.documentElement.setAttribute('data-theme', nextTheme);
      setTheme(nextTheme);
    });
  }, [theme, runThemeTransition]);
  const changeThemePalette = useCallback((nextPalette: ThemePalette) => {
    if (nextPalette === themePalette) return;
    runThemeTransition(() => {
      document.documentElement.dataset.palette = nextPalette;
      setThemePalette(nextPalette);
    });
    if (nextPalette === 'christmas') {
      window.setTimeout(() => {
        triggerXmasBurst(window.innerWidth * 0.5, window.innerHeight * 0.38, '🎄 圣诞夜语已点亮！点左侧迷你圣诞树可摇树放礼花、切灯效、召唤雪橇');
      }, 220);
    }
  }, [themePalette, runThemeTransition, triggerXmasBurst]);
  // 桌面端媒体库默认保留导航侧栏，用户仍可用顶栏按钮收起。
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_MIN_WIDTH);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const sidebarResizeRef = useRef<{ startX: number; startWidth: number; currentWidth: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(false);
  const pendingThumbnailRefreshRef = useRef(false);
  const [importing, setImporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [thumbProgress, setThumbProgress] = useState<ThumbnailProgress | null>(null);
  const [healthThumbProgress, setHealthThumbProgress] = useState<ThumbnailProgress | null>(null);
  const thumbnailSummaryBatchRef = useRef(0);
  const [operationProgress, setOperationProgress] = useState<OperationProgress | null>(null);
  // 卡片大小（即瀑布流列宽，px）。越大卡片越大、每行越少。
  const [cardSize, setCardSize] = useState(220);
  const [wallpaperPath, setWallpaperPath] = useState<string | null>(null);
  const [wallpaperUrl, setWallpaperUrl] = useState<string | null>(null);
  const [arinaPortraitPath, setArinaPortraitPath] = useState<string | null>(null);
  const [arinaPortraitUrl, setArinaPortraitUrl] = useState<string | null>(null);
  const [wallpaperOpacity, setWallpaperOpacity] = useState(32);
  const [settingsBackdropBlur, setSettingsBackdropBlur] = useState(14);
  const [transparencyAreas, setTransparencyAreas] = useState<TransparencyAreas>(DEFAULT_TRANSPARENCY_AREAS);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [bootContentReady, setBootContentReady] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isViewportFullscreen, setIsViewportFullscreen] = useState(false);

  // 可移动磁盘检测
  const [unmountedDrives, setUnmountedDrives] = useState<string[]>([]);
  // 正在播放的音频（非空时保持 MusicPlayer 挂载，支持后台播放与迷你条）
  const [playingAudio, setPlayingAudio] = useState<Video | null>(null);
  const [audioMinimized, setAudioMinimized] = useState(false);
  const [audioPlaylistSnapshot, setAudioPlaylistSnapshot] = useState<Video[]>([]);
  // 正在阅读的小说（非空时渲染阅读器）
  const [readingText, setReadingText] = useState<Video | null>(null);
  // 正在阅读的漫画（非空时渲染漫画阅读器）
  const [readingComic, setReadingComic] = useState<Video | null>(null);
  // 刷视频模式：非空数组时渲染 ShortsFeed
  const [feedVideos, setFeedVideos] = useState<Video[] | null>(null);
  const [organizeCategories, setOrganizeCategories] = useState<OrganizeCategory[]>([]);
  const [organizePreviewVideos, setOrganizePreviewVideos] = useState<Video[]>([]);
  const [organizePreviewLoading, setOrganizePreviewLoading] = useState(false);
  const [organizePreviewCategoryId, setOrganizePreviewCategoryId] = useState<number | null>(null);
  const [organizeOutputPath, setOrganizeOutputPath] = useState<string | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const [batchSelectionMode, setBatchSelectionMode] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<number>>(new Set());
  const batchSelectionAnchorIdRef = useRef<number | null>(null);
  const [stampMode, setStampMode] = useState(false);
  const [stampCategoryId, setStampCategoryId] = useState<number | null>(null);
  const [mergeSelectionMode, setMergeSelectionMode] = useState(false);
  const [mergeDraftScope, setMergeDraftScope] = useState<string | null>(null);
  const [compressWorkbench, setCompressWorkbench] = useState<{ videos: Video[]; selectedIds?: number[] } | null>(null);
  const [compressWorkbenchOpen, setCompressWorkbenchOpen] = useState(false);
  const [compressBackgroundStatus, setCompressBackgroundStatus] = useState<CompressBackgroundStatus | null>(null);
  const compressRunningRef = useRef(false);
  compressRunningRef.current = Boolean(compressBackgroundStatus?.running);
  const hideCompressWorkbench = useCallback(() => {
    setCompressWorkbenchOpen(false);
    if (!compressRunningRef.current) {
      setCompressWorkbench(null);
    }
  }, []);



  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeProgress, setMergeProgress] = useState<number | null>(null);
  const [mergeTaskState, setMergeTaskState] = useState<MergeTaskState>('idle');
  const [mergeTaskStatusDismissed, setMergeTaskStatusDismissed] = useState(false);
  const [mergeTaskOpen, setMergeTaskOpen] = useState(false);
  const [audioCaptionTask, setAudioCaptionTask] = useState<AudioCaptionTask | null>(null);
  const [captionTaskOpen, setCaptionTaskOpen] = useState(false);
  const captionRefreshKeyRef = useRef('');
  const [mergeTaskGroups, setMergeTaskGroups] = useState<MergeTaskGroup[]>([]);
  const mergeTasksRef = useRef<MergeTaskGroup[]>([]);
  const nextMergeTaskId = useRef(0);
  const updateMergeTasks = useCallback((update: (groups: MergeTaskGroup[]) => MergeTaskGroup[]) => {
    mergeTasksRef.current = update(mergeTasksRef.current);
    setMergeTaskGroups(mergeTasksRef.current);
  }, []);
  const mergeActiveGroupRef = useRef<number | null>(null);
  const mergeRunRef = useRef(false);
  const mergeCancelRef = useRef(false);
  const [mergeCancelling, setMergeCancelling] = useState(false);
  const mergeCleanupRef = useRef(false);
  const [mergeCleanupId, setMergeCleanupId] = useState<number | null>(null);
  const closeMergeTask = useCallback(() => setMergeTaskOpen(false), []);
  const [activePage, setActivePage] = useState<'overview' | 'library' | 'health' | 'trash' | 'analysis' | 'trim' | 'captions'>('overview');
  const [trimVisited, setTrimVisited] = useState(false);
  const [trimBackgroundStatus, setTrimBackgroundStatus] = useState<TrimBackgroundStatus | null>(null);
  const [captionsVisited, setCaptionsVisited] = useState(false);
  const [captionsInitialFolderId, setCaptionsInitialFolderId] = useState<number | null>(null);
  useEffect(() => {
    if (activePage === 'trim') setTrimVisited(true);
    if (activePage === 'captions') setCaptionsVisited(true);
  }, [activePage]);
  const openAudioCaptionWorkbench = useCallback((folderId?: number | null) => {
    hideCompressWorkbench();
    setMergeSelectionMode(false);
    setSidebarFolderTab('source');
    if (folderId !== undefined) setCaptionsInitialFolderId(folderId);
    setActivePage('captions');
  }, [hideCompressWorkbench]);
  const [overviewRecentPlayback, setOverviewRecentPlayback] = useState<RecentPlayback[]>([]);
  const [overviewRecentAdded, setOverviewRecentAdded] = useState<Video[]>([]);
  const [overviewFavorites, setOverviewFavorites] = useState<Video[]>([]);
  const [overviewVideoCount, setOverviewVideoCount] = useState(0);
  const [overviewFolderCount, setOverviewFolderCount] = useState(0);
  const [overviewFavoriteCount, setOverviewFavoriteCount] = useState(0);
  const [overviewFolders, setOverviewFolders] = useState<Folder[]>([]);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [sidebarFolderTab, setSidebarFolderTab] = useState<'source' | 'preview'>('source');
  const [folderSortMenuOpen, setFolderSortMenuOpen] = useState(false);
  const folderSortRef = useRef<HTMLDivElement>(null);

  const [libraryHealth, setLibraryHealth] = useState<MediaLibraryHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [generatingHealthThumbnails, setGeneratingHealthThumbnails] = useState(false);
  const [changingHealthThumbnailSpeed, setChangingHealthThumbnailSpeed] = useState(false);
  const thumbnailSpeedChangingRef = useRef(false);
  const [generatingHealthMetadata, setGeneratingHealthMetadata] = useState(false);
  const [metadataProgress, setMetadataProgress] = useState<MetadataGenerationProgress | null>(null);
  const metadataGenerationRef = useRef(false);
  const overviewRequestId = useRef(0);
  const videosRequestId = useRef(0);
  const loadedVideosFilterKeyRef = useRef<string | null>(null);
  const [contentTransitionKey, setContentTransitionKey] = useState(0);
  const initializationStarted = useRef(false);

  // 定期检测磁盘挂载状态（启动时 + 每30秒一次）
  const checkDrives = useCallback(async () => {
    const result = await api.checkRemovableDrives();
    const unmounted = result.drives.filter(d => !result.mounted.includes(d));
    setUnmountedDrives((previous) => (
      previous.length === unmounted.length && previous.every((drive, index) => drive === unmounted[index])
        ? previous
        : unmounted
    ));
  }, []);

  const isUnmountedPath = useCallback((filePath: string | null | undefined) => {
    if (!filePath) return false;
    const drive = filePath.match(/^([A-Za-z]):[\\/]/)?.[1]?.toUpperCase();
    return Boolean(drive && unmountedDrives.includes(`${drive}:\\`));
  }, [unmountedDrives]);

  useEffect(() => {
    checkDrives();
    const timer = setInterval(checkDrives, 30_000);
    return () => clearInterval(timer);
  }, [checkDrives]);

  useEffect(() => {
    api.isWindowMaximized().then(setIsMaximized);
    api.getFullscreen().then(setIsFullscreen);
    const updateViewportMode = () => {
      const fullscreenViewport = window.innerHeight >= window.screen.height - 4;
      setIsViewportFullscreen(fullscreenViewport);
    };
    updateViewportMode();
    window.addEventListener('resize', updateViewportMode);
    const offMaximized = api.onWindowMaximized(() => setIsMaximized(true));
    const offUnmaximized = api.onWindowUnmaximized(() => setIsMaximized(false));
    const offFullscreenChanged = api.onFullscreenChanged(setIsFullscreen);
    return () => {
      offMaximized?.();
      offUnmaximized?.();
      offFullscreenChanged?.();
      window.removeEventListener('resize', updateViewportMode);
    };
  }, []);

  // 深度规格由主进程逐文件低优先级探测；按 180ms 窗口合批提交，避免高频逐条触发全量列表重排。
  useEffect(() => {
    const pendingMetadata = new Map<number, Partial<Video> & { id: number }>();
    let flushTimer: number | null = null;
    const flushMetadata = () => {
      flushTimer = null;
      if (pendingMetadata.size === 0) return;
      const batch = new Map(pendingMetadata);
      pendingMetadata.clear();
      startTransition(() => {
        setVideos((prev) => {
          let changed = false;
          const next = prev.map((video) => {
            const patch = batch.get(video.id);
            if (!patch) return video;
            changed = true;
            return { ...video, ...patch };
          });
          return changed ? next : prev;
        });
      });
    };
    const offMetadata = api.onMediaMetadataReady((data) => {
      // 概览页不展示这些深度字段；后台探测期间跳过父级状态更新，避免整页重绘。
      if (activePage === 'overview') return;
      pendingMetadata.set(data.id, data);
      if (flushTimer == null) {
        flushTimer = window.setTimeout(flushMetadata, 180);
      }
    });
    return () => {
      offMetadata?.();
      if (flushTimer != null) window.clearTimeout(flushTimer);
      pendingMetadata.clear();
    };
  }, [activePage]);

  // 刷新标签、目录、视频总数（侧栏联动模式按媒体类型过滤目录树；顶栏筛选模式始终展示全部目录）
  const refreshAll = useCallback(async (overrideMediaType?: MediaType, overrideNavMode?: MediaNavMode) => {
    const activeMediaType = overrideMediaType ?? mediaType;
    const activeNavMode = overrideNavMode ?? mediaNavMode;
    const folderTreeMediaType: MediaType = activeNavMode === 'toolbar' ? 'all' : activeMediaType;
    const [f, hidden, count, favCount, markedCount] = await Promise.all([
      api.getFolderTree(folderTreeMediaType),
      api.getHiddenFolders(),
      api.getVideoCount(activeMediaType),
      api.getFavoritedCount(activeMediaType),
      api.getMarkedForDeletionCount(),
    ]);
    setFolders(f);
    setHiddenFolders(hidden);
    setVideoCount(count);
    setFavoritedCount(favCount);
    setMarkedForDeletionCount(markedCount);
  }, [mediaType, mediaNavMode]);
  const folderTreeScopeRef = useRef<string>(`${mediaNavMode}:${mediaType}`);

  // 根据过滤条件加载视频列表
  const loadVideos = useCallback(async () => {
    const requestId = ++videosRequestId.current;
    const filter: VideoFilter = {
      folderIds: selectedFolderIds.length > 0 ? selectedFolderIds : undefined,
      search: search || undefined,
      favorited: showFavorited || undefined,
      hideFavorited: !showFavorited && !showFavoritedInList ? true : undefined,
      markedForDeletion: false, // 默认不显示已标记删除的文件
      mediaType,
      sortBy,
      sortDir,
    };
    try {
      const [list, markedList] = await Promise.all([
        api.getVideos(filter),
        // 这里只需要判断当前范围是否有已标记删除的文件，避免把整批记录和缩略图读入渲染进程。
        api.getVideos({ ...filter, markedForDeletion: true, limit: 1 }),
      ]);
      if (requestId !== videosRequestId.current) return;
      const videosFilterKey = JSON.stringify({
        folders: selectedFolderIds,
        search,
        showFavorited,
        showFavoritedInList,
        mediaType,
        sortBy,
        sortDir,
      });
      const shouldAnimateContentSwap = loadedVideosFilterKeyRef.current !== null
        && loadedVideosFilterKeyRef.current !== videosFilterKey;
      loadedVideosFilterKeyRef.current = videosFilterKey;
      // 目录选中态属于高优先级交互；大列表数据放进 transition，避免查询返回时卡住侧栏点击反馈。
      startTransition(() => {
        // Keep the animation key and the new list in the same transition.
        // Updating the key first briefly remounts the old list, which causes
        // a second animation and visible jumps during directory switching.
        if (shouldAnimateContentSwap) {
          setContentTransitionKey((value) => value + 1);
        }
        setVideos(list);
        setMarkedVideosInView(markedList.length > 0 ? 1 : 0);
        setLocallyHiddenVideoIds(new Set());
      });
    } catch (error) {
      // 点击媒体库时旧请求可能正在返回，异常只提示当前请求，避免未处理 Promise 让渲染层进入黑屏。
      if (requestId === videosRequestId.current) {
        console.error('[library] failed to load videos:', error);
        notify(`媒体库加载失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
      }
    }
  }, [notify, selectedFolderIds, search, showFavorited, showFavoritedInList, mediaType, sortBy, sortDir]);


  // 整理预览使用完整的视频记录，不受当前搜索、收藏和目录筛选影响。
  // 视频移动后 source_path 仍保留，因此预览和再次标记始终基于原始文件记录。
  const loadOrganizePreview = useCallback(async () => {
    setOrganizePreviewLoading(true);
    try {
      const list = await api.getVideos({
        mediaType: 'video',
        sortBy: 'name',
        sortDir: 'asc',
      });
      // 整理预览展示所有已标记分类的视频，包括已经整理过的文件。
      // 这样用户可以改分类后再次整理，后端会把文件移动到新的分类目录。
      setOrganizePreviewVideos(list.filter((video) => video.organize_category_id != null));
    } finally {
      setOrganizePreviewLoading(false);
    }
  }, []);

  const loadLibraryHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      setLibraryHealth(await api.getLibraryHealth());
    } catch (error) {
      console.error('[health] failed to load:', error);
      setLibraryHealth(null);
      setHealthError(error instanceof Error ? error.message : String(error));
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const refreshVisibleData = useCallback(async () => {
    await refreshAll();
    await loadVideos();
    await loadOrganizePreview();
  }, [refreshAll, loadVideos, loadOrganizePreview]);

  const refreshOrganizeCategories = useCallback(async () => {
    setOrganizeCategories(await api.getOrganizeCategories());
  }, []);

  // 打开刷视频模式：按当前过滤取视频，再筛出浏览器可解码的格式
  const handleOpenFeed = useCallback(async () => {
    if (playingAudio) {
      setPlayingAudio(null);
      setAudioMinimized(false);
      await api.stopVideo();
    }
    const filter: VideoFilter = {
      folderIds: selectedFolderIds.length > 0 ? selectedFolderIds : undefined,
      search: search || undefined,
      favorited: showFavorited || undefined,
      hideFavorited: !showFavorited && !showFavoritedInList ? true : undefined,
      markedForDeletion: false,
      mediaType: 'video',
      sortBy,
      sortDir,
    };
    const list = await api.getVideos(filter);
    const playable = list.filter((v) => isPlayableInBrowser(v.path));
    setFeedVideos(playable);
  }, [playingAudio, selectedFolderIds, search, showFavorited, showFavoritedInList, sortBy, sortDir]);

  const loadAllVideos = useCallback(async () => {
    await refreshAll();
    const list = await api.getVideos({ mediaType, markedForDeletion: false });
    setVideos(list);
    setLocallyHiddenVideoIds(new Set());
    await loadOrganizePreview();
  }, [refreshAll, mediaType, loadOrganizePreview]);

  // 概览页只取少量高价值内容，避免首页每次打开都加载完整瀑布流。
  const loadOverview = useCallback(async () => {
    const requestId = ++overviewRequestId.current;
    setOverviewLoading(true);
    try {
      const [recentPlayback, recentAdded, favorites, totalVideos, videoFolders, totalFavorites] = await Promise.all([
        // Fetch a wider window before removing unavailable drives below;
        // otherwise a handful of offline files can hide valid recent items.
        api.getRecentPlayback(100),
        api.getVideos({ mediaType: 'video', sortBy: 'added', sortDir: 'desc', markedForDeletion: false, limit: 100 }),
        api.getVideos({ mediaType: 'video', favorited: true, sortBy: 'added', sortDir: 'desc', markedForDeletion: false, limit: 100 }),
        api.getVideoCount('video'),
        api.getFolderTree('video'),
        api.getFavoritedCount('video'),
      ]);
      if (requestId !== overviewRequestId.current) return;
      setOverviewRecentPlayback(recentPlayback.filter((item) => !isUnmountedPath(item.path)));
      setOverviewRecentAdded(recentAdded.filter((video) => !isUnmountedPath(video.path)));
      setOverviewFavorites(favorites.filter((video) => !isUnmountedPath(video.path)));
      setOverviewVideoCount(totalVideos);
      const availableFolders = videoFolders.filter((folder) => !isUnmountedPath(folder.path));
      setOverviewFolders(availableFolders);
      setOverviewFolderCount(availableFolders.length);
      setOverviewFavoriteCount(totalFavorites);
    } catch (error) {
      if (requestId !== overviewRequestId.current) return;
      console.error('[overview] failed to load:', error);
    } finally {
      if (requestId === overviewRequestId.current) setOverviewLoading(false);
    }
  }, [isUnmountedPath]);

  // 设置中心打开时不让后台缩略图事件反复重排整张媒体网格；关闭后只刷新一次。
  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
    if (!settingsOpen && pendingThumbnailRefreshRef.current) {
      pendingThumbnailRefreshRef.current = false;
      setThumbProgress(null);
      void loadVideos();
      void loadOverview();
    }
  }, [settingsOpen, loadVideos, loadOverview]);

  useEffect(() => {
    let active = true;
    let receivedEvent = false;
    const receive = (task: AudioCaptionTask | null) => {
      if (!active) return;
      setAudioCaptionTask(task);
      if (!task) { setCaptionTaskOpen(false); return; }
      const completed = audioCaptionTaskCounts(task).completed;
      const refreshKey = `${task.id}:${completed}`;
      if (completed > 0 && captionRefreshKeyRef.current !== refreshKey) {
        captionRefreshKeyRef.current = refreshKey;
        void loadVideos();
        void loadOverview();
      }
    };
    const off = api.onAudioCaptionTaskChanged(task => { receivedEvent = true; receive(task); });
    void api.getAudioCaptionTask().then(task => {
      if (!receivedEvent) receive(task);
    }).catch(error => console.error('[audio-captions] Failed to read background task:', error));
    return () => { active = false; off?.(); };
  }, [loadVideos, loadOverview]);

  const refreshWorkspace = useCallback(async () => {
    await refreshVisibleData();
    await loadOverview();
  }, [refreshVisibleData, loadOverview]);

  // 切换媒体分类：侧栏联动模式下清空目录选择；顶栏筛选模式下保留当前目录以便在目录内切换类型
  const changeMediaType = useCallback((type: MediaType) => {
    hideCompressWorkbench();
    setMergeSelectionMode(false);
    setActivePage('library');
    setSidebarFolderTab('source');
    setOrganizePreviewCategoryId(null);
    setMediaType(type);
    if (mediaNavMode === 'sidebar') {
      setSelectedFolderIds([]);
    }
    if (type !== 'audio') setAudioCaptionFilter('all');
    setSortBy((current) => (type === 'video' || current !== 'duration' ? current : 'added'));
  }, [mediaNavMode]);

  const changeMediaNavMode = useCallback((nextMode: MediaNavMode) => {
    if (nextMode === mediaNavMode) return;
    setMediaNavMode(nextMode);
    if (nextMode === 'sidebar') {
      setSelectedFolderIds([]);
    }
  }, [mediaNavMode]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    if (preferencesLoaded) {
      void api.setSetting('theme', theme);
    }
  }, [theme, preferencesLoaded]);

  useEffect(() => {
    document.documentElement.dataset.palette = themePalette;
    if (preferencesLoaded) void api.setSetting('themePalette', themePalette);
  }, [themePalette, preferencesLoaded]);

  useEffect(() => {
    const root = document.documentElement;
    if (arinaPortraitUrl) {
      root.style.setProperty('--arina-portrait-image', `url("${arinaPortraitUrl}")`);
      root.dataset.arinaCustomImage = 'true';
    } else {
      root.style.removeProperty('--arina-portrait-image');
      delete root.dataset.arinaCustomImage;
    }
  }, [arinaPortraitUrl]);

  // 持久化卡片大小
  useEffect(() => {
    api.setSetting('cardSize', String(cardSize));
  }, [cardSize]);

  // 持久化排序
  useEffect(() => {
    if (preferencesLoaded) api.setSetting('sortBy', sortBy);
  }, [sortBy, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('sortDir', sortDir);
  }, [sortDir, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('libraryViewMode', viewMode);
  }, [viewMode, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('folderSortBy', folderSortBy);
  }, [folderSortBy, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) api.setSetting('folderSortDir', folderSortDir);
  }, [folderSortDir, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) {
      api.setSetting('wallpaperOpacity', String(wallpaperOpacity));
    }
  }, [wallpaperOpacity, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) {
      api.setSetting('settingsBackdropBlur', String(settingsBackdropBlur));
    }
  }, [settingsBackdropBlur, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) {
      api.setSetting('transparencyAreas', JSON.stringify(transparencyAreas));
    }
  }, [transparencyAreas, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) {
      void api.setSetting('mediaNavMode', mediaNavMode);
    }
  }, [mediaNavMode, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) {
      api.setSetting('listFixedMode', fixedLayoutMode ? '1' : '0');
    }
  }, [fixedLayoutMode, preferencesLoaded]);

  // 初始化：读取设置 + 加载数据。回调会随筛选条件变化而重建，
  // 用一次性闸门避免初始化流程被重复触发。
  useEffect(() => {
    if (initializationStarted.current) return;
    initializationStarted.current = true;
    const splashStartedAt = performance.getEntriesByName('medianest-boot-start')[0]?.startTime ?? performance.now();
    let splashFinished = false;
    const finishSplash = (initializationFailed = false) => {
      if (splashFinished) return;
      splashFinished = true;
      setBootStage('ready', initializationFailed ? '部分内容暂未载入，正在进入主界面' : undefined);
      // Count from the first HTML paint, so loading the bundle does not add another forced wait.
      const minimumSplashDuration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1500;
      const remaining = Math.max(0, minimumSplashDuration - (performance.now() - splashStartedAt));
      window.setTimeout(() => {
        // 等待 React 提交首屏数据后再显示根节点，避免闪过“无数据”状态。
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            void revealApplication().then(() => {
              setPreferencesLoaded(true);
              setBootContentReady(true);
            });
          });
        });
      }, remaining);
    };
    (async () => {
      // 并行读取所有偏好设置，避免开屏期间 15+ 次串行 IPC 与连续 React 重渲染导致动画掉帧
      const [
        savedTheme,
        savedPalette,
        savedSize,
        savedSidebarWidth,
        savedCategoryTooltip,
        savedHoverPreview,
        savedSortBy,
        savedSortDir,
        savedViewMode,
        savedFolderSortBy,
        savedFolderSortDir,
        savedOpacity,
        savedSettingsBackdropBlur,
        savedTransparencyAreas,
        savedFixedLayoutMode,
        savedWallpaperPath,
        savedArinaPortraitPath,
        savedOrganizeOutputPath,
        savedMediaNavMode,
      ] = await Promise.all([
        api.getSetting('theme'),
        api.getSetting('themePalette'),
        api.getSetting('cardSize'),
        api.getSetting('sidebarWidth'),
        api.getSetting('categoryTooltipEnabled'),
        api.getSetting('hoverPreviewEnabled'),
        api.getSetting('sortBy'),
        api.getSetting('sortDir'),
        api.getSetting('libraryViewMode'),
        api.getSetting('folderSortBy'),
        api.getSetting('folderSortDir'),
        api.getSetting('wallpaperOpacity'),
        api.getSetting('settingsBackdropBlur'),
        api.getSetting('transparencyAreas'),
        api.getSetting('listFixedMode'),
        api.getSetting('wallpaperPath'),
        api.getSetting('arinaPortraitPath'),
        api.getSetting('organizeOutputPath'),
        api.getSetting('mediaNavMode'),
      ]);

      let savedWallpaperUrl: string | null = null;
      if (savedWallpaperPath) {
        savedWallpaperUrl = await api.getBackgroundImageUrl(savedWallpaperPath);
        if (!savedWallpaperUrl) {
          void api.setSetting('wallpaperPath', '');
        }
      }
      let savedArinaPortraitUrl: string | null = null;
      if (savedArinaPortraitPath) {
        savedArinaPortraitUrl = await api.getBackgroundImageUrl(savedArinaPortraitPath);
        if (!savedArinaPortraitUrl) {
          void api.setSetting('arinaPortraitPath', '');
        }
      }

      // 在同一个同步 tick 内批量提交全部状态（React 19 自动合并为单次渲染）
      if (savedTheme === 'day' || savedTheme === 'night') setTheme(savedTheme);
      setThemePalette(readThemePalette(savedPalette));
      if (savedSize) {
        const parsedSize = Number(savedSize);
        if (Number.isFinite(parsedSize)) {
          setCardSize(Math.min(CARD_MAX, Math.max(CARD_MIN, parsedSize)));
        }
      }
      if (savedSidebarWidth) {
        const parsedWidth = Number(savedSidebarWidth);
        if (Number.isFinite(parsedWidth)) {
          setSidebarWidth(clampSidebarWidth(parsedWidth));
        }
      }
      if (savedCategoryTooltip === '0' || savedCategoryTooltip === 'false') {
        setCategoryTooltipEnabled(false);
      }
      if (savedHoverPreview === '0' || savedHoverPreview === 'false') {
        setHoverPreviewEnabled(false);
      }
      if (savedSortBy) setSortBy(savedSortBy as SortBy);
      if (savedSortDir === 'asc' || savedSortDir === 'desc') setSortDir(savedSortDir);
      if (savedViewMode === 'grid' || savedViewMode === 'list') setViewMode(savedViewMode);
      if (savedFolderSortBy === 'name' || savedFolderSortBy === 'size' || savedFolderSortBy === 'imported') setFolderSortBy(savedFolderSortBy);
      if (savedFolderSortDir === 'asc' || savedFolderSortDir === 'desc') setFolderSortDir(savedFolderSortDir);
      if (savedOpacity) {
        const parsedOpacity = Number(savedOpacity);
        if (Number.isFinite(parsedOpacity)) {
          setWallpaperOpacity(Math.min(100, Math.max(0, parsedOpacity)));
        }
      }
      if (savedSettingsBackdropBlur) {
        const parsedBlur = Number(savedSettingsBackdropBlur);
        if (Number.isFinite(parsedBlur)) {
          setSettingsBackdropBlur(Math.min(30, Math.max(0, parsedBlur)));
        }
      }
      let nextTransparencyAreas: TransparencyAreas | null = null;
      if (savedTransparencyAreas) {
        try {
          const parsed = JSON.parse(savedTransparencyAreas) as Partial<TransparencyAreas>;
          nextTransparencyAreas = {
            toolbar: parsed.toolbar !== false,
            sidebar: parsed.sidebar !== false,
            content: parsed.content !== false,
            overview: parsed.overview !== false,
          };
        } catch { /* ignore invalid preference */ }
      }
      if (savedFixedLayoutMode === '1' || savedFixedLayoutMode === 'true') {
        setFixedLayoutMode(true);
      }
      if (savedWallpaperPath && savedWallpaperUrl) {
        setWallpaperPath(savedWallpaperPath);
        setWallpaperUrl(savedWallpaperUrl);
        // Opaque content surfaces completely hide a configured wallpaper.
        // Reveal it on restore while leaving toolbar/sidebar preferences intact.
        if (nextTransparencyAreas) {
          setTransparencyAreas({ ...nextTransparencyAreas, content: true });
        } else {
          setTransparencyAreas(previous => previous.content ? previous : { ...previous, content: true });
        }
      } else if (nextTransparencyAreas) {
        setTransparencyAreas(nextTransparencyAreas);
      }
      if (savedArinaPortraitPath && savedArinaPortraitUrl) {
        setArinaPortraitPath(savedArinaPortraitPath);
        setArinaPortraitUrl(savedArinaPortraitUrl);
      }
      if (savedOrganizeOutputPath) {
        setOrganizeOutputPath(savedOrganizeOutputPath);
      }
      const resolvedMediaNavMode: MediaNavMode = savedMediaNavMode === 'toolbar' ? 'toolbar' : 'sidebar';
      if (savedMediaNavMode === 'sidebar' || savedMediaNavMode === 'toolbar') {
        setMediaNavMode(savedMediaNavMode);
      }
      folderTreeScopeRef.current = `${resolvedMediaNavMode}:video`;
      // Start the first-screen requests while the splash is still covering the app.
      // The reveal waits for these requests, so the user never sees an empty shell.
      setPreferencesLoaded(true);
      setBootContentReady(true);
      setBootStage('library');
      await Promise.allSettled([
        refreshOrganizeCategories(),
        refreshAll('video', resolvedMediaNavMode),
        loadVideos(),
        loadOrganizePreview(),
        loadOverview(),
      ]);
      finishSplash();
    })().catch((error) => {
      console.error('[startup] initialization failed', error);
      finishSplash(true);
    });
  }, []);

  useEffect(() => {
    if (!sidebarResizing) return;
    const handlePointerMove = (event: PointerEvent) => {
      const resize = sidebarResizeRef.current;
      if (!resize) return;
      const nextWidth = clampSidebarWidth(resize.startWidth + event.clientX - resize.startX);
      resize.currentWidth = nextWidth;
      setSidebarWidth(nextWidth);
    };
    const handlePointerUp = () => {
      const resize = sidebarResizeRef.current;
      sidebarResizeRef.current = null;
      setSidebarResizing(false);
      if (resize) void api.setSetting('sidebarWidth', String(Math.round(resize.currentWidth)));
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [sidebarResizing]);

  useEffect(() => {
    if (preferencesLoaded && bootContentReady && activePage === 'overview') {
      void loadOverview();
    }
  }, [activePage, bootContentReady, loadOverview, preferencesLoaded, unmountedDrives]);

  useEffect(() => {
    if (preferencesLoaded) void api.setSetting('categoryTooltipEnabled', categoryTooltipEnabled ? '1' : '0');
  }, [categoryTooltipEnabled, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded) void api.setSetting('hoverPreviewEnabled', hoverPreviewEnabled ? '1' : '0');
  }, [hoverPreviewEnabled, preferencesLoaded]);

  useEffect(() => {
    if (preferencesLoaded && bootContentReady && activePage === 'health') {
      void loadLibraryHealth();
    }
  }, [activePage, bootContentReady, loadLibraryHealth, preferencesLoaded]);

  useEffect(() => {
    const nextScope = `${mediaNavMode}:${mediaType}`;
    if (!preferencesLoaded || !bootContentReady || folderTreeScopeRef.current === nextScope) return;
    folderTreeScopeRef.current = nextScope;
    void refreshAll();
  }, [bootContentReady, mediaNavMode, mediaType, preferencesLoaded, refreshAll]);

  // mpv 退出后刷新概览与媒体列表，让断点、播放器内收藏和标删状态立刻同步。
  useEffect(() => {
    const offStopped = api.onStopped(() => {
      void loadOverview();
      void loadVideos();
      void api.getFavoritedCount(mediaType).then(setFavoritedCount).catch(() => {});
      void api.getMarkedForDeletionCount().then(setMarkedForDeletionCount).catch(() => {});
    });
    return () => { offStopped?.(); };
  }, [loadOverview, loadVideos, mediaType]);

  // 导入进度监听
  useEffect(() => {
    const offProgress = api.onImportProgress((data) => {
      setImportProgress(data);
    });
    const offDone = api.onImportDone(() => {
      setImporting(false);
      setImportProgress(null);
    });
    return () => {
      offProgress?.();
      offDone?.();
    };
  }, []);

  useEffect(() => {
    const off = api.onMergeProgress((progress, info) => {
      const id = mergeActiveGroupRef.current;
      if (id == null || !Number.isFinite(progress)) return;
      const value = Math.max(0, Math.min(0.99, progress));
      updateMergeTasks((groups) => groups.map((group) => group.id === id && group.status === 'running'
        ? { ...group, progress: (info?.attempt ?? 0) > (group.info?.attempt ?? 0) ? value : Math.max(group.progress, value), info: info ?? group.info } : group));
    });
    return () => { off?.(); };
  }, [updateMergeTasks]);

  useEffect(() => {
    setMergeProgress(mergeTaskGroups.length ? mergeTaskGroups.reduce((sum, group) => sum
      + (group.status === 'error' || group.status === 'canceled' ? 1 : group.progress), 0) / mergeTaskGroups.length : 0);
  }, [mergeTaskGroups]);

  // 缩略图后台生成：按 180ms 窗口合批就地替换，避免高频逐张拷贝整表并重算瀑布流
  useEffect(() => {
    const pendingThumbs = new Map<number, {
      id: number;
      thumbnail_path?: string | null;
      duration?: number | null;
      width?: number | null;
      height?: number | null;
      aspect_ratio?: number | null;
    }>();
    let flushThumbTimer: number | null = null;
    const flushThumbs = () => {
      flushThumbTimer = null;
      if (pendingThumbs.size === 0) return;
      const batch = new Map(pendingThumbs);
      pendingThumbs.clear();
      const patchVideoList = (prev: Video[]): Video[] => {
        let changed = false;
        const next = prev.map((video) => {
          const data = batch.get(video.id);
          if (!data) return video;
          changed = true;
          return {
            ...video,
            thumbnail_path: data.thumbnail_path ?? video.thumbnail_path,
            duration: data.duration ?? video.duration,
            width: data.width ?? video.width,
            height: data.height ?? video.height,
            aspect_ratio: data.aspect_ratio ?? video.aspect_ratio,
          };
        });
        return changed ? next : prev;
      };
      startTransition(() => {
        setVideos(patchVideoList);
        setOverviewRecentAdded(patchVideoList);
        setOverviewFavorites(patchVideoList);
        setOverviewRecentPlayback((prev) => {
          let changed = false;
          const next = prev.map((item) => {
            if (item.id == null) return item;
            const data = batch.get(item.id);
            if (!data) return item;
            changed = true;
            return {
              ...item,
              thumbnail_path: data.thumbnail_path ?? item.thumbnail_path,
              width: data.width ?? item.width,
              height: data.height ?? item.height,
              aspect_ratio: data.aspect_ratio ?? item.aspect_ratio,
            };
          });
          return changed ? next : prev;
        });
      });
    };
    const offReady = api.onThumbnailReady((data) => {
      if (settingsOpenRef.current) {
        pendingThumbnailRefreshRef.current = true;
        return;
      }
      // 缩略图完成属于低优先级后台更新，合并短时间内的批量结果，不能抢占目录切换和筛选交互。
      pendingThumbs.set(data.id, data);
      if (flushThumbTimer == null) {
        flushThumbTimer = window.setTimeout(flushThumbs, 180);
      }
    });
    let receivedProgress = false;
    const offProgress = api.onThumbnailProgress((data) => {
      receivedProgress = true;
      setHealthThumbProgress(data);
      setGeneratingHealthThumbnails(data.active > 0 || data.pending > 0);
      if (data.finished && data.batchId !== thumbnailSummaryBatchRef.current) {
        thumbnailSummaryBatchRef.current = data.batchId;
        if (data.failed > 0) notify(`缩略图生成结束：成功 ${data.completed} 个，部分生成失败（${data.failed} 个）。请到健康中心查看失败日志。`, 'warning');
        void loadLibraryHealth();
        void loadOverview();
      }
      if (settingsOpenRef.current) return;
      // done === total 视为一轮结束，清掉进度条
      setThumbProgress(data.total > 0 && data.done < data.total ? data : null);
    });
    let disposed = false;
    void api.getThumbnailProgress().then(data => {
      if (disposed || receivedProgress) return;
      setHealthThumbProgress(data);
      setGeneratingHealthThumbnails(data.active > 0 || data.pending > 0);
      setThumbProgress(data.total > 0 && !data.finished ? data : null);
      if (data.finished) thumbnailSummaryBatchRef.current = data.batchId;
    }).catch(error => console.warn('[thumbnail] could not restore progress:', error));
    return () => {
      disposed = true;
      if (flushThumbTimer != null) window.clearTimeout(flushThumbTimer);
      pendingThumbs.clear();
      offReady?.();
      offProgress?.();
    };
  }, [loadLibraryHealth, loadOverview, notify]);

  // 统一后台任务中心状态
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTaskSummary[]>([]);

  // 删除和整理由主进程执行，显示逐项进度，避免长操作看起来像卡死。
  useEffect(() => {
    let clearTimer: number | undefined;
    const off = api.onOperationProgress((data) => {
      if (clearTimer !== undefined) window.clearTimeout(clearTimer);
      setOperationProgress(data);
      if (data.total > 0 && data.current >= data.total) {
        clearTimer = window.setTimeout(() => setOperationProgress(null), 350);
      }
    });
    return () => {
      off?.();
      if (clearTimer !== undefined) window.clearTimeout(clearTimer);
    };
  }, []);

  // 订阅统一后台任务中心与本地目录自动监听增量刷新
  useEffect(() => {
    let disposed = false;
    void api.getBackgroundTasks().then((list) => {
      if (!disposed) setBackgroundTasks(list);
    }).catch(() => {});
    const offTasks = api.onBackgroundTasksChanged((list) => {
      setBackgroundTasks(list);
    });
    const offWatch = api.onLibraryAutoSynced(() => {
      void refreshWorkspace();
    });
    return () => {
      disposed = true;
      offTasks?.();
      offWatch?.();
    };
  }, [refreshWorkspace]);

  const handleNavigateBackgroundTask = useCallback((kind: BackgroundTaskKind) => {
    if (kind === 'compress') {
      if (compressWorkbench) {
        setCompressWorkbenchOpen(true);
      } else {
        notify('压缩任务记录已关闭，请在媒体列表中重新选择视频进入压缩台。', 'info');
      }
      return;
    }
    if (kind === 'merge') {
      hideCompressWorkbench();
      setMergeTaskOpen(true);
      return;
    }
    if (kind === 'trim') {
      hideCompressWorkbench();
      setMergeSelectionMode(false);
      setSidebarFolderTab('source');
      setActivePage('trim');
      return;
    }
    if (kind === 'caption') {
      hideCompressWorkbench();
      openAudioCaptionWorkbench(null);
      return;
    }
    if (kind === 'thumbnail') {
      hideCompressWorkbench();
      setMergeSelectionMode(false);
      setActivePage('health');
      void loadLibraryHealth();
    }
  }, [compressWorkbench, hideCompressWorkbench, loadLibraryHealth, notify, openAudioCaptionWorkbench]);

  // 过滤条件变化时重新加载（跳过冷启动首次 bootContentReady 变 true，因为初始化流程已加载过一次）
  const initialVideosLoadedRef = useRef(false);
  useEffect(() => {
    if (!bootContentReady) return;
    if (!initialVideosLoadedRef.current) {
      initialVideosLoadedRef.current = true;
      return;
    }
    loadVideos();
  }, [bootContentReady, loadVideos]);

  // 导入视频文件或文件夹
  const handleImport = async () => {
    const importKind = await choose('导入媒体', [
      { value: 'files', label: '导入视频文件', description: '选择一个或多个视频、音频文件', icon: <FileVideo size={17} /> },
      { value: 'folders', label: '导入文件夹', description: '扫描文件夹及其子目录中的媒体', icon: <FolderOpen size={17} /> },
    ], '选择你要加入媒体库的内容。', 'import');
    if (!importKind) return;
    const selection = importKind === 'files'
      ? await api.selectVideoFiles()
      : await api.selectFolders();
    const { canceled, paths } = selection;
    if (canceled || paths.length === 0) return;
    setImporting(true);
    setImportProgress(null);
    try {
      if (importKind === 'files') {
        await api.importVideoFiles(paths);
      } else if (importKind === 'folders') {
        await api.importFolders(paths);
      }
      setSelectedFolderIds([]);
      setSearch('');
      await loadAllVideos();
      await loadOverview();
    } catch (error) {
      console.error('[import] failed', error);
      notify(`导入失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleSelectBackground = async () => {
    const result = await api.selectBackgroundImage();
    if (result.canceled || !result.path) return;
    const imageUrl = await api.getBackgroundImageUrl(result.path);
    if (!imageUrl) {
      notify('无法读取这张图片，请选择常见的 JPG、PNG、WebP 或 GIF 图片。', 'warning');
      return;
    }
    setWallpaperPath(result.path);
    setWallpaperUrl(imageUrl);
    setTransparencyAreas(previous => previous.content ? previous : { ...previous, content: true });
    await api.setSetting('wallpaperPath', result.path);
  };

  // 把一帧截图（path + 立即可显示的 dataURL）设为背景并持久化
  const applyWallpaper = useCallback(async (path: string, dataUrl: string) => {
    setWallpaperPath(path);
    setWallpaperUrl(dataUrl);
    setTransparencyAreas(previous => previous.content ? previous : { ...previous, content: true });
    await api.setSetting('wallpaperPath', path);
  }, []);

  // ShortsFeed 传来 dataURL 截帧 → 保存为文件并设为背景
  const handleCaptureWallpaper = useCallback(async (dataUrl: string) => {
    const result = await api.saveWallpaperFrame(dataUrl);
    if (result.success && result.path) {
      await applyWallpaper(result.path, dataUrl);
    }
  }, [applyWallpaper]);

  // mpv 全屏时按全局快捷键 B 截帧 → 主进程推送已存好的 path + dataURL
  useEffect(() => {
    const off = api.onWallpaperCaptured(({ path, dataUrl }) => {
      void applyWallpaper(path, dataUrl);
    });
    return () => { off?.(); };
  }, [applyWallpaper]);

  const handleClearBackground = async () => {
    setWallpaperPath(null);
    setWallpaperUrl(null);
    await api.setSetting('wallpaperPath', '');
  };

  const handleSelectArinaPortrait = async () => {
    const result = await api.selectBackgroundImage();
    if (result.canceled || !result.path) return;
    const imageUrl = await api.getBackgroundImageUrl(result.path);
    if (!imageUrl) {
      notify('无法读取这张图片，请选择常见的 JPG、PNG、WebP 或 GIF 图片。', 'warning');
      return;
    }
    setArinaPortraitPath(result.path);
    setArinaPortraitUrl(imageUrl);
    await api.setSetting('arinaPortraitPath', result.path);
  };

  const handleClearArinaPortrait = async () => {
    setArinaPortraitPath(null);
    setArinaPortraitUrl(null);
    await api.setSetting('arinaPortraitPath', '');
  };

  const handleSelectOrganizeOutputFolder = async () => {
    const result = await api.selectOrganizeOutputFolder();
    if (result.canceled || !result.path) return;
    setOrganizeOutputPath(result.path);
    await api.setSetting('organizeOutputPath', result.path);
  };

  const handleClearOrganizeOutputFolder = async () => {
    setOrganizeOutputPath(null);
    await api.setSetting('organizeOutputPath', '');
  };

  const handleRegenerateThumbnail = async (videoId: number) => {
    if (regeneratingThumbnailIds.has(videoId)) return;
    setRegeneratingThumbnailIds((prev) => new Set(prev).add(videoId));
    try {
      const result = await api.regenerateThumbnail(videoId);
      if (!result.success) {
        notify(`缩略图生成失败：${result.error ?? '未知错误'}`, 'danger');
      }
    } catch (error) {
      console.error('[thumbnail] regenerate failed', error);
      notify(`缩略图生成失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setRegeneratingThumbnailIds((prev) => {
        const next = new Set(prev);
        next.delete(videoId);
        return next;
      });
    }
  };

  // 切换标签选中
  const handleMinimize = () => {
    api.minimizeWindow();
  };

  const handleToggleMaximize = async () => {
    const result = await api.toggleMaximizeWindow();
    if (result.success) setIsMaximized(result.maximized);
  };

  const handleClose = async () => {
    const runningTasks: string[] = [];
    if (compressBackgroundStatus?.running) runningTasks.push('视频高画质压缩');
    if (liveMergeTasks.length > 0) runningTasks.push('视频合并');
    if (trimBackgroundStatus?.kind === 'trimming') runningTasks.push('片头片尾批量裁剪');
    if (audioCaptionTask && isAudioCaptionTaskActive(audioCaptionTask)) runningTasks.push('音频转文字识别');
    if (organizing) runningTasks.push('文件夹整理');

    if (runningTasks.length > 0) {
      const confirmed = await confirmDialog({
        title: '仍有后台任务正在进行',
        message: `当前正在运行：${runningTasks.join('、')}。\n现在关闭应用会中止未完成的任务，是否确定退出？`,
        tone: 'warning',
        confirmLabel: '强制退出',
        cancelLabel: '继续后台运行',
      });
      if (!confirmed) return;
      await api.closeWindow(true);
      return;
    }
    await api.closeWindow();
  };

  // 清空过滤
  const clearFilter = () => {
    setSelectedFolderIds([]);
    setSearch('');
    setShowFavorited(false);
    setShowFavoritedInList(true);
    setAudioCaptionFilter('all');
    setOrganizePreviewCategoryId(null);
  };

  const handleRefreshImportedFolders = async () => {
    if (refreshing || importing) return;
    setRefreshing(true);
    setImporting(true);
    setImportProgress(null);
    try {
      const result = await api.refreshImportedFolders();
      if (!result.success) {
        notify(`刷新失败：${result.error ?? '未知错误'}`, 'danger');
        return;
      }

      await refreshVisibleData();
      await loadOverview();
      const missingRoots = result.missingRoots ?? [];
      const details = [
        `发现新增 ${result.newFiles ?? 0} 个文件`,
        `清理 ${result.deletedFiles ?? 0} 个文件记录`,
        missingRoots.length > 0
          ? `未找到导入目录：${missingRoots.slice(0, 2).join('、')}${missingRoots.length > 2 ? ' 等' : ''}`
          : '',
      ].filter(Boolean).join('，');
      notify(`刷新完成：${details}。`, 'success');
    } catch (error) {
      console.error('[refresh] failed', error);
      notify(`刷新失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setRefreshing(false);
      setImporting(false);
      setImportProgress(null);
    }
  };

  // 随机打乱视频顺序
  const shuffleVideos = () => {
    setVideos((prev) => {
      const arr = [...prev];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    });
  };

  // 播放：文本走阅读器，音频走音乐播放页，视频走全屏 mpv
  const handlePlay = async (video: Video, playlist?: Video[]) => {
    if (isComicExt(video.ext)) {
      setReadingComic(video);
      return;
    }
    if (isTextFile(video.path)) {
      setReadingText(video);
      return;
    }
    if (isAudioFile(video.path)) {
      // 点击正在后台播放的同一首音频时直接展开，不重新加载
      if (playingAudio && playingAudio.path === video.path) {
        setAudioMinimized(false);
        return;
      }
      const nextPlaylist = (playlist ?? videos).filter((item) => (
        isAudioFile(item.path) && item.marked_for_deletion !== 1
      ));
      setAudioPlaylistSnapshot(nextPlaylist.length > 0 ? nextPlaylist : [video]);
      // 音乐播放页由 MusicPlayer 组件负责启动 mpv 与控制
      setPlayingAudio(video);
      setAudioMinimized(false);
      void loadOverview();
      return;
    }
    if (playingAudio) {
      setPlayingAudio(null);
      setAudioMinimized(false);
      await api.stopVideo();
      await new Promise((resolve) => window.setTimeout(resolve, 40));
    }
    const playlistVideos = playlist ?? videos.filter((item) => (
      !isAudioFile(item.path)
      && !isTextFile(item.path)
      && !isComicExt(item.ext)
      && item.marked_for_deletion !== 1
    ));
    const result = await api.playVideo(video.path, {
      alertOnError: false,
      playlistPaths: playlistVideos.map((item) => item.path),
    });
    if (!result.success && result.error) {
      notify(`播放失败：${result.error}`, 'danger');
      return;
    }
    // mpv 启动时就会记录“最近播放”，概览页可在返回后立即更新。
    void loadOverview();
  };

  // 清除所有数据（视频、目录、标签、缩略图）
  const handleClearPlaybackHistory = async () => {
    if (!await ask('清除全部播放记录？', '将清除最近播放、视频和音频断点，以及小说和漫画阅读进度。媒体文件、收藏和分类会保留。正在播放或阅读的内容，之后继续使用时会产生新记录。', 'warning', '清除播放记录')) return;
    try {
      const result = await api.clearPlaybackHistory();
      if (!result.success) throw new Error(result.error ?? '未知错误');
      // 作废清除前启动的概览请求，避免旧结果重新显示播放记录。
      overviewRequestId.current += 1;
      setOverviewRecentPlayback([]);
      notify(`已清除 ${result.deletedCount ?? 0} 条播放记录。`, 'success');
    } catch (error) { notify(`清除播放记录失败：${error instanceof Error ? error.message : String(error)}`, 'danger'); }
  };

  const handleClearCache = async () => {
    if (!await ask('清除所有数据？', '这将删除所有视频记录、目录、标签和缩略图文件。主题与界面设置不受影响，视频文件本身不会被删除。', 'danger', '清除数据')) return;
    await api.stopVideo();
    const result = await api.clearCache();
    if (result.success) {
      // 清空界面状态
      setVideos([]);
      setOrganizePreviewVideos([]);
      setFolders([]);
      setHiddenFolders([]);
      setVideoCount(0);
      setFavoritedCount(0);
      setMarkedForDeletionCount(0);
      setSelectedFolderIds([]);
      setSearch('');
      setOverviewRecentPlayback([]);
      setOverviewRecentAdded([]);
      setOverviewFavorites([]);
      setOverviewVideoCount(0);
      setOverviewFolderCount(0);
      setOverviewFavoriteCount(0);
      setOverviewFolders([]);
      setLibraryHealth(null);
      setHealthError(null);
      setSettingsOpen(false);
      notify('已清除所有数据，重新导入视频即可恢复。', 'success');
    } else {
      notify(`清除失败：${result.error}`, 'danger');
    }
  };

  const handleGenerateHealthThumbnails = async (boost = false) => {
    if (generatingHealthThumbnails) return;
    setGeneratingHealthThumbnails(true);
    try {
      const result = await api.generateThumbnails(boost);
      if (!result.success) {
        setGeneratingHealthThumbnails(false);
        notify('缩略图生成任务启动失败。', 'danger');
      } else {
        setHealthThumbProgress(result.progress);
        const running = result.progress.active > 0 || result.progress.pending > 0;
        setGeneratingHealthThumbnails(running);
        if (boost && running) notify('全速生成已启动，最多同时处理 8 个缩略图任务。', 'info');
      }
    } catch (error) {
      setGeneratingHealthThumbnails(false);
      notify(`缩略图生成失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      await loadLibraryHealth();
    }
  };

  const handleSetHealthThumbnailBoost = async (boost: boolean) => {
    if (thumbnailSpeedChangingRef.current) return;
    thumbnailSpeedChangingRef.current = true;
    setChangingHealthThumbnailSpeed(true);
    try {
      const result = await api.setThumbnailGenerationBoost(boost);
      if (!result.success) throw new Error('任务速度切换失败');
      setHealthThumbProgress(result.progress);
      const running = result.progress.active > 0 || result.progress.pending > 0;
      setGeneratingHealthThumbnails(running);
      if (running) notify(boost ? '已切换为全速生成，继续当前队列。' : '已恢复普通速度，正在处理的视频会继续完成。', 'info');
    } catch (error) {
      notify(`切换生成速度失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      thumbnailSpeedChangingRef.current = false;
      setChangingHealthThumbnailSpeed(false);
    }
  };

  useEffect(() => {
    const off = api.onMetadataGenerationProgress((progress) => {
      setMetadataProgress(progress);
      setGeneratingHealthMetadata(!progress.done);
      metadataGenerationRef.current = !progress.done;
      if (progress.done) {
        if (progress.error) notify(`编码信息获取失败：${progress.error}`, 'danger');
        else notify(progress.total === 0 ? '没有需要补充编码信息的视频。' : `编码信息获取完成：成功 ${progress.completed} 个，未获取 ${progress.failed} 个。`, progress.failed ? 'info' : 'success');
        void loadLibraryHealth();
      }
    });
    return () => { off?.(); };
  }, [loadLibraryHealth]);

  const handleGenerateHealthMetadata = async () => {
    if (metadataGenerationRef.current) return;
    metadataGenerationRef.current = true;
    setGeneratingHealthMetadata(true);
    setMetadataProgress(null);
    try {
      const result = await api.generateMetadataFullSpeed();
      if (result.total === 0) {
        metadataGenerationRef.current = false;
        setGeneratingHealthMetadata(false);
        setMetadataProgress({ total: 0, completed: 0, failed: 0, active: 0, done: true, paused: false });
      }
    } catch (error) {
      notify(`编码信息获取失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
      metadataGenerationRef.current = false;
      setGeneratingHealthMetadata(false);
    }
  };

  // Leave successful results visible briefly, then remove the completed task UI.
  // Depend on terminal values so duplicate queue events cannot restart the timer.
  useEffect(() => {
    if (!metadataProgress?.done || metadataProgress.failed > 0 || metadataProgress.error) return;
    const timer = window.setTimeout(() => setMetadataProgress(current =>
      current?.done && current.failed === 0 && !current.error ? null : current), 3000);
    return () => window.clearTimeout(timer);
  }, [metadataProgress?.done, metadataProgress?.failed, metadataProgress?.error, metadataProgress?.total]);

  useEffect(() => {
    if (!healthThumbProgress?.finished || healthThumbProgress.active > 0 || healthThumbProgress.pending > 0 || healthThumbProgress.failed > 0) return;
    const batchId = healthThumbProgress.batchId;
    const timer = window.setTimeout(() => setHealthThumbProgress(current =>
      current?.batchId === batchId && current.finished && current.active === 0 && current.pending === 0 && current.failed === 0 ? null : current), 3000);
    return () => window.clearTimeout(timer);
  }, [healthThumbProgress?.finished, healthThumbProgress?.batchId, healthThumbProgress?.active, healthThumbProgress?.pending, healthThumbProgress?.failed]);

  // 删除单个目录（含子目录）：删除文件记录、缩略图、标签关联，保留源文件
  const handleDeleteFolder = async (folder: Folder) => {
    if (!await ask(
      `删除目录「${folder.name}」？`,
      '这将删除该目录及其所有子目录下的文件导入记录、缩略图缓存和相关标签关联。磁盘上的文件本身不会被删除，重新导入即可恢复。',
    )) return;
    const result = await api.deleteFolder(folder.id);
    if (result.success) {
      setSelectedFolderIds((prev) => prev.filter((id) => id !== folder.id));
      await refreshVisibleData();
      await loadOverview();
      notify(`已删除目录「${folder.name}」：清理了 ${result.videoCount ?? 0} 条文件记录、${result.thumbCount ?? 0} 张缩略图。`, 'success');
    } else {
      notify(`删除失败：${result.error}`, 'danger');
    }
  };

  const handleOpenFolder = async (folder: Folder) => {
    const result = await api.openFolderDirectory(folder.path);
    if (result.success) return;
    if (!result.missing) {
      notify(`打开目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    const shouldDelete = await ask(
      `目录「${folder.name}」不存在，是否删除目录记录？`,
      '磁盘上的目录当前无法访问，可能已被移动、删除或所在磁盘未连接。删除后只会清理媒体库记录，不会删除其他文件。',
      'warning',
      '删除记录',
    );
    if (!shouldDelete) return;
    const deleted = await api.deleteFolder(folder.id);
    if (!deleted.success) {
      notify(`删除目录记录失败：${deleted.error ?? '未知错误'}`, 'danger');
      return;
    }
    setSelectedFolderIds((prev) => prev.filter((id) => id !== folder.id));
    await refreshVisibleData();
    await loadOverview();
    notify(`已删除目录「${folder.name}」的媒体库记录。`, 'success');
  };

  const handleToggleFolderLocked = async (folder: Folder) => {
    const locked = folder.locked !== 1;
    const result = await api.setFolderLocked(folder.id, locked);
    if (!result.success) {
      notify(`${locked ? '锁定' : '解锁'}目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshAll();
    notify(locked ? `目录「${folder.name}」已锁定。` : `目录「${folder.name}」已解锁。`, 'success');
  };

  // 隐藏目录及其子目录：只改变显示状态，不删除磁盘文件或库内记录。
  const handleHideFolder = async (folder: Folder) => {
    if (!await ask(
      `隐藏目录「${folder.name}」？`,
      '该目录及所有子目录中的文件将不再出现在目录树、文件列表和统计中。硬盘文件、导入记录、收藏、分类和缩略图都会保留，可在设置中恢复显示。',
    )) return;

    const result = await api.setFolderHidden(folder.id, true);
    if (!result.success) {
      notify(`隐藏目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }

    const hiddenPath = folder.path.replace(/[\\/]+$/, '').toLowerCase();
    setSelectedFolderIds((prev) => prev.filter((id) => {
      const selected = folders.find((item) => item.id === id);
      if (!selected) return false;
      const selectedPath = selected.path.replace(/[\\/]+$/, '').toLowerCase();
      return selectedPath !== hiddenPath
        && !selectedPath.startsWith(`${hiddenPath}\\`)
        && !selectedPath.startsWith(`${hiddenPath}/`);
    }));
    await refreshVisibleData();
    await loadOverview();
  };

  // 在设置中恢复一个显式隐藏目录。
  const handleRestoreHiddenFolder = async (folder: Folder) => {
    const result = await api.setFolderHidden(folder.id, false);
    if (!result.success) {
      notify(`恢复目录失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshVisibleData();
    await loadOverview();
  };

  // 永久删除所选目录的磁盘内容，并在物理删除成功后清理导入记录。
  const handleDeleteFoldersFromDisk = async (folderIds: number[]) => {
    const ids = Array.from(new Set(folderIds.filter((id) => Number.isInteger(id))));
    if (ids.length === 0) return;
    const selectedFolders = folders.filter((folder) => ids.includes(folder.id));
    const names = selectedFolders.map((folder) => `「${folder.name}」`).join('、');
    const scope = ids.length === 1
      ? `目录 ${names} 及其所有子目录`
      : `选中的 ${ids.length} 个目录及其所有子目录`;
    if (!await ask(
      `永久删除${scope}？`,
      '将永久删除所选目录本身及全部内容，包括视频、文档、图片、隐藏文件和子目录。只有确认磁盘目录已不存在，才清理媒体库记录。已删除的数据无法恢复，请确认重要文件已经备份。',
      'danger',
    )) return;

    const result = await api.deleteFoldersFromDisk(ids);
    setOperationProgress(null);
    const failedIds = new Set(result.failedFolderIds ?? []);
    setSelectedFolderIds((prev) => prev.filter((id) => failedIds.has(id)));
    await refreshVisibleData();
    await loadOverview();

    if (result.error) {
      notify(`永久删除失败：${result.error}`, 'danger');
      return;
    }
    if (result.errors && result.errors.length > 0) {
      notify(
        `已删除 ${result.deletedFolderCount ?? 0} 个目录，清理 ${result.videoCount ?? 0} 条文件记录。\n\n` +
        `${result.errors.join('\n')}`, 'warning'
      );
      return;
    }
    notify(
      `已永久删除 ${result.deletedFolderCount ?? 0} 个目录，` +
      `清理 ${result.videoCount ?? 0} 条文件记录、${result.thumbCount ?? 0} 张缩略图。`, 'success'
    );
  };

  const handleSetOrganizeCategory = async (videoId: number, categoryId: number | null): Promise<boolean> => {
    const currentVideo = videos.find((item) => item.id === videoId)
      ?? organizePreviewVideos.find((item) => item.id === videoId);
    if (categoryId != null && (!currentVideo || !isVideoFile(currentVideo.ext))) return false;
    const result = await api.setVideoOrganizeCategory(videoId, categoryId);
    if (!result.success) {
      notify(`设置整理分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    setVideos((prev) => prev.map((video) => (
      video.id === videoId ? { ...video, organize_category_id: categoryId } : video
    )));
    setOrganizePreviewVideos((prev) => {
      if (categoryId == null) {
        return prev.filter((video) => video.id !== videoId);
      }
      const updated = currentVideo
        ? { ...currentVideo, organize_category_id: categoryId }
        : null;
      if (!updated) return prev;
      const exists = prev.some((video) => video.id === videoId);
      return exists
        ? prev.map((video) => (video.id === videoId ? updated : video))
        : [...prev, updated];
    });
    setOrganizeCategories((prev) => prev.map((category) => {
      const video = currentVideo;
      if (!video) return category;
      if (video.organize_category_id === category.id && categoryId !== category.id) {
        return { ...category, count: Math.max(0, (category.count ?? 0) - 1) };
      }
      if (video.organize_category_id !== category.id && categoryId === category.id) {
        return { ...category, count: (category.count ?? 0) + 1 };
      }
      return category;
    }));
    if (categoryId == null) {
      await loadVideos();
    }
    await loadOrganizePreview();
    return true;
  };

  const handleBatchSetOrganizeCategory = async (videoIds: number[], categoryId: number | null): Promise<boolean> => {
    const videoIdsInView = new Set([...videos, ...organizePreviewVideos]
      .filter((video) => isVideoFile(video.ext)).map((video) => video.id));
    const ids = Array.from(new Set(videoIds.filter((id) => (
      Number.isInteger(id) && (categoryId == null || videoIdsInView.has(id))
    ))));
    if (ids.length === 0) return false;
    const result = await api.batchSetVideoOrganizeCategory(ids, categoryId);
    if (!result.success) {
      notify(`批量设置整理分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    setVideos((prev) => prev.map((video) => (
      ids.includes(video.id) ? { ...video, organize_category_id: categoryId } : video
    )));
    setOrganizePreviewVideos((prev) => {
      const sourceById = new Map(
        [...videos, ...organizePreviewVideos]
          .filter((video) => ids.includes(video.id))
          .map((video) => [video.id, video]),
      );
      if (categoryId == null) {
        return prev.filter((video) => !ids.includes(video.id));
      }
      const updatedById = new Map(
        ids
          .map((id) => sourceById.get(id))
          .filter((video): video is Video => Boolean(video))
          .map((video) => [video.id, { ...video, organize_category_id: categoryId }]),
      );
      const next = prev
        .filter((video) => !ids.includes(video.id))
        .concat(Array.from(updatedById.values()));
      return next;
    });
    await refreshOrganizeCategories();
    if (categoryId == null) {
      await loadVideos();
    }
    await loadOrganizePreview();
    return true;
  };

  const handleCreateOrganizeCategory = async (name: string): Promise<OrganizeCategory | boolean> => {
    const result = await api.createOrganizeCategory(name);
    if (!result.success) {
      notify(`新建分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    await refreshOrganizeCategories();
    return result.category ?? true;
  };

  const handleDeleteOrganizeCategory = async (categoryId: number) => {
    const result = await api.deleteOrganizeCategory(categoryId);
    if (!result.success) {
      notify(`删除分类失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    setVideos((prev) => prev.map((video) => (
      video.organize_category_id === categoryId
        ? { ...video, organize_category_id: null }
        : video
    )));
    setOrganizePreviewVideos((prev) => prev.filter((video) => video.organize_category_id !== categoryId));
    setOrganizePreviewCategoryId((prev) => (prev === categoryId ? null : prev));
    setStampCategoryId((prev) => (prev === categoryId ? null : prev));
    await refreshOrganizeCategories();
  };

  const handleBatchDeleteOrganizeCategories = async (categoryIds: number[]): Promise<boolean> => {
    const ids = Array.from(new Set(categoryIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (ids.length === 0) return false;
    const result = await api.batchDeleteOrganizeCategories(ids);
    if (!result.success) {
      notify(`批量删除分类失败：${result.error ?? '未知错误'}`, 'danger');
      return false;
    }
    const idSet = new Set(ids);
    setVideos((prev) => prev.map((video) => (
      video.organize_category_id != null && idSet.has(video.organize_category_id)
        ? { ...video, organize_category_id: null }
        : video
    )));
    setOrganizePreviewVideos((prev) => prev.filter((video) => (
      video.organize_category_id != null && !idSet.has(video.organize_category_id)
    )));
    setOrganizePreviewCategoryId((prev) => (prev != null && idSet.has(prev) ? null : prev));
    setStampCategoryId((prev) => (prev != null && idSet.has(prev) ? null : prev));
    await refreshOrganizeCategories();
    notify(`已删除 ${result.deletedCount ?? ids.length} 个分类标签。`, 'success');
    return true;
  };

  const handleToggleOrganizeCategory = async (categoryId: number, enabled: boolean) => {
    const result = await api.setOrganizeCategoryEnabled(categoryId, enabled);
    if (!result.success) {
      notify(`${enabled ? '启用' : '停用'}分类失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshOrganizeCategories();
  };

  const handleReorderOrganizeCategories = async (categoryIds: number[]) => {
    const result = await api.reorderOrganizeCategories(categoryIds);
    if (!result.success) {
      notify(`分类排序失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    await refreshOrganizeCategories();
  };

  const handleOrganizeFolder = async () => {
    const pendingCount = organizePreviewVideos.filter((video) => (
      needsOrganizingVideo(video, organizeCategories, organizeOutputPath)
    )).length;
    if (pendingCount === 0) {
      notify('当前没有需要整理的视频。', 'info');
      return;
    }
    if (!await ask(
      `整理 ${pendingCount} 个待处理视频？`,
      `程序会按分类创建子文件夹并移动这 ${pendingCount} 个视频；同名目标文件会直接覆盖，跨盘文件会按盘符分开整理，未分类视频不会移动。`,
      'warning',
    )) return;

    setOrganizing(true);
    try {
      let result = await api.organizeFolders([], organizeOutputPath ?? undefined);
      if (result.requiresConfirmation && result.existingDestinations?.length) {
        const destinationList = result.existingDestinations.join('\n');
        const shouldContinue = await ask(
          '发现整理目录已存在',
          `${destinationList}\n\n是否继续整理到该目录？`,
          'warning',
        );
        if (!shouldContinue) return;
        result = await api.organizeFolders([], organizeOutputPath ?? undefined, true);
      }
      setOperationProgress(null);
      if (!result.success) {
        notify(`整理失败：${result.error ?? '未知错误'}`, 'danger');
        return;
      }
      // 全库整理后，旧的目录筛选可能已经指向整理前的目录；
      // 清掉它，让新生成的整理目录和其中的文件可以正常显示。
      setSelectedFolderIds([]);
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      await refreshVisibleData();
      await loadOverview();
      await refreshOrganizeCategories();
      const detail = result.errors?.length
        ? `\n\n${result.errors.length} 个文件未能移动。`
        : '';
      const importDetail = result.importedFolders
        ? `\n已自动导入 ${result.importedFolders} 个整理目录，发现 ${result.importedFiles ?? 0} 个新文件。`
        : '';
      const missingDetail = result.missingFolders?.length
        ? `\n有 ${result.missingFolders.length} 个整理目录未找到。`
        : '';
      const crossDriveDetail = result.crossDriveFallbackCount
        ? `\n跨盘文件 ${result.crossDriveFallbackCount} 个已按原盘符整理，避免跨盘复制。`
        : '';
      const destinationDetail = result.destinations?.length
        ? `\n整理位置：\n${result.destinations
          .map((destination) => `• ${destination.path}（${destination.movedCount} 个）`)
          .join('\n')}`
        : '';
      const overwriteDetail = result.overwrittenCount
        ? `\n已覆盖同名文件 ${result.overwrittenCount} 个。`
        : '';
      const deletedSourceFoldersDetail = result.deletedSourceFolders
        ? `\n已删除 ${result.deletedSourceFolders} 个空源文件夹。`
        : '';
      notify(
        `整理完成：移动 ${result.movedCount ?? 0} 个，跳过 ${result.skippedCount ?? 0} 个。` +
        `${importDetail}${missingDetail}${crossDriveDetail}${destinationDetail}${overwriteDetail}${deletedSourceFoldersDetail}${detail}`,
        result.errors?.length ? 'warning' : 'success',
      );
    } finally {
      setOrganizing(false);
      setImportProgress(null);
    }
  };

  // 从磁盘删除目录及其子目录内所有未收藏的文件，收藏文件不会受影响。
  const handleDeleteUnfavoritedVideos = async (folder: Folder) => {
    if (!await ask(
      `删除目录「${folder.name}」及其子目录中的未收藏文件？`,
      '这会从磁盘永久删除未收藏文件，并清理对应的库记录和缩略图。已收藏文件不会被删除，此操作无法撤销。',
      'danger',
    )) return;

    const result = await api.deleteUnfavoritedVideosInFolder(folder.id);
    setOperationProgress(null);
    if (!result.success) {
      notify(`删除未收藏文件失败：${result.error ?? '未知错误'}`, 'danger');
      return;
    }
    if ((result.totalCount ?? 0) === 0) {
      notify(`目录「${folder.name}」及其子目录中没有可删除的未收藏文件。`, 'info');
      return;
    }
    const detail = result.errors && result.errors.length > 0
      ? `\n\n有 ${result.errors.length} 个文件删除失败，仍保留在列表中。`
      : '';
    notify(`已从磁盘删除 ${result.deletedCount ?? 0}/${result.totalCount ?? 0} 个未收藏文件。${detail}`, result.errors?.length ? 'warning' : 'success');
    await refreshVisibleData();
    await loadOverview();
  };

  // 切换文件收藏状态
  const handleToggleFavorite = async (videoId: number) => {
    const result = await api.toggleFavorite(videoId);
    if (result.success) {
      const favorited = result.favorited === true;
      const shouldRemoveFromList =
        (showFavorited && !favorited) ||
        (!showFavorited && !showFavoritedInList && favorited);

      // 当前筛选不再匹配时立即移除卡片，避免必须重新加载列表。
      setVideos((prev) => {
        if (shouldRemoveFromList) {
          return prev.filter((v) => v.id !== videoId);
        }
        return prev.map((v) => (
          v.id === videoId ? { ...v, favorited: favorited ? 1 : 0 } : v
        ));
      });
      // 更新收藏总数
      setFavoritedCount((prev) => (favorited ? prev + 1 : Math.max(0, prev - 1)));
      await loadOverview();
    }
  };

  // 批量取消收藏
  const handleBatchUnfavorite = async (videoIds: number[]): Promise<boolean> => {
    if (videoIds.length === 0) return false;
    if (!await ask('移出收藏夹？', `确认将 ${videoIds.length} 个文件移出收藏夹？`)) return false;
    const result = await api.batchUnfavorite(videoIds);
    if (result.success) {
      // 更新本地视频列表
      setVideos((prev) =>
        prev.map((v) => (videoIds.includes(v.id) ? { ...v, favorited: 0 } : v))
      );
      // 更新收藏总数
      setFavoritedCount((prev) => prev - videoIds.length);
      // 如果当前在收藏夹过滤视图，移除已取消收藏的视频
      if (showFavorited) {
        setVideos((prev) => prev.filter((v) => !videoIds.includes(v.id)));
      }
      await loadOverview();
      return true;
    } else {
      notify(`批量取消收藏失败：${result.error}`, 'danger');
      return false;
    }
  };

  // 标记文件删除
  const handleMarkForDeletion = async (videoId: number) => {
    const result = await api.toggleMarkedForDeletion(videoId);
    if (result.success) {
      // 更新本地视频列表
      setVideos((prev) =>
        prev.map((v) => (v.id === videoId ? { ...v, marked_for_deletion: result.marked ? 1 : 0 } : v))
      );
      // 更新标记删除总数
      setMarkedForDeletionCount((prev) => (result.marked ? prev + 1 : prev - 1));
      setMarkedVideosInView(result.marked ? 1 : 0);
      // 固定布局模式：只隐藏当前卡片，不让整列重排。
      if (fixedLayoutMode) {
        setLocallyHiddenVideoIds((prev) => {
          const next = new Set(prev);
          if (result.marked) next.add(videoId);
          else next.delete(videoId);
          return next;
        });
      } else if (result.marked) {
        setVideos((prev) => prev.filter((v) => v.id !== videoId));
      }
      await loadOverview();
    }
  };

  // 列表里实际可见的卡片：先过滤未挂载磁盘，再按“固定布局”隐藏已标记删除的本地卡片。
  const previewVideos = organizePreviewVideos.filter((video) => (
    isVideoFile(video.ext) && video.organize_category_id != null
    && (organizePreviewCategoryId == null || video.organize_category_id === organizePreviewCategoryId)
  ));
  // 原始目录视图只显示还未标记分类的视频；整理预览视图只显示已标记视频。
  const workingVideos = sidebarFolderTab === 'preview'
    ? previewVideos
    : (!showFavorited
      ? videos.filter((video) => (
        !isVideoFile(video.ext)
        || video.organize_category_id == null
        || isOrganizedVideo(video, organizeCategories, organizeOutputPath)
      ))
      : videos);
  const captionFilteredVideos = mediaType === 'audio' && audioCaptionFilter !== 'all'
    ? workingVideos.filter((video) => (
      audioCaptionFilter === 'with' ? Boolean(video.has_captions) : !video.has_captions
    ))
    : workingVideos;
  const layoutVideos = unmountedDrives.length === 0 ? captionFilteredVideos : captionFilteredVideos.filter((video) => !isUnmountedPath(video.path));
  const visibleVideos = fixedLayoutMode
    ? layoutVideos.filter((video) => !locallyHiddenVideoIds.has(video.id))
    : layoutVideos;
  const categorizedVideoCount = videos.filter((video) => isVideoFile(video.ext) && video.organize_category_id != null).length;
  const pendingOrganizeCount = organizePreviewVideos.filter((video) => (
    needsOrganizingVideo(video, organizeCategories, organizeOutputPath)
  )).length;
  const showCategorizedOnlyNotice = sidebarFolderTab === 'source'
    && activePage === 'library'
    && !showFavorited
    && videos.length > 0
    && categorizedVideoCount === videos.length
    && markedVideosInView === 0
    && visibleVideos.length === 0;
  const showMarkedFilesNotice = sidebarFolderTab === 'source'
    && activePage === 'library'
    && !showFavorited
    && selectedFolderIds.length > 0
    && markedVideosInView > 0;
  const currentViewSize = visibleVideos.reduce((total, video) => {
    const size = Number(video.size);
    return total + (Number.isFinite(size) && size > 0 ? size : 0);
  }, 0);
  const formatFileSize = (bytes: number): string => {
    return formatBytes(bytes);
  };

  // 过滤掉未挂载磁盘上的目录
  const visibleFolders = unmountedDrives.length === 0 ? folders : folders.filter((folder) => !isUnmountedPath(folder.path));

  const mediaTypeLabel: Record<MediaType, string> = {
    all: '全部媒体',
    video: '视频',
    audio: '音频',
    text: '小说',
    comic: '漫画',
  };
  const currentViewTitle = showFavorited ? '收藏' : mediaTypeLabel[mediaType];
  const currentViewDescription = showFavorited
    ? '你收藏的内容会出现在这里'
    : sidebarFolderTab === 'preview'
      ? (organizePreviewCategoryId == null ? '查看已标记视频的整理分类预览' : '查看当前分类下的视频')
    : selectedFolderIds.length > 0
      ? `${selectedFolderIds.length} 个文件夹中的媒体`
      : search
        ? `搜索“${search}”的结果`
        : '浏览本地媒体库中的所有内容';

  const openOverview = () => {
    hideCompressWorkbench();
    setMergeSelectionMode(false);
    setActivePage('overview');
    startTransition(() => {
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      setMediaType('video');
      setShowFavorited(false);
      setShowFavoritedInList(true);
      setSelectedFolderIds([]);
      setSearch('');
    });
  };
  const scrollOverviewSection = useCallback((section: 'continue' | 'recent' | 'favorites') => {
    const target = document.getElementById(`overview-${section}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  const openHealth = () => {
    hideCompressWorkbench();
    setActivePage('health');
    startTransition(() => {
      setMediaType('all');
      setShowFavorited(false);
      setSelectedFolderIds([]);
      setSearch('');
      setSidebarFolderTab('source');
    });
  };
  const openLibrary = () => {
    hideCompressWorkbench();
    setMergeSelectionMode(false);
    setActivePage('library');
    startTransition(() => {
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      setMediaType('video');
      setShowFavorited(false);
      setShowFavoritedInList(true);
      setSelectedFolderIds([]);
    });
  };
  const openFavorites = () => {
    hideCompressWorkbench();
    setMergeSelectionMode(false);
    setActivePage('library');
    startTransition(() => {
      setSidebarFolderTab('source');
      setOrganizePreviewCategoryId(null);
      setMediaType('all');
      setShowFavoritedInList(true);
      setShowFavorited(true);
      setSelectedFolderIds([]);
    });
  };
  const openRecycleBin = () => {
    hideCompressWorkbench();
    setActivePage('trash');
    startTransition(() => {
      setMediaType('video');
      setShowFavorited(false);
      setShowFavoritedInList(true);
      setSelectedFolderIds([]);
      setSearch('');
      setSidebarFolderTab('source');
    });
  };

  const openHealthRecycleBin = () => {
    openRecycleBin();
    setSidebarFolderTab('source');
  };

  const openHealthOrganizePreview = () => {
    setActivePage('library');
    setMediaType('video');
    setShowFavorited(false);
    setShowFavoritedInList(true);
    setSelectedFolderIds([]);
    setSearch('');
    setSidebarFolderTab('preview');
    setOrganizePreviewCategoryId(null);
    void loadOrganizePreview();
  };

  const handleFixedLayoutModeChange = useCallback(async (next: boolean) => {
    if (next === fixedLayoutMode) return;
    if (!next) {
      // 关闭固定模式时重新查询，确保已标记删除的卡片从常规列表消失。
      await loadVideos();
    }
    setFixedLayoutMode(next);
  }, [fixedLayoutMode, loadVideos]);

  const batchOrganizeAvailable = activePage === 'library'
    && sidebarFolderTab === 'source'
    && (mediaType === 'all' || mediaType === 'video')
    && !showFavorited
    && visibleVideos.some((video) => isVideoFile(video.ext));
  const batchFavoritesAvailable = activePage === 'library'
    && showFavorited
    && visibleVideos.length > 0;
  const batchActionAvailable = batchOrganizeAvailable || batchFavoritesAvailable;

  // 切换筛选视图时退出批量模式，避免把上一视图的选择带到新列表。
  useEffect(() => {
    setBatchSelectionMode(false);
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    setMergeSelectionMode(false);
    hideCompressWorkbench();
  }, [activePage, mediaType, search, showFavorited, selectedFolderIds, sidebarFolderTab, hideCompressWorkbench]);

  const enterBatchSelection = () => {
    if (!batchActionAvailable) return;
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    setBatchSelectionMode(true);
  };

  const toggleStampMode = () => {
    if (!batchActionAvailable || showFavorited) return;
    setStampMode((active) => {
      if (active) return false;
      setBatchSelectionMode(false);
      setBatchSelectedIds(new Set());
      batchSelectionAnchorIdRef.current = null;
      setMergeSelectionMode(false);
      const enabled = organizeCategories.filter((item) => item.enabled !== 0);
      setStampCategoryId((current) => {
        if (current != null && enabled.some((item) => item.id === current)) return current;
        return enabled[0]?.id ?? null;
      });
      return true;
    });
  };

  const toggleBatchSelection = (videoId: number, event?: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) => {
    const selectableVideos = showFavorited ? visibleVideos : visibleVideos.filter((video) => isVideoFile(video.ext));
    if (!selectableVideos.some((video) => video.id === videoId)) return;
    const anchorId = batchSelectionAnchorIdRef.current;
    if (event?.shiftKey && anchorId != null) {
      const anchorIndex = selectableVideos.findIndex((video) => video.id === anchorId);
      const currentIndex = selectableVideos.findIndex((video) => video.id === videoId);
      if (anchorIndex >= 0 && currentIndex >= 0) {
        const [start, end] = anchorIndex < currentIndex ? [anchorIndex, currentIndex] : [currentIndex, anchorIndex];
        const range = selectableVideos.slice(start, end + 1).map((video) => video.id);
        setBatchSelectedIds((previous) => new Set([...previous, ...range]));
        return;
      }
    }
    setBatchSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
    batchSelectionAnchorIdRef.current = videoId;
  };

  const mergeScopeVolume = selectedMergeVolume(selectedFolderIds, folders);
  const mergeCandidates = useMemo(() => visibleVideos.filter(video => isMergeVideo(video) && mergeVolume(video.path) === mergeScopeVolume), [visibleVideos, mergeScopeVolume]);
  const mergeEntryVisible = activePage === 'library' && sidebarFolderTab === 'source' && !showFavorited && (mediaType === 'all' || mediaType === 'video');
  const mergeAvailable = mergeEntryVisible && mergeScopeVolume !== null && mergeCandidates.length >= 2;
  const mergeScopeKey = JSON.stringify([selectedFolderIds, mediaType, search, showFavoritedInList, sidebarFolderTab]);
  const showMergeWorkbench = mergeSelectionMode && mergeEntryVisible && mergeDraftScope === mergeScopeKey;
  useEffect(() => {
    if (mergeDraftScope !== null && (!mergeEntryVisible || mergeDraftScope !== mergeScopeKey)) {
      setMergeDraftScope(null);
    }
  }, [mergeDraftScope, mergeEntryVisible, mergeScopeKey]);
  const liveMergeTasks = useMemo(() => mergeTaskGroups.filter(group => group.status === 'waiting' || group.status === 'running'), [mergeTaskGroups]);
  const queuedMergePaths = useMemo(() => new Set(liveMergeTasks.flatMap(group => group.videos.map(video => mergePathKey(video.path)))), [liveMergeTasks]);
  const activeMergeProgress = liveMergeTasks.find(group => group.status === 'running')?.progress ?? 0;
  const openCompressWorkbench = useCallback((targetVideos: Video[], initialSelectedIds?: number[]) => {
    if (compressRunningRef.current) {
      setBatchSelectionMode(false);
      setStampMode(false);
      setBatchSelectedIds(new Set());
      batchSelectionAnchorIdRef.current = null;
      setMergeSelectionMode(false);
      setCompressWorkbenchOpen(true);
      notify('后台已有压缩任务正在进行，已为你切换到当前压缩进度面板。', 'info');
      return;
    }
    const candidates = targetVideos.filter((video) => isVideoFile(video.ext));
    if (candidates.length === 0) {
      notify('当前列表没有可压缩的视频。', 'info');
      return;
    }
    setBatchSelectionMode(false);
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    setMergeSelectionMode(false);
    setCompressWorkbench({
      videos: candidates,
      selectedIds: initialSelectedIds,
    });
    setCompressWorkbenchOpen(true);
  }, [notify]);

  const enterMergeSelection = () => {
    if (!mergeAvailable) {
      notify(!selectedFolderIds.length ? '请先在左侧选一个视频目录，再打开视频合并。'
        : !mergeScopeVolume ? '请选择同一盘符下的目录，暂不支持跨盘选素材。'
        : '当前筛选结果里至少需要两个视频。', 'info');
      return;
    }
    setBatchSelectionMode(false);
    setStampMode(false);
    setBatchSelectedIds(new Set());
    batchSelectionAnchorIdRef.current = null;
    hideCompressWorkbench();
    setMergeTaskOpen(false);
    setMergeDraftScope(mergeScopeKey);
    setMergeSelectionMode(true);
  };
  const handleMerge = (request: MergeRequest) => {
    if (!mergeAvailable || mergeCleanupRef.current || mergeCancelRef.current) return;
    const candidates = new Map(mergeCandidates.map(video => [video.id, video]));
    const inputs = request.videos;
    if (inputs.length < 2 || new Set(inputs.map(video => video.id)).size !== inputs.length
      || inputs.some(video => candidates.get(video.id)?.path !== video.path)) {
      notify('请选择同一盘符下的有效视频，每组至少需要两个。', 'warning');
      return;
    }
    const busyPaths = new Set(mergeTasksRef.current
      .filter(group => group.status === 'waiting' || group.status === 'running')
      .flatMap(group => group.videos.map(video => mergePathKey(video.path))));
    if (inputs.some(video => busyPaths.has(mergePathKey(video.path)))) return;
    let outputName: string;
    try { outputName = normalizeMergeName(request.outputName); }
    catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'warning');
      return;
    }
    const task: MergeTaskGroup = { ...request, id: nextMergeTaskId.current++, status: 'waiting', progress: 0, outputName,
      videos: inputs.map(video => ({ ...video })), outputSettings: request.outputSettings && { ...request.outputSettings } };
    updateMergeTasks(groups => [...groups, task]);
    void runMergeTasks();
  };

  const cancelMergeTask = () => {
    if (!mergeRunRef.current || mergeCancelRef.current) return;
    mergeCancelRef.current = true;
    setMergeCancelling(true);
    void api.cancelMerge().catch(() => notify('无法立即停止当前导出，后续分组将不再启动。', 'warning'));
  };

  const retryMergeTask = (groupId?: number) => {
    if (mergeRunRef.current || mergeCleanupRef.current) return;
    updateMergeTasks(groups => groups.map((group): MergeTaskGroup => (groupId == null || group.id === groupId)
      && (group.status === 'error' || group.status === 'canceled')
      ? { ...group, status: 'waiting', progress: 0, error: undefined, info: undefined, warning: undefined } : group));
    void runMergeTasks();
  };

  const clearFinishedMergeTasks = () => {
    if (mergeRunRef.current || mergeCleanupRef.current) return;
    updateMergeTasks(groups => groups.filter(group => group.status === 'waiting' || group.status === 'running'));
    if (mergeTasksRef.current.length === 0) {
      setMergeTaskState('idle');
      setMergeProgress(null);
      setMergeTaskStatusDismissed(false);
      setMergeTaskOpen(false);
    }
  };

  const runMergeTasks = async () => {
    if (mergeRunRef.current || mergeCleanupRef.current || !mergeTasksRef.current.some(group => group.status === 'waiting')) return;
    mergeRunRef.current = true;
    mergeCancelRef.current = false;
    const processed = new Set<number>();
    try {
      setMergeBusy(true);
      setMergeTaskStatusDismissed(false);
      setMergeTaskState('running');
      while (true) {
        const tasks = mergeTasksRef.current;
        const batch = tasks.find(group => group.status === 'waiting');
        if (!batch) break;
        if (mergeCancelRef.current) {
          for (const group of tasks) if (group.status === 'waiting') processed.add(group.id);
          updateMergeTasks(groups => groups.map(group => group.status === 'waiting' ? { ...group, status: 'canceled' } : group));
          break;
        }
        const { id } = batch;
        processed.add(id);
        mergeActiveGroupRef.current = id;
        updateMergeTasks(groups => groups.map(group => group.id === id ? { ...group, status: 'running' } : group));
        try {
          const protectedPaths = tasks.flatMap(group => [...group.videos.map(video => video.path), ...(group.outputPath ? [group.outputPath] : [])]);
          const result = await api.mergeVideos(batch.videos.map(video => video.path), undefined,
            protectedPaths, batch.outputName, batch.outputDirectory, batch.outputSettings);
          if (result.canceled) {
            updateMergeTasks(groups => groups.map(group => group.id === id ? { ...group, status: 'canceled' } : group));
            continue;
          }
          if (!result.success || !result.path) throw new Error(result.error ?? '未收到输出文件位置');
          updateMergeTasks(groups => groups.map(group => group.id === id
            ? { ...group, status: 'success', progress: 1, outputPath: result.path, warning: result.warning } : group));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          updateMergeTasks(groups => groups.map(group => group.id === id ? { ...group, status: 'error', error: message } : group));
        } finally { mergeActiveGroupRef.current = null; }
      }
      const results = mergeTasksRef.current.filter(group => processed.has(group.id));
      const completed = results.filter(group => group.status === 'success').length;
      const failed = results.filter(group => group.status === 'error').length;
      const canceled = results.filter(group => group.status === 'canceled').length;
      setMergeTaskState(failed || canceled ? (completed ? 'partial' : failed ? 'error' : 'canceled') : 'success');
      notify(failed || canceled ? '合并结束：' + completed + ' 个成品' + (failed ? '，' + failed + ' 组失败' : '')
        + (canceled ? '，' + canceled + ' 组已取消' : '') + '。可在任务面板重试。'
        : '已生成 ' + completed + ' 个视频，原片已保留。', failed ? 'warning' : canceled ? 'info' : 'success');
      if (completed) void refreshWorkspace().catch(error => console.error('[merge] could not refresh library:', error));
    } finally {
      mergeActiveGroupRef.current = null;
      mergeRunRef.current = false;
      mergeCancelRef.current = false;
      setMergeCancelling(false);
      setMergeBusy(false);
    }
  };

  const markMergeSources = async (group: MergeTaskGroup) => {
    if (group.status !== 'success' || !group.outputPath || group.sourcesMarked || mergeCleanupRef.current || mergeRunRef.current) return;
    mergeCleanupRef.current = true;
    setMergeCleanupId(group.id);
    try {
      const confirmed = await confirmDialog({
        title: '将原片移入回收站？',
        message: '此操作只隐藏本组的 ' + group.videos.length + ' 个原片，可在应用回收站恢复。',
        tone: 'warning', confirmLabel: '移入回收站', cancelLabel: '取消', explicitChoice: true,
      });
      if (!confirmed) return;
      const result = await api.markMergedSourcesForDeletion(group.videos.map(({ id, path }) => ({ id, path })), group.outputPath);
      if (!result.success) throw new Error(result.error ?? '无法移入回收站');
      updateMergeTasks(groups => groups.map(item => item.id === group.id ? { ...item, sourcesMarked: true } : item));
      await refreshWorkspace();
      notify(result.count ? '已将 ' + result.count + ' 个原片移入回收站。' : '原片已在回收站，或原来的文件位置已变化。', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'warning');
    } finally {
      setMergeCleanupId(null);
      mergeCleanupRef.current = false;
    }
  };

  return (
    <div
      className="app-shell"
      data-wallpaper-active={wallpaperUrl ? 'true' : 'false'}
      data-transparency-toolbar={transparencyAreas.toolbar ? 'on' : 'off'}
      data-transparency-sidebar={transparencyAreas.sidebar ? 'on' : 'off'}
      data-transparency-content={transparencyAreas.content ? 'on' : 'off'}
      data-transparency-overview={transparencyAreas.overview ? 'on' : 'off'}
    >
      <div
        className="app-wallpaper"
        aria-hidden="true"
        style={{
          backgroundImage: wallpaperUrl ? `url("${wallpaperUrl}")` : undefined,
          // Use a perceptual curve so low slider values still show the wallpaper
          // clearly through the transparent library surfaces.
          opacity: wallpaperUrl ? Math.sqrt(wallpaperOpacity / 100) : 0,
        }}
      />
      <ThemeScene palette={themePalette} variant="ambient" />
      <ThemeScene palette={themePalette} variant="foreground" />
      {themePalette === 'christmas' && (
        <ChristmasOverlay
          lightMode={xmasLightMode}
          sleighRunId={xmasSleighRunId}
          burstRequest={xmasBurst}
          onSleighClick={(x, y) => triggerXmasBurst(x, y, '🎅 捉到圣诞老人啦！祝你圣诞快乐、片单满满！')}
        />
      )}
      {isPoeticInteractivePalette(themePalette) && (
        <ThemeInteractiveOverlay
          palette={themePalette}
          fxMode={poeticFxMode}
          summonRunId={poeticSummonRunId}
          burstRequest={poeticBurst}
          onFlyerClick={(x, y, wish) => triggerPoeticBurst(x, y, wish)}
        />
      )}
      <div className="app-content">
        {IS_MOCK && (
          <div className="mock-banner">
            UI 预览模式 · 当前展示的是示例媒体
          </div>
        )}
        <Toolbar
          taskCenterSlot={
            <TaskCenter
              tasks={backgroundTasks}
              onNavigateTask={handleNavigateBackgroundTask}
              onCancelTask={(taskId) => { void api.cancelBackgroundTask(taskId); }}
              onDismissTask={(taskId) => { void api.dismissBackgroundTask(taskId); }}
              onDismissCompleted={() => { void api.dismissCompletedBackgroundTasks(); }}
            />
          }
          captionTaskStatus={audioCaptionTask && !backgroundTasks.some((task) => task.kind === 'caption') && <AudioCaptionTaskStatus task={audioCaptionTask}
            onOpen={() => setCaptionTaskOpen(true)}
            onDismiss={() => { void api.dismissAudioCaptionTask(audioCaptionTask.id); }} />}
          theme={theme}
          onThemeChange={changeTheme}
          onShuffle={shuffleVideos}
          onClearFilter={clearFilter}
          onOpenSettings={() => setSettingsOpen(true)}
          onRefresh={handleRefreshImportedFolders}
          onOrganize={handleOrganizeFolder}
          organizePendingCount={pendingOrganizeCount}
          organizing={organizing}
          organizeSyncing={refreshing || importing || organizePreviewLoading}
          mergeTaskState={showMergeWorkbench ? 'idle' : mergeTaskState}
          mergeTaskCount={liveMergeTasks.length}
          mergeProgress={activeMergeProgress}
          mergeTaskStatusDismissed={mergeTaskStatusDismissed}
          onDismissMergeTaskStatus={() => setMergeTaskStatusDismissed(true)}
          onOpenMergeTask={() => setMergeTaskOpen(true)}
          onImport={handleImport}
          refreshing={refreshing}
          sidebarOpen={sidebarOpen}
          onSidebarOpenChange={setSidebarOpen}
          pageLabel={activePage === 'overview' || activePage === 'analysis' || activePage === 'trim' || activePage === 'captions' ? '工作台' : activePage === 'health' ? '健康中心' : activePage === 'trash' ? '回收站' : '媒体库'}
          pageCurrent={activePage === 'overview' ? '概览' : activePage === 'analysis' ? '文件分析' : activePage === 'trim' ? '片头片尾跳过' : activePage === 'captions' ? '音频转文字' : activePage === 'health' ? '诊断' : undefined}
          hideSecondary={activePage === 'analysis' || activePage === 'trim' || activePage === 'captions'}
          isOverview
          mediaType={mediaType}
          onMediaTypeChange={changeMediaType}
          sortBy={sortBy}
          onSortByChange={setSortBy}
          sortDir={sortDir}
          onSortDirChange={setSortDir}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onOpenFeed={handleOpenFeed}
          search={search}
          onSearchChange={(value) => { if (value) setActivePage('library'); setSearch(value); }}
          videoCount={videoCount}
          onOverviewSection={scrollOverviewSection}
          filteredCount={visibleVideos.length}
          importing={importing}
          importProgress={importProgress}
          thumbProgress={thumbProgress}
          operationProgress={operationProgress}
          cardSize={cardSize}
          onCardSizeChange={setCardSize}
          unmountedDrives={unmountedDrives}
          showFavorited={showFavorited}
          onShowFavoritedChange={(show) => {
            setActivePage('library');
            setShowFavorited(show);
          }}
          showFavoritedInList={showFavoritedInList}
          onShowFavoritedInListChange={setShowFavoritedInList}
          fixedLayoutMode={fixedLayoutMode}
          onFixedLayoutModeChange={handleFixedLayoutModeChange}
          favoritedCount={favoritedCount}
          isMaximized={isMaximized}
          isExpanded={isMaximized || isFullscreen || isViewportFullscreen}
          isFullscreen={isFullscreen || isViewportFullscreen}
          onMinimize={handleMinimize}
          onToggleMaximize={handleToggleMaximize}
          onClose={handleClose}
        />

        <div className="library-workspace">
          {sidebarOpen && (
            <aside
              className={`library-sidebar${sidebarResizing ? ' is-resizing' : ''}`}
              style={{ width: sidebarWidth, flexBasis: sidebarWidth, minWidth: SIDEBAR_MIN_WIDTH }}
            >
              <nav className="sidebar-nav" aria-label="媒体库导航">
                <div className="sidebar-nav-heading">
                  <span className="sidebar-eyebrow">工作区</span>
                  <button
                    className="sidebar-collapse-button"
                    onClick={() => setSidebarOpen(false)}
                    title="收起侧栏"
                    aria-label="收起侧栏"
                  >
                    <PanelLeftClose size={15} strokeWidth={1.8} />
                  </button>
                </div>
                <button className={`sidebar-nav-item${!compressWorkbenchOpen && activePage === 'overview' ? ' is-active' : ''}`} onClick={openOverview}>
                  <Home size={17} /><span>概览</span>
                </button>
                <button className={`sidebar-nav-item${!compressWorkbenchOpen && activePage === 'library' && !showFavorited ? ' is-active' : ''}`} onClick={openLibrary}>
                  <LayoutGrid size={17} /><span>媒体库</span><span className="sidebar-nav-count">{(activePage === 'overview' ? overviewVideoCount : videoCount).toLocaleString()}</span>
                </button>
                <button className={`sidebar-nav-item${!compressWorkbenchOpen && activePage === 'library' && showFavorited ? ' is-active' : ''}`} onClick={openFavorites}>
                  <Heart size={17} fill={showFavorited ? 'currentColor' : 'none'} /><span>收藏</span><span className="sidebar-nav-count">{(activePage === 'overview' ? overviewFavoriteCount : favoritedCount).toLocaleString()}</span>
                </button>
                <button className={'sidebar-nav-item' + (!compressWorkbenchOpen && activePage === 'analysis' ? ' is-active' : '')} onClick={() => { hideCompressWorkbench(); setMergeSelectionMode(false); setSidebarFolderTab('source'); setActivePage('analysis'); }}>
                  <HardDrive size={17} /><span>文件分析</span>
                </button>
                <button className={'sidebar-nav-item' + (!compressWorkbenchOpen && activePage === 'trim' ? ' is-active' : '')} onClick={() => { hideCompressWorkbench(); setMergeSelectionMode(false); setSidebarFolderTab('source'); setActivePage('trim'); }}>
                  <SkipForward size={17} /><span>片头片尾跳过</span>
                  {trimBackgroundStatus && (
                    <span className="sidebar-nav-status" title={trimBackgroundStatus.message}>
                      <Loader2 size={11} className="spin" />
                      {trimBackgroundStatus.total > 0
                        ? `${trimBackgroundStatus.current}/${trimBackgroundStatus.total}`
                        : (trimBackgroundStatus.kind === 'trimming' ? '裁剪中' : '识别中')}
                    </span>
                  )}
                </button>
                <button className={'sidebar-nav-item' + (!compressWorkbenchOpen && activePage === 'captions' ? ' is-active' : '')} onClick={() => openAudioCaptionWorkbench(null)}>
                  <AudioLines size={17} /><span>音频转文字</span>
                  {audioCaptionTask && isAudioCaptionTaskActive(audioCaptionTask) && (() => {
                    const counts = audioCaptionTaskCounts(audioCaptionTask);
                    return (
                      <span className="sidebar-nav-status" title={audioCaptionTask.progress?.message ?? '正在批量识别音频'}>
                        <Loader2 size={11} className="spin" />
                        {counts.settled}/{audioCaptionTask.items.length}
                      </span>
                    );
                  })()}
                </button>
                {compressWorkbench && (
                  <button
                    className={'sidebar-nav-item' + (compressWorkbenchOpen ? ' is-active' : '')}
                    onClick={() => {
                      setMergeSelectionMode(false);
                      setSidebarFolderTab('source');
                      setCompressWorkbenchOpen(true);
                    }}
                  >
                    <Minimize2 size={17} /><span>高画质压缩</span>
                    {compressBackgroundStatus?.running && (
                      <span
                        className="sidebar-nav-status"
                        title={compressBackgroundStatus.activeName ? `正在压缩：${compressBackgroundStatus.activeName}` : '高画质压缩进行中'}
                      >
                        <Loader2 size={11} className="spin" />
                        {compressBackgroundStatus.total > 1
                          ? `${compressBackgroundStatus.current}/${compressBackgroundStatus.total}`
                          : `${compressBackgroundStatus.percent}%`}
                      </span>
                    )}
                  </button>
                )}
              </nav>
              {mediaNavMode === 'sidebar' && (
                <div className="sidebar-media-section">
                  <div className="sidebar-media-tabs" role="tablist" aria-label="媒体类型">
                    {([
                      { value: 'all', label: '全部', Icon: LayoutGrid },
                      { value: 'video', label: '视频', Icon: Film },
                      { value: 'audio', label: '音频', Icon: Music2 },
                      { value: 'text', label: '小说', Icon: BookOpen },
                      { value: 'comic', label: '漫画', Icon: Images },
                    ] as const).map(({ value, label, Icon }) => {
                      const isActiveMediaTab = activePage === 'library' && mediaType === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          role="tab"
                          aria-selected={isActiveMediaTab}
                          className={'sidebar-media-tab' + (isActiveMediaTab ? ' is-active' : '')}
                          onClick={() => changeMediaType(value)}
                        >
                          <Icon size={14} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="sidebar-folder-section">
                <div className="sidebar-folder-tabs" role="tablist" aria-label="目录视图" data-active-tab={sidebarFolderTab}>
                  <span className="sidebar-folder-tab-slider" aria-hidden="true" />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarFolderTab === 'source'}
                    className={`sidebar-folder-tab${sidebarFolderTab === 'source' ? ' is-active' : ''}`}
                    onClick={() => {
                      setSidebarFolderTab('source');
                      setOrganizePreviewCategoryId(null);
                    }}
                  >
                    文件夹
                    <span>{(activePage === 'overview' ? overviewFolderCount : visibleFolders.length).toLocaleString()}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarFolderTab === 'preview'}
                    className={`sidebar-folder-tab${sidebarFolderTab === 'preview' ? ' is-active' : ''}`}
                    title="只查看整理后的虚拟目录，不会移动文件"
                    onClick={() => {
                      setSidebarFolderTab('preview');
                      setActivePage('library');
                      setMediaType('video');
                      setShowFavorited(false);
                      setShowFavoritedInList(true);
                      setSelectedFolderIds([]);
                      setOrganizePreviewCategoryId(null);
                      void loadOrganizePreview();
                    }}
                  >
                    整理预览
                    <Eye size={12} />
                  </button>
                </div>
                {sidebarFolderTab === 'source' ? (
                  <>
                    <div className="sidebar-section-heading">
                      <div className="folder-sort-control" ref={folderSortRef}>
                        <div className="folder-sort-picker">
                          <button
                            type="button"
                            className={`toolbar-quiet-button${folderSortMenuOpen ? ' is-open' : ''}`}
                            aria-haspopup="menu"
                            aria-expanded={folderSortMenuOpen}
                            title={`目录排序：${folderSortBy === 'name' ? '名称（Windows 风格自然排序）' : folderSortBy === 'size' ? '目录大小' : '导入日期'}，${folderSortDir === 'asc' ? '升序' : '降序'}`}
                            aria-label={`目录排序：${folderSortBy === 'name' ? '名称' : folderSortBy === 'size' ? '目录大小' : '导入日期'}，${folderSortDir === 'asc' ? '升序' : '降序'}`}
                            onClick={() => setFolderSortMenuOpen((open) => !open)}
                          >
                            <ArrowDownUp size={14} />
                            <span>{folderSortBy === 'name' ? '名称·自然' : folderSortBy === 'size' ? '目录大小' : '导入日期'}</span>
                            <ChevronDown size={13} className={folderSortMenuOpen ? 'rotate-180' : undefined} />
                          </button>
                          {folderSortMenuOpen && (
                            <ToolbarMenu anchorRef={folderSortRef} onClose={() => setFolderSortMenuOpen(false)}>
                              {([
                                ['name', '名称（Windows 风格）', Search],
                                ['imported', '导入日期', Clock3],
                                ['size', '目录大小', HardDrive],
                              ] as const).map(([value, label, Icon]) => (
                                <button key={value} type="button" className={`toolbar-menu-item${folderSortBy === value ? ' is-active' : ''}`} onClick={() => { setFolderSortBy(value); setFolderSortMenuOpen(false); }}>
                                  <Icon size={15} /><span>{label}</span>{folderSortBy === value && <span className="menu-check">✓</span>}
                                </button>
                              ))}
                            </ToolbarMenu>
                          )}
                        </div>
                        <button
                          type="button"
                          className="toolbar-icon-button quiet"
                          title={folderSortDir === 'asc' ? '升序' : '降序'}
                          aria-label={folderSortDir === 'asc' ? '升序' : '降序'}
                          onClick={() => setFolderSortDir((dir) => dir === 'asc' ? 'desc' : 'asc')}
                        >
                          {folderSortDir === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                        </button>
                      </div>
                    </div>
                    <FolderTree
                      folders={activePage === 'overview' ? overviewFolders : visibleFolders}
                      selectedFolderIds={selectedFolderIds}
                      onSelectionChange={(ids) => {
                        hideCompressWorkbench();
                        setMergeSelectionMode(false);
                        // 概览页展示的是全类型目录，点击纯音频/漫画/小说目录时自动切为「全部」，避免空列表与侧栏目录消失
                        if (activePage === 'overview' && ids.length > 0 && mediaType !== 'all') {
                          const visibleSet = new Set(visibleFolders.map((f) => f.id));
                          if (ids.some((id) => !visibleSet.has(id))) {
                            setMediaType('all');
                          }
                        }
                        setActivePage('library');
                        setShowFavorited(false);
                        setShowFavoritedInList(true);
                        setSelectedFolderIds(ids);
                      }}
                      onDeleteFolder={handleDeleteFolder}
                      onDeleteFoldersFromDisk={handleDeleteFoldersFromDisk}
                      onDeleteUnfavoritedVideos={handleDeleteUnfavoritedVideos}
                      onHideFolder={handleHideFolder}
                      onOpenFolder={handleOpenFolder}
                      onToggleLocked={handleToggleFolderLocked}
                      folderSortBy={folderSortBy}
                      folderSortDir={folderSortDir}
                      favoritedCount={activePage === 'overview' ? overviewFavoriteCount : favoritedCount}
                      markedForDeletionCount={markedForDeletionCount}
                      minimal
                    />
                  </>
                ) : (
                  <OrganizePreviewTree
                    videos={organizePreviewVideos}
                    organizeCategories={organizeCategories}
                    selectedCategoryId={organizePreviewCategoryId}
                    onSelectCategory={setOrganizePreviewCategoryId}
                    loading={organizePreviewLoading}
                  />
                )}
              </div>
              {themePalette === 'christmas' && (
                <ChristmasSidebarCard
                  lightMode={xmasLightMode}
                  onCycleLightMode={cycleXmasLightMode}
                  onTriggerBurst={(x, y, wish) => triggerXmasBurst(x, y, wish)}
                  onSummonSleigh={() => {
                    setXmasSleighRunId((id) => id + 1);
                    notify('🦌 鲁道夫正拉着圣诞老人雪橇飞来，快点击捕捉彩蛋！', 'info');
                  }}
                />
              )}
              {isPoeticInteractivePalette(themePalette) && (
                <ThemeInteractiveSidebarCard
                  palette={themePalette}
                  fxMode={poeticFxMode}
                  musicPlaying={Boolean(playingAudio)}
                  onCycleFxMode={cyclePoeticFxMode}
                  onTriggerBurst={(x, y, wish) => triggerPoeticBurst(x, y, wish)}
                  onSummonFlyer={(notice) => {
                    setPoeticSummonRunId((id) => id + 1);
                    if (notice) notify(notice, 'info');
                  }}
                  onNotify={notify}
                />
              )}
              <div className="sidebar-footer">
                <span>本地媒体库</span><span className="sidebar-footer-dot" /> <span>Windows</span>
                <div className="sidebar-footer-actions">
                  <button
                    className={`sidebar-footer-health${activePage === 'health' ? ' is-active' : ''}`}
                    onClick={openHealth}
                    title="健康中心"
                    aria-label="健康中心"
                  >
                    <Activity size={14} />
                  </button>
                  <button
                    className={`sidebar-footer-health sidebar-footer-recycle${activePage === 'trash' ? ' is-active' : ''}`}
                    onClick={openRecycleBin}
                    title={`回收站${markedForDeletionCount > 0 ? `（${markedForDeletionCount.toLocaleString()}）` : ''}`}
                    aria-label={`回收站，${markedForDeletionCount.toLocaleString()} 个文件`}
                  >
                    <Trash2 size={14} />
                  {markedForDeletionCount > 0 && (
                    <span className="sidebar-footer-recycle-count">
                      {markedForDeletionCount > 99 ? '99+' : markedForDeletionCount.toLocaleString()}
                    </span>
                  )}
                  </button>
                </div>
              </div>
              <div
                className="sidebar-resize-handle"
                role="separator"
                aria-label="调整侧边栏宽度"
                aria-orientation="vertical"
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  sidebarResizeRef.current = {
                    startX: event.clientX,
                    startWidth: sidebarWidth,
                    currentWidth: sidebarWidth,
                  };
                  setSidebarResizing(true);
                }}
              />
            </aside>
          )}

          <main className="library-main" style={{ minWidth: CONTENT_MIN_WIDTH }}>
            {mergeEntryVisible && mergeDraftScope === mergeScopeKey && <VideoMergeView
              key={mergeScopeKey} hidden={!showMergeWorkbench || compressWorkbenchOpen} videos={mergeCandidates} onPlay={handlePlay} onMerge={handleMerge}
              task={{ state: mergeTaskStatusDismissed ? 'idle' : mergeTaskState, count: liveMergeTasks.length, progress: activeMergeProgress, onOpen: () => setMergeTaskOpen(true), onDismiss: () => setMergeTaskStatusDismissed(true) }}
              queuedPaths={queuedMergePaths} cancelling={mergeCancelling || mergeCleanupId != null}
              onCancel={() => setMergeSelectionMode(false)} onChooseOutput={IS_MOCK ? undefined : api.selectMergeOutputFolder} />}
            {compressWorkbench && (
              <ErrorBoundary scope="panel" title="视频高画质压缩模块出现异常" onReset={() => { setCompressWorkbenchOpen(false); }}>
                <VideoCompressView
                  videos={compressWorkbench.videos}
                  initialSelectedIds={compressWorkbench.selectedIds}
                  hidden={!compressWorkbenchOpen}
                  onClose={() => {
                    if (compressRunningRef.current) {
                      setCompressWorkbenchOpen(false);
                      notify('压缩任务仍在后台运行，可从顶部「后台任务中心」或左侧「高画质压缩」随时切回查看进度。', 'info');
                    } else {
                      setCompressWorkbenchOpen(false);
                      setCompressWorkbench(null);
                    }
                  }}
                  onCompleted={() => { void refreshWorkspace(); }}
                  onBackgroundStatusChange={setCompressBackgroundStatus}
                  onNotify={notify}
                />
              </ErrorBoundary>
            )}
            {compressWorkbenchOpen ? null : showMergeWorkbench ? null : activePage === 'overview' ? (
              <Overview
                themePalette={themePalette}
                recentAdded={overviewRecentAdded}
                continueWatching={overviewRecentPlayback}
                favorites={overviewFavorites}
                totalVideos={overviewVideoCount}
                totalFolders={overviewFolderCount}
                totalFavorites={overviewFavoriteCount}
                loading={overviewLoading}
                onPlay={handlePlay}
                onOpenLibrary={openLibrary}
                onOpenFavorites={openFavorites}
                onOpenMediaType={changeMediaType}
                onImport={handleImport}
              />
            ) : activePage === 'analysis' ? (
              <ErrorBoundary scope="panel" title="文件分析模块出现异常">
              <FileAnalysis
                revision={[importing, refreshing, organizing, operationProgress?.kind ?? '', videoCount, folders.length, markedForDeletionCount].join(':')}
                unmountedDrives={unmountedDrives}
                onImport={handleImport}
                onOpenFolder={handleOpenFolder}
                onPlayFile={(file) => {
                  const matched = videos.find((item) => item.id === file.id);
                  const target: Video = matched ?? {
                    id: file.id,
                    folder_id: file.folderId ?? 0,
                    path: file.path,
                    name: file.name,
                    ext: file.ext,
                    size: file.bytes,
                    mtime: 0,
                    duration: null,
                    width: null,
                    height: null,
                    aspect_ratio: null,
                    thumbnail_path: null,
                    added_at: 0,
                    favorited: 0,
                    marked_for_deletion: file.marked ? 1 : 0,
                  };
                  void handlePlay(target, [target]);
                }}
                onCompressFile={(file) => {
                  const matched = videos.find((item) => item.id === file.id);
                  const target: Video = matched ?? {
                    id: file.id,
                    folder_id: file.folderId ?? 0,
                    path: file.path,
                    name: file.name,
                    ext: file.ext,
                    size: file.bytes,
                    mtime: 0,
                    duration: null,
                    width: null,
                    height: null,
                    aspect_ratio: null,
                    thumbnail_path: null,
                    added_at: 0,
                    favorited: 0,
                    marked_for_deletion: file.marked ? 1 : 0,
                  };
                  openCompressWorkbench([target], [target.id]);
                }}
                onToggleMarkForDeletion={async (fileId) => {
                  await handleMarkForDeletion(fileId);
                }}
                onOpenLibrary={(folder, kind) => {
                  setActivePage('library'); setMediaType(kind); setShowFavorited(false);
                  setShowFavoritedInList(true); setSelectedFolderIds(folder ? [folder.id] : []);
                  setSearch(''); setSidebarFolderTab('source'); setMergeSelectionMode(false);
                }}
              />
              </ErrorBoundary>
            ) : activePage === 'trim' || activePage === 'captions' ? null : activePage === 'health' ? (
              <ErrorBoundary scope="panel" title="健康中心模块出现异常">
              <LibraryHealth
                health={libraryHealth}
                error={healthError}
                loading={healthLoading}
                generatingThumbnails={generatingHealthThumbnails}
                changingThumbnailSpeed={changingHealthThumbnailSpeed}
                thumbnailProgress={healthThumbProgress}
                generatingMetadata={generatingHealthMetadata}
                metadataProgress={metadataProgress}
                onDismissMetadata={() => { if (!generatingHealthMetadata) setMetadataProgress(null); }}
                onDismissThumbnails={() => { if (!generatingHealthThumbnails) setHealthThumbProgress(null); }}
                onGenerateMetadata={() => { void handleGenerateHealthMetadata(); }}
                onRefresh={loadLibraryHealth}
                onGenerateThumbnails={() => { void handleGenerateHealthThumbnails(false); }}
                onGenerateThumbnailsBoost={() => { void handleGenerateHealthThumbnails(true); }}
                onSetThumbnailBoost={(boost) => { void handleSetHealthThumbnailBoost(boost); }}
                onOpenRecycleBin={openHealthRecycleBin}
                onOpenOrganizePreview={openHealthOrganizePreview}
                onLocateFailurePath={async (filePath) => {
                  const matched = await api.findVideoByPath(filePath);
                  if (!matched) {
                    notify('媒体库中未找到该文件记录，可能已被移除或位于离线磁盘。', 'warning');
                    return;
                  }
                  if (matched.marked_for_deletion === 1) {
                    setActivePage('trash');
                    notify('该文件当前位于回收站中。', 'info');
                    return;
                  }
                  setActivePage('library');
                  setMediaType('video');
                  setShowFavorited(false);
                  setShowFavoritedInList(true);
                  setViewMode('list');
                  setSearch(matched.name);
                  setSidebarFolderTab('source');
                  setMergeSelectionMode(false);
                  setBatchSelectionMode(false);
                  setStampMode(false);
                  setSelectedFolderIds(matched.folder_id != null ? [matched.folder_id] : []);
                }}
              />
              </ErrorBoundary>
            ) : activePage === 'trash' ? (
              <MarkedForDeletionManager onRefresh={refreshWorkspace} />
            ) : (
              <>
                <div className="library-list-header">
                  <LibraryToolbar
                    mediaType={mediaType}
                    showMediaTabs={mediaNavMode === 'toolbar' || !sidebarOpen}
                    onMediaTypeChange={changeMediaType}
                    audioCaptionFilter={audioCaptionFilter}
                    onAudioCaptionFilterChange={setAudioCaptionFilter}
                    filteredCount={visibleVideos.length}
                    videoCount={videoCount}
                    currentSizeLabel={formatFileSize(currentViewSize)}
                    sortBy={sortBy}
                    onSortByChange={setSortBy}
                    sortDir={sortDir}
                    onSortDirChange={setSortDir}
                    showFavorited={showFavorited}
                    onShowFavoritedChange={setShowFavorited}
                    favoritedCount={favoritedCount}
                    viewMode={viewMode}
                    onViewModeChange={setViewMode}
                    onOpenFeed={handleOpenFeed}
                    onShuffle={shuffleVideos}
                    onClearFilter={clearFilter}
                    showFavoritedInList={showFavoritedInList}
                    onShowFavoritedInListChange={setShowFavoritedInList}
                    fixedLayoutMode={fixedLayoutMode}
                    onFixedLayoutModeChange={handleFixedLayoutModeChange}
                    cardSize={cardSize}
                    onCardSizeChange={setCardSize}
                  batchActionAvailable={batchActionAvailable}
                  batchSelectionMode={batchSelectionMode}
                  onEnterBatchSelection={enterBatchSelection}
                  stampActionAvailable={batchActionAvailable && !showFavorited}
                  stampMode={stampMode}
                  onToggleStampMode={toggleStampMode}
                  mergeActionAvailable={mergeEntryVisible}
                  mergeSelectionMode={mergeSelectionMode}
                  onEnterMergeSelection={enterMergeSelection}
                  compressActionAvailable={mergeEntryVisible && visibleVideos.some((video) => isVideoFile(video.ext))}
                  onEnterCompress={() => openCompressWorkbench(visibleVideos.filter((video) => isVideoFile(video.ext)))}
                  audioCaptionWorkbenchAvailable={mediaType === 'audio'}
                  onOpenAudioCaptionWorkbench={() => openAudioCaptionWorkbench(selectedFolderIds.length === 1 ? selectedFolderIds[0] : null)}
                  />
                  <div className="content-heading">
                  <div className="content-heading-copy">
                    <span className="content-eyebrow">{showFavorited ? 'YOUR COLLECTION' : 'LIBRARY'}</span>
                    <h1>{currentViewTitle}</h1>
                    <p>{currentViewDescription}</p>
                  </div>
                  <div className="content-heading-meta">
                    <div className="content-stat"><strong>{visibleVideos.length.toLocaleString()}</strong><span>当前项目</span></div>
                    <div
                      className="content-stat content-stat-size"
                      title="当前筛选结果的文件总大小"
                    >
                      <strong>{formatFileSize(currentViewSize)}</strong><span>总大小</span>
                    </div>
                    {selectedFolderIds.length > 0 && <span className="active-filter-chip">已筛选 {selectedFolderIds.length} 个文件夹</span>}
                    {search && <span className="active-filter-chip">搜索中</span>}
                    {batchActionAvailable && !batchSelectionMode && !mergeSelectionMode && !stampMode && (
                      <button className="batch-action-button" onClick={enterBatchSelection} title={showFavorited ? '批量管理收藏' : '批量整理当前列表中的视频'}>
                        <ListChecks size={15} strokeWidth={1.9} />
                        <span>{showFavorited ? '批量管理' : '批量整理'}</span>
                      </button>
                    )}
                  </div>
                  </div>
                </div>
                  {showCategorizedOnlyNotice && (
                    <div className="organize-filter-notice" role="status">
                      <Info size={16} />
                      <div className="organize-filter-notice-copy">
                        <strong>这里不是空目录</strong>
                        <span>
                          当前目录共有 {categorizedVideoCount} 个视频，已全部完成分类；待整理列表暂不显示这些视频。
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSidebarFolderTab('preview');
                          setOrganizePreviewCategoryId(null);
                          void loadOrganizePreview();
                        }}
                      >
                        查看整理预览
                      </button>
                    </div>
                  )}
                  {showMarkedFilesNotice && (
                    <div className="organize-filter-notice" role="status">
                      <Trash2 size={16} />
                      <div className="organize-filter-notice-copy">
                        <strong>此目录有文件已移入回收站</strong>
                        <span>
                          当前目录中有视频已标记删除，已移入“回收站”，所以不会出现在当前列表中。
                          请在“回收站”中恢复或彻底删除；当目录内文件全部处理完后，空目录会一并从电脑中清理。
                        </span>
                      </div>
                      <button type="button" onClick={openRecycleBin}>打开回收站</button>
                    </div>
                  )}
                <VideoGrid
                  videos={layoutVideos}
                  contentTransitionKey={contentTransitionKey.toString()}
                  cardSize={cardSize}
                  onCardSizeChange={setCardSize}
                  cardSizeRange={[CARD_MIN, CARD_MAX]}
                  onPlay={handlePlay}
                  onToggleFavorite={handleToggleFavorite}
                  onBatchUnfavorite={handleBatchUnfavorite}
                  showFavorited={showFavorited}
                  onRegenerateThumbnail={handleRegenerateThumbnail}
                  regeneratingThumbnailIds={regeneratingThumbnailIds}
                  onMarkForDeletion={handleMarkForDeletion}
                  organizeCategories={organizeCategories}
                  onSetOrganizeCategory={handleSetOrganizeCategory}
                  onBatchSetOrganizeCategory={handleBatchSetOrganizeCategory}
                  onCreateOrganizeCategory={handleCreateOrganizeCategory}
                  selectionMode={batchSelectionMode}
                  selectedIds={batchSelectedIds}
                  onToggleSelect={toggleBatchSelection}
                  onSelectionModeChange={setBatchSelectionMode}
                  onSelectedIdsChange={setBatchSelectedIds}
                  stampMode={stampMode}
                  stampCategoryId={stampCategoryId}
                  onStampCategoryChange={setStampCategoryId}
                  onStampModeChange={setStampMode}
                  hiddenVideoIds={fixedLayoutMode ? locallyHiddenVideoIds : undefined}
                  categoryTooltipEnabled={categoryTooltipEnabled}
                  hoverPreviewEnabled={hoverPreviewEnabled}
                  viewMode={viewMode}
                  onCompressVideo={(video) => openCompressWorkbench([video], [video.id])}
                  onCompressVideos={(targets) => openCompressWorkbench(targets, targets.map((video) => video.id))}
                />
              </>
            )}
            {trimVisited && (
              <ErrorBoundary scope="panel" title="片头片尾工作台出现异常">
                <IntroOutroTrimView
                  folders={overviewFolders.length > 0 ? overviewFolders : visibleFolders}
                  hidden={activePage !== 'trim' || compressWorkbenchOpen}
                  onBackgroundStatusChange={setTrimBackgroundStatus}
                  onRefreshWorkspace={() => { void refreshWorkspace(); }}
                />
              </ErrorBoundary>
            )}
            {captionsVisited && (
              <ErrorBoundary scope="panel" title="音频转文字工作台出现异常">
                <AudioCaptionView
                  folders={overviewFolders.length > 0 ? overviewFolders : visibleFolders}
                  hidden={activePage !== 'captions' || compressWorkbenchOpen}
                  initialFolderId={captionsInitialFolderId}
                  captionTask={audioCaptionTask}
                  onPlayAudio={handlePlay}
                  onNotify={notify}
                  onRefreshWorkspace={() => { void refreshWorkspace(); }}
                />
              </ErrorBoundary>
            )}
          </main>
        </div>
      </div>

      {playingAudio && (
        <ErrorBoundary scope="panel" title="音乐播放器出现异常" onReset={() => setPlayingAudio(null)}>
          <MusicPlayer
            video={playingAudio}
            captionTask={audioCaptionTask}
            onOpenCaptionTask={() => setCaptionTaskOpen(true)}
            onOpenCaptionWorkbench={() => openAudioCaptionWorkbench(playingAudio.folder_id ?? null)}
            playlist={audioPlaylistSnapshot}
            minimized={audioMinimized}
            compactCorner={Boolean(readingText || readingComic)}
            liftAboveBar={batchSelectionMode || stampMode}
            onMinimize={() => setAudioMinimized(true)}
            onExpand={() => setAudioMinimized(false)}
            onSelectTrack={setPlayingAudio}
            onClose={() => {
              setPlayingAudio(null);
              setAudioMinimized(false);
              setAudioPlaylistSnapshot([]);
              void loadVideos();
              void loadOverview();
            }}
          />
        </ErrorBoundary>
      )}

      {audioCaptionTask && captionTaskOpen && <AudioCaptionTaskPanel task={audioCaptionTask}
        onClose={() => setCaptionTaskOpen(false)}
        onCancel={() => { void api.cancelAudioCaptionTask(audioCaptionTask.id); }}
        onDismiss={() => { void api.dismissAudioCaptionTask(audioCaptionTask.id); }}
        onRetry={trackPaths => { void api.retryAudioCaptionTask(audioCaptionTask.id, trackPaths); }}
        onRemoveItem={trackPath => { void api.removeAudioCaptionTaskItem(audioCaptionTask.id, trackPath); }}
        onOpenWorkbench={() => { setCaptionTaskOpen(false); openAudioCaptionWorkbench(null); }}
        onReveal={path => { void window.electronAPI?.openVideoDirectory(path); }} />}


      {mergeTaskOpen && <VideoMergeTaskPanel groups={mergeTaskGroups} progress={mergeProgress} busy={mergeBusy} onClose={closeMergeTask}
        cancelling={mergeCancelling} onCancel={cancelMergeTask} onRetry={retryMergeTask} onClear={clearFinishedMergeTasks}
        cleanupId={mergeCleanupId} onMarkSources={group => { void markMergeSources(group); }}
        onReveal={path => { void window.electronAPI?.openVideoDirectory(path); }}
        onPlay={path => { void api.playVideo(path, { alertOnError: false, playlistPaths: [path] }).then(result => {
          if (!result.success) notify(result.error ?? '无法播放合并成品', 'warning');
        }).catch(error => notify(String(error), 'warning')); }} />}

      {readingText && (
        <ErrorBoundary scope="panel" title="文本阅读器出现异常" onReset={() => setReadingText(null)}>
          <TextReader
            video={readingText}
            appTheme={theme}
            onClose={() => {
              setReadingText(null);
              void loadOverview();
            }}
          />
        </ErrorBoundary>
      )}

      {readingComic && (
        <ErrorBoundary scope="panel" title="漫画阅读器出现异常" onReset={() => setReadingComic(null)}>
          <ComicReader
            video={readingComic}
            onClose={() => {
              setReadingComic(null);
              void loadOverview();
            }}
          />
        </ErrorBoundary>
      )}

      {feedVideos && (
        <ShortsFeed
          videos={feedVideos}
          onClose={() => setFeedVideos(null)}
          onCaptureWallpaper={handleCaptureWallpaper}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          onClose={() => setSettingsOpen(false)}
          onImport={handleImport}
          importing={importing}
          importProgress={importProgress}
          onClearCache={handleClearCache}
          onClearPlaybackHistory={handleClearPlaybackHistory}
          onRefreshLibrary={handleRefreshImportedFolders}
          refreshing={refreshing}
          hiddenFolders={hiddenFolders}
          onRestoreHiddenFolder={handleRestoreHiddenFolder}
          onHideFolder={handleHideFolder}
          theme={theme}
          onThemeChange={changeTheme}
          backgroundImagePath={wallpaperPath}
          themePalette={themePalette}
          onThemePaletteChange={changeThemePalette}
          arinaPortraitPath={arinaPortraitPath}
          onSelectArinaPortrait={handleSelectArinaPortrait}
          onClearArinaPortrait={handleClearArinaPortrait}
          backgroundOpacity={wallpaperOpacity}
          onSelectBackground={handleSelectBackground}
          onClearBackground={handleClearBackground}
          onBackgroundOpacityChange={setWallpaperOpacity}
          settingsBackdropBlur={settingsBackdropBlur}
          onSettingsBackdropBlurChange={setSettingsBackdropBlur}
          transparencyAreas={transparencyAreas}
          onTransparencyAreasChange={setTransparencyAreas}
          mediaNavMode={mediaNavMode}
          onMediaNavModeChange={changeMediaNavMode}
          organizeCategories={organizeCategories}
          onCreateOrganizeCategory={handleCreateOrganizeCategory}
          onDeleteOrganizeCategory={handleDeleteOrganizeCategory}
          onBatchDeleteOrganizeCategories={handleBatchDeleteOrganizeCategories}
          onToggleOrganizeCategory={handleToggleOrganizeCategory}
          onReorderOrganizeCategories={handleReorderOrganizeCategories}
          organizeOutputPath={organizeOutputPath}
          onSelectOrganizeOutputFolder={handleSelectOrganizeOutputFolder}
          onClearOrganizeOutputFolder={handleClearOrganizeOutputFolder}
          onOrganizeFolder={handleOrganizeFolder}
          organizing={organizing}
          categoryTooltipEnabled={categoryTooltipEnabled}
          onCategoryTooltipEnabledChange={setCategoryTooltipEnabled}
          hoverPreviewEnabled={hoverPreviewEnabled}
          onHoverPreviewEnabledChange={setHoverPreviewEnabled}
        />
      )}
    </div>
  );
}

export default App;
