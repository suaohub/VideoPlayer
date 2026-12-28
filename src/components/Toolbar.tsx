import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  BookOpen,
  ChevronDown,
  Clapperboard,
  Clock3,
  Dices,
  Film,
  FilterX,
  FolderKanban,
  FolderPlus,
  Grid2x2,
  Heart,
  Images,
  LayoutGrid,
  List,
  Loader2,
  Maximize2,
  Menu,
  Minus,
  MonitorPlay,
  Moon,
  Music2,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Square,
  Sun,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Theme, ImportProgress, ThumbnailProgress, OperationProgress, MediaType, SortBy, SortDir, LibraryViewMode } from '../types';
import { MergeTaskStatus, type MergeTaskState } from './MergeTaskStatus';
import brandMarkUrl from '../../assets/medianest-mark.svg';

interface ToolbarProps {
  taskCenterSlot?: ReactNode;
  themeFxSlot?: ReactNode;
  captionTaskStatus?: ReactNode;
  theme: Theme;
  onThemeChange: (t: Theme) => void;
  onShuffle: () => void;
  onClearFilter: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onOrganize: () => void;
  organizePendingCount: number;
  organizing: boolean;
  organizeSyncing: boolean;
  mergeTaskState?: MergeTaskState;
  mergeTaskCount?: number;
  mergeProgress?: number | null;
  mergeTaskStatusDismissed?: boolean;
  onOpenMergeTask?: () => void;
  onDismissMergeTaskStatus?: () => void;
  onImport: () => void;
  refreshing: boolean;
  sidebarOpen: boolean;
  onSidebarOpenChange: (open: boolean) => void;
  pageLabel?: string;
  pageCurrent?: string;
  isOverview?: boolean;
  hideSecondary?: boolean;
  mediaType: MediaType;
  onMediaTypeChange: (t: MediaType) => void;
  sortBy: SortBy;
  onSortByChange: (s: SortBy) => void;
  sortDir: SortDir;
  onSortDirChange: (d: SortDir) => void;
  viewMode: LibraryViewMode;
  onViewModeChange: (mode: LibraryViewMode) => void;
  onOpenFeed: () => void;
  search: string;
  onSearchChange: (s: string) => void;
  onOpenCommandPalette?: () => void;
  videoCount: number;
  onOverviewSection?: (section: 'continue' | 'recent' | 'favorites') => void;
  filteredCount: number;
  importing: boolean;
  importProgress: ImportProgress | null;
  thumbProgress: ThumbnailProgress | null;
  operationProgress: OperationProgress | null;
  cardSize: number;
  onCardSizeChange: (n: number) => void;
  unmountedDrives: string[];
  showFavorited: boolean;
  onShowFavoritedChange: (show: boolean) => void;
  showFavoritedInList: boolean;
  onShowFavoritedInListChange: (show: boolean) => void;
  fixedLayoutMode: boolean;
  onFixedLayoutModeChange: (enabled: boolean) => void | Promise<void>;
  favoritedCount: number;
  isMaximized: boolean;
  isExpanded: boolean;
  isFullscreen: boolean;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

const MEDIA_TABS: { value: MediaType; label: string; Icon: typeof LayoutGrid }[] = [
  { value: 'all', label: '全部', Icon: LayoutGrid },
  { value: 'video', label: '视频', Icon: Film },
  { value: 'audio', label: '音频', Icon: Music2 },
  { value: 'text', label: '小说', Icon: BookOpen },
  { value: 'comic', label: '漫画', Icon: Images },
];

const SORT_OPTIONS: { value: SortBy; label: string; Icon: typeof LayoutGrid }[] = [
  { value: 'added', label: '最近添加', Icon: Sparkles },
  { value: 'name', label: '名称', Icon: Search },
  { value: 'size', label: '文件大小', Icon: Square },
  { value: 'duration', label: '时长', Icon: MonitorPlay },
  { value: 'mtime', label: '修改时间', Icon: RefreshCw },
  { value: 'random', label: '随机', Icon: Dices },
];

const ICON = { size: 16, strokeWidth: 1.8 } as const;

function Toolbar({
  taskCenterSlot,
  themeFxSlot,
  captionTaskStatus,
  theme,
  onThemeChange,
  onShuffle,
  onClearFilter,
  onOpenSettings,
  onRefresh,
  onOrganize = () => {},
  organizePendingCount = 0,
  organizing = false,
  organizeSyncing = false,
  mergeTaskState = 'idle',
  mergeTaskCount = 0,
  mergeProgress = null,
  mergeTaskStatusDismissed = false,
  onOpenMergeTask,
  onDismissMergeTaskStatus,
  onImport,
  refreshing,
  sidebarOpen,
  onSidebarOpenChange,
  pageLabel = '媒体库',
  pageCurrent,
  isOverview = false,
  hideSecondary = false,
  mediaType,
  onMediaTypeChange,
  sortBy,
  onSortByChange,
  sortDir,
  onSortDirChange,
  viewMode,
  onViewModeChange,
  onOpenFeed,
  search,
  onSearchChange,
  onOpenCommandPalette,
  videoCount,
  onOverviewSection = () => {},
  filteredCount,
  importing,
  importProgress,
  thumbProgress,
  operationProgress,
  cardSize,
  onCardSizeChange,
  unmountedDrives,
  showFavorited,
  onShowFavoritedChange,
  showFavoritedInList,
  onShowFavoritedInListChange,
  fixedLayoutMode,
  onFixedLayoutModeChange,
  favoritedCount,
  isMaximized,
  isExpanded,
  isFullscreen,
  onMinimize,
  onToggleMaximize,
  onClose,
}: ToolbarProps) {
  const [sortOpen, setSortOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!sortOpen && !moreOpen) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Node;
      if (sortRef.current && !sortRef.current.contains(target)) setSortOpen(false);
      if (moreRef.current && !moreRef.current.contains(target)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [sortOpen, moreOpen]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (onOpenCommandPalette) {
          onOpenCommandPalette();
        } else {
          searchInputRef.current?.focus();
        }
      }
      if (event.key === 'Escape' && document.activeElement === searchInputRef.current) {
        searchInputRef.current?.blur();
      }
    };
    document.addEventListener('keydown', focusSearch);
    return () => document.removeEventListener('keydown', focusSearch);
  }, [onOpenCommandPalette]);

  const sortOptions = SORT_OPTIONS.filter((item) => mediaType === 'video' || item.value !== 'duration').map((item) => (
    item.value === 'duration' && mediaType === 'video'
      ? { ...item, label: '视频时长' }
      : item
  ));
  const currentSort = sortOptions.find((item) => item.value === sortBy) ?? sortOptions[0];
  const mediaLabel = pageCurrent ?? MEDIA_TABS.find((item) => item.value === mediaType)?.label ?? '媒体库';

  return (
    <header
      className={`app-topbar${isExpanded ? ' is-expanded' : ''}${isFullscreen ? ' is-fullscreen' : ''}`}
    >
      <div className="primary-toolbar-row" style={{ WebkitAppRegion: 'drag' }}>
        <div className="topbar-left-group">
          <div className="brand-lockup" aria-label="MediaNest">
            <div className="brand-mark"><img src={brandMarkUrl} alt="" /></div>
            <span className="brand-name">MediaNest</span>
          </div>
          <button
            className={`sidebar-trigger${sidebarOpen ? ' is-active' : ''}`}
            style={{ WebkitAppRegion: 'no-drag' }}
            onClick={() => onSidebarOpenChange(!sidebarOpen)}
            title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
            aria-label={sidebarOpen ? '收起侧栏' : '展开侧栏'}
          >
            {sidebarOpen ? <PanelLeft {...ICON} /> : <Menu {...ICON} />}
          </button>
          <div className="page-context">
            <span className="page-context-label">{pageLabel}</span>
            <span className="page-context-divider">/</span>
            <span className="page-context-current">{mediaLabel}</span>
          </div>
        </div>

        <label className="search-field" style={{ WebkitAppRegion: 'no-drag' }}>
          <Search size={14} strokeWidth={1.8} />
          <input
            ref={searchInputRef}
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜索媒体、标签或路径"
            aria-label="搜索媒体名称或路径"
          />
          {search && <button type="button" className="search-clear" onClick={() => onSearchChange('')} aria-label="清除搜索"><X size={13} /></button>}
          {!search && (
            <kbd
              onClick={onOpenCommandPalette ? (event) => { event.preventDefault(); onOpenCommandPalette(); } : undefined}
              title={onOpenCommandPalette ? '打开全局命令与秒搜面板 (Ctrl+K)' : undefined}
              style={onOpenCommandPalette ? { cursor: 'pointer' } : undefined}
            >
              Ctrl K
            </kbd>
          )}
        </label>

        <div className="primary-toolbar-actions" style={{ WebkitAppRegion: 'no-drag' }}>
          {themeFxSlot}
          {taskCenterSlot}
          {captionTaskStatus && <div className="caption-task-titlebar-slot">{captionTaskStatus}</div>}
          {mergeTaskState !== 'idle' && !mergeTaskStatusDismissed && <MergeTaskStatus state={mergeTaskState} count={mergeTaskCount}
            progress={mergeProgress} onOpen={onOpenMergeTask} onDismiss={onDismissMergeTaskStatus} />}
          <div className={`organize-toolbar-slot${organizePendingCount > 0 ? ' is-visible' : ''}`} aria-hidden={organizePendingCount === 0}>
            <button
              className="organize-toolbar-button"
              onClick={onOrganize}
              disabled={organizing || organizeSyncing || organizePendingCount === 0}
              aria-busy={organizing || organizeSyncing}
              aria-label={organizing ? '正在整理文件' : organizeSyncing ? '正在同步整理状态' : `整理 ${organizePendingCount} 个待处理视频`}
              title={organizing ? '正在整理文件' : organizeSyncing ? '正在同步整理状态，请稍候' : `整理 ${organizePendingCount} 个待处理视频`}
              tabIndex={organizePendingCount > 0 ? 0 : -1}
            >
              {organizing || organizeSyncing ? <Loader2 size={14} className="spin" /> : <FolderKanban size={14} />}
              <span>{organizing ? '整理中' : organizeSyncing ? '同步中' : '整理'}</span>
              {!organizing && !organizeSyncing && <span className="organize-toolbar-count">{organizePendingCount.toLocaleString()}</span>}
            </button>
          </div>
          <button
            className={`import-button${refreshing ? ' is-busy' : ''}`}
            onClick={onImport}
            disabled={importing || refreshing}
            aria-busy={refreshing || importing}
            title={refreshing ? '正在刷新媒体库，请稍候' : importing ? '正在导入媒体，请稍候' : '导入媒体'}
          >
            {refreshing
              ? <RefreshCw size={14} className="spin" />
              : importing
                ? <Loader2 size={14} className="spin" />
                : <FolderPlus size={14} strokeWidth={1.85} />}
            <span>{refreshing ? '刷新中' : importing ? '导入中' : '导入'}</span>
          </button>
          <button className="toolbar-icon-button" onClick={onRefresh} disabled={refreshing || importing} aria-busy={refreshing} title={refreshing ? '正在刷新媒体库，请稍候' : '刷新媒体库'}>
            <RefreshCw size={15} strokeWidth={1.8} className={refreshing ? 'spin' : undefined} />
          </button>
          <button
            className="toolbar-icon-button"
            onClick={() => onThemeChange(theme === 'night' ? 'day' : 'night')}
            title={theme === 'night' ? '切换到日间主题' : '切换到夜间主题'}
            aria-label={theme === 'night' ? '切换到日间主题' : '切换到夜间主题'}
          >
            {theme === 'night' ? <Sun size={15} strokeWidth={1.8} /> : <Moon size={15} strokeWidth={1.8} />}
          </button>
          <button className="toolbar-icon-button" onClick={onOpenSettings} title="设置">
            <Settings size={15} strokeWidth={1.8} />
          </button>
          {!isFullscreen && (
            <>
              <span className="topbar-win-divider" aria-hidden="true" />
              <div className="window-controls">
                <button className="window-control" onClick={onMinimize} title="最小化"><Minus size={14} /></button>
                <button className="window-control" onClick={onToggleMaximize} title={isMaximized ? '还原' : '最大化'}>
                  {isMaximized ? <Square size={12} /> : <Maximize2 size={13} />}
                </button>
                <button className="window-control window-control-close" onClick={onClose} title="关闭"><X size={14} /></button>
              </div>
            </>
          )}
        </div>
      </div>

      {hideSecondary ? null : isOverview ? (
        <div className="secondary-toolbar-row overview-toolbar-row">
          <div className="overview-toolbar-label"><Sparkles size={15} /><span>快速浏览</span></div>
          <div className="secondary-toolbar-spacer" />
          <div className="overview-toolbar-links" aria-label="概览内容导航">
            <button type="button" onClick={() => onOverviewSection('continue')}><Clock3 size={14} /><span>继续播放</span></button>
            <button type="button" onClick={() => onOverviewSection('recent')}><Sparkles size={14} /><span>最近添加</span></button>
            <button type="button" onClick={() => onOverviewSection('favorites')}><Heart size={14} /><span>收藏</span></button>
          </div>
        </div>
      ) : <div className="secondary-toolbar-row">
        <nav className="media-tabs" aria-label="媒体类型">
          {MEDIA_TABS.map(({ value, label, Icon }) => (
            <button
              key={value}
              className={`media-tab${mediaType === value ? ' is-active' : ''}`}
              onClick={() => onMediaTypeChange(value)}
            >
              <Icon size={15} strokeWidth={1.85} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="secondary-toolbar-spacer" />
        <span className="toolbar-count"><strong>{filteredCount.toLocaleString()}</strong><span> / {videoCount.toLocaleString()} 项</span></span>
        <div className="toolbar-divider" />
        <div className="sort-control" ref={sortRef}>
          <button className={`toolbar-quiet-button${sortOpen ? ' is-open' : ''}`} onClick={() => setSortOpen((open) => !open)}>
            <ArrowDownUp {...ICON} />
            <span>{currentSort.label}</span>
            <ChevronDown size={14} className={sortOpen ? 'rotate-180' : undefined} />
          </button>
          {sortOpen && (
            <div className="toolbar-menu" role="menu">
              {sortOptions.map(({ value, label, Icon }) => (
                <button key={value} className={`toolbar-menu-item${sortBy === value ? ' is-active' : ''}`} onClick={() => { onSortByChange(value); setSortOpen(false); }}>
                  <Icon {...ICON} /><span>{label}</span>{sortBy === value && <span className="menu-check">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        {sortBy !== 'random' && (
          <button className="toolbar-icon-button quiet" onClick={() => onSortDirChange(sortDir === 'asc' ? 'desc' : 'asc')} title={sortDir === 'asc' ? '升序' : '降序'}>
            {sortDir === 'asc' ? <ArrowUp {...ICON} /> : <ArrowDown {...ICON} />}
          </button>
        )}
        <button className={`toolbar-icon-button quiet${showFavorited ? ' is-active' : ''}`} onClick={() => onShowFavoritedChange(!showFavorited)} title={showFavorited ? '显示全部媒体' : `只看收藏${favoritedCount ? `（${favoritedCount}）` : ''}`}>
          <Heart {...ICON} fill={showFavorited ? 'currentColor' : 'none'} />
        </button>
        <button
          className="toolbar-icon-button quiet"
          onClick={() => onViewModeChange(viewMode === 'grid' ? 'list' : 'grid')}
          title={viewMode === 'grid' ? '切换为列表视图' : '切换为网格视图'}
          aria-label={viewMode === 'grid' ? '切换为列表视图' : '切换为网格视图'}
          aria-pressed={viewMode === 'list'}
        >
          {viewMode === 'grid' ? <List {...ICON} /> : <Grid2x2 {...ICON} />}
        </button>
        <div className="more-control" ref={moreRef}>
          <button className={`toolbar-quiet-button${moreOpen ? ' is-open' : ''}`} onClick={() => setMoreOpen((open) => !open)}>
            <span>更多</span><ChevronDown size={14} className={moreOpen ? 'rotate-180' : undefined} />
          </button>
          {moreOpen && (
            <div className="toolbar-menu toolbar-menu-right" role="menu">
              <button className="toolbar-menu-item" onClick={() => { onOpenFeed(); setMoreOpen(false); }}><Clapperboard {...ICON} /><span>沉浸式刷视频</span></button>
              <button className="toolbar-menu-item" onClick={() => { onShuffle(); setMoreOpen(false); }}><Dices {...ICON} /><span>随机排列</span></button>
              <button className="toolbar-menu-item" onClick={() => { onClearFilter(); setMoreOpen(false); }}><FilterX {...ICON} /><span>清除筛选</span></button>
              <div className="toolbar-menu-separator" />
              <label className="toolbar-menu-toggle">
                <span>在列表中显示收藏</span>
                <input type="checkbox" checked={showFavoritedInList} onChange={(event) => onShowFavoritedInListChange(event.target.checked)} />
              </label>
              <label className="toolbar-menu-toggle">
                <span>固定列表布局</span>
                <input type="checkbox" checked={fixedLayoutMode} onChange={(event) => { void onFixedLayoutModeChange(event.target.checked); }} />
              </label>
              <div className="toolbar-menu-separator" />
              <div className="toolbar-menu-label"><Grid2x2 {...ICON} /><span>卡片大小</span><span className="toolbar-menu-value">{cardSize}px</span></div>
              <input className="card-size-range app-range" type="range" min={120} max={420} value={cardSize} style={{ ['--range-progress' as string]: `${((cardSize - 120) / 300) * 100}%` }} onChange={(event) => onCardSizeChange(Number(event.target.value))} />
            </div>
          )}
        </div>
      </div>}

      {(unmountedDrives.length > 0 || (importing && importProgress) || (!importing && thumbProgress) || operationProgress) && (
        <div className="status-strip">
          {unmountedDrives.length > 0 && <div className="status-message warning"><TriangleAlert size={14} /><span>未连接的磁盘已隐藏：{unmountedDrives.join('、')}</span></div>}
          {importing && importProgress && <ProgressStatus label="正在扫描媒体" current={importProgress.current} total={importProgress.total} detail={importProgress.file} />}
          {!importing && thumbProgress && thumbProgress.total > 0 && <ProgressStatus label="正在生成预览" current={thumbProgress.done} total={thumbProgress.total} />}
          {operationProgress && operationProgress.total > 0 && (
            <ProgressStatus
              label={operationProgress.kind === 'organize' ? '正在整理文件' : '正在删除文件'}
              current={operationProgress.current}
              total={operationProgress.total}
              detail={operationProgress.detail}
            />
          )}
        </div>
      )}
    </header>
  );
}

function ProgressStatus({ label, current, total, detail }: { label: string; current: number; total: number; detail?: string }) {
  const percent = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  return <div className="status-progress"><div className="status-progress-copy"><span>{label}</span><span>{current} / {total}{detail ? ` · ${detail}` : ''}</span></div><div className="status-progress-track"><div style={{ width: `${percent}%` }} /></div></div>;
}

export { Toolbar };
