import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  AudioLines,
  BookOpen,
  CornerDownLeft,
  Dices,
  Film,
  Folder as FolderIcon,
  FolderPlus,
  HardDrive,
  Heart,
  Home,
  Images,
  LayoutGrid,
  ListMusic,
  Loader2,
  Moon,
  Music2,
  RefreshCw,
  Search,
  Settings,
  SkipForward,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatBytes } from '../formatBytes';
import { isAudioFile, isComicExt, isTextFile } from '../media';
import type { Folder, MediaCollection, MediaType, Theme, Video } from '../types';
import './CommandPalette.css';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  theme: Theme;
  folders: Folder[];
  collections: MediaCollection[];
  isUnmountedPath: (filePath: string) => boolean;
  onPlayMedia: (video: Video) => void;
  onSelectFolder: (folder: Folder) => void;
  onSelectCollection: (collectionId: number) => void;
  onFilterLibrarySearch: (query: string) => void;
  onOpenOverview: () => void;
  onOpenLibrary: () => void;
  onChangeMediaType: (type: MediaType) => void;
  onOpenFavorites: () => void;
  onOpenAnalysis: () => void;
  onOpenTrim: () => void;
  onOpenCaptions: () => void;
  onOpenHealth: () => void;
  onOpenRecycleBin: () => void;
  onRefreshLibrary: () => void;
  onImport: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenBlindBox?: () => void;
}

interface PaletteEntry {
  id: string;
  group: 'media' | 'collections' | 'folders' | 'commands';
  title: string;
  subtitle?: string;
  badge?: string;
  icon: ReactNode;
  run: () => void;
}

function formatDurationShort(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function parentFolderLabel(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 1) return filePath;
  return parts.slice(Math.max(0, parts.length - 3), parts.length - 1).join(' / ');
}

function highlightText(text: string, query: string): ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const idx = text.toLowerCase().indexOf(trimmed.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + trimmed.length)}</mark>
      {text.slice(idx + trimmed.length)}
    </>
  );
}

function mediaIconFor(video: Video): ReactNode {
  if (isAudioFile(video.path)) return <Music2 size={15} />;
  if (isTextFile(video.path)) return <BookOpen size={15} />;
  if (isComicExt(video.ext)) return <Images size={15} />;
  return <Film size={15} />;
}

const GROUP_LABELS: Record<PaletteEntry['group'], string> = {
  media: '全库媒体直达',
  collections: '合集 / 歌单',
  folders: '目录直达',
  commands: '工作台与快捷操作',
};

export function CommandPalette({
  open,
  onClose,
  theme,
  folders,
  collections,
  isUnmountedPath,
  onPlayMedia,
  onSelectFolder,
  onSelectCollection,
  onFilterLibrarySearch,
  onOpenOverview,
  onOpenLibrary,
  onChangeMediaType,
  onOpenFavorites,
  onOpenAnalysis,
  onOpenTrim,
  onOpenCaptions,
  onOpenHealth,
  onOpenRecycleBin,
  onRefreshLibrary,
  onImport,
  onToggleTheme,
  onOpenSettings,
  onOpenBlindBox,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [mediaHits, setMediaHits] = useState<Video[]>([]);
  const [searchingMedia, setSearchingMedia] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setMediaHits([]);
    setActiveIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      reqIdRef.current += 1;
      setMediaHits([]);
      setSearchingMedia(false);
      return;
    }
    const reqId = ++reqIdRef.current;
    setSearchingMedia(true);
    const timer = window.setTimeout(() => {
      void api.getVideos({
        search: trimmed,
        markedForDeletion: false,
        mediaType: 'all',
        sortBy: 'added',
        sortDir: 'desc',
        limit: 16,
      }).then((rows) => {
        if (reqId !== reqIdRef.current) return;
        setMediaHits(rows.filter((item) => !isUnmountedPath(item.path)));
      }).catch(() => {
        if (reqId === reqIdRef.current) setMediaHits([]);
      }).finally(() => {
        if (reqId === reqIdRef.current) setSearchingMedia(false);
      });
    }, 110);
    return () => window.clearTimeout(timer);
  }, [open, query, isUnmountedPath]);

  const commands = useMemo<Array<PaletteEntry & { keywords: string }>>(() => [
    ...(onOpenBlindBox ? [{ id: 'cmd-blindbox', group: 'commands' as const, title: '今晚看点什么（随机抽一张）', subtitle: '按未看过、时长、目录或合集翻牌抽选作品', keywords: 'blindbox gacha random pick 今晚看点什么 盲盒 抽卡 抽一张 随机 推荐', icon: <Dices size={15} />, run: onOpenBlindBox }] : []),
    { id: 'cmd-overview', group: 'commands', title: '概览首页', subtitle: '最近播放、继续观看与快捷统计', keywords: 'overview home 概览 首页', icon: <Home size={15} />, run: onOpenOverview },
    { id: 'cmd-library', group: 'commands', title: '视频库', subtitle: '浏览全部视频文件', keywords: 'library video 媒体库 视频', icon: <Film size={15} />, run: onOpenLibrary },
    { id: 'cmd-all', group: 'commands', title: '全部媒体', subtitle: '混合浏览视频、音频、小说与漫画', keywords: 'all media 全部媒体', icon: <LayoutGrid size={15} />, run: () => onChangeMediaType('all') },
    { id: 'cmd-audio', group: 'commands', title: '音频 / 音乐库', subtitle: '浏览音乐与有声书', keywords: 'audio music 音频 音乐 歌单', icon: <Music2 size={15} />, run: () => onChangeMediaType('audio') },
    { id: 'cmd-text', group: 'commands', title: '小说 / 电子书架', subtitle: 'TXT / EPUB 阅读器', keywords: 'text book epub txt 小说 电子书 听书', icon: <BookOpen size={15} />, run: () => onChangeMediaType('text') },
    { id: 'cmd-comic', group: 'commands', title: '漫画 / 图集书架', subtitle: '图片目录与 CBZ/ZIP 漫画阅读', keywords: 'comic manga cbz 漫画 图集', icon: <Images size={15} />, run: () => onChangeMediaType('comic') },
    { id: 'cmd-favorites', group: 'commands', title: '我的收藏', subtitle: '查看已标记红心收藏的内容', keywords: 'favorites heart 收藏 喜欢', icon: <Heart size={15} />, run: onOpenFavorites },
    { id: 'cmd-analysis', group: 'commands', title: '文件分析与重复视频扫描', subtitle: '空间占比、大文件与重复视频对比', keywords: 'analysis duplicate storage 文件分析 重复 空间', icon: <HardDrive size={15} />, run: onOpenAnalysis },
    { id: 'cmd-trim', group: 'commands', title: '片头片尾跳过工作台', subtitle: '智能分组、无损标记跳过与批量裁剪', keywords: 'trim intro outro skip 片头 片尾 跳过', icon: <SkipForward size={15} />, run: onOpenTrim },
    { id: 'cmd-captions', group: 'commands', title: '音频转文字工作台', subtitle: '离线 Whisper 识别生成 LRC/SRT', keywords: 'caption whisper subtitle lrc srt 音频转文字 歌词 字幕', icon: <AudioLines size={15} />, run: onOpenCaptions },
    { id: 'cmd-health', group: 'commands', title: '媒体库健康中心', subtitle: '缩略图补齐、媒体规格扫描与缓存清理', keywords: 'health thumbnail cache 健康中心 缩略图 缓存', icon: <Activity size={15} />, run: onOpenHealth },
    { id: 'cmd-trash', group: 'commands', title: '回收站', subtitle: '查看、恢复或彻底清理待删文件', keywords: 'trash delete recycle 回收站 删除', icon: <Trash2 size={15} />, run: onOpenRecycleBin },
    { id: 'cmd-refresh', group: 'commands', title: '刷新已导入目录', subtitle: '增量扫描新增与移除的本地媒体', keywords: 'refresh sync rescan 刷新 扫描 同步', icon: <RefreshCw size={15} />, run: onRefreshLibrary },
    { id: 'cmd-import', group: 'commands', title: '导入文件夹或媒体文件', subtitle: '添加新的本地目录到 MediaNest', keywords: 'import add folder 导入 文件夹', icon: <FolderPlus size={15} />, run: onImport },
    {
      id: 'cmd-theme',
      group: 'commands',
      title: theme === 'day' ? '切换为夜间深色模式' : '切换为日间浅色模式',
      subtitle: '即时切换全局昼夜配色',
      keywords: 'theme dark light day night 主题 昼夜 深色 浅色',
      icon: theme === 'day' ? <Moon size={15} /> : <Sun size={15} />,
      run: onToggleTheme,
    },
    { id: 'cmd-settings', group: 'commands', title: '打开应用设置', subtitle: '主题皮肤、壁纸、快捷键、备份与目录监听', keywords: 'settings config preferences 设置 快捷键 备份', icon: <Settings size={15} />, run: onOpenSettings },
  ], [
    theme,
    onOpenOverview,
    onOpenLibrary,
    onChangeMediaType,
    onOpenFavorites,
    onOpenAnalysis,
    onOpenTrim,
    onOpenCaptions,
    onOpenHealth,
    onOpenRecycleBin,
    onRefreshLibrary,
    onImport,
    onToggleTheme,
    onOpenSettings,
    onOpenBlindBox,
  ]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const trimmed = query.trim();
    const needle = trimmed.toLowerCase();
    const list: PaletteEntry[] = [];

    // 1. 全库媒体命中（有关键词时置顶）
    if (trimmed) {
      for (const video of mediaHits) {
        const dur = formatDurationShort(video.duration);
        const ext = (video.ext || '').replace('.', '').toUpperCase();
        const metaParts = [parentFolderLabel(video.path), dur, video.size > 0 ? formatBytes(video.size) : ''].filter(Boolean);
        list.push({
          id: `media-${video.id}`,
          group: 'media',
          title: video.name,
          subtitle: metaParts.join(' · '),
          badge: ext || undefined,
          icon: mediaIconFor(video),
          run: () => onPlayMedia(video),
        });
      }
    }

    // 2. 自定义合集与歌单
    const matchedCollections = (trimmed
      ? collections.filter((c) => c.name.toLowerCase().includes(needle) || c.description.toLowerCase().includes(needle))
      : collections
    ).slice(0, 6);
    for (const collection of matchedCollections) {
      list.push({
        id: `col-${collection.id}`,
        group: 'collections',
        title: collection.name,
        subtitle: collection.description || '跨目录自定义合集 / 歌单',
        badge: `${collection.item_count} 项`,
        icon: <ListMusic size={15} />,
        run: () => onSelectCollection(collection.id),
      });
    }

    // 3. 目录直达
    const matchedFolders = (trimmed
      ? folders.filter((f) => f.name.toLowerCase().includes(needle) || f.path.toLowerCase().includes(needle)).slice(0, 8)
      : folders.filter((f) => f.parent_id == null).slice(0, 5)
    );
    for (const folder of matchedFolders) {
      list.push({
        id: `folder-${folder.id}`,
        group: 'folders',
        title: folder.name,
        subtitle: folder.path,
        icon: <FolderIcon size={15} />,
        run: () => onSelectFolder(folder),
      });
    }

    // 4. 页面与快捷命令
    const matchedCommands = trimmed
      ? commands.filter((cmd) => (
        cmd.title.toLowerCase().includes(needle)
        || (cmd.subtitle?.toLowerCase().includes(needle) ?? false)
        || cmd.keywords.toLowerCase().includes(needle)
      ))
      : commands.slice(0, 10);
    for (const cmd of matchedCommands) {
      list.push(cmd);
    }

    if (trimmed) {
      list.push({
        id: 'cmd-search-library',
        group: 'commands',
        title: `在媒体库中筛选「${trimmed}」`,
        subtitle: '将关键词应用到媒体库网格筛选结果',
        badge: '筛选',
        icon: <Search size={15} />,
        run: () => onFilterLibrarySearch(trimmed),
      });
    }

    return list;
  }, [query, mediaHits, collections, folders, commands, onPlayMedia, onSelectCollection, onSelectFolder, onFilterLibrarySearch]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, entries.length]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-palette-index="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  if (!open) return null;

  const executeEntry = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    onClose();
    entry.run();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (entries.length > 0) setActiveIndex((idx) => (idx + 1) % entries.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (entries.length > 0) setActiveIndex((idx) => (idx - 1 + entries.length) % entries.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      executeEntry(entries[activeIndex]);
    }
  };

  let lastGroup: PaletteEntry['group'] | null = null;

  return (
    <div
      className="command-palette-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="command-palette-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="全局快捷命令与媒体秒搜"
      >
        <div className="command-palette-input-row">
          {searchingMedia ? <Loader2 size={17} className="spin command-palette-search-icon" /> : <Search size={17} className="command-palette-search-icon" />}
          <input
            ref={inputRef}
            type="text"
            className="command-palette-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="搜索全库视频/音频/书籍/漫画、合集、目录，或输入命令…"
            aria-label="搜索命令与全库媒体"
          />
          {query && (
            <button
              type="button"
              className="command-palette-clear"
              onClick={() => { setQuery(''); inputRef.current?.focus(); }}
              aria-label="清空输入"
            >
              <X size={14} />
            </button>
          )}
          <kbd className="command-palette-esc">ESC</kbd>
        </div>

        <div className="command-palette-results" ref={listRef} role="listbox">
          {entries.length === 0 ? (
            <div className="command-palette-empty">
              {searchingMedia ? '正在检索全库媒体…' : '没有匹配的媒体、目录或命令'}
            </div>
          ) : (
            entries.map((entry, index) => {
              const showHeader = entry.group !== lastGroup;
              lastGroup = entry.group;
              const isActive = index === activeIndex;
              return (
                <div key={entry.id}>
                  {showHeader && (
                    <div className="command-palette-group-label">{GROUP_LABELS[entry.group]}</div>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-palette-index={index}
                    className={`command-palette-item${isActive ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => executeEntry(entry)}
                  >
                    <span className="command-palette-item-icon">{entry.icon}</span>
                    <span className="command-palette-item-copy">
                      <strong>{highlightText(entry.title, query)}</strong>
                      {entry.subtitle && <small>{highlightText(entry.subtitle, query)}</small>}
                    </span>
                    {entry.badge && <span className="command-palette-item-badge">{entry.badge}</span>}
                    {isActive && <CornerDownLeft size={13} className="command-palette-enter-hint" />}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <footer className="command-palette-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 直达</span>
          <span><kbd>Ctrl K</kbd> 随时唤起</span>
          <span className="command-palette-footer-count">{entries.length} 项结果</span>
        </footer>
      </div>
    </div>
  );
}
