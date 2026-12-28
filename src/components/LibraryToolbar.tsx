import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  AudioLines,
  BookOpen,
  ChevronDown,
  Clapperboard,
  Dices,
  FilterX,
  Film,
  Grid2x2,
  Heart,
  Images,
  LayoutGrid,
  List,
  ListChecks,
  Music2,
  Search,
  Sparkles,
  Square,
  MonitorPlay,
  RefreshCw,
  Combine,
  Minimize2,
  Stamp,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LibraryViewMode, MediaType, SortBy, SortDir } from '../types';
import { ToolbarMenu } from './ToolbarMenu';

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

interface LibraryToolbarProps {
  mediaType: MediaType;
  showMediaTabs?: boolean;
  onMediaTypeChange?: (type: MediaType) => void;
  audioCaptionFilter?: 'all' | 'with' | 'without';
  onAudioCaptionFilterChange?: (value: 'all' | 'with' | 'without') => void;
  filteredCount: number;
  videoCount: number;
  currentSizeLabel: string;
  search?: string;
  onSearchChange?: (value: string) => void;
  sortBy: SortBy;
  onSortByChange: (sort: SortBy) => void;
  sortDir: SortDir;
  onSortDirChange: (dir: SortDir) => void;
  showFavorited: boolean;
  onShowFavoritedChange: (show: boolean) => void;
  favoritedCount: number;
  viewMode: LibraryViewMode;
  onViewModeChange: (mode: LibraryViewMode) => void;
  onOpenFeed: () => void;
  onShuffle: () => void;
  onClearFilter: () => void;
  showFavoritedInList: boolean;
  onShowFavoritedInListChange: (show: boolean) => void;
  fixedLayoutMode: boolean;
  onFixedLayoutModeChange: (enabled: boolean) => void | Promise<void>;
  cardSize: number;
  onCardSizeChange: (size: number) => void;
  batchActionAvailable: boolean;
  batchSelectionMode: boolean;
  onEnterBatchSelection: () => void;
  stampActionAvailable?: boolean;
  stampMode?: boolean;
  onToggleStampMode?: () => void;
  mergeActionAvailable?: boolean;
  mergeSelectionMode?: boolean;
  onEnterMergeSelection?: () => void;
  compressActionAvailable?: boolean;
  onEnterCompress?: () => void;
  audioCaptionWorkbenchAvailable?: boolean;
  onOpenAudioCaptionWorkbench?: () => void;
  onOpenBlindBox?: () => void;
}

export function LibraryToolbar({
  mediaType,
  showMediaTabs = false,
  onMediaTypeChange,
  audioCaptionFilter = 'all',
  onAudioCaptionFilterChange,
  filteredCount,
  videoCount,
  currentSizeLabel,
  search = '',
  onSearchChange,
  sortBy,
  onSortByChange,
  sortDir,
  onSortDirChange,
  showFavorited,
  onShowFavoritedChange,
  favoritedCount,
  viewMode,
  onViewModeChange,
  onOpenFeed,
  onShuffle,
  onClearFilter,
  showFavoritedInList,
  onShowFavoritedInListChange,
  fixedLayoutMode,
  onFixedLayoutModeChange,
  cardSize,
  onCardSizeChange,
  batchActionAvailable,
  batchSelectionMode,
  onEnterBatchSelection,
  stampActionAvailable = false,
  stampMode = false,
  onToggleStampMode,
  mergeActionAvailable = false,
  mergeSelectionMode = false,
  onEnterMergeSelection,
  compressActionAvailable = false,
  onEnterCompress,
  audioCaptionWorkbenchAvailable = false,
  onOpenAudioCaptionWorkbench,
  onOpenBlindBox,
}: LibraryToolbarProps) {
  const [sortOpen, setSortOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [mediaSlider, setMediaSlider] = useState({ left: 0, width: 0 });
  const sortRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const mediaTabsRef = useRef<HTMLElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const filterOpen = searchExpanded || search.length > 0;

  useEffect(() => {
    if (!onSearchChange) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        event.preventDefault();
        setSearchExpanded(true);
        requestAnimationFrame(() => {
          filterInputRef.current?.focus();
          filterInputRef.current?.select();
        });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onSearchChange]);

  useLayoutEffect(() => {
    if (!showMediaTabs) return;
    const updateSlider = () => {
      const nav = mediaTabsRef.current;
      const active = nav?.querySelector<HTMLElement>('.media-tab.is-active');
      if (!nav || !active) return;
      setMediaSlider({ left: active.offsetLeft, width: active.offsetWidth });
    };
    updateSlider();
    const nav = mediaTabsRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateSlider);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [mediaType, showMediaTabs]);

  const sortOptions = SORT_OPTIONS.filter((item) => mediaType === 'video' || item.value !== 'duration').map((item) => (
    item.value === 'duration' && mediaType === 'video' ? { ...item, label: '视频时长' } : item
  ));
  const currentSort = sortOptions.find((item) => item.value === sortBy) ?? sortOptions[0];

  return (
    <div className="secondary-toolbar-row library-content-toolbar">
      <div className={`library-toolbar-summary${showMediaTabs ? ' has-media-tabs' : ''}`}>
        {showMediaTabs && onMediaTypeChange && (
          <nav className="media-tabs" aria-label="媒体类型" ref={mediaTabsRef}>
            <span
              className="media-tab-slider"
              aria-hidden="true"
              style={{ width: mediaSlider.width, transform: `translateX(${mediaSlider.left}px)` }}
            />
            {MEDIA_TABS.map(({ value, label, Icon }) => (
              <button key={value} className={`media-tab${mediaType === value ? ' is-active' : ''}`} aria-pressed={mediaType === value} onClick={() => onMediaTypeChange(value)}>
                <Icon size={15} strokeWidth={1.85} /><span>{label}</span>
              </button>
            ))}
          </nav>
        )}
        <span className="toolbar-count"><strong>{filteredCount.toLocaleString()}</strong><span> / {videoCount.toLocaleString()} 项</span><span className="toolbar-count-size">• {currentSizeLabel}</span></span>
      </div>
      <div className="library-toolbar-actions" role="group" aria-label="媒体显示与操作">
        {onSearchChange && (
          filterOpen ? (
            <label className="library-inline-search is-open">
              <Search size={13.5} strokeWidth={1.9} />
              <input
                ref={filterInputRef}
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                onBlur={() => { if (!search.trim()) setSearchExpanded(false); }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    if (search) {
                      onSearchChange('');
                    } else {
                      setSearchExpanded(false);
                      filterInputRef.current?.blur();
                    }
                  }
                }}
                placeholder="筛选当前列表…"
                aria-label="筛选当前媒体列表"
              />
              <button
                type="button"
                className="library-inline-search-clear"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onSearchChange('');
                  setSearchExpanded(false);
                }}
                title={search ? '清除筛选' : '收起筛选'}
                aria-label={search ? '清除筛选' : '收起筛选'}
              >
                <X size={13} />
              </button>
            </label>
          ) : (
            <button
              type="button"
              className="toolbar-icon-button quiet library-inline-search-trigger"
              onClick={() => {
                setSearchExpanded(true);
                requestAnimationFrame(() => filterInputRef.current?.focus());
              }}
              title="筛选当前列表 (Ctrl+F)"
              aria-label="筛选当前列表"
            >
              <Search size={15} strokeWidth={1.85} />
            </button>
          )
        )}
        <div className="library-toolbar-sort">
          <div className="sort-control" ref={sortRef}>
            <button className={`toolbar-quiet-button${sortOpen ? ' is-open' : ''}`} aria-haspopup="menu" aria-expanded={sortOpen} onClick={() => { setMoreOpen(false); setSortOpen((open) => !open); }}>
              <ArrowDownUp {...ICON} /><span>{currentSort.label}</span><ChevronDown size={14} className={sortOpen ? 'rotate-180' : undefined} />
            </button>
            {sortOpen && <ToolbarMenu anchorRef={sortRef} onClose={() => setSortOpen(false)}>
              {sortOptions.map(({ value, label, Icon }) => (
                <button key={value} className={`toolbar-menu-item${sortBy === value ? ' is-active' : ''}`} onClick={() => { onSortByChange(value); setSortOpen(false); }}>
                  <Icon {...ICON} /><span>{label}</span>{sortBy === value && <span className="menu-check">✓</span>}
                </button>
              ))}
            </ToolbarMenu>}
          </div>
          {sortBy !== 'random' && <button className="toolbar-icon-button quiet" onClick={() => onSortDirChange(sortDir === 'asc' ? 'desc' : 'asc')} title={sortDir === 'asc' ? '升序' : '降序'}>
            {sortDir === 'asc' ? <ArrowUp {...ICON} /> : <ArrowDown {...ICON} />}
          </button>}
        </div>
        <div className="library-toolbar-view">
          {mediaType === 'audio' && onAudioCaptionFilterChange && (
            <div className="audio-caption-filter" role="group" aria-label="音频字幕筛选">
              {([
                ['all', '全部'],
                ['with', '有字幕'],
                ['without', '无字幕'],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={audioCaptionFilter === value ? 'is-active' : undefined}
                  aria-pressed={audioCaptionFilter === value}
                  onClick={() => onAudioCaptionFilterChange(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button className={`toolbar-icon-button quiet${showFavorited ? ' is-active' : ''}`} onClick={() => onShowFavoritedChange(!showFavorited)} title={showFavorited ? '显示全部媒体' : `只看收藏${favoritedCount ? `（${favoritedCount}）` : ''}`}>
            <Heart {...ICON} fill={showFavorited ? 'currentColor' : 'none'} />
          </button>
          <div className="view-mode-toggle" role="group" aria-label="视图模式">
            <button className={`view-mode-option${viewMode === 'grid' ? ' is-active' : ''}`} onClick={() => onViewModeChange('grid')} title="网格视图" aria-label="网格视图" aria-pressed={viewMode === 'grid'}>
              <Grid2x2 {...ICON} />
            </button>
            <button className={`view-mode-option${viewMode === 'list' ? ' is-active' : ''}`} onClick={() => onViewModeChange('list')} title="列表视图" aria-label="列表视图" aria-pressed={viewMode === 'list'}>
              <List {...ICON} />
            </button>
          </div>
        </div>
        <div className="more-control" ref={moreRef}>
          <button className={`toolbar-quiet-button${moreOpen ? ' is-open' : ''}`} aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => { setSortOpen(false); setMoreOpen((open) => !open); }}>
            <span>更多</span><ChevronDown size={14} className={moreOpen ? 'rotate-180' : undefined} />
          </button>
          {moreOpen && <ToolbarMenu anchorRef={moreRef} align="right" onClose={() => setMoreOpen(false)}>
            <button className="toolbar-menu-item" onClick={() => { onOpenFeed(); setMoreOpen(false); }}><Clapperboard {...ICON} /><span>沉浸式刷视频</span></button>
            <button className="toolbar-menu-item" onClick={() => { onShuffle(); setMoreOpen(false); }}><Dices {...ICON} /><span>随机排列</span></button>
            <button className="toolbar-menu-item" onClick={() => { onClearFilter(); setMoreOpen(false); }}><FilterX {...ICON} /><span>清除筛选</span></button>
            <div className="toolbar-menu-separator" />
            <label className="toolbar-menu-toggle"><span>在列表中显示收藏</span><input type="checkbox" checked={showFavoritedInList} onChange={(event) => onShowFavoritedInListChange(event.target.checked)} /></label>
            <label className="toolbar-menu-toggle"><span>固定列表布局</span><input type="checkbox" checked={fixedLayoutMode} onChange={(event) => { void onFixedLayoutModeChange(event.target.checked); }} /></label>
            <div className="toolbar-menu-separator" />
            <div className="toolbar-menu-label"><Grid2x2 {...ICON} /><span>卡片大小</span><span className="toolbar-menu-value">{cardSize}px</span></div>
            <input className="card-size-range app-range" type="range" min={120} max={420} value={cardSize} style={{ ['--range-progress' as string]: `${((cardSize - 120) / 300) * 100}%` }} onChange={(event) => onCardSizeChange(Number(event.target.value))} />
          </ToolbarMenu>}
        </div>
        {onOpenBlindBox && !batchSelectionMode && !mergeSelectionMode && !stampMode && (
          <button className="library-batch-button blindbox-toolbar-button" onClick={onOpenBlindBox} title="今晚看点什么：按条件随机翻牌抽选作品">
            <Dices size={15} strokeWidth={1.9} /><span>抽一张</span>
          </button>
        )}
        {stampActionAvailable && !batchSelectionMode && !mergeSelectionMode && onToggleStampMode && (
          <button
            className={`library-batch-button stamp-toolbar-button${stampMode ? ' is-active' : ''}`}
            onClick={onToggleStampMode}
            aria-pressed={stampMode}
            title={stampMode ? '退出印章分类模式 (Esc)' : '先选分类，再连续单击卡片快速归类'}
          >
            <Stamp size={15} strokeWidth={1.9} /><span>{stampMode ? '退出印章' : '印章分类'}</span>
          </button>
        )}
        {batchActionAvailable && !batchSelectionMode && !stampMode && (
          <button className="library-batch-button" onClick={onEnterBatchSelection} title="批量整理当前列表中的媒体">
            <ListChecks size={15} strokeWidth={1.9} /><span>批量整理</span>
          </button>
        )}
        {mergeActionAvailable && !batchSelectionMode && !mergeSelectionMode && !stampMode && onEnterMergeSelection && (
          <button className="library-batch-button merge-toolbar-button" onClick={onEnterMergeSelection} title="选择视频合并">
            <Combine size={15} strokeWidth={1.9} /><span>视频合并</span>
          </button>
        )}
        {compressActionAvailable && !batchSelectionMode && !mergeSelectionMode && !stampMode && onEnterCompress && (
          <button className="library-batch-button compress-toolbar-button" onClick={onEnterCompress} title="对当前列表视频进行 HEVC 高画质压缩">
            <Minimize2 size={15} strokeWidth={1.9} /><span>视频压缩</span>
          </button>
        )}
        {audioCaptionWorkbenchAvailable && !batchSelectionMode && !mergeSelectionMode && !stampMode && onOpenAudioCaptionWorkbench && (
          <button className="library-batch-button" onClick={onOpenAudioCaptionWorkbench} title="打开音频转文字批量工作台">
            <AudioLines size={15} strokeWidth={1.9} /><span>批量转文字</span>
          </button>
        )}
      </div>
    </div>
  );
}
