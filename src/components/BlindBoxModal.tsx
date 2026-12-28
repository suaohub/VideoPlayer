import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  BookOpen,
  Clock3,
  Dices,
  EyeOff,
  Film,
  Folder as FolderIcon,
  Heart,
  Images,
  ListMusic,
  Loader2,
  Music2,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import { buildAppFolderPaths, formatAppFolderLabel } from '../folderPaths';
import { formatBytes } from '../formatBytes';
import { isAudioFile, isComicExt, isTextFile } from '../media';
import type { Folder, MediaCollection, MediaType, Video } from '../types';
import './BlindBoxModal.css';

export type BlindBoxScope = 'all' | 'favorites' | 'folder' | 'collection';
export type BlindBoxDuration = 'any' | 'short' | 'medium' | 'long';

export interface BlindBoxModalProps {
  open: boolean;
  onClose: () => void;
  folders: Folder[];
  collections: MediaCollection[];
  initialScope?: BlindBoxScope;
  initialFolderId?: number | null;
  initialCollectionId?: number | null;
  initialMediaType?: MediaType;
  isUnmountedPath: (filePath: string) => boolean;
  onPlay: (video: Video, playlist?: Video[]) => void;
  onToggleFavorite?: (video: Video) => Promise<void> | void;
}

const BOOK_COVER_TONES = ['linen', 'sage', 'slate', 'rose', 'indigo', 'sand'] as const;

function bookCoverTone(name: string): (typeof BOOK_COVER_TONES)[number] {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  return BOOK_COVER_TONES[Math.abs(hash) % BOOK_COVER_TONES.length];
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getQualityBadge(video: Video): string {
  if ((video.width ?? 0) >= 3840 || (video.height ?? 0) >= 2160) return '4K UHD';
  if ((video.width ?? 0) >= 1920 || (video.height ?? 0) >= 1080) return '1080P';
  if ((video.width ?? 0) >= 1280 || (video.height ?? 0) >= 720) return '720P';
  return '';
}

function getMediaKindLabel(video: Video): string {
  if (isAudioFile(video.path)) return '音频';
  if (isTextFile(video.path)) return '小说';
  if (isComicExt(video.ext)) return '漫画';
  return '视频';
}

function getPlayActionLabel(video: Video): string {
  if (isAudioFile(video.path)) return '立即收听';
  if (isTextFile(video.path) || isComicExt(video.ext)) return '立即阅读';
  return '立即开播';
}

function matchesMediaType(video: Video, mediaType: MediaType): boolean {
  if (mediaType === 'all') return true;
  if (mediaType === 'audio') return isAudioFile(video.path);
  if (mediaType === 'text') return isTextFile(video.path);
  if (mediaType === 'comic') return isComicExt(video.ext);
  return !isAudioFile(video.path) && !isTextFile(video.path) && !isComicExt(video.ext);
}

function matchesDuration(video: Video, durationFilter: BlindBoxDuration): boolean {
  if (durationFilter === 'any') return true;
  const sec = video.duration;
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return false;
  if (durationFilter === 'short') return sec < 20 * 60;
  if (durationFilter === 'medium') return sec >= 20 * 60 && sec <= 60 * 60;
  return sec > 60 * 60;
}

function shuffleVideos(list: Video[]): Video[] {
  const next = [...list];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

function matchesSamePlaybackKind(target: Video, item: Video): boolean {
  if (isComicExt(target.ext)) return isComicExt(item.ext);
  if (isTextFile(target.path)) return isTextFile(item.path);
  if (isAudioFile(target.path)) return isAudioFile(item.path);
  return !isAudioFile(item.path) && !isTextFile(item.path) && !isComicExt(item.ext);
}

function CardArtwork({ video }: { video: Video }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [video.id, video.thumbnail_path]);

  if (isTextFile(video.path)) {
    if (video.thumbnail_path && !video.thumbnail_path.startsWith('gradient:') && !failed) {
      return (
        <img
          className={`blindbox-artwork blindbox-artwork-img${loaded ? ' is-loaded' : ''}`}
          src={video.thumbnail_path}
          alt={video.name}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      );
    }
    const cleanTitle = video.name.replace(/\.[^.]+$/, '');
    const tone = bookCoverTone(cleanTitle);
    return (
      <div className={`blindbox-artwork media-cover-book is-tone-${tone}`}>
        <span className="media-cover-book-spine" aria-hidden="true" />
        <div className="media-cover-book-body">
          <span className="media-cover-book-tag">{(video.ext || '.txt').replace('.', '').toUpperCase()}</span>
          <strong className="media-cover-book-title">{cleanTitle}</strong>
          <span className="media-cover-book-rule" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (isAudioFile(video.path)) {
    return (
      <div className="blindbox-artwork blindbox-artwork-audio">
        <div className="blindbox-audio-disc">
          <Music2 size={44} strokeWidth={1.5} />
        </div>
        <span>AUDIO TRACK</span>
      </div>
    );
  }

  if (video.thumbnail_path?.startsWith('gradient:')) {
    const [first, second] = video.thumbnail_path.replace('gradient:', '').split(',');
    return (
      <div
        className="blindbox-artwork blindbox-artwork-gradient"
        style={{ background: `linear-gradient(135deg, ${first}, ${second})` }}
      >
        <Film size={42} strokeWidth={1.4} />
      </div>
    );
  }

  if (video.thumbnail_path && !failed) {
    return (
      <img
        className={`blindbox-artwork blindbox-artwork-img${loaded ? ' is-loaded' : ''}`}
        src={video.thumbnail_path}
        alt={video.name}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <div className="blindbox-artwork blindbox-artwork-empty">
      {isComicExt(video.ext) ? <Images size={42} strokeWidth={1.4} /> : <Film size={42} strokeWidth={1.4} />}
    </div>
  );
}

export function BlindBoxModal({
  open,
  onClose,
  folders,
  collections,
  initialScope = 'all',
  initialFolderId = null,
  initialCollectionId = null,
  initialMediaType = 'video',
  isUnmountedPath,
  onPlay,
  onToggleFavorite,
}: BlindBoxModalProps) {
  const [scope, setScope] = useState<BlindBoxScope>(initialScope);
  const [folderId, setFolderId] = useState<number | null>(initialFolderId);
  const [collectionId, setCollectionId] = useState<number | null>(initialCollectionId);
  const [mediaType, setMediaType] = useState<MediaType>(initialMediaType);
  const [onlyUnwatched, setOnlyUnwatched] = useState(true);
  const [durationFilter, setDurationFilter] = useState<BlindBoxDuration>('any');

  const [playedPaths, setPlayedPaths] = useState<Set<string> | null>(null);
  const [allFolders, setAllFolders] = useState<Folder[]>(folders);
  const [pool, setPool] = useState<Video[]>([]);
  const [loadingPool, setLoadingPool] = useState(false);

  const [deckHistory, setDeckHistory] = useState<{ items: Video[]; index: number }>({ items: [], index: -1 });
  const [isFlipped, setIsFlipped] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [reshuffledNotice, setReshuffledNotice] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const queueRef = useRef<Video[]>([]);
  const flipTimerRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const reqIdRef = useRef(0);
  const initPropsRef = useRef({
    initialScope,
    initialFolderId,
    initialCollectionId,
    initialMediaType,
    folders,
    collections,
    isUnmountedPath,
  });
  initPropsRef.current = {
    initialScope,
    initialFolderId,
    initialCollectionId,
    initialMediaType,
    folders,
    collections,
    isUnmountedPath,
  };

  const appFolderPaths = useMemo(() => buildAppFolderPaths(allFolders), [allFolders]);
  const sortedFolders = useMemo(
    () => [...allFolders].sort((a, b) => (
      (appFolderPaths.get(a.id) ?? formatAppFolderLabel(a))
        .localeCompare(appFolderPaths.get(b.id) ?? formatAppFolderLabel(b), 'zh-CN')
    )),
    [allFolders, appFolderPaths],
  );

  const clearTimers = useCallback(() => {
    if (flipTimerRef.current != null) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
    if (settleTimerRef.current != null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  // 仅在弹窗打开瞬间同步初始条件，并拉取全类型目录树与已看过路径集合，
  // 避免弹窗打开期间因点收藏/后台刷新触发父级引用变化而重置用户筛选和重抽卡片。
  useEffect(() => {
    if (!open) {
      clearTimers();
      setPlayedPaths(null);
      setIsFlipped(false);
      setIsDrawing(false);
      return;
    }

    const {
      initialScope: initScope,
      initialFolderId: initFolderId,
      initialCollectionId: initCollectionId,
      initialMediaType: initMediaType,
      folders: fallbackFolders,
      collections: initCollections,
    } = initPropsRef.current;

    const resolvedScope: BlindBoxScope = initScope === 'collection' && initCollections.length === 0
      ? 'all'
      : initScope === 'folder' && initFolderId == null && fallbackFolders.length === 0
        ? 'all'
        : initScope;

    setPlayedPaths(null);
    setAllFolders(fallbackFolders);
    setScope(resolvedScope);
    setFolderId(initFolderId ?? fallbackFolders[0]?.id ?? null);
    setCollectionId(initCollectionId ?? initCollections[0]?.id ?? null);
    setMediaType(initMediaType);
    setOnlyUnwatched(true);
    setDurationFilter('any');
    setReshuffledNotice(false);

    const focusFrame = window.requestAnimationFrame(() => {
      dialogRef.current?.focus({ preventScroll: true });
    });

    let cancelled = false;
    void Promise.all([
      api.getPlayedMediaPaths().catch(() => [] as string[]),
      api.getFolderTree('all').catch(() => null),
    ]).then(([paths, fetchedFolders]) => {
      if (cancelled) return;
      setPlayedPaths(new Set(paths.map((item) => item.toLowerCase())));
      if (fetchedFolders) {
        const mountedFolders = fetchedFolders.filter((folder) => !initPropsRef.current.isUnmountedPath(folder.path));
        setAllFolders(mountedFolders);
        if (mountedFolders.length === 0) {
          setScope((current) => (current === 'folder' ? 'all' : current));
        }
        setFolderId((current) => (
          current != null && mountedFolders.some((folder) => folder.id === current)
            ? current
            : (mountedFolders[0]?.id ?? null)
        ));
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(focusFrame);
    };
  }, [open, clearTimers]);

  // 组件卸载清理定时器
  useEffect(() => clearTimers, [clearTimers]);

  const revealCard = useCallback((nextVideo: Video, pushToHistory: boolean, targetHistoryIndex?: number) => {
    clearTimers();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hideDelay = reducedMotion ? 0 : (isFlipped ? 210 : 80);

    setIsDrawing(true);
    setIsFlipped(false);

    flipTimerRef.current = window.setTimeout(() => {
      if (pushToHistory) {
        setDeckHistory((prev) => {
          const items = [...prev.items, nextVideo];
          return { items, index: items.length - 1 };
        });
      } else if (targetHistoryIndex != null) {
        setDeckHistory((prev) => ({ ...prev, index: targetHistoryIndex }));
      }

      settleTimerRef.current = window.setTimeout(() => {
        setIsFlipped(true);
        setIsDrawing(false);
      }, reducedMotion ? 0 : 40);
    }, hideDelay);
  }, [clearTimers, isFlipped]);

  // 筛选条件变化时重新构建奖池并自动抽第一张
  useEffect(() => {
    if (!open || playedPaths == null) return;
    const reqId = ++reqIdRef.current;
    clearTimers();
    setLoadingPool(true);
    setIsFlipped(false);
    setIsDrawing(true);
    setDeckHistory({ items: [], index: -1 });
    setReshuffledNotice(false);

    const loadPool = async () => {
      let candidates: Video[] = [];
      if (scope === 'collection') {
        if (collectionId != null) {
          const items = await api.getCollectionVideos(collectionId);
          candidates = items.filter((item) => item.marked_for_deletion !== 1 && matchesMediaType(item, mediaType));
        }
      } else if (scope === 'folder') {
        if (folderId != null) {
          candidates = await api.getVideos({
            mediaType,
            folderIds: [folderId],
            markedForDeletion: false,
          });
        }
      } else {
        candidates = await api.getVideos({
          mediaType,
          favorited: scope === 'favorites' ? true : undefined,
          markedForDeletion: false,
        });
      }

      if (reqId !== reqIdRef.current) return;

      const filtered = candidates.filter((item) => {
        if (isUnmountedPath(item.path)) return false;
        if (onlyUnwatched && playedPaths.has(item.path.toLowerCase())) return false;
        if ((mediaType === 'video' || mediaType === 'audio' || mediaType === 'all') && !matchesDuration(item, durationFilter)) {
          return false;
        }
        return true;
      });

      const shuffled = shuffleVideos(filtered);
      setPool(shuffled);
      setLoadingPool(false);

      if (shuffled.length === 0) {
        queueRef.current = [];
        setIsDrawing(false);
        return;
      }

      const [first, ...rest] = shuffled;
      queueRef.current = rest;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setDeckHistory({ items: [first], index: 0 });
      flipTimerRef.current = window.setTimeout(() => {
        setIsFlipped(true);
        setIsDrawing(false);
      }, reducedMotion ? 0 : 120);
    };

    void loadPool().catch(() => {
      if (reqId === reqIdRef.current) {
        setPool([]);
        queueRef.current = [];
        setLoadingPool(false);
        setIsDrawing(false);
      }
    });
  }, [open, playedPaths, scope, folderId, collectionId, mediaType, onlyUnwatched, durationFilter, isUnmountedPath, clearTimers]);

  const history = deckHistory.items;
  const historyIndex = deckHistory.index;
  const currentVideo = historyIndex >= 0 ? history[historyIndex] ?? null : null;

  const handleDrawNext = useCallback(() => {
    if (loadingPool || isDrawing || pool.length === 0) return;

    // 若用户刚回看了上一张，再往前则优先沿历史前进
    if (historyIndex >= 0 && historyIndex < history.length - 1) {
      const nextIdx = historyIndex + 1;
      revealCard(history[nextIdx], false, nextIdx);
      return;
    }

    if (pool.length === 1) {
      revealCard(pool[0], false, 0);
      return;
    }

    let nextQueue = queueRef.current;
    if (nextQueue.length === 0) {
      nextQueue = shuffleVideos(pool);
      // 尽量避免洗牌后首张与当前张重复
      if (currentVideo && nextQueue.length > 1 && nextQueue[0].id === currentVideo.id) {
        const swapIndex = Math.floor(Math.random() * (nextQueue.length - 1)) + 1;
        [nextQueue[0], nextQueue[swapIndex]] = [nextQueue[swapIndex], nextQueue[0]];
      }
      setReshuffledNotice(true);
    } else {
      setReshuffledNotice(false);
    }

    const [nextVideo, ...rest] = nextQueue;
    queueRef.current = rest;
    revealCard(nextVideo, true);
  }, [loadingPool, isDrawing, pool, historyIndex, history, currentVideo, revealCard]);

  const handlePrevCard = useCallback(() => {
    if (isDrawing || historyIndex <= 0) return;
    const prevIdx = historyIndex - 1;
    setReshuffledNotice(false);
    revealCard(history[prevIdx], false, prevIdx);
  }, [isDrawing, historyIndex, history, revealCard]);

  const handlePlayCurrent = useCallback(() => {
    if (!currentVideo) return;
    const sameKindPool = pool.filter((item) => matchesSamePlaybackKind(currentVideo, item));
    onPlay(currentVideo, sameKindPool.length > 0 ? sameKindPool : [currentVideo]);
  }, [currentVideo, pool, onPlay]);

  const handleFavoriteClick = useCallback(async () => {
    if (!currentVideo || !onToggleFavorite) return;
    const nextFav = currentVideo.favorited === 1 ? 0 : 1;
    setDeckHistory((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === currentVideo.id ? { ...item, favorited: nextFav } : item)),
    }));
    setPool((prev) => prev.map((item) => (item.id === currentVideo.id ? { ...item, favorited: nextFav } : item)));
    queueRef.current = queueRef.current.map((item) => (item.id === currentVideo.id ? { ...item, favorited: nextFav } : item));
    await onToggleFavorite(currentVideo);
  }, [currentVideo, onToggleFavorite]);

  const handleResetFilters = useCallback(() => {
    setScope('all');
    setMediaType('all');
    setOnlyUnwatched(false);
    setDurationFilter('any');
  }, []);

  // 键盘快捷键（捕获阶段拦截，避免穿透到底层 VideoGrid / 播放器）：
  // Space / R 换一张，Enter 立即开播，← 上一张，Esc 关闭
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      // 若上层存在其他对话框（例如 Ctrl+K 命令面板或确认框），交由顶层弹窗处理
      if (target && !dialogRef.current?.contains(target) && target.closest('[role="dialog"]')) {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const isFormField = target?.tagName === 'SELECT'
        || target?.tagName === 'INPUT'
        || target?.tagName === 'TEXTAREA'
        || Boolean(target?.isContentEditable);
      if (isFormField) return;

      // 通过键盘 Tab 聚焦到按钮/可交互元素时保留其原生 Enter/Space 激活行为；
      // 鼠标点击筛选 chip 后不带 :focus-visible，仍可直接用 Space/Enter 抽卡或开播。
      const interactiveEl = target?.closest<HTMLElement>('button, a, [role="button"]');
      const isKeyboardFocusedControl = Boolean(interactiveEl?.matches(':focus-visible'));

      if (event.code === 'Space' || event.key === 'r' || event.key === 'R') {
        if (event.code === 'Space' && isKeyboardFocusedControl) return;
        event.preventDefault();
        event.stopPropagation();
        handleDrawNext();
        return;
      }

      if (event.key === 'Enter') {
        if (isKeyboardFocusedControl) return;
        event.preventDefault();
        event.stopPropagation();
        if (currentVideo && isFlipped && !isDrawing) {
          handlePlayCurrent();
        }
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        handlePrevCard();
        return;
      }

      if (
        event.key === 'ArrowRight'
        || event.key === 'ArrowUp'
        || event.key === 'ArrowDown'
        || event.key === 'Delete'
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose, handleDrawNext, handlePlayCurrent, handlePrevCard, currentVideo, isFlipped, isDrawing]);

  if (!open) return null;

  const isTimedMedia = mediaType === 'video' || mediaType === 'audio' || mediaType === 'all';
  const qualityBadge = currentVideo ? getQualityBadge(currentVideo) : '';
  const durationLabel = currentVideo && !isTextFile(currentVideo.path) && !isComicExt(currentVideo.ext)
    ? formatDuration(currentVideo.duration)
    : '';
  const currentAppFolder = currentVideo?.folder_id != null ? appFolderPaths.get(currentVideo.folder_id) ?? '' : '';
  const isCurrentUnwatched = currentVideo != null && playedPaths != null && !playedPaths.has(currentVideo.path.toLowerCase());
  const remainingInRound = queueRef.current.length;

  const currentSpecs = currentVideo
    ? [
        currentVideo.width && currentVideo.height ? `${currentVideo.width} × ${currentVideo.height}` : '',
        currentVideo.video_codec ? currentVideo.video_codec.toUpperCase() : '',
        currentVideo.audio_codec ? currentVideo.audio_codec.toUpperCase() : '',
        currentVideo.size > 0 && !isComicExt(currentVideo.ext) ? formatBytes(currentVideo.size) : '',
        isComicExt(currentVideo.ext) && currentVideo.size > 0 ? `${currentVideo.size} 页` : '',
      ].filter(Boolean)
    : [];

  return createPortal(
    <div
      className="blindbox-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="blindbox-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="今晚看点什么：随机盲盒抽卡"
      >
        <header className="blindbox-header">
          <div className="blindbox-title-group">
            <span className="blindbox-eyebrow">
              <Sparkles size={12} />
              TONIGHT&apos;S PICK
            </span>
            <h2>今晚看点什么</h2>
          </div>
          <div className="blindbox-header-right">
            <span className="blindbox-pool-badge" title="当前筛选条件下可抽取的作品总数">
              {loadingPool ? '检索候选池…' : `候选池 ${pool.length.toLocaleString()} 部`}
            </span>
            <button
              type="button"
              className="blindbox-close-btn"
              onClick={onClose}
              aria-label="关闭随机盲盒"
              title="关闭 (Esc)"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <section className="blindbox-filters" aria-label="抽卡条件筛选">
          <div className="blindbox-filter-row">
            <span className="blindbox-filter-label">范围</span>
            <div className="blindbox-chip-group">
              <button
                type="button"
                className={`blindbox-chip${scope === 'all' ? ' is-active' : ''}`}
                onClick={() => setScope('all')}
              >
                全库
              </button>
              <button
                type="button"
                className={`blindbox-chip${scope === 'favorites' ? ' is-active' : ''}`}
                onClick={() => setScope('favorites')}
              >
                <Heart size={12} />
                收藏夹
              </button>
              <button
                type="button"
                className={`blindbox-chip${scope === 'folder' ? ' is-active' : ''}`}
                disabled={sortedFolders.length === 0}
                onClick={() => {
                  setScope('folder');
                  if (folderId == null && sortedFolders[0]) setFolderId(sortedFolders[0].id);
                }}
              >
                <FolderIcon size={12} />
                指定目录
              </button>
              <button
                type="button"
                className={`blindbox-chip${scope === 'collection' ? ' is-active' : ''}`}
                disabled={collections.length === 0}
                onClick={() => {
                  setScope('collection');
                  if (collectionId == null && collections[0]) setCollectionId(collections[0].id);
                }}
              >
                <ListMusic size={12} />
                指定合集
              </button>
            </div>

            {scope === 'folder' && sortedFolders.length > 0 && (
              <select
                className="blindbox-select"
                value={folderId ?? ''}
                onChange={(event) => setFolderId(Number(event.target.value))}
                aria-label="选择目录"
              >
                {sortedFolders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {appFolderPaths.get(folder.id) ?? formatAppFolderLabel(folder)}
                  </option>
                ))}
              </select>
            )}

            {scope === 'collection' && collections.length > 0 && (
              <select
                className="blindbox-select"
                value={collectionId ?? ''}
                onChange={(event) => setCollectionId(Number(event.target.value))}
                aria-label="选择合集"
              >
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}（{collection.item_count}）
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="blindbox-filter-row">
            <span className="blindbox-filter-label">类型</span>
            <div className="blindbox-chip-group">
              {(
                [
                  ['video', '视频'],
                  ['all', '全部'],
                  ['audio', '音频'],
                  ['text', '小说'],
                  ['comic', '漫画'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`blindbox-chip${mediaType === value ? ' is-active' : ''}`}
                  onClick={() => setMediaType(value)}
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="blindbox-filter-divider" aria-hidden="true" />

            <button
              type="button"
              className={`blindbox-chip blindbox-toggle-chip${onlyUnwatched ? ' is-active' : ''}`}
              onClick={() => setOnlyUnwatched((prev) => !prev)}
              title="只抽取还没有播放或阅读记录的作品"
            >
              <EyeOff size={12} />
              仅未看过
            </button>
          </div>

          {isTimedMedia && (
            <div className="blindbox-filter-row">
              <span className="blindbox-filter-label">时长</span>
              <div className="blindbox-chip-group">
                {(
                  [
                    ['any', '不限时长'],
                    ['short', '< 20 分钟'],
                    ['medium', '20–60 分钟'],
                    ['long', '> 60 分钟'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`blindbox-chip${durationFilter === value ? ' is-active' : ''}`}
                    onClick={() => setDurationFilter(value)}
                  >
                    {value !== 'any' && <Clock3 size={12} />}
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <div className="blindbox-stage">
          {loadingPool ? (
            <div className="blindbox-empty-card">
              <Loader2 size={28} className="spin" />
              <strong>正在洗牌候选片单…</strong>
              <span>按你的筛选条件挑出待抽作品</span>
            </div>
          ) : !currentVideo ? (
            <div className="blindbox-empty-card">
              <Dices size={34} strokeWidth={1.4} />
              <strong>这个条件下暂时没有可抽的作品</strong>
              <span>可以放宽「仅未看过」或时长限制，或者切换到全库试试</span>
              <button type="button" className="blindbox-reset-btn" onClick={handleResetFilters}>
                <RotateCcw size={14} />
                重置筛选条件
              </button>
            </div>
          ) : (
            <div className="blindbox-card-scene">
              <div className={`blindbox-card-3d${isFlipped ? ' is-flipped' : ''}${isDrawing ? ' is-drawing' : ''}`}>
                {/* 牌背 */}
                <div className="blindbox-card-face blindbox-card-back" aria-hidden={isFlipped}>
                  <div className="blindbox-back-frame">
                    <span className="blindbox-back-kicker">MEDIANEST · BLIND BOX</span>
                    <div className="blindbox-back-emblem">
                      <Dices size={36} strokeWidth={1.5} />
                    </div>
                    <strong>正在翻开下一张…</strong>
                    <span>好片随机降临</span>
                  </div>
                </div>

                {/* 牌面 */}
                <div className="blindbox-card-face blindbox-card-front" aria-hidden={!isFlipped}>
                  <div
                    className="blindbox-front-media"
                    onClick={handlePlayCurrent}
                    role="button"
                    tabIndex={0}
                    title={`${getPlayActionLabel(currentVideo)} ${currentVideo.name}`}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        event.stopPropagation();
                        if (isFlipped && !isDrawing) handlePlayCurrent();
                      }
                    }}
                  >
                    <CardArtwork video={currentVideo} />
                    <div className="blindbox-front-badges-top">
                      <span className="blindbox-badge-kind">{getMediaKindLabel(currentVideo)}</span>
                      {isCurrentUnwatched && <span className="blindbox-badge-unwatched">未看过</span>}
                      {qualityBadge && <span className="blindbox-badge-quality">{qualityBadge}</span>}
                    </div>
                    {durationLabel && (
                      <span className="blindbox-badge-duration">
                        <Clock3 size={11} />
                        {durationLabel}
                      </span>
                    )}
                    <div className="blindbox-front-play-overlay">
                      <span className="blindbox-play-circle">
                        {isTextFile(currentVideo.path) || isComicExt(currentVideo.ext)
                          ? <BookOpen size={20} />
                          : <Play size={20} fill="currentColor" />}
                      </span>
                    </div>
                  </div>

                  <div className="blindbox-front-body">
                    <div className="blindbox-front-title-row">
                      <h3 title={currentVideo.name}>{currentVideo.name}</h3>
                      {onToggleFavorite && (
                        <button
                          type="button"
                          className={`blindbox-fav-btn${currentVideo.favorited === 1 ? ' is-favorited' : ''}`}
                          onClick={() => void handleFavoriteClick()}
                          aria-label={currentVideo.favorited === 1 ? '取消收藏' : '加入收藏'}
                          title={currentVideo.favorited === 1 ? '取消收藏' : '加入收藏'}
                        >
                          <Heart size={16} fill={currentVideo.favorited === 1 ? 'currentColor' : 'none'} />
                        </button>
                      )}
                    </div>

                    {currentAppFolder && (
                      <div className="blindbox-front-folder" title={currentAppFolder}>
                        <FolderIcon size={12} />
                        <span>{currentAppFolder}</span>
                      </div>
                    )}

                    {currentSpecs.length > 0 && (
                      <div className="blindbox-front-specs">
                        {currentSpecs.map((spec, index) => (
                          <span key={`${spec}-${index}`}>{spec}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="blindbox-footer">
          <div className="blindbox-footer-actions">
            <button
              type="button"
              className="blindbox-btn-ghost"
              onClick={handlePrevCard}
              disabled={historyIndex <= 0 || isDrawing}
              title="回到上一张 (←)"
            >
              <ArrowLeft size={15} />
              上一张
            </button>
            <button
              type="button"
              className="blindbox-btn-secondary"
              onClick={handleDrawNext}
              disabled={loadingPool || isDrawing || pool.length === 0}
              title="再抽一张 (Space / R)"
            >
              <Dices size={15} />
              {pool.length <= 1 ? '重新翻开' : '换一张'}
            </button>
            <button
              type="button"
              className="blindbox-btn-primary"
              onClick={handlePlayCurrent}
              disabled={!currentVideo || isDrawing}
              title="立即开播 (Enter)"
            >
              {currentVideo && (isTextFile(currentVideo.path) || isComicExt(currentVideo.ext))
                ? <BookOpen size={15} />
                : <Play size={15} fill="currentColor" />}
              {currentVideo ? getPlayActionLabel(currentVideo) : '立即开播'}
            </button>
          </div>

          <div className="blindbox-footer-hints">
            <span><kbd>Space</kbd> 换一张</span>
            <span><kbd>Enter</kbd> 直接开播</span>
            <span><kbd>←</kbd> 上一张</span>
            {pool.length > 1 && (
              <span className="blindbox-round-status">
                {reshuffledNotice
                  ? '已抽完一轮 · 重新洗牌'
                  : `本轮剩余 ${remainingInRound} 张不重复`}
              </span>
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
