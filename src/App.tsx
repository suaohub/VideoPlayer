import { lazy, startTransition, Suspense, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import './themes.css';
import { revealApplication, setBootStage } from './bootTransition';
import { CONTENT_MIN_WIDTH } from './layout';
import { Video, Folder, ImportProgress, OperationProgress, VideoFilter, MediaType, MediaNavMode, RecentPlayback, ThumbnailProgress, TrimBackgroundStatus, BackgroundTaskKind } from './types';
import { api, IS_MOCK } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TaskCenter } from './components/TaskCenter';
import { Toolbar } from './components/Toolbar';
import { LibraryToolbar } from './components/LibraryToolbar';
import { AppSidebar, type AppPage } from './components/AppSidebar';
import { AudioCaptionTaskPanel, AudioCaptionTaskStatus } from './components/AudioCaptionTaskPanel';
import { VideoMergeTaskPanel } from './components/VideoMergeTaskPanel';
import type { AudioCaptionTask } from './types';
import { Overview } from './components/Overview';
import { formatBytes } from './formatBytes';
import type { CompressBackgroundStatus } from './components/VideoCompressView';
import { isMergeVideo, mergeVolume, selectedMergeVolume } from './mergeGroups';
import { useAppFeedback } from './components/AppFeedback';
import { isVideoFile } from './media';
import type { ThemePalette } from './themePalettes';
import { ThemeScene } from './components/ThemeScene';
import { ChristmasOverlay } from './components/ChristmasInteractive';
import {
  ThemeInteractiveOverlay,
  isPoeticInteractivePalette,
} from './components/ThemeInteractive';
import { isOrganizedVideo, needsOrganizingVideo } from './organizePaths';
import { CARD_MIN, CARD_MAX, usePreferences, type TransparencyAreas } from './hooks/usePreferences';
import { useThemeInteractiveState } from './hooks/useThemeInteractiveState';
import { useWindowChrome } from './hooks/useWindowChrome';
import { useLibraryHealth } from './hooks/useLibraryHealth';
import { useOrganizeWorkflow } from './hooks/useOrganizeWorkflow';
import { useMergeTasks } from './hooks/useMergeTasks';
import { useBackgroundEvents } from './hooks/useBackgroundEvents';
import { useLibraryActions } from './hooks/useLibraryActions';
import { Info, ListChecks, Trash2 } from 'lucide-react';
import './themePalettes.css';

// 按需懒加载重型工作台、阅读器与设置弹窗，显著缩小冷启动首屏 JS 体积。
const SettingsModal = lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const MusicPlayer = lazy(() => import('./components/MusicPlayer').then((m) => ({ default: m.MusicPlayer })));
const AudioCaptionView = lazy(() => import('./components/AudioCaptionView').then((m) => ({ default: m.AudioCaptionView })));
const TextReader = lazy(() => import('./components/TextReader').then((m) => ({ default: m.TextReader })));
const ComicReader = lazy(() => import('./components/ComicReader').then((m) => ({ default: m.ComicReader })));
const ShortsFeed = lazy(() => import('./components/ShortsFeed').then((m) => ({ default: m.ShortsFeed })));
const MarkedForDeletionManager = lazy(() => import('./components/MarkedForDeletionManager').then((m) => ({ default: m.MarkedForDeletionManager })));
const LibraryHealth = lazy(() => import('./components/LibraryHealth').then((m) => ({ default: m.LibraryHealth })));
const FileAnalysis = lazy(() => import('./components/FileAnalysis').then((m) => ({ default: m.FileAnalysis })));
const VideoMergeView = lazy(() => import('./components/VideoMergeView').then((m) => ({ default: m.VideoMergeView })));
const VideoCompressView = lazy(() => import('./components/VideoCompressView').then((m) => ({ default: m.VideoCompressView })));
const IntroOutroTrimView = lazy(() => import('./components/IntroOutroTrimView').then((m) => ({ default: m.IntroOutroTrimView })));
const VideoGrid = lazy(() => import('./components/VideoGrid').then((m) => ({ default: m.VideoGrid })));

export { CARD_MIN, CARD_MAX };
export type { TransparencyAreas };

function App() {
  const { confirm: confirmDialog, choose, notify } = useAppFeedback();
  const ask = useCallback((title: string, message: string, tone: 'info' | 'warning' | 'danger' = 'warning', confirmLabel?: string) => (
    confirmDialog({ title, message, tone, confirmLabel: confirmLabel ?? (tone === 'danger' ? '永久删除' : '继续') })
  ), [confirmDialog]);

  // 用户偏好与外观设置（持久化）
  const {
    theme,
    changeTheme,
    themePalette,
    changeThemePalette,
    cardSize,
    setCardSize,
    sidebarWidth,
    setSidebarWidth,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    viewMode,
    setViewMode,
    folderSortBy,
    setFolderSortBy,
    folderSortDir,
    setFolderSortDir,
    mediaNavMode,
    setMediaNavMode,
    categoryTooltipEnabled,
    setCategoryTooltipEnabled,
    hoverPreviewEnabled,
    setHoverPreviewEnabled,
    fixedLayoutMode,
    setFixedLayoutMode,
    wallpaperPath,
    wallpaperUrl,
    arinaPortraitPath,
    wallpaperOpacity,
    setWallpaperOpacity,
    settingsBackdropBlur,
    setSettingsBackdropBlur,
    transparencyAreas,
    setTransparencyAreas,
    organizeOutputPath,
    preferencesLoaded,
    setPreferencesLoaded,
    loadSavedPreferences,
    handleSelectBackground,
    handleClearBackground,
    handleCaptureWallpaper,
    handleSelectArinaPortrait,
    handleClearArinaPortrait,
    handleSelectOrganizeOutputFolder,
    handleClearOrganizeOutputFolder,
  } = usePreferences({ notify });

  // 主题互动彩蛋（圣诞与 7 套诗意主题）
  const {
    xmasLightMode,
    xmasSleighRunId,
    setXmasSleighRunId,
    xmasBurst,
    triggerXmasBurst,
    cycleXmasLightMode,
    poeticFxMode,
    poeticSummonRunId,
    setPoeticSummonRunId,
    poeticBurst,
    triggerPoeticBurst,
    cyclePoeticFxMode,
  } = useThemeInteractiveState({ themePalette, notify });

  const handleThemePaletteChange = useCallback((nextPalette: ThemePalette) => {
    if (nextPalette === themePalette) return;
    changeThemePalette(nextPalette);
    if (nextPalette === 'christmas') {
      window.setTimeout(() => {
        triggerXmasBurst(window.innerWidth * 0.5, window.innerHeight * 0.38, '🎄 圣诞夜语已点亮！点左侧迷你圣诞树可摇树放礼花、切灯效、召唤雪橇');
      }, 220);
    }
  }, [themePalette, changeThemePalette, triggerXmasBurst]);

  // 桌面窗口、侧栏拖拽缩放与可移动磁盘状态
  const {
    sidebarOpen,
    setSidebarOpen,
    sidebarResizing,
    startSidebarResize,
    isMaximized,
    isFullscreen,
    isViewportFullscreen,
    unmountedDrives,
    isUnmountedPath,
    handleMinimize,
    handleToggleMaximize,
  } = useWindowChrome({ sidebarWidth, setSidebarWidth });

  // 媒体库核心数据
  const [videos, setVideos] = useState<Video[]>([]);
  const [markedVideosInView, setMarkedVideosInView] = useState(0);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [hiddenFolders, setHiddenFolders] = useState<Folder[]>([]);
  const [videoCount, setVideoCount] = useState(0);

  // 筛选与视图状态
  const [selectedFolderIds, setSelectedFolderIds] = useState<number[]>([]);
  const [mediaType, setMediaType] = useState<MediaType>('video');
  const [audioCaptionFilter, setAudioCaptionFilter] = useState<'all' | 'with' | 'without'>('all');
  const [search, setSearch] = useState('');
  const [showFavorited, setShowFavorited] = useState(false);
  const [showFavoritedInList, setShowFavoritedInList] = useState(true);
  const [favoritedCount, setFavoritedCount] = useState(0);
  const [markedForDeletionCount, setMarkedForDeletionCount] = useState(0);
  const [locallyHiddenVideoIds, setLocallyHiddenVideoIds] = useState<Set<number>>(new Set());

  // 弹窗、进度与工作台状态
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [thumbProgress, setThumbProgress] = useState<ThumbnailProgress | null>(null);
  const [operationProgress, setOperationProgress] = useState<OperationProgress | null>(null);
  const [bootContentReady, setBootContentReady] = useState(false);

  // 播放器与阅读器
  const [playingAudio, setPlayingAudio] = useState<Video | null>(null);
  const [audioMinimized, setAudioMinimized] = useState(false);
  const [audioPlaylistSnapshot, setAudioPlaylistSnapshot] = useState<Video[]>([]);
  const [readingText, setReadingText] = useState<Video | null>(null);
  const [readingComic, setReadingComic] = useState<Video | null>(null);
  const [feedVideos, setFeedVideos] = useState<Video[] | null>(null);

  // 批量选择、盖章分类、合并与压缩工作台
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

  const [audioCaptionTask, setAudioCaptionTask] = useState<AudioCaptionTask | null>(null);
  const [captionTaskOpen, setCaptionTaskOpen] = useState(false);

  // 页面导航与概览数据
  const [activePage, setActivePage] = useState<AppPage>('overview');
  const [trimVisited, setTrimVisited] = useState(false);
  const [trimBackgroundStatus, setTrimBackgroundStatus] = useState<TrimBackgroundStatus | null>(null);
  const [captionsVisited, setCaptionsVisited] = useState(false);
  const [captionsInitialFolderId, setCaptionsInitialFolderId] = useState<number | null>(null);
  const [sidebarFolderTab, setSidebarFolderTab] = useState<'source' | 'preview'>('source');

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

  const overviewRequestId = useRef(0);
  const overviewLoadedRef = useRef(false);
  const videosRequestId = useRef(0);
  const loadedVideosFilterKeyRef = useRef<string | null>(null);
  const [contentTransitionKey, setContentTransitionKey] = useState(0);
  const initializationStarted = useRef(false);

  // 健康中心与后台元数据/缩略图控制
  const {
    libraryHealth,
    setLibraryHealth,
    healthLoading,
    healthError,
    setHealthError,
    healthThumbProgress,
    setHealthThumbProgress,
    generatingHealthThumbnails,
    setGeneratingHealthThumbnails,
    changingHealthThumbnailSpeed,
    generatingHealthMetadata,
    metadataProgress,
    setMetadataProgress,
    loadLibraryHealth,
    handleGenerateHealthThumbnails,
    handleSetHealthThumbnailBoost,
    handleGenerateHealthMetadata,
  } = useLibraryHealth({ notify });

  // 刷新目录树与核心计数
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
      markedForDeletion: false,
      mediaType,
      sortBy,
      sortDir,
    };
    try {
      const [list, markedList] = await Promise.all([
        api.getVideos(filter),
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
      startTransition(() => {
        if (shouldAnimateContentSwap) {
          setContentTransitionKey((value) => value + 1);
        }
        setVideos(list);
        setMarkedVideosInView(markedList.length > 0 ? 1 : 0);
        setLocallyHiddenVideoIds(new Set());
      });
    } catch (error) {
      if (requestId === videosRequestId.current) {
        console.error('[library] failed to load videos:', error);
        notify(`媒体库加载失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
      }
    }
  }, [notify, selectedFolderIds, search, showFavorited, showFavoritedInList, mediaType, sortBy, sortDir]);

  // 概览页按需加载摘要数据：仅首次冷加载展示 loading，后续静默原地刷新避免下方区块上下抖动。
  const loadOverview = useCallback(async () => {
    const requestId = ++overviewRequestId.current;
    if (!overviewLoadedRef.current) setOverviewLoading(true);
    try {
      const [recentPlayback, recentAdded, favorites, totalVideos, videoFolders, totalFavorites] = await Promise.all([
        api.getRecentPlayback(100),
        api.getVideos({ mediaType: 'video', sortBy: 'added', sortDir: 'desc', markedForDeletion: false, limit: 100 }),
        api.getVideos({ mediaType: 'video', favorited: true, sortBy: 'added', sortDir: 'desc', markedForDeletion: false, limit: 100 }),
        api.getVideoCount('video'),
        api.getFolderTree('video'),
        api.getFavoritedCount('video'),
      ]);
      if (requestId !== overviewRequestId.current) return;
      overviewLoadedRef.current = true;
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

  // 分类整理工作流
  const {
    organizeCategories,
    organizePreviewVideos,
    setOrganizePreviewVideos,
    organizePreviewLoading,
    organizePreviewCategoryId,
    setOrganizePreviewCategoryId,
    organizing,
    loadOrganizePreview,
    refreshOrganizeCategories,
    handleSetOrganizeCategory,
    handleBatchSetOrganizeCategory,
    handleCreateOrganizeCategory,
    handleDeleteOrganizeCategory,
    handleBatchDeleteOrganizeCategories,
    handleToggleOrganizeCategory,
    handleReorderOrganizeCategories,
    handleOrganizeFolder,
  } = useOrganizeWorkflow({
    videos,
    setVideos,
    organizeOutputPath,
    setSelectedFolderIds,
    setSidebarFolderTab,
    setStampCategoryId,
    setOperationProgress,
    setImportProgress,
    loadVideos,
    refreshAll,
    loadOverview,
    ask,
    notify,
  });

  const refreshVisibleData = useCallback(async () => {
    await refreshAll();
    await loadVideos();
    await loadOrganizePreview();
  }, [refreshAll, loadVideos, loadOrganizePreview]);

  const refreshWorkspace = useCallback(async () => {
    await refreshVisibleData();
    await loadOverview();
  }, [refreshVisibleData, loadOverview]);

  const loadAllVideos = useCallback(async () => {
    await refreshAll();
    const list = await api.getVideos({ mediaType, markedForDeletion: false });
    setVideos(list);
    setLocallyHiddenVideoIds(new Set());
    await loadOrganizePreview();
  }, [refreshAll, mediaType, loadOrganizePreview]);

  // 主进程推送事件统一订阅（元数据、缩略图、导入、播放器退出、后台任务中心、目录自动监听、音频字幕）
  const { backgroundTasks } = useBackgroundEvents({
    activePage,
    mediaType,
    settingsOpen,
    setVideos,
    setOverviewRecentAdded,
    setOverviewFavorites,
    setOverviewRecentPlayback,
    setFavoritedCount,
    setMarkedForDeletionCount,
    setImporting,
    setImportProgress,
    setThumbProgress,
    setOperationProgress,
    setHealthThumbProgress,
    setGeneratingHealthThumbnails,
    setAudioCaptionTask,
    setCaptionTaskOpen,
    loadVideos,
    loadOverview,
    loadLibraryHealth,
    refreshWorkspace,
    notify,
  });

  // 切换媒体分类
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
  }, [hideCompressWorkbench, mediaNavMode, setOrganizePreviewCategoryId, setSortBy]);

  const changeMediaNavMode = useCallback((nextMode: MediaNavMode) => {
    if (nextMode === mediaNavMode) return;
    setMediaNavMode(nextMode);
    if (nextMode === 'sidebar') {
      setSelectedFolderIds([]);
    }
  }, [mediaNavMode, setMediaNavMode]);

  // 冷启动初始化：并行读取偏好 + 首屏数据，完成后再揭示主界面
  useEffect(() => {
    if (initializationStarted.current) return;
    initializationStarted.current = true;
    const splashStartedAt = performance.getEntriesByName('medianest-boot-start')[0]?.startTime ?? performance.now();
    let splashFinished = false;
    const finishSplash = (initializationFailed = false) => {
      if (splashFinished) return;
      splashFinished = true;
      setBootStage('ready', initializationFailed ? '部分内容暂未载入，正在进入主界面' : undefined);
      const minimumSplashDuration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1500;
      const remaining = Math.max(0, minimumSplashDuration - (performance.now() - splashStartedAt));
      window.setTimeout(() => {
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
      const { resolvedMediaNavMode } = await loadSavedPreferences();
      folderTreeScopeRef.current = `${resolvedMediaNavMode}:video`;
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
    if (preferencesLoaded && bootContentReady && activePage === 'overview') {
      void loadOverview();
    }
  }, [activePage, bootContentReady, loadOverview, preferencesLoaded, unmountedDrives]);

  useEffect(() => {
    if (preferencesLoaded && bootContentReady && activePage === 'health') {
      void loadLibraryHealth(true);
    }
  }, [activePage, bootContentReady, loadLibraryHealth, preferencesLoaded]);

  useEffect(() => {
    const nextScope = `${mediaNavMode}:${mediaType}`;
    if (!preferencesLoaded || !bootContentReady || folderTreeScopeRef.current === nextScope) return;
    folderTreeScopeRef.current = nextScope;
    void refreshAll();
  }, [bootContentReady, mediaNavMode, mediaType, preferencesLoaded, refreshAll]);

  // 过滤条件变化时重新加载（跳过冷启动首次）
  const initialVideosLoadedRef = useRef(false);
  useEffect(() => {
    if (!bootContentReady) return;
    if (!initialVideosLoadedRef.current) {
      initialVideosLoadedRef.current = true;
      return;
    }
    void loadVideos();
  }, [bootContentReady, loadVideos]);

  // 计算当前视图中实际可见的视频列表与合并候选集
  const previewVideos = organizePreviewVideos.filter((video) => (
    isVideoFile(video.ext) && video.organize_category_id != null
    && (organizePreviewCategoryId == null || video.organize_category_id === organizePreviewCategoryId)
  ));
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
  const visibleFolders = unmountedDrives.length === 0 ? folders : folders.filter((folder) => !isUnmountedPath(folder.path));

  // 视频合并队列与状态
  const mergeScopeVolume = selectedMergeVolume(selectedFolderIds, folders);
  const mergeCandidates = useMemo(
    () => visibleVideos.filter((video) => isMergeVideo(video) && mergeVolume(video.path) === mergeScopeVolume),
    [visibleVideos, mergeScopeVolume],
  );
  const mergeEntryVisible = activePage === 'library' && sidebarFolderTab === 'source' && !showFavorited && (mediaType === 'all' || mediaType === 'video');
  const mergeAvailable = mergeEntryVisible && mergeScopeVolume !== null && mergeCandidates.length >= 2;
  const mergeScopeKey = JSON.stringify([selectedFolderIds, mediaType, search, showFavoritedInList, sidebarFolderTab]);
  const showMergeWorkbench = mergeSelectionMode && mergeEntryVisible && mergeDraftScope === mergeScopeKey;

  useEffect(() => {
    if (mergeDraftScope !== null && (!mergeEntryVisible || mergeDraftScope !== mergeScopeKey)) {
      setMergeDraftScope(null);
    }
  }, [mergeDraftScope, mergeEntryVisible, mergeScopeKey]);

  const {
    mergeBusy,
    mergeProgress,
    mergeTaskState,
    mergeTaskStatusDismissed,
    setMergeTaskStatusDismissed,
    mergeTaskOpen,
    setMergeTaskOpen,
    closeMergeTask,
    mergeTaskGroups,
    liveMergeTasks,
    queuedMergePaths,
    activeMergeProgress,
    mergeCancelling,
    mergeCleanupId,
    handleMerge,
    cancelMergeTask,
    retryMergeTask,
    clearFinishedMergeTasks,
    markMergeSources,
  } = useMergeTasks({
    mergeAvailable,
    mergeCandidates,
    confirmDialog,
    notify,
    refreshWorkspace,
  });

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
      void loadLibraryHealth(true);
    }
  }, [compressWorkbench, hideCompressWorkbench, loadLibraryHealth, notify, openAudioCaptionWorkbench, setMergeTaskOpen]);

  // 媒体库操作（导入、刷新、播放分发、清理数据、目录管理、收藏与标删）
  const {
    regeneratingThumbnailIds,
    handleOpenFeed,
    handleImport,
    handleRegenerateThumbnail,
    handleClose,
    clearFilter,
    handleRefreshImportedFolders,
    shuffleVideos,
    handlePlay,
    handleClearPlaybackHistory,
    handleClearCache,
    handleDeleteFolder,
    handleOpenFolder,
    handleToggleFolderLocked,
    handleHideFolder,
    handleRestoreHiddenFolder,
    handleDeleteFoldersFromDisk,
    handleDeleteUnfavoritedVideos,
    handleToggleFavorite,
    handleBatchUnfavorite,
    handleMarkForDeletion,
  } = useLibraryActions({
    videos,
    setVideos,
    folders,
    setFolders,
    setHiddenFolders,
    setVideoCount,
    setFavoritedCount,
    setMarkedForDeletionCount,
    setMarkedVideosInView,
    setLocallyHiddenVideoIds,
    selectedFolderIds,
    setSelectedFolderIds,
    search,
    setSearch,
    sortBy,
    sortDir,
    showFavorited,
    setShowFavorited,
    showFavoritedInList,
    setShowFavoritedInList,
    setAudioCaptionFilter,
    fixedLayoutMode,
    importing,
    setImporting,
    refreshing,
    setRefreshing,
    setImportProgress,
    setOperationProgress,
    playingAudio,
    setPlayingAudio,
    setAudioMinimized,
    setAudioPlaylistSnapshot,
    setReadingText,
    setReadingComic,
    setFeedVideos,
    setSettingsOpen,
    setOrganizePreviewVideos,
    setOrganizePreviewCategoryId,
    setOverviewRecentPlayback,
    setOverviewRecentAdded,
    setOverviewFavorites,
    setOverviewVideoCount,
    setOverviewFolderCount,
    setOverviewFavoriteCount,
    setOverviewFolders,
    overviewRequestId,
    setLibraryHealth,
    setHealthError,
    compressBackgroundStatus,
    liveMergeTaskCount: liveMergeTasks.length,
    trimBackgroundStatus,
    audioCaptionTask,
    organizing,
    refreshAll,
    refreshVisibleData,
    loadAllVideos,
    loadOverview,
    ask,
    confirmDialog,
    choose,
    notify,
  });

  // 页面导航 helpers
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
    if (!next) await loadVideos();
    setFixedLayoutMode(next);
  }, [fixedLayoutMode, loadVideos, setFixedLayoutMode]);

  const batchOrganizeAvailable = activePage === 'library'
    && sidebarFolderTab === 'source'
    && (mediaType === 'all' || mediaType === 'video')
    && !showFavorited
    && visibleVideos.some((video) => isVideoFile(video.ext));
  const batchFavoritesAvailable = activePage === 'library'
    && showFavorited
    && visibleVideos.length > 0;
  const batchActionAvailable = batchOrganizeAvailable || batchFavoritesAvailable;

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
      notify(
        !selectedFolderIds.length
          ? '请先在左侧选一个视频目录，再打开视频合并。'
          : !mergeScopeVolume
            ? '请选择同一盘符下的目录，暂不支持跨盘选素材。'
            : '当前筛选结果里至少需要两个视频。',
        'info',
      );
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
          captionTaskStatus={audioCaptionTask && !backgroundTasks.some((task) => task.kind === 'caption') && (
            <AudioCaptionTaskStatus
              task={audioCaptionTask}
              onOpen={() => setCaptionTaskOpen(true)}
              onDismiss={() => { void api.dismissAudioCaptionTask(audioCaptionTask.id); }}
            />
          )}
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
            <AppSidebar
              sidebarWidth={sidebarWidth}
              sidebarResizing={sidebarResizing}
              onCloseSidebar={() => setSidebarOpen(false)}
              onStartResize={startSidebarResize}
              activePage={activePage}
              showFavorited={showFavorited}
              compressWorkbenchActive={Boolean(compressWorkbench)}
              compressWorkbenchOpen={compressWorkbenchOpen}
              compressBackgroundStatus={compressBackgroundStatus}
              trimBackgroundStatus={trimBackgroundStatus}
              audioCaptionTask={audioCaptionTask}
              overviewVideoCount={overviewVideoCount}
              videoCount={videoCount}
              overviewFavoriteCount={overviewFavoriteCount}
              favoritedCount={favoritedCount}
              overviewFolderCount={overviewFolderCount}
              markedForDeletionCount={markedForDeletionCount}
              mediaNavMode={mediaNavMode}
              mediaType={mediaType}
              sidebarFolderTab={sidebarFolderTab}
              folderSortBy={folderSortBy}
              folderSortDir={folderSortDir}
              overviewFolders={overviewFolders}
              visibleFolders={visibleFolders}
              selectedFolderIds={selectedFolderIds}
              organizePreviewVideos={organizePreviewVideos}
              organizeCategories={organizeCategories}
              organizePreviewCategoryId={organizePreviewCategoryId}
              organizePreviewLoading={organizePreviewLoading}
              themePalette={themePalette}
              xmasLightMode={xmasLightMode}
              poeticFxMode={poeticFxMode}
              musicPlaying={Boolean(playingAudio)}
              onOpenOverview={openOverview}
              onOpenLibrary={openLibrary}
              onOpenFavorites={openFavorites}
              onOpenAnalysis={() => { hideCompressWorkbench(); setMergeSelectionMode(false); setSidebarFolderTab('source'); setActivePage('analysis'); }}
              onOpenTrim={() => { hideCompressWorkbench(); setMergeSelectionMode(false); setSidebarFolderTab('source'); setActivePage('trim'); }}
              onOpenCaptions={() => openAudioCaptionWorkbench(null)}
              onOpenCompressWorkbench={() => {
                setMergeSelectionMode(false);
                setSidebarFolderTab('source');
                setCompressWorkbenchOpen(true);
              }}
              onChangeMediaType={changeMediaType}
              onSelectSourceFolderTab={() => {
                setSidebarFolderTab('source');
                setOrganizePreviewCategoryId(null);
              }}
              onSelectPreviewFolderTab={() => {
                setSidebarFolderTab('preview');
                setActivePage('library');
                setMediaType('video');
                setShowFavorited(false);
                setShowFavoritedInList(true);
                setSelectedFolderIds([]);
                setOrganizePreviewCategoryId(null);
                void loadOrganizePreview();
              }}
              onFolderSortByChange={setFolderSortBy}
              onToggleFolderSortDir={() => setFolderSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))}
              onFolderSelectionChange={(ids) => {
                hideCompressWorkbench();
                setMergeSelectionMode(false);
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
              onToggleFolderLocked={handleToggleFolderLocked}
              onSelectPreviewCategory={setOrganizePreviewCategoryId}
              onCycleXmasLightMode={cycleXmasLightMode}
              onTriggerXmasBurst={(x, y, wish) => triggerXmasBurst(x, y, wish)}
              onSummonXmasSleigh={() => {
                setXmasSleighRunId((id) => id + 1);
                notify('🦌 鲁道夫正拉着圣诞老人雪橇飞来，快点击捕捉彩蛋！', 'info');
              }}
              onCyclePoeticFxMode={cyclePoeticFxMode}
              onTriggerPoeticBurst={(x, y, wish) => triggerPoeticBurst(x, y, wish)}
              onSummonPoeticFlyer={(notice) => {
                setPoeticSummonRunId((id) => id + 1);
                if (notice) notify(notice, 'info');
              }}
              onNotify={notify}
              onOpenHealth={openHealth}
              onOpenRecycleBin={openRecycleBin}
            />
          )}

          <main className="library-main" style={{ minWidth: CONTENT_MIN_WIDTH }}>
            <Suspense fallback={null}>
            {mergeEntryVisible && mergeDraftScope === mergeScopeKey && (
              <VideoMergeView
                key={mergeScopeKey}
                hidden={!showMergeWorkbench || compressWorkbenchOpen}
                videos={mergeCandidates}
                onPlay={handlePlay}
                onMerge={handleMerge}
                task={{ state: mergeTaskStatusDismissed ? 'idle' : mergeTaskState, count: liveMergeTasks.length, progress: activeMergeProgress, onOpen: () => setMergeTaskOpen(true), onDismiss: () => setMergeTaskStatusDismissed(true) }}
                queuedPaths={queuedMergePaths}
                cancelling={mergeCancelling || mergeCleanupId != null}
                onCancel={() => setMergeSelectionMode(false)}
                onChooseOutput={IS_MOCK ? undefined : api.selectMergeOutputFolder}
              />
            )}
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
                  onRefresh={() => { void loadLibraryHealth(false); }}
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
                    currentSizeLabel={formatBytes(currentViewSize)}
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
                      <div className="content-stat content-stat-size" title="当前筛选结果的文件总大小">
                        <strong>{formatBytes(currentViewSize)}</strong><span>总大小</span>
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
            </Suspense>
          </main>
        </div>
      </div>

      <Suspense fallback={null}>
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

      {audioCaptionTask && captionTaskOpen && (
        <AudioCaptionTaskPanel
          task={audioCaptionTask}
          onClose={() => setCaptionTaskOpen(false)}
          onCancel={() => { void api.cancelAudioCaptionTask(audioCaptionTask.id); }}
          onDismiss={() => { void api.dismissAudioCaptionTask(audioCaptionTask.id); }}
          onRetry={(trackPaths) => { void api.retryAudioCaptionTask(audioCaptionTask.id, trackPaths); }}
          onRemoveItem={(trackPath) => { void api.removeAudioCaptionTaskItem(audioCaptionTask.id, trackPath); }}
          onOpenWorkbench={() => { setCaptionTaskOpen(false); openAudioCaptionWorkbench(null); }}
          onReveal={(path) => { void window.electronAPI?.openVideoDirectory(path); }}
        />
      )}

      {mergeTaskOpen && (
        <VideoMergeTaskPanel
          groups={mergeTaskGroups}
          progress={mergeProgress}
          busy={mergeBusy}
          onClose={closeMergeTask}
          cancelling={mergeCancelling}
          onCancel={cancelMergeTask}
          onRetry={retryMergeTask}
          onClear={clearFinishedMergeTasks}
          cleanupId={mergeCleanupId}
          onMarkSources={(group) => { void markMergeSources(group); }}
          onReveal={(path) => { void window.electronAPI?.openVideoDirectory(path); }}
          onPlay={(path) => {
            void api.playVideo(path, { alertOnError: false, playlistPaths: [path] }).then((result) => {
              if (!result.success) notify(result.error ?? '无法播放合并成品', 'warning');
            }).catch((error) => notify(String(error), 'warning'));
          }}
        />
      )}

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
          onThemePaletteChange={handleThemePaletteChange}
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
      </Suspense>
    </div>
  );
}

export default App;
