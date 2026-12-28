import { useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  AudioLines,
  BookOpen,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock3,
  Eye,
  Film,
  HardDrive,
  Heart,
  Home,
  Images,
  LayoutGrid,
  Loader2,
  Minimize2,
  Music2,
  PanelLeftClose,
  Search,
  SkipForward,
  Trash2,
} from 'lucide-react';
import { audioCaptionTaskCounts, isAudioCaptionTaskActive } from '../audioCaptionTasks';
import { SIDEBAR_MIN_WIDTH } from '../layout';
import type {
  AudioCaptionTask,
  Folder,
  FolderSortBy,
  MediaCollection,
  MediaNavMode,
  MediaType,
  OrganizeCategory,
  SortDir,
  TrimBackgroundStatus,
  Video,
} from '../types';
import { AppSidebarCollections } from './AppSidebarCollections';
import { FolderTree } from './FolderTree';
import { OrganizePreviewTree } from './OrganizePreviewTree';
import { ToolbarMenu } from './ToolbarMenu';
import type { CompressBackgroundStatus } from './VideoCompressView';

export type AppPage = 'overview' | 'library' | 'health' | 'trash' | 'analysis' | 'trim' | 'captions';

export interface AppSidebarProps {
  sidebarWidth: number;
  sidebarResizing: boolean;
  onCloseSidebar: () => void;
  onStartResize: (event: React.PointerEvent<HTMLDivElement>) => void;
  activePage: AppPage;
  showFavorited: boolean;
  collections: MediaCollection[];
  activeCollectionId: number | null;
  onSelectCollection: (collectionId: number) => void;
  onCreateCollection: (name: string) => Promise<MediaCollection | null>;
  onRenameCollection: (collectionId: number, name: string) => Promise<boolean>;
  onDeleteCollection: (collection: MediaCollection) => Promise<boolean>;
  compressWorkbenchActive: boolean;
  compressWorkbenchOpen: boolean;
  compressBackgroundStatus: CompressBackgroundStatus | null;
  trimBackgroundStatus: TrimBackgroundStatus | null;
  duplicateScanTask: import('../types').BackgroundTaskSummary | null;
  audioCaptionTask: AudioCaptionTask | null;
  overviewVideoCount: number;
  videoCount: number;
  overviewFavoriteCount: number;
  favoritedCount: number;
  overviewFolderCount: number;
  markedForDeletionCount: number;
  mediaNavMode: MediaNavMode;
  mediaType: MediaType;
  sidebarFolderTab: 'source' | 'preview';
  folderSortBy: FolderSortBy;
  folderSortDir: SortDir;
  overviewFolders: Folder[];
  visibleFolders: Folder[];
  selectedFolderIds: number[];
  organizePreviewVideos: Video[];
  organizeCategories: OrganizeCategory[];
  organizePreviewCategoryId: number | null;
  organizePreviewLoading: boolean;
  onOpenOverview: () => void;
  onOpenLibrary: () => void;
  onOpenFavorites: () => void;
  onOpenAnalysis: () => void;
  onOpenTrim: () => void;
  onOpenCaptions: () => void;
  onOpenCompressWorkbench: () => void;
  onChangeMediaType: (type: MediaType) => void;
  onSelectSourceFolderTab: () => void;
  onSelectPreviewFolderTab: () => void;
  onFolderSortByChange: (sortBy: FolderSortBy) => void;
  onToggleFolderSortDir: () => void;
  onFolderSelectionChange: (ids: number[]) => void;
  onDeleteFolder: (folder: Folder) => void;
  onDeleteFoldersFromDisk: (folderIds: number[]) => void;
  onDeleteUnfavoritedVideos: (folder: Folder) => void;
  onHideFolder: (folder: Folder) => void;
  onOpenFolder: (folder: Folder) => void;
  onToggleFolderLocked: (folder: Folder) => void;
  onSelectPreviewCategory: (categoryId: number | null) => void;
  onOpenHealth: () => void;
  onOpenRecycleBin: () => void;
}

export function AppSidebar({
  sidebarWidth,
  sidebarResizing,
  onCloseSidebar,
  onStartResize,
  activePage,
  showFavorited,
  collections,
  activeCollectionId,
  onSelectCollection,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  compressWorkbenchActive,
  compressWorkbenchOpen,
  compressBackgroundStatus,
  trimBackgroundStatus,
  duplicateScanTask,
  audioCaptionTask,
  overviewVideoCount,
  videoCount,
  overviewFavoriteCount,
  favoritedCount,
  overviewFolderCount,
  markedForDeletionCount,
  mediaNavMode,
  mediaType,
  sidebarFolderTab,
  folderSortBy,
  folderSortDir,
  overviewFolders,
  visibleFolders,
  selectedFolderIds,
  organizePreviewVideos,
  organizeCategories,
  organizePreviewCategoryId,
  organizePreviewLoading,
  onOpenOverview,
  onOpenLibrary,
  onOpenFavorites,
  onOpenAnalysis,
  onOpenTrim,
  onOpenCaptions,
  onOpenCompressWorkbench,
  onChangeMediaType,
  onSelectSourceFolderTab,
  onSelectPreviewFolderTab,
  onFolderSortByChange,
  onToggleFolderSortDir,
  onFolderSelectionChange,
  onDeleteFolder,
  onDeleteFoldersFromDisk,
  onDeleteUnfavoritedVideos,
  onHideFolder,
  onOpenFolder,
  onToggleFolderLocked,
  onSelectPreviewCategory,
  onOpenHealth,
  onOpenRecycleBin,
}: AppSidebarProps) {
  const [folderSortMenuOpen, setFolderSortMenuOpen] = useState(false);
  const folderSortRef = useRef<HTMLDivElement>(null);
  const [folderExpandSummary, setFolderExpandSummary] = useState({ hasExpandable: false, hasExpanded: false });
  const [folderExpandAction, setFolderExpandAction] = useState<{ type: 'collapse-all' | 'expand-all'; seq: number } | null>(null);

  return (
    <aside
      className={`library-sidebar${sidebarResizing ? ' is-resizing' : ''}`}
      style={{ width: sidebarWidth, flexBasis: sidebarWidth, minWidth: SIDEBAR_MIN_WIDTH }}
    >
      <nav className="sidebar-nav" aria-label="媒体库导航">
        <div className="sidebar-nav-heading">
          <span className="sidebar-eyebrow">工作区</span>
          <button
            className="sidebar-collapse-button"
            onClick={onCloseSidebar}
            title="收起侧栏"
            aria-label="收起侧栏"
          >
            <PanelLeftClose size={15} strokeWidth={1.8} />
          </button>
        </div>
        <button className={`sidebar-nav-item${!compressWorkbenchOpen && activePage === 'overview' ? ' is-active' : ''}`} onClick={onOpenOverview}>
          <Home size={15} strokeWidth={1.8} /><span>概览</span>
        </button>
        <button className={`sidebar-nav-item${!compressWorkbenchOpen && activePage === 'library' && !showFavorited && activeCollectionId == null ? ' is-active' : ''}`} onClick={onOpenLibrary}>
          <LayoutGrid size={15} strokeWidth={1.8} /><span>媒体库</span><span className="sidebar-nav-count">{(activePage === 'overview' ? overviewVideoCount : videoCount).toLocaleString()}</span>
        </button>
        <button className={`sidebar-nav-item${!compressWorkbenchOpen && activePage === 'library' && showFavorited ? ' is-active' : ''}`} onClick={onOpenFavorites}>
          <Heart size={15} strokeWidth={1.8} fill={showFavorited ? 'currentColor' : 'none'} /><span>收藏</span><span className="sidebar-nav-count">{(activePage === 'overview' ? overviewFavoriteCount : favoritedCount).toLocaleString()}</span>
        </button>
        <div className="sidebar-nav-heading is-sub-group">
          <span className="sidebar-eyebrow">工具箱</span>
        </div>
        <button className={'sidebar-nav-item' + (!compressWorkbenchOpen && activePage === 'analysis' ? ' is-active' : '')} onClick={onOpenAnalysis}>
          <HardDrive size={15} strokeWidth={1.8} /><span>文件分析</span>
          {duplicateScanTask && (duplicateScanTask.status === 'running' || duplicateScanTask.status === 'canceling') && (
            <span className="sidebar-nav-status" title={duplicateScanTask.detail ?? '正在后台查重'}>
              <Loader2 size={11} className="spin" />
              {duplicateScanTask.total && duplicateScanTask.total > 0
                ? `${duplicateScanTask.current ?? 0}/${duplicateScanTask.total}`
                : '查重中'}
            </span>
          )}
        </button>
        <button className={'sidebar-nav-item' + (!compressWorkbenchOpen && activePage === 'trim' ? ' is-active' : '')} onClick={onOpenTrim}>
          <SkipForward size={15} strokeWidth={1.8} /><span>片头片尾跳过</span>
          {trimBackgroundStatus && (
            <span className="sidebar-nav-status" title={trimBackgroundStatus.message}>
              <Loader2 size={11} className="spin" />
              {trimBackgroundStatus.total > 0
                ? `${trimBackgroundStatus.current}/${trimBackgroundStatus.total}`
                : (trimBackgroundStatus.kind === 'trimming' ? '裁剪中' : '识别中')}
            </span>
          )}
        </button>
        <button className={'sidebar-nav-item' + (!compressWorkbenchOpen && activePage === 'captions' ? ' is-active' : '')} onClick={onOpenCaptions}>
          <AudioLines size={15} strokeWidth={1.8} /><span>音频转文字</span>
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
        {compressWorkbenchActive && (
          <button
            className={'sidebar-nav-item' + (compressWorkbenchOpen ? ' is-active' : '')}
            onClick={onOpenCompressWorkbench}
          >
            <Minimize2 size={15} strokeWidth={1.8} /><span>高画质压缩</span>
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
      <AppSidebarCollections
        collections={collections}
        activeCollectionId={activeCollectionId}
        isLibraryActive={!compressWorkbenchOpen && activePage === 'library'}
        onSelectCollection={onSelectCollection}
        onCreateCollection={onCreateCollection}
        onRenameCollection={onRenameCollection}
        onDeleteCollection={onDeleteCollection}
      />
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
                  onClick={() => onChangeMediaType(value)}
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
            onClick={onSelectSourceFolderTab}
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
            onClick={onSelectPreviewFolderTab}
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
                        <button
                          key={value}
                          type="button"
                          className={`toolbar-menu-item${folderSortBy === value ? ' is-active' : ''}`}
                          onClick={() => { onFolderSortByChange(value); setFolderSortMenuOpen(false); }}
                        >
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
                  onClick={onToggleFolderSortDir}
                >
                  {folderSortDir === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                </button>
                <button
                  type="button"
                  className="toolbar-icon-button quiet"
                  disabled={!folderExpandSummary.hasExpandable}
                  title={folderExpandSummary.hasExpanded ? '全部折叠目录' : '全部展开目录'}
                  aria-label={folderExpandSummary.hasExpanded ? '全部折叠目录' : '全部展开目录'}
                  onClick={() => setFolderExpandAction((prev) => ({
                    type: folderExpandSummary.hasExpanded ? 'collapse-all' : 'expand-all',
                    seq: (prev?.seq ?? 0) + 1,
                  }))}
                >
                  {folderExpandSummary.hasExpanded ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
                </button>
              </div>
            </div>
            <FolderTree
              folders={activePage === 'overview' ? overviewFolders : visibleFolders}
              selectedFolderIds={selectedFolderIds}
              onSelectionChange={onFolderSelectionChange}
              onDeleteFolder={onDeleteFolder}
              onDeleteFoldersFromDisk={onDeleteFoldersFromDisk}
              onDeleteUnfavoritedVideos={onDeleteUnfavoritedVideos}
              onHideFolder={onHideFolder}
              onOpenFolder={onOpenFolder}
              onToggleLocked={onToggleFolderLocked}
              folderSortBy={folderSortBy}
              folderSortDir={folderSortDir}
              favoritedCount={activePage === 'overview' ? overviewFavoriteCount : favoritedCount}
              markedForDeletionCount={markedForDeletionCount}
              expandAction={folderExpandAction}
              onExpandSummaryChange={setFolderExpandSummary}
              minimal
            />
          </>
        ) : (
          <OrganizePreviewTree
            videos={organizePreviewVideos}
            organizeCategories={organizeCategories}
            selectedCategoryId={organizePreviewCategoryId}
            onSelectCategory={onSelectPreviewCategory}
            loading={organizePreviewLoading}
          />
        )}
      </div>
      <div className="sidebar-footer">
        <span>本地媒体库</span><span className="sidebar-footer-dot" /> <span>Windows</span>
        <div className="sidebar-footer-actions">
          <button
            className={`sidebar-footer-health${activePage === 'health' ? ' is-active' : ''}`}
            onClick={onOpenHealth}
            title="健康中心"
            aria-label="健康中心"
          >
            <Activity size={14} />
          </button>
          <button
            className={`sidebar-footer-health sidebar-footer-recycle${activePage === 'trash' ? ' is-active' : ''}`}
            onClick={onOpenRecycleBin}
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
        onPointerDown={onStartResize}
      />
    </aside>
  );
}
