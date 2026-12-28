import { useState, useEffect, useCallback, useRef, type SetStateAction } from 'react';
import './themes.css';
import { Video, ImportProgress, OperationProgress, MediaType, ThumbnailProgress, TrimBackgroundStatus, BackgroundTaskKind } from './types';
import { api, IS_MOCK } from './api';
import { TaskCenter } from './components/TaskCenter';
import { ThemeFxToolbarControl } from './components/ThemeFxToolbarControl';
import { Toolbar } from './components/Toolbar';
import { AppSidebar } from './components/AppSidebar';
import { AppMainView } from './components/AppMainView';
import { AppOverlays } from './components/AppOverlays';
import { AppShellBackdrop } from './components/AppShellBackdrop';
import { AudioCaptionTaskStatus } from './components/AudioCaptionTaskPanel';
import type { AudioCaptionTask } from './types';
import { useAppFeedback } from './components/AppFeedback';
import { isComicExt } from './media';
import type { ThemePalette } from './themePalettes';
import { CARD_MIN, CARD_MAX, usePreferences, type TransparencyAreas } from './hooks/usePreferences';
import { useThemeInteractiveState } from './hooks/useThemeInteractiveState';
import { useWindowChrome } from './hooks/useWindowChrome';
import { useLibraryHealth } from './hooks/useLibraryHealth';
import { useLibraryData } from './hooks/useLibraryData';
import { useOrganizeWorkflow } from './hooks/useOrganizeWorkflow';
import { useMergeTasks } from './hooks/useMergeTasks';
import { useBackgroundEvents } from './hooks/useBackgroundEvents';
import { useLibraryActions } from './hooks/useLibraryActions';
import { useLibrarySelection } from './hooks/useLibrarySelection';
import { useLibraryDerivedView } from './hooks/useLibraryDerivedView';
import { useAppNavigation } from './hooks/useAppNavigation';
import { useAppBoot } from './hooks/useAppBoot';
import { useCollections } from './hooks/useCollections';
import './themePalettes.css';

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
    wallpaperOpacity,
    setWallpaperOpacity,
    themeBackdropOpacity,
    setThemeBackdropOpacity,
    themeBackdropBlur,
    setThemeBackdropBlur,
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
    handleSelectOrganizeOutputFolder,
    handleClearOrganizeOutputFolder,
  } = usePreferences({ notify });

  // 主题互动彩蛋（圣诞夜语与东方水墨）
  const themeFx = useThemeInteractiveState({ themePalette, notify });

  const handleThemePaletteChange = useCallback((nextPalette: ThemePalette) => {
    if (nextPalette === themePalette) return;
    changeThemePalette(nextPalette);
    if (nextPalette === 'christmas') {
      window.setTimeout(() => {
        themeFx.triggerXmasBurst(window.innerWidth * 0.5, window.innerHeight * 0.38, '🎄 圣诞夜语已点亮！点右上角「圣诞夜语」可摇树放礼花、切灯效、召唤雪橇');
      }, 220);
    }
  }, [themePalette, changeThemePalette, themeFx]);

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

  // 筛选与视图状态
  const [selectedFolderIds, setSelectedFolderIds] = useState<number[]>([]);
  const [mediaType, setMediaType] = useState<MediaType>('video');
  const [audioCaptionFilter, setAudioCaptionFilter] = useState<'all' | 'with' | 'without'>('all');
  const [search, setSearch] = useState('');
  const [showFavorited, setShowFavorited] = useState(false);
  const [showFavoritedInList, setShowFavoritedInList] = useState(true);

  // 媒体库列表、目录树与概览摘要数据
  const {
    videos,
    setVideos,
    markedVideosInView,
    setMarkedVideosInView,
    folders,
    setFolders,
    hiddenFolders,
    setHiddenFolders,
    videoCount,
    setVideoCount,
    favoritedCount,
    setFavoritedCount,
    markedForDeletionCount,
    setMarkedForDeletionCount,
    locallyHiddenVideoIds,
    setLocallyHiddenVideoIds,
    overviewRecentPlayback,
    setOverviewRecentPlayback,
    overviewRecentAdded,
    setOverviewRecentAdded,
    overviewFavorites,
    setOverviewFavorites,
    overviewVideoCount,
    setOverviewVideoCount,
    overviewFolderCount,
    setOverviewFolderCount,
    overviewFavoriteCount,
    setOverviewFavoriteCount,
    overviewFolders,
    setOverviewFolders,
    overviewLoading,
    overviewRequestId,
    contentTransitionKey,
    folderTreeScopeRef,
    refreshAll,
    loadVideos,
    loadOverview,
  } = useLibraryData({
    mediaType,
    mediaNavMode,
    selectedFolderIds,
    search,
    showFavorited,
    showFavoritedInList,
    sortBy,
    sortDir,
    isUnmountedPath,
    notify,
  });

  // 弹窗、进度与工作台状态
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [blindBoxOpen, setBlindBoxOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [thumbProgress, setThumbProgress] = useState<ThumbnailProgress | null>(null);
  const [operationProgress, setOperationProgress] = useState<OperationProgress | null>(null);

  // 播放器与阅读器
  const [playingAudio, setPlayingAudio] = useState<Video | null>(null);
  const [audioMinimized, setAudioMinimized] = useState(false);
  const [audioPlaylistSnapshot, setAudioPlaylistSnapshot] = useState<Video[]>([]);
  const [readingText, setReadingText] = useState<Video | null>(null);
  const [readingComic, setReadingComic] = useState<Video | null>(null);
  const [feedVideos, setFeedVideos] = useState<Video[] | null>(null);

  const [audioCaptionTask, setAudioCaptionTask] = useState<AudioCaptionTask | null>(null);
  const [captionTaskOpen, setCaptionTaskOpen] = useState(false);
  const [trimBackgroundStatus, setTrimBackgroundStatus] = useState<TrimBackgroundStatus | null>(null);
  const [analysisDuplicateFocusKey, setAnalysisDuplicateFocusKey] = useState(0);

  const hideCompressWorkbenchRef = useRef<() => void>(() => {});
  const setMergeSelectionModeRef = useRef<(active: boolean) => void>(() => {});
  const setBatchSelectionModeRef = useRef<(active: boolean) => void>(() => {});
  const setStampModeRef = useRef<(active: boolean) => void>(() => {});
  const setStampCategoryIdRef = useRef<(id: number | null) => void>(() => {});
  const setSidebarFolderTabRef = useRef<(tab: SetStateAction<'source' | 'preview'>) => void>(() => {});

  // 健康中心与后台元数据/缩略图控制
  const health = useLibraryHealth({ notify });

  // 分类整理工作流
  const organize = useOrganizeWorkflow({
    videos,
    setVideos,
    organizeOutputPath,
    setSelectedFolderIds,
    setSidebarFolderTab: (tab) => setSidebarFolderTabRef.current(tab),
    setStampCategoryId: (value) => setStampCategoryIdRef.current(typeof value === 'function' ? value(null) : value),
    setOperationProgress,
    setImportProgress,
    loadVideos,
    refreshAll,
    loadOverview,
    ask,
    notify,
  });

  // 跨目录自定义合集与歌单
  const col = useCollections({ search, ask, notify });

  const { loadOrganizePreview } = organize;
  const { refreshCollections, loadCollectionVideos, activeCollectionId } = col;

  const refreshVisibleData = useCallback(async () => {
    await refreshAll();
    await loadVideos();
    await loadOrganizePreview();
    await refreshCollections();
    if (activeCollectionId != null) {
      await loadCollectionVideos(activeCollectionId, search);
    }
  }, [refreshAll, loadVideos, loadOrganizePreview, refreshCollections, loadCollectionVideos, activeCollectionId, search]);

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
  }, [refreshAll, mediaType, setVideos, setLocallyHiddenVideoIds, loadOrganizePreview]);

  // 页面导航与视图切换
  const nav = useAppNavigation({
    mediaType,
    mediaNavMode,
    showFavorited,
    selectedFolderIds,
    search,
    organizePreviewCategoryId: organize.organizePreviewCategoryId,
    activeCollection: col.activeCollection,
    setActiveCollectionId: col.setActiveCollectionId,
    hideCompressWorkbenchRef,
    setMergeSelectionModeRef,
    setBatchSelectionModeRef,
    setStampModeRef,
    setMediaType,
    setMediaNavMode,
    setAudioCaptionFilter,
    setSortBy,
    setShowFavorited,
    setShowFavoritedInList,
    setSelectedFolderIds,
    setSearch,
    setViewMode,
    setOrganizePreviewCategoryId: organize.setOrganizePreviewCategoryId,
    loadOrganizePreview: organize.loadOrganizePreview,
    notify,
  });
  setSidebarFolderTabRef.current = nav.setSidebarFolderTab;

  // 主进程推送事件统一订阅（元数据、缩略图、导入、播放器退出、后台任务中心、目录自动监听、音频字幕）
  const { backgroundTasks, autoShutdown, setAutoShutdown } = useBackgroundEvents({
    activePage: nav.activePage,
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
    setHealthThumbProgress: health.setHealthThumbProgress,
    setGeneratingHealthThumbnails: health.setGeneratingHealthThumbnails,
    setAudioCaptionTask,
    setCaptionTaskOpen,
    loadVideos,
    loadOverview,
    loadLibraryHealth: health.loadLibraryHealth,
    refreshWorkspace,
    notify,
  });

  // 冷启动初始化、概览/健康/筛选联动刷新
  useAppBoot({
    activePage: nav.activePage,
    mediaNavMode,
    mediaType,
    preferencesLoaded,
    unmountedDrives,
    folderTreeScopeRef,
    setPreferencesLoaded,
    loadSavedPreferences,
    refreshOrganizeCategories: organize.refreshOrganizeCategories,
    refreshAll,
    loadVideos,
    loadOrganizePreview: organize.loadOrganizePreview,
    loadOverview,
    loadLibraryHealth: health.loadLibraryHealth,
  });

  // 计算当前视图中实际可见的视频列表与合并/批量候选集
  const derived = useLibraryDerivedView({
    activePage: nav.activePage,
    sidebarFolderTab: nav.sidebarFolderTab,
    mediaType,
    audioCaptionFilter,
    showFavorited,
    showFavoritedInList,
    fixedLayoutMode,
    search,
    selectedFolderIds,
    activeCollectionId: col.activeCollectionId,
    collectionVideos: col.collectionVideos,
    videos,
    folders,
    organizePreviewVideos: organize.organizePreviewVideos,
    organizeCategories: organize.organizeCategories,
    organizePreviewCategoryId: organize.organizePreviewCategoryId,
    organizeOutputPath,
    markedVideosInView,
    locallyHiddenVideoIds,
    unmountedDrives,
    isUnmountedPath,
  });

  const merge = useMergeTasks({
    mergeAvailable: derived.mergeAvailable,
    mergeCandidates: derived.mergeCandidates,
    confirmDialog,
    notify,
    refreshWorkspace,
  });

  const sel = useLibrarySelection({
    activePage: nav.activePage,
    mediaType,
    search,
    showFavorited,
    selectedFolderIds,
    sidebarFolderTab: nav.sidebarFolderTab,
    visibleVideos: derived.visibleVideos,
    organizeCategories: organize.organizeCategories,
    batchActionAvailable: derived.batchActionAvailable,
    mergeAvailable: derived.mergeAvailable,
    mergeScopeVolume: derived.mergeScopeVolume,
    mergeScopeKey: derived.mergeScopeKey,
    setMergeTaskOpen: merge.setMergeTaskOpen,
    notify,
  });
  hideCompressWorkbenchRef.current = sel.hideCompressWorkbench;
  setMergeSelectionModeRef.current = sel.setMergeSelectionMode;
  setBatchSelectionModeRef.current = sel.setBatchSelectionMode;
  setStampModeRef.current = sel.setStampMode;
  setStampCategoryIdRef.current = sel.setStampCategoryId;

  const showMergeWorkbench = sel.mergeSelectionMode && derived.mergeEntryVisible && sel.mergeDraftScope === derived.mergeScopeKey;

  useEffect(() => {
    if (sel.mergeDraftScope !== null && (!derived.mergeEntryVisible || sel.mergeDraftScope !== derived.mergeScopeKey)) {
      sel.setMergeDraftScope(null);
    }
  }, [sel.mergeDraftScope, derived.mergeEntryVisible, derived.mergeScopeKey, sel.setMergeDraftScope]);

  const { compressWorkbench, setCompressWorkbenchOpen, hideCompressWorkbench } = sel;
  const { setMergeTaskOpen } = merge;
  const { openAnalysis, openTrim, openAudioCaptionWorkbench, openHealth } = nav;
  const { loadLibraryHealth } = health;

  const handleNavigateBackgroundTask = useCallback((kind: BackgroundTaskKind) => {
    if (kind === 'compress') {
      if (compressWorkbench) setCompressWorkbenchOpen(true);
      else notify('压缩任务记录已关闭，请在媒体列表中重新选择视频进入压缩台。', 'info');
      return;
    }
    if (kind === 'merge') { hideCompressWorkbench(); setMergeTaskOpen(true); return; }
    if (kind === 'duplicate') { openAnalysis(); setAnalysisDuplicateFocusKey((k) => k + 1); return; }
    if (kind === 'trim') { openTrim(); return; }
    if (kind === 'caption') { openAudioCaptionWorkbench(null); return; }
    if (kind === 'thumbnail') { openHealth(); void loadLibraryHealth(true); }
  }, [compressWorkbench, setCompressWorkbenchOpen, hideCompressWorkbench, setMergeTaskOpen, openAnalysis, openTrim, openAudioCaptionWorkbench, openHealth, loadLibraryHealth, notify]);

  // 媒体库操作（导入、刷新、播放分发、清理数据、目录管理、收藏与标删）
  const actions = useLibraryActions({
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
    setOrganizePreviewVideos: organize.setOrganizePreviewVideos,
    setOrganizePreviewCategoryId: organize.setOrganizePreviewCategoryId,
    setOverviewRecentPlayback,
    setOverviewRecentAdded,
    setOverviewFavorites,
    setOverviewVideoCount,
    setOverviewFolderCount,
    setOverviewFavoriteCount,
    setOverviewFolders,
    overviewRequestId,
    setLibraryHealth: health.setLibraryHealth,
    setHealthError: health.setHealthError,
    compressBackgroundStatus: sel.compressBackgroundStatus,
    liveMergeTaskCount: merge.liveMergeTasks.length,
    trimBackgroundStatus,
    audioCaptionTask,
    organizing: organize.organizing,
    refreshAll,
    refreshVisibleData,
    loadAllVideos,
    loadOverview,
    ask,
    confirmDialog,
    choose,
    notify,
  });

  const handleFixedLayoutModeChange = useCallback(async (next: boolean) => {
    if (next === fixedLayoutMode) return;
    if (!next) await loadVideos();
    setFixedLayoutMode(next);
  }, [fixedLayoutMode, loadVideos, setFixedLayoutMode]);

  return (
    <div
      className="app-shell"
      data-wallpaper-active={wallpaperUrl ? 'true' : 'false'}
      data-transparency-toolbar={transparencyAreas.toolbar ? 'on' : 'off'}
      data-transparency-sidebar={transparencyAreas.sidebar ? 'on' : 'off'}
      data-transparency-content={transparencyAreas.content ? 'on' : 'off'}
      data-transparency-overview={transparencyAreas.overview ? 'on' : 'off'}
    >
      <AppShellBackdrop
        wallpaperUrl={wallpaperUrl}
        wallpaperOpacity={wallpaperOpacity}
        themePalette={themePalette}
        xmasLightMode={themeFx.xmasLightMode}
        xmasSleighRunId={themeFx.xmasSleighRunId}
        xmasBurst={themeFx.xmasBurst}
        poeticFxMode={themeFx.poeticFxMode}
        poeticSummonRunId={themeFx.poeticSummonRunId}
        poeticBurst={themeFx.poeticBurst}
        onXmasSleighClick={(x, y) => themeFx.triggerXmasBurst(x, y, '🎅 捉到圣诞老人啦！祝你圣诞快乐、片单满满！')}
        onPoeticFlyerClick={(x, y, wish) => themeFx.triggerPoeticBurst(x, y, wish)}
      />
      <div className="app-content">
        {IS_MOCK && (
          <div className="mock-banner">
            UI 预览模式 · 当前展示的是示例媒体
          </div>
        )}
        <Toolbar
          themeFxSlot={
            <ThemeFxToolbarControl
              themePalette={themePalette}
              xmasLightMode={themeFx.xmasLightMode}
              poeticFxMode={themeFx.poeticFxMode}
              onCycleXmasLightMode={themeFx.cycleXmasLightMode}
              onTriggerXmasBurst={(x, y, wish) => themeFx.triggerXmasBurst(x, y, wish)}
              onSummonXmasSleigh={() => { themeFx.setXmasSleighRunId((id) => id + 1); notify('🦌 鲁道夫正拉着圣诞老人雪橇飞来，快点击捕捉彩蛋！', 'info'); }}
              onCyclePoeticFxMode={themeFx.cyclePoeticFxMode}
              onTriggerPoeticBurst={(x, y, wish) => themeFx.triggerPoeticBurst(x, y, wish)}
              onSummonPoeticFlyer={(notice) => { themeFx.setPoeticSummonRunId((id) => id + 1); if (notice) notify(notice, 'info'); }}
            />
          }
          taskCenterSlot={
            <TaskCenter
              tasks={backgroundTasks}
              autoShutdown={autoShutdown}
              onNavigateTask={handleNavigateBackgroundTask}
              onCancelTask={(id) => { void api.cancelBackgroundTask(id); }}
              onDismissTask={(id) => { void api.dismissBackgroundTask(id); }}
              onDismissCompleted={() => { void api.dismissCompletedBackgroundTasks(); }}
              onToggleAutoShutdown={(enabled) => {
                void api.setAutoShutdown(enabled).then((next) => {
                  setAutoShutdown(next);
                  notify(next.armed ? (next.activeTaskCount > 0 ? '已开启：全部后台任务完成后将倒计时 60 秒自动关机' : '已开启自动关机待命：将在下一次后台任务全部完成后关机') : '已取消任务完成后自动关机', next.armed ? 'warning' : 'info');
                });
              }}
              onCancelAutoShutdown={() => { void api.cancelAutoShutdown().then((next) => { setAutoShutdown(next); notify('已取消自动关机', 'info'); }); }}
              onExecuteShutdownNow={() => { void api.executeShutdownNow(); }}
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
          onShuffle={actions.shuffleVideos}
          onClearFilter={() => { col.setActiveCollectionId(null); actions.clearFilter(); }}
          onOpenSettings={() => setSettingsOpen(true)}
          onRefresh={actions.handleRefreshImportedFolders}
          onOrganize={organize.handleOrganizeFolder}
          organizePendingCount={derived.pendingOrganizeCount}
          organizing={organize.organizing}
          organizeSyncing={refreshing || importing || organize.organizePreviewLoading}
          mergeTaskState={showMergeWorkbench ? 'idle' : merge.mergeTaskState}
          mergeTaskCount={merge.liveMergeTasks.length}
          mergeProgress={merge.activeMergeProgress}
          mergeTaskStatusDismissed={merge.mergeTaskStatusDismissed}
          onDismissMergeTaskStatus={() => merge.setMergeTaskStatusDismissed(true)}
          onOpenMergeTask={() => merge.setMergeTaskOpen(true)}
          onImport={actions.handleImport}
          refreshing={refreshing}
          sidebarOpen={sidebarOpen}
          onSidebarOpenChange={setSidebarOpen}
          pageLabel={nav.activePage === 'overview' || nav.activePage === 'analysis' || nav.activePage === 'trim' || nav.activePage === 'captions' ? '工作台' : nav.activePage === 'health' ? '健康中心' : nav.activePage === 'trash' ? '回收站' : '媒体库'}
          pageCurrent={nav.activePage === 'overview' ? '概览' : nav.activePage === 'analysis' ? '文件分析' : nav.activePage === 'trim' ? '片头片尾跳过' : nav.activePage === 'captions' ? '音频转文字' : nav.activePage === 'health' ? '诊断' : undefined}
          hideSecondary={nav.activePage === 'analysis' || nav.activePage === 'trim' || nav.activePage === 'captions'}
          isOverview
          mediaType={mediaType}
          onMediaTypeChange={nav.changeMediaType}
          sortBy={sortBy}
          onSortByChange={setSortBy}
          sortDir={sortDir}
          onSortDirChange={setSortDir}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onOpenFeed={actions.handleOpenFeed}
          search={search}
          onSearchChange={(value) => { if (value) nav.setActivePage('library'); setSearch(value); }}
          onOpenCommandPalette={() => { if (!settingsOpen) setCommandPaletteOpen((open) => !open); }}
          videoCount={videoCount}
          onOverviewSection={nav.scrollOverviewSection}
          filteredCount={derived.visibleVideos.length}
          importing={importing}
          importProgress={importProgress}
          thumbProgress={thumbProgress}
          operationProgress={operationProgress}
          cardSize={cardSize}
          onCardSizeChange={setCardSize}
          unmountedDrives={unmountedDrives}
          showFavorited={showFavorited}
          onShowFavoritedChange={(show) => {
            col.setActiveCollectionId(null);
            nav.setActivePage('library');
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
          onClose={actions.handleClose}
        />

        <div className="library-workspace">
          {sidebarOpen && (
            <AppSidebar
              sidebarWidth={sidebarWidth}
              sidebarResizing={sidebarResizing}
              onCloseSidebar={() => setSidebarOpen(false)}
              onStartResize={startSidebarResize}
              activePage={nav.activePage}
              showFavorited={showFavorited}
              collections={col.collections}
              activeCollectionId={col.activeCollectionId}
              onSelectCollection={nav.openCollection}
              onCreateCollection={(name) => col.createCollection(name)}
              onRenameCollection={col.renameCollection}
              onDeleteCollection={col.deleteCollection}
              compressWorkbenchActive={Boolean(sel.compressWorkbench)}
              compressWorkbenchOpen={sel.compressWorkbenchOpen}
              compressBackgroundStatus={sel.compressBackgroundStatus}
              trimBackgroundStatus={trimBackgroundStatus}
              duplicateScanTask={backgroundTasks.find((t) => t.kind === 'duplicate') ?? null}
              audioCaptionTask={audioCaptionTask}
              overviewVideoCount={overviewVideoCount}
              videoCount={videoCount}
              overviewFavoriteCount={overviewFavoriteCount}
              favoritedCount={favoritedCount}
              overviewFolderCount={overviewFolderCount}
              markedForDeletionCount={markedForDeletionCount}
              mediaNavMode={mediaNavMode}
              mediaType={mediaType}
              sidebarFolderTab={nav.sidebarFolderTab}
              folderSortBy={folderSortBy}
              folderSortDir={folderSortDir}
              overviewFolders={overviewFolders}
              visibleFolders={derived.visibleFolders}
              selectedFolderIds={selectedFolderIds}
              organizePreviewVideos={organize.organizePreviewVideos}
              organizeCategories={organize.organizeCategories}
              organizePreviewCategoryId={organize.organizePreviewCategoryId}
              organizePreviewLoading={organize.organizePreviewLoading}
              onOpenOverview={nav.openOverview}
              onOpenLibrary={nav.openLibrary}
              onOpenFavorites={nav.openFavorites}
              onOpenAnalysis={() => { setAnalysisDuplicateFocusKey(0); nav.openAnalysis(); }}
              onOpenTrim={nav.openTrim}
              onOpenCaptions={() => nav.openAudioCaptionWorkbench(null)}
              onOpenCompressWorkbench={() => {
                sel.setMergeSelectionMode(false);
                nav.setSidebarFolderTab('source');
                sel.setCompressWorkbenchOpen(true);
              }}
              onChangeMediaType={nav.changeMediaType}
              onSelectSourceFolderTab={() => {
                nav.setSidebarFolderTab('source');
                organize.setOrganizePreviewCategoryId(null);
              }}
              onSelectPreviewFolderTab={() => {
                col.setActiveCollectionId(null);
                nav.setSidebarFolderTab('preview');
                nav.setActivePage('library');
                setMediaType('video');
                setShowFavorited(false);
                setShowFavoritedInList(true);
                setSelectedFolderIds([]);
                organize.setOrganizePreviewCategoryId(null);
                void organize.loadOrganizePreview();
              }}
              onFolderSortByChange={setFolderSortBy}
              onToggleFolderSortDir={() => setFolderSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))}
              onFolderSelectionChange={(ids) => {
                col.setActiveCollectionId(null);
                sel.hideCompressWorkbench();
                sel.setMergeSelectionMode(false);
                if (nav.activePage === 'overview' && ids.length > 0 && mediaType !== 'all') {
                  const visibleSet = new Set(derived.visibleFolders.map((f) => f.id));
                  if (ids.some((id) => !visibleSet.has(id))) {
                    setMediaType('all');
                  }
                }
                nav.setActivePage('library');
                setShowFavorited(false);
                setShowFavoritedInList(true);
                setSelectedFolderIds(ids);
              }}
              onDeleteFolder={actions.handleDeleteFolder}
              onDeleteFoldersFromDisk={actions.handleDeleteFoldersFromDisk}
              onDeleteUnfavoritedVideos={actions.handleDeleteUnfavoritedVideos}
              onHideFolder={actions.handleHideFolder}
              onOpenFolder={actions.handleOpenFolder}
              onToggleFolderLocked={actions.handleToggleFolderLocked}
              onSelectPreviewCategory={organize.setOrganizePreviewCategoryId}
              onOpenHealth={nav.openHealth}
              onOpenRecycleBin={nav.openRecycleBin}
            />
          )}

          <AppMainView
            activePage={nav.activePage}
            themePalette={themePalette}
            sidebarOpen={sidebarOpen}
            mediaNavMode={mediaNavMode}
            mediaType={mediaType}
            audioCaptionFilter={audioCaptionFilter}
            sortBy={sortBy}
            sortDir={sortDir}
            viewMode={viewMode}
            cardSize={cardSize}
            search={search}
            onSearchChange={setSearch}
            showFavorited={showFavorited}
            showFavoritedInList={showFavoritedInList}
            fixedLayoutMode={fixedLayoutMode}
            selectedFolderIds={selectedFolderIds}
            videos={videos}
            layoutVideos={derived.layoutVideos}
            visibleVideos={derived.visibleVideos}
            locallyHiddenVideoIds={locallyHiddenVideoIds}
            videoCount={videoCount}
            favoritedCount={favoritedCount}
            markedForDeletionCount={markedForDeletionCount}
            currentViewTitle={nav.currentViewTitle}
            currentViewDescription={nav.currentViewDescription}
            currentViewSize={derived.currentViewSize}
            contentTransitionKey={contentTransitionKey}
            categorizedVideoCount={derived.categorizedVideoCount}
            showCategorizedOnlyNotice={derived.showCategorizedOnlyNotice}
            showMarkedFilesNotice={derived.showMarkedFilesNotice}
            folders={folders}
            visibleFolders={derived.visibleFolders}
            overviewFolders={overviewFolders}
            overviewRecentAdded={overviewRecentAdded}
            overviewRecentPlayback={overviewRecentPlayback}
            overviewFavorites={overviewFavorites}
            overviewVideoCount={overviewVideoCount}
            overviewFolderCount={overviewFolderCount}
            overviewFavoriteCount={overviewFavoriteCount}
            overviewLoading={overviewLoading}
            unmountedDrives={unmountedDrives}
            importing={importing}
            refreshing={refreshing}
            organizing={organize.organizing}
            operationProgress={operationProgress}
            organizeCategories={organize.organizeCategories}
            collections={col.collections}
            activeCollectionId={col.activeCollectionId}
            onAddToCollection={(collectionId, videoIds) => col.addVideosToCollection(collectionId, videoIds)}
            onRemoveFromCollection={(collectionId, videoIds) => col.removeVideosFromCollection(collectionId, videoIds)}
            onCreateCollectionWithVideos={(name, videoIds) => col.createCollection(name, videoIds)}
            onMoveCollectionItem={(videoId, direction) => col.moveCollectionItem(videoId, direction)}
            regeneratingThumbnailIds={actions.regeneratingThumbnailIds}
            categoryTooltipEnabled={categoryTooltipEnabled}
            hoverPreviewEnabled={hoverPreviewEnabled}
            batchActionAvailable={derived.batchActionAvailable}
            batchSelectionMode={sel.batchSelectionMode}
            batchSelectedIds={sel.batchSelectedIds}
            stampMode={sel.stampMode}
            stampCategoryId={sel.stampCategoryId}
            mergeEntryVisible={derived.mergeEntryVisible}
            mergeSelectionMode={sel.mergeSelectionMode}
            mergeDraftScope={sel.mergeDraftScope}
            mergeScopeKey={derived.mergeScopeKey}
            showMergeWorkbench={showMergeWorkbench}
            mergeCandidates={derived.mergeCandidates}
            mergeTaskStatusDismissed={merge.mergeTaskStatusDismissed}
            mergeTaskState={merge.mergeTaskState}
            liveMergeTaskCount={merge.liveMergeTasks.length}
            activeMergeProgress={merge.activeMergeProgress}
            queuedMergePaths={merge.queuedMergePaths}
            mergeCancelling={merge.mergeCancelling}
            mergeCleanupId={merge.mergeCleanupId}
            compressWorkbench={sel.compressWorkbench}
            compressWorkbenchOpen={sel.compressWorkbenchOpen}
            compressRunningRef={sel.compressRunningRef}
            trimVisited={nav.trimVisited}
            captionsVisited={nav.captionsVisited}
            captionsInitialFolderId={nav.captionsInitialFolderId}
            analysisDuplicateFocusKey={analysisDuplicateFocusKey}
            audioCaptionTask={audioCaptionTask}
            libraryHealth={health.libraryHealth}
            healthError={health.healthError}
            healthLoading={health.healthLoading}
            generatingHealthThumbnails={health.generatingHealthThumbnails}
            changingHealthThumbnailSpeed={health.changingHealthThumbnailSpeed}
            healthThumbProgress={health.healthThumbProgress}
            generatingHealthMetadata={health.generatingHealthMetadata}
            metadataProgress={health.metadataProgress}
            onPlay={actions.handlePlay}
            onMerge={merge.handleMerge}
            onOpenMergeTask={() => merge.setMergeTaskOpen(true)}
            onDismissMergeTaskStatus={() => merge.setMergeTaskStatusDismissed(true)}
            onCancelMergeSelection={() => sel.setMergeSelectionMode(false)}
            onSetCompressWorkbenchOpen={sel.setCompressWorkbenchOpen}
            onClearCompressWorkbench={() => sel.setCompressWorkbench(null)}
            onCompressBackgroundStatusChange={sel.setCompressBackgroundStatus}
            onOpenCompressWorkbench={sel.openCompressWorkbench}
            onRefreshWorkspace={() => { void refreshWorkspace(); }}
            onOpenLibrary={nav.openLibrary}
            onOpenFavorites={nav.openFavorites}
            onChangeMediaType={nav.changeMediaType}
            onAudioCaptionFilterChange={setAudioCaptionFilter}
            onImport={actions.handleImport}
            onOpenFolder={actions.handleOpenFolder}
            onMarkForDeletion={actions.handleMarkForDeletion}
            onOpenLibraryFromAnalysis={(folder, kind) => {
              col.setActiveCollectionId(null);
              nav.setActivePage('library'); setMediaType(kind); setShowFavorited(false);
              setShowFavoritedInList(true); setSelectedFolderIds(folder ? [folder.id] : []);
              setSearch(''); nav.setSidebarFolderTab('source'); sel.setMergeSelectionMode(false);
            }}
            onDismissMetadata={() => { if (!health.generatingHealthMetadata) health.setMetadataProgress(null); }}
            onDismissThumbnails={() => { if (!health.generatingHealthThumbnails) health.setHealthThumbProgress(null); }}
            onGenerateMetadata={() => { void health.handleGenerateHealthMetadata(); }}
            onRefreshHealth={() => { void health.loadLibraryHealth(false); }}
            onGenerateThumbnails={() => { void health.handleGenerateHealthThumbnails(false); }}
            onGenerateThumbnailsBoost={() => { void health.handleGenerateHealthThumbnails(true); }}
            onSetThumbnailBoost={(boost) => { void health.handleSetHealthThumbnailBoost(boost); }}
            onOpenHealthRecycleBin={nav.openHealthRecycleBin}
            onOpenHealthOrganizePreview={nav.openHealthOrganizePreview}
            onLocateFailurePath={nav.locateFailurePath}
            onSortByChange={setSortBy}
            onSortDirChange={setSortDir}
            onShowFavoritedChange={setShowFavorited}
            onViewModeChange={setViewMode}
            onOpenFeed={actions.handleOpenFeed}
            onOpenBlindBox={() => setBlindBoxOpen(true)}
            onShuffle={actions.shuffleVideos}
            onClearFilter={() => { col.setActiveCollectionId(null); actions.clearFilter(); }}
            onShowFavoritedInListChange={setShowFavoritedInList}
            onFixedLayoutModeChange={handleFixedLayoutModeChange}
            onCardSizeChange={setCardSize}
            onEnterBatchSelection={sel.enterBatchSelection}
            onToggleStampMode={sel.toggleStampMode}
            onEnterMergeSelection={sel.enterMergeSelection}
            onOpenAudioCaptionWorkbench={nav.openAudioCaptionWorkbench}
            onViewOrganizePreview={() => {
              nav.setSidebarFolderTab('preview');
              organize.setOrganizePreviewCategoryId(null);
              void organize.loadOrganizePreview();
            }}
            onOpenRecycleBin={nav.openRecycleBin}
            onToggleFavorite={actions.handleToggleFavorite}
            onBatchUnfavorite={actions.handleBatchUnfavorite}
            onRegenerateThumbnail={actions.handleRegenerateThumbnail}
            onSetOrganizeCategory={organize.handleSetOrganizeCategory}
            onBatchSetOrganizeCategory={organize.handleBatchSetOrganizeCategory}
            onCreateOrganizeCategory={organize.handleCreateOrganizeCategory}
            onToggleBatchSelection={sel.toggleBatchSelection}
            onBatchSelectionModeChange={sel.setBatchSelectionMode}
            onBatchSelectedIdsChange={sel.setBatchSelectedIds}
            onStampCategoryChange={sel.setStampCategoryId}
            onStampModeChange={sel.setStampMode}
            onTrimBackgroundStatusChange={setTrimBackgroundStatus}
            notify={notify}
          />
        </div>
      </div>

      <AppOverlays
        theme={theme}
        playingAudio={playingAudio}
        audioPlaylistSnapshot={audioPlaylistSnapshot}
        audioMinimized={audioMinimized}
        batchSelectionMode={sel.batchSelectionMode}
        stampMode={sel.stampMode}
        onSelectAudioTrack={setPlayingAudio}
        onMinimizeAudio={() => setAudioMinimized(true)}
        onExpandAudio={() => setAudioMinimized(false)}
        onCloseAudio={() => {
          setPlayingAudio(null);
          setAudioMinimized(false);
          setAudioPlaylistSnapshot([]);
          void loadVideos();
          void loadOverview();
        }}
        audioCaptionTask={audioCaptionTask}
        captionTaskOpen={captionTaskOpen}
        onOpenCaptionTask={() => setCaptionTaskOpen(true)}
        onCloseCaptionTask={() => setCaptionTaskOpen(false)}
        onOpenAudioCaptionWorkbench={nav.openAudioCaptionWorkbench}
        mergeTaskOpen={merge.mergeTaskOpen}
        mergeTaskGroups={merge.mergeTaskGroups}
        mergeProgress={merge.mergeProgress}
        mergeBusy={merge.mergeBusy}
        mergeCancelling={merge.mergeCancelling}
        mergeCleanupId={merge.mergeCleanupId}
        onCloseMergeTask={merge.closeMergeTask}
        onCancelMergeTask={merge.cancelMergeTask}
        onRetryMergeTask={merge.retryMergeTask}
        onClearFinishedMergeTasks={merge.clearFinishedMergeTasks}
        onMarkMergeSources={(group) => { void merge.markMergeSources(group); }}
        readingText={readingText}
        onCloseText={() => {
          setReadingText(null);
          void loadOverview();
        }}
        readingComic={readingComic}
        comicPlaylist={derived.layoutVideos.filter((item) => isComicExt(item.ext))}
        onSelectComic={setReadingComic}
        onCloseComic={() => {
          setReadingComic(null);
          void loadOverview();
        }}
        feedVideos={feedVideos}
        onCloseFeed={() => setFeedVideos(null)}
        onCaptureWallpaper={handleCaptureWallpaper}
        settingsOpen={settingsOpen}
        commandPaletteProps={{
          open: commandPaletteOpen,
          onClose: () => setCommandPaletteOpen(false),
          theme,
          folders: overviewFolders.length > 0 ? overviewFolders : derived.visibleFolders,
          collections: col.collections,
          isUnmountedPath,
          onPlayMedia: (video) => { void actions.handlePlay(video, [video]); },
          onSelectFolder: (folder) => nav.openFolderInLibrary(folder.id),
          onSelectCollection: nav.openCollection,
          onFilterLibrarySearch: nav.filterLibrarySearch,
          onOpenOverview: nav.openOverview,
          onOpenLibrary: nav.openLibrary,
          onChangeMediaType: nav.changeMediaType,
          onOpenFavorites: nav.openFavorites,
          onOpenAnalysis: nav.openAnalysis,
          onOpenTrim: nav.openTrim,
          onOpenCaptions: () => nav.openAudioCaptionWorkbench(null),
          onOpenHealth: nav.openHealth,
          onOpenRecycleBin: nav.openRecycleBin,
          onRefreshLibrary: actions.handleRefreshImportedFolders,
          onImport: actions.handleImport,
          onToggleTheme: () => changeTheme(theme === 'day' ? 'night' : 'day'),
          onOpenSettings: () => setSettingsOpen(true),
          onOpenBlindBox: () => setBlindBoxOpen(true),
        }}
        blindBoxProps={{
          open: blindBoxOpen,
          onClose: () => setBlindBoxOpen(false),
          folders: derived.visibleFolders.length > 0 ? derived.visibleFolders : overviewFolders,
          collections: col.collections,
          initialScope: col.activeCollectionId != null
            ? 'collection'
            : showFavorited
              ? 'favorites'
              : selectedFolderIds.length === 1
                ? 'folder'
                : 'all',
          initialFolderId: selectedFolderIds.length === 1 ? selectedFolderIds[0] : null,
          initialCollectionId: col.activeCollectionId,
          initialMediaType: nav.activePage === 'library'
            ? mediaType
            : (overviewVideoCount > 0 ? 'video' : 'all'),
          isUnmountedPath,
          onPlay: (video, pool) => {
            setBlindBoxOpen(false);
            void actions.handlePlay(video, pool);
          },
          onToggleFavorite: (video) => actions.handleToggleFavorite(video.id),
        }}
        settingsProps={{
          onClose: () => setSettingsOpen(false),
          onImport: actions.handleImport,
          importing,
          importProgress,
          onClearCache: actions.handleClearCache,
          onClearPlaybackHistory: actions.handleClearPlaybackHistory,
          onRefreshLibrary: actions.handleRefreshImportedFolders,
          refreshing,
          hiddenFolders,
          onRestoreHiddenFolder: actions.handleRestoreHiddenFolder,
          onHideFolder: actions.handleHideFolder,
          theme,
          onThemeChange: changeTheme,
          backgroundImagePath: wallpaperPath,
          themePalette,
          onThemePaletteChange: handleThemePaletteChange,
          themeBackdropOpacity,
          onThemeBackdropOpacityChange: setThemeBackdropOpacity,
          themeBackdropBlur,
          onThemeBackdropBlurChange: setThemeBackdropBlur,
          backgroundOpacity: wallpaperOpacity,
          onSelectBackground: handleSelectBackground,
          onClearBackground: handleClearBackground,
          onBackgroundOpacityChange: setWallpaperOpacity,
          settingsBackdropBlur,
          onSettingsBackdropBlurChange: setSettingsBackdropBlur,
          transparencyAreas,
          onTransparencyAreasChange: setTransparencyAreas,
          mediaNavMode,
          onMediaNavModeChange: nav.changeMediaNavMode,
          organizeCategories: organize.organizeCategories,
          onCreateOrganizeCategory: organize.handleCreateOrganizeCategory,
          onDeleteOrganizeCategory: organize.handleDeleteOrganizeCategory,
          onBatchDeleteOrganizeCategories: organize.handleBatchDeleteOrganizeCategories,
          onToggleOrganizeCategory: organize.handleToggleOrganizeCategory,
          onReorderOrganizeCategories: organize.handleReorderOrganizeCategories,
          organizeOutputPath,
          onSelectOrganizeOutputFolder: handleSelectOrganizeOutputFolder,
          onClearOrganizeOutputFolder: handleClearOrganizeOutputFolder,
          onOrganizeFolder: organize.handleOrganizeFolder,
          organizing: organize.organizing,
          categoryTooltipEnabled,
          onCategoryTooltipEnabledChange: setCategoryTooltipEnabled,
          hoverPreviewEnabled,
          onHoverPreviewEnabledChange: setHoverPreviewEnabled,
        }}
        notify={notify}
      />
    </div>
  );
}

export default App;
