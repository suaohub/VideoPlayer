import { lazy, Suspense, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject } from 'react';
import { Info, ListChecks, Play, Trash2 } from 'lucide-react';
import { CONTENT_MIN_WIDTH } from '../layout';
import { api, IS_MOCK } from '../api';
import { formatBytes } from '../formatBytes';
import { isAudioFile, isComicExt, isTextFile, isVideoFile } from '../media';
import type { StorageFile } from '../fileAnalysis';
import type {
  AudioCaptionTask,
  Folder,
  LibraryViewMode,
  MediaCollection,
  MediaLibraryHealth,
  MediaNavMode,
  MediaType,
  MetadataGenerationProgress,
  OperationProgress,
  OrganizeCategory,
  RecentPlayback,
  SortBy,
  SortDir,
  ThumbnailProgress,
  TrimBackgroundStatus,
  Video,
} from '../types';
import type { MergeRequest } from '../mergeGroups';
import type { MergeTaskState } from './MergeTaskStatus';
import type { ThemePalette } from '../themePalettes';
import type { AppPage } from './AppSidebar';
import type { CompressBackgroundStatus } from './VideoCompressView';
import { ErrorBoundary } from './ErrorBoundary';
import { LibraryToolbar } from './LibraryToolbar';
import { Overview } from './Overview';
import { CARD_MAX, CARD_MIN } from '../hooks/usePreferences';

const AudioCaptionView = lazy(() => import('./AudioCaptionView').then((m) => ({ default: m.AudioCaptionView })));
const MarkedForDeletionManager = lazy(() => import('./MarkedForDeletionManager').then((m) => ({ default: m.MarkedForDeletionManager })));
const LibraryHealth = lazy(() => import('./LibraryHealth').then((m) => ({ default: m.LibraryHealth })));
const FileAnalysis = lazy(() => import('./FileAnalysis').then((m) => ({ default: m.FileAnalysis })));
const VideoMergeView = lazy(() => import('./VideoMergeView').then((m) => ({ default: m.VideoMergeView })));
const VideoCompressView = lazy(() => import('./VideoCompressView').then((m) => ({ default: m.VideoCompressView })));
const IntroOutroTrimView = lazy(() => import('./IntroOutroTrimView').then((m) => ({ default: m.IntroOutroTrimView })));
const VideoGrid = lazy(() => import('./VideoGrid').then((m) => ({ default: m.VideoGrid })));

function toVideoFromStorageFile(videos: Video[], file: StorageFile): Video {
  return videos.find((item) => item.id === file.id) ?? {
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
}

export interface AppMainViewProps {
  activePage: AppPage;
  themePalette: ThemePalette;
  sidebarOpen: boolean;
  mediaNavMode: MediaNavMode;
  mediaType: MediaType;
  audioCaptionFilter: 'all' | 'with' | 'without';
  sortBy: SortBy;
  sortDir: SortDir;
  viewMode: LibraryViewMode;
  cardSize: number;
  search: string;
  onSearchChange: (value: string) => void;
  showFavorited: boolean;
  showFavoritedInList: boolean;
  fixedLayoutMode: boolean;
  selectedFolderIds: number[];
  videos: Video[];
  layoutVideos: Video[];
  visibleVideos: Video[];
  locallyHiddenVideoIds: Set<number>;
  videoCount: number;
  favoritedCount: number;
  markedForDeletionCount: number;
  currentViewTitle: string;
  currentViewDescription: string;
  currentViewSize: number;
  contentTransitionKey: number;
  categorizedVideoCount: number;
  showCategorizedOnlyNotice: boolean;
  showMarkedFilesNotice: boolean;
  folders: Folder[];
  visibleFolders: Folder[];
  overviewFolders: Folder[];
  overviewRecentAdded: Video[];
  overviewRecentPlayback: RecentPlayback[];
  overviewFavorites: Video[];
  overviewVideoCount: number;
  overviewFolderCount: number;
  overviewFavoriteCount: number;
  overviewLoading: boolean;
  unmountedDrives: string[];
  importing: boolean;
  refreshing: boolean;
  organizing: boolean;
  operationProgress: OperationProgress | null;
  organizeCategories: OrganizeCategory[];
  collections: MediaCollection[];
  activeCollectionId: number | null;
  onAddToCollection: (collectionId: number, videoIds: number[]) => void | Promise<boolean | void>;
  onRemoveFromCollection: (collectionId: number, videoIds: number[]) => void | Promise<boolean | void>;
  onCreateCollectionWithVideos: (name: string, videoIds: number[]) => Promise<MediaCollection | null>;
  onMoveCollectionItem: (videoId: number, direction: 'top' | 'up' | 'down') => void | Promise<boolean | void>;
  regeneratingThumbnailIds: Set<number>;
  categoryTooltipEnabled: boolean;
  hoverPreviewEnabled: boolean;
  batchActionAvailable: boolean;
  batchSelectionMode: boolean;
  batchSelectedIds: Set<number>;
  stampMode: boolean;
  stampCategoryId: number | null;
  mergeEntryVisible: boolean;
  mergeSelectionMode: boolean;
  mergeDraftScope: string | null;
  mergeScopeKey: string;
  showMergeWorkbench: boolean;
  mergeCandidates: Video[];
  mergeTaskStatusDismissed: boolean;
  mergeTaskState: MergeTaskState;
  liveMergeTaskCount: number;
  activeMergeProgress: number | null;
  queuedMergePaths: Set<string>;
  mergeCancelling: boolean;
  mergeCleanupId: number | null;
  compressWorkbench: { videos: Video[]; selectedIds?: number[] } | null;
  compressWorkbenchOpen: boolean;
  compressRunningRef: MutableRefObject<boolean>;
  trimVisited: boolean;
  captionsVisited: boolean;
  captionsInitialFolderId: number | null;
  analysisDuplicateFocusKey: number;
  audioCaptionTask: AudioCaptionTask | null;
  libraryHealth: MediaLibraryHealth | null;
  healthError: string | null;
  healthLoading: boolean;
  generatingHealthThumbnails: boolean;
  changingHealthThumbnailSpeed: boolean;
  healthThumbProgress: ThumbnailProgress | null;
  generatingHealthMetadata: boolean;
  metadataProgress: MetadataGenerationProgress | null;
  onPlay: (video: Video, playlist?: Video[]) => void;
  onMerge: (request: MergeRequest) => void | Promise<void>;
  onOpenMergeTask: () => void;
  onDismissMergeTaskStatus: () => void;
  onCancelMergeSelection: () => void;
  onSetCompressWorkbenchOpen: (open: boolean) => void;
  onClearCompressWorkbench: () => void;
  onCompressBackgroundStatusChange: (status: CompressBackgroundStatus | null) => void;
  onOpenCompressWorkbench: (videos: Video[], initialSelectedIds?: number[]) => void;
  onRefreshWorkspace: () => void;
  onOpenLibrary: () => void;
  onOpenFavorites: () => void;
  onChangeMediaType: (type: MediaType) => void;
  onAudioCaptionFilterChange: (filter: 'all' | 'with' | 'without') => void;
  onImport: () => void;
  onOpenFolder: (folder: Folder) => void;
  onMarkForDeletion: (fileId: number) => Promise<void> | void;
  onOpenLibraryFromAnalysis: (folder: Folder, kind: MediaType) => void;
  onDismissMetadata: () => void;
  onDismissThumbnails: () => void;
  onGenerateMetadata: () => void;
  onRefreshHealth: () => void;
  onGenerateThumbnails: () => void;
  onGenerateThumbnailsBoost: () => void;
  onSetThumbnailBoost: (boost: boolean) => void;
  onOpenHealthRecycleBin: () => void;
  onOpenHealthOrganizePreview: () => void;
  onLocateFailurePath: (filePath: string) => Promise<void>;
  onSortByChange: (sortBy: SortBy) => void;
  onSortDirChange: (sortDir: SortDir) => void;
  onShowFavoritedChange: (show: boolean) => void;
  onViewModeChange: (mode: LibraryViewMode) => void;
  onOpenFeed: () => void;
  onOpenBlindBox: () => void;
  onShuffle: () => void;
  onClearFilter: () => void;
  onShowFavoritedInListChange: (show: boolean) => void;
  onFixedLayoutModeChange: (next: boolean) => void;
  onCardSizeChange: (size: number) => void;
  onEnterBatchSelection: () => void;
  onToggleStampMode: () => void;
  onEnterMergeSelection: () => void;
  onOpenAudioCaptionWorkbench: (folderId?: number | null) => void;
  onViewOrganizePreview: () => void;
  onOpenRecycleBin: () => void;
  onToggleFavorite: (videoId: number) => void;
  onBatchUnfavorite: (videoIds: number[]) => void;
  onRegenerateThumbnail: (videoId: number) => void;
  onSetOrganizeCategory: (videoId: number, categoryId: number | null) => void | Promise<boolean | void>;
  onBatchSetOrganizeCategory: (videoIds: number[], categoryId: number | null) => Promise<boolean>;
  onCreateOrganizeCategory: (name: string) => Promise<unknown>;
  onToggleBatchSelection: (videoId: number, event?: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;
  onBatchSelectionModeChange: (active: boolean) => void;
  onBatchSelectedIdsChange: (ids: Set<number>) => void;
  onStampCategoryChange: (id: number | null) => void;
  onStampModeChange: (active: boolean) => void;
  onTrimBackgroundStatusChange: (status: TrimBackgroundStatus | null) => void;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

export function AppMainView({
  activePage,
  themePalette,
  sidebarOpen,
  mediaNavMode,
  mediaType,
  audioCaptionFilter,
  sortBy,
  sortDir,
  viewMode,
  cardSize,
  search,
  onSearchChange,
  showFavorited,
  showFavoritedInList,
  fixedLayoutMode,
  selectedFolderIds,
  videos,
  layoutVideos,
  visibleVideos,
  locallyHiddenVideoIds,
  videoCount,
  favoritedCount,
  markedForDeletionCount,
  currentViewTitle,
  currentViewDescription,
  currentViewSize,
  contentTransitionKey,
  categorizedVideoCount,
  showCategorizedOnlyNotice,
  showMarkedFilesNotice,
  folders,
  visibleFolders,
  overviewFolders,
  overviewRecentAdded,
  overviewRecentPlayback,
  overviewFavorites,
  overviewVideoCount,
  overviewFolderCount,
  overviewFavoriteCount,
  overviewLoading,
  unmountedDrives,
  importing,
  refreshing,
  organizing,
  operationProgress,
  organizeCategories,
  collections,
  activeCollectionId,
  onAddToCollection,
  onRemoveFromCollection,
  onCreateCollectionWithVideos,
  onMoveCollectionItem,
  regeneratingThumbnailIds,
  categoryTooltipEnabled,
  hoverPreviewEnabled,
  batchActionAvailable,
  batchSelectionMode,
  batchSelectedIds,
  stampMode,
  stampCategoryId,
  mergeEntryVisible,
  mergeSelectionMode,
  mergeDraftScope,
  mergeScopeKey,
  showMergeWorkbench,
  mergeCandidates,
  mergeTaskStatusDismissed,
  mergeTaskState,
  liveMergeTaskCount,
  activeMergeProgress,
  queuedMergePaths,
  mergeCancelling,
  mergeCleanupId,
  compressWorkbench,
  compressWorkbenchOpen,
  compressRunningRef,
  trimVisited,
  captionsVisited,
  captionsInitialFolderId,
  analysisDuplicateFocusKey,
  audioCaptionTask,
  libraryHealth,
  healthError,
  healthLoading,
  generatingHealthThumbnails,
  changingHealthThumbnailSpeed,
  healthThumbProgress,
  generatingHealthMetadata,
  metadataProgress,
  onPlay,
  onMerge,
  onOpenMergeTask,
  onDismissMergeTaskStatus,
  onCancelMergeSelection,
  onSetCompressWorkbenchOpen,
  onClearCompressWorkbench,
  onCompressBackgroundStatusChange,
  onOpenCompressWorkbench,
  onRefreshWorkspace,
  onOpenLibrary,
  onOpenFavorites,
  onChangeMediaType,
  onAudioCaptionFilterChange,
  onImport,
  onOpenFolder,
  onMarkForDeletion,
  onOpenLibraryFromAnalysis,
  onDismissMetadata,
  onDismissThumbnails,
  onGenerateMetadata,
  onRefreshHealth,
  onGenerateThumbnails,
  onGenerateThumbnailsBoost,
  onSetThumbnailBoost,
  onOpenHealthRecycleBin,
  onOpenHealthOrganizePreview,
  onLocateFailurePath,
  onSortByChange,
  onSortDirChange,
  onShowFavoritedChange,
  onViewModeChange,
  onOpenFeed,
  onOpenBlindBox,
  onShuffle,
  onClearFilter,
  onShowFavoritedInListChange,
  onFixedLayoutModeChange,
  onCardSizeChange,
  onEnterBatchSelection,
  onToggleStampMode,
  onEnterMergeSelection,
  onOpenAudioCaptionWorkbench,
  onViewOrganizePreview,
  onOpenRecycleBin,
  onToggleFavorite,
  onBatchUnfavorite,
  onRegenerateThumbnail,
  onSetOrganizeCategory,
  onBatchSetOrganizeCategory,
  onCreateOrganizeCategory,
  onToggleBatchSelection,
  onBatchSelectionModeChange,
  onBatchSelectedIdsChange,
  onStampCategoryChange,
  onStampModeChange,
  onTrimBackgroundStatusChange,
  notify,
}: AppMainViewProps) {
  return (
    <main className="library-main" style={{ minWidth: CONTENT_MIN_WIDTH }}>
      <Suspense fallback={null}>
        {mergeEntryVisible && mergeDraftScope === mergeScopeKey && (
          <VideoMergeView
            key={mergeScopeKey}
            hidden={!showMergeWorkbench || compressWorkbenchOpen}
            videos={mergeCandidates}
            onPlay={onPlay}
            onMerge={onMerge}
            task={{
              state: mergeTaskStatusDismissed ? 'idle' : mergeTaskState,
              count: liveMergeTaskCount,
              progress: activeMergeProgress,
              onOpen: onOpenMergeTask,
              onDismiss: onDismissMergeTaskStatus,
            }}
            queuedPaths={queuedMergePaths}
            cancelling={mergeCancelling || mergeCleanupId != null}
            onCancel={onCancelMergeSelection}
            onChooseOutput={IS_MOCK ? undefined : api.selectMergeOutputFolder}
          />
        )}
        {compressWorkbench && (
          <ErrorBoundary scope="panel" title="视频高画质压缩模块出现异常" onReset={() => { onSetCompressWorkbenchOpen(false); }}>
            <VideoCompressView
              videos={compressWorkbench.videos}
              initialSelectedIds={compressWorkbench.selectedIds}
              hidden={!compressWorkbenchOpen}
              onClose={() => {
                if (compressRunningRef.current) {
                  onSetCompressWorkbenchOpen(false);
                  notify('压缩任务仍在后台运行，可从顶部「后台任务中心」或左侧「高画质压缩」随时切回查看进度。', 'info');
                } else {
                  onSetCompressWorkbenchOpen(false);
                  onClearCompressWorkbench();
                }
              }}
              onCompleted={onRefreshWorkspace}
              onBackgroundStatusChange={onCompressBackgroundStatusChange}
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
            onPlay={onPlay}
            onOpenLibrary={onOpenLibrary}
            onOpenFavorites={onOpenFavorites}
            onOpenMediaType={onChangeMediaType}
            onImport={onImport}
            onOpenBlindBox={onOpenBlindBox}
          />
        ) : activePage === 'analysis' ? (
          <ErrorBoundary scope="panel" title="文件分析模块出现异常">
            <FileAnalysis
              revision={[importing, refreshing, organizing, operationProgress?.kind ?? '', videoCount, folders.length, markedForDeletionCount].join(':')}
              unmountedDrives={unmountedDrives}
              initialViewMode={analysisDuplicateFocusKey > 0 ? 'duplicates' : undefined}
              initialViewRequestKey={analysisDuplicateFocusKey}
              onImport={onImport}
              onOpenFolder={onOpenFolder}
              onPlayFile={(file) => {
                const target = toVideoFromStorageFile(videos, file);
                void onPlay(target, [target]);
              }}
              onCompressFile={(file) => {
                const target = toVideoFromStorageFile(videos, file);
                onOpenCompressWorkbench([target], [target.id]);
              }}
              onToggleMarkForDeletion={async (fileId) => {
                await onMarkForDeletion(fileId);
              }}
              onOpenLibrary={onOpenLibraryFromAnalysis}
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
              onDismissMetadata={onDismissMetadata}
              onDismissThumbnails={onDismissThumbnails}
              onGenerateMetadata={onGenerateMetadata}
              onRefresh={onRefreshHealth}
              onGenerateThumbnails={onGenerateThumbnails}
              onGenerateThumbnailsBoost={onGenerateThumbnailsBoost}
              onSetThumbnailBoost={onSetThumbnailBoost}
              onOpenRecycleBin={onOpenHealthRecycleBin}
              onOpenOrganizePreview={onOpenHealthOrganizePreview}
              onLocateFailurePath={onLocateFailurePath}
            />
          </ErrorBoundary>
        ) : activePage === 'trash' ? (
          <MarkedForDeletionManager onRefresh={onRefreshWorkspace} />
        ) : (
          <>
            <div className="library-list-header">
              <LibraryToolbar
                mediaType={mediaType}
                showMediaTabs={mediaNavMode === 'toolbar' || !sidebarOpen}
                onMediaTypeChange={onChangeMediaType}
                audioCaptionFilter={audioCaptionFilter}
                onAudioCaptionFilterChange={onAudioCaptionFilterChange}
                filteredCount={visibleVideos.length}
                videoCount={videoCount}
                currentSizeLabel={formatBytes(currentViewSize)}
                search={search}
                onSearchChange={onSearchChange}
                sortBy={sortBy}
                onSortByChange={onSortByChange}
                sortDir={sortDir}
                onSortDirChange={onSortDirChange}
                showFavorited={showFavorited}
                onShowFavoritedChange={onShowFavoritedChange}
                favoritedCount={favoritedCount}
                viewMode={viewMode}
                onViewModeChange={onViewModeChange}
                onOpenFeed={onOpenFeed}
                onShuffle={onShuffle}
                onClearFilter={onClearFilter}
                showFavoritedInList={showFavoritedInList}
                onShowFavoritedInListChange={onShowFavoritedInListChange}
                fixedLayoutMode={fixedLayoutMode}
                onFixedLayoutModeChange={onFixedLayoutModeChange}
                cardSize={cardSize}
                onCardSizeChange={onCardSizeChange}
                batchActionAvailable={batchActionAvailable}
                batchSelectionMode={batchSelectionMode}
                onEnterBatchSelection={onEnterBatchSelection}
                stampActionAvailable={batchActionAvailable && !showFavorited && activeCollectionId == null}
                stampMode={stampMode}
                onToggleStampMode={onToggleStampMode}
                mergeActionAvailable={mergeEntryVisible}
                mergeSelectionMode={mergeSelectionMode}
                onEnterMergeSelection={onEnterMergeSelection}
                compressActionAvailable={mergeEntryVisible && visibleVideos.some((video) => isVideoFile(video.ext))}
                onEnterCompress={() => onOpenCompressWorkbench(visibleVideos.filter((video) => isVideoFile(video.ext)))}
                audioCaptionWorkbenchAvailable={mediaType === 'audio'}
                onOpenAudioCaptionWorkbench={() => onOpenAudioCaptionWorkbench(selectedFolderIds.length === 1 ? selectedFolderIds[0] : null)}
                onOpenBlindBox={onOpenBlindBox}
              />
              <div className="content-heading">
                <div className="content-heading-copy">
                  <span className="content-eyebrow">{activeCollectionId != null ? 'CUSTOM COLLECTION' : showFavorited ? 'YOUR COLLECTION' : 'LIBRARY'}</span>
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
                  {activeCollectionId != null && visibleVideos.length > 0 && (
                    <button
                      type="button"
                      className="collection-play-button"
                      onClick={() => {
                        const first = visibleVideos[0];
                        if (!first) return;
                        const playlist = isAudioFile(first.path)
                          ? visibleVideos.filter((item) => isAudioFile(item.path))
                          : visibleVideos.filter((item) => !isAudioFile(item.path) && !isTextFile(item.path) && !isComicExt(item.ext));
                        onPlay(first, playlist);
                      }}
                      title="按当前合集顺序连续播放"
                    >
                      <Play size={14} fill="currentColor" />
                      <span>顺序播放</span>
                    </button>
                  )}
                  {batchActionAvailable && !batchSelectionMode && !mergeSelectionMode && !stampMode && (
                    <button className="batch-action-button" onClick={onEnterBatchSelection} title={activeCollectionId != null ? '批量管理合集内项目' : showFavorited ? '批量管理收藏' : '批量整理当前列表中的视频'}>
                      <ListChecks size={15} strokeWidth={1.9} />
                      <span>{activeCollectionId != null || showFavorited ? '批量管理' : '批量整理'}</span>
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
                <button type="button" onClick={onViewOrganizePreview}>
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
                <button type="button" onClick={onOpenRecycleBin}>打开回收站</button>
              </div>
            )}
            <VideoGrid
              videos={layoutVideos}
              contentTransitionKey={contentTransitionKey.toString()}
              cardSize={cardSize}
              onCardSizeChange={onCardSizeChange}
              cardSizeRange={[CARD_MIN, CARD_MAX]}
              onPlay={onPlay}
              onToggleFavorite={onToggleFavorite}
              onBatchUnfavorite={onBatchUnfavorite}
              showFavorited={showFavorited}
              onRegenerateThumbnail={onRegenerateThumbnail}
              regeneratingThumbnailIds={regeneratingThumbnailIds}
              onMarkForDeletion={onMarkForDeletion}
              organizeCategories={organizeCategories}
              onSetOrganizeCategory={onSetOrganizeCategory}
              onBatchSetOrganizeCategory={onBatchSetOrganizeCategory}
              onCreateOrganizeCategory={onCreateOrganizeCategory}
              selectionMode={batchSelectionMode}
              selectedIds={batchSelectedIds}
              onToggleSelect={onToggleBatchSelection}
              onSelectionModeChange={onBatchSelectionModeChange}
              onSelectedIdsChange={onBatchSelectedIdsChange}
              stampMode={stampMode}
              stampCategoryId={stampCategoryId}
              onStampCategoryChange={onStampCategoryChange}
              onStampModeChange={onStampModeChange}
              hiddenVideoIds={fixedLayoutMode ? locallyHiddenVideoIds : undefined}
              categoryTooltipEnabled={categoryTooltipEnabled}
              folders={folders}
              showFolderPathInTooltip={selectedFolderIds.length > 0}
              hoverPreviewEnabled={hoverPreviewEnabled}
              viewMode={viewMode}
              onCompressVideo={(video) => onOpenCompressWorkbench([video], [video.id])}
              onCompressVideos={(targets) => onOpenCompressWorkbench(targets, targets.map((video) => video.id))}
              collections={collections}
              activeCollectionId={activeCollectionId}
              onAddToCollection={onAddToCollection}
              onRemoveFromCollection={onRemoveFromCollection}
              onCreateCollectionWithVideos={onCreateCollectionWithVideos}
              onMoveCollectionItem={onMoveCollectionItem}
            />
          </>
        )}
        {trimVisited && (
          <ErrorBoundary scope="panel" title="片头片尾工作台出现异常">
            <IntroOutroTrimView
              folders={overviewFolders.length > 0 ? overviewFolders : visibleFolders}
              hidden={activePage !== 'trim' || compressWorkbenchOpen}
              onBackgroundStatusChange={onTrimBackgroundStatusChange}
              onRefreshWorkspace={onRefreshWorkspace}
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
              onPlayAudio={onPlay}
              onNotify={notify}
              onRefreshWorkspace={onRefreshWorkspace}
            />
          </ErrorBoundary>
        )}
      </Suspense>
    </main>
  );
}
