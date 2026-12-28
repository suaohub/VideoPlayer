import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, Check, CheckCircle2, ChevronLeft, ChevronRight, Columns2, ExternalLink, EyeOff, Layers3, Loader2,
  Pause, Play, RotateCcw, Trash2, Volume2, VolumeX, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { api } from '../api';
import { formatBitrateMbps } from '../compressAdvice';
import './VideoCompareModal.css';

export interface CompareItem {
  videoId: number;
  outputVideoId?: number;
  name: string;
  leftName?: string;
  rightName?: string;
  originalPath: string;
  outputPath: string;
  originalSize: number;
  outputSize: number;
  originalBitrateMbps?: number;
  outputBitrateMbps?: number;
  originalCodec?: string;
  outputCodecLabel?: string;
  originalWidth?: number;
  originalHeight?: number;
  outputWidth?: number;
  outputHeight?: number;
  encoder?: string;
  originalRecycled: boolean;
  outputRecycled?: boolean;
  reviewedKeep: boolean;
}

export interface CompareModalLabels {
  dialogAriaLabel?: string;
  titleTag?: string;
  leftBadge?: string;
  rightBadge?: string;
  leftAudio?: string;
  rightAudio?: string;
  leftMpvTitle?: string;
  rightMpvTitle?: string;
  leftFallbackBtn?: string;
  rightFallbackBtn?: string;
  keepAction?: string;
  keepNextAction?: string;
  trashAction?: string;
  recycledTag?: string;
  hideDeltaRatio?: boolean;
}

export interface VideoCompareModalProps {
  items: CompareItem[];
  initialIndex: number;
  onClose: () => void;
  onMarkKeep: (videoId: number) => void;
  onMoveOriginalToTrash: (item: CompareItem) => Promise<boolean>;
  /** 重复视频对比专用：支持直接在左/右视频画面上切换「标记删除 / 撤销」 */
  onToggleSideMark?: (side: 'left' | 'right', item: CompareItem) => Promise<boolean>;
  /** 重复视频对比专用：确认并非重复后直接忽略此组并关闭弹窗 */
  onIgnoreGroup?: () => Promise<void> | void;
  labels?: CompareModalLabels;
}

type AudioSource = 'output' | 'original' | 'muted';
type CompareViewMode = 'side' | 'curtain';

const COMPARE_MODE_STORAGE_KEY = 'medianest-compare-view-mode';
const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

function readInitialViewMode(): CompareViewMode {
  try {
    const saved = window.localStorage.getItem(COMPARE_MODE_STORAGE_KEY);
    if (saved === 'curtain' || saved === 'side') return saved;
  } catch {
    /* ignore storage errors */
  }
  return 'side';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function VideoCompareModal({
  items,
  initialIndex,
  onClose,
  onMarkKeep,
  onMoveOriginalToTrash,
  onToggleSideMark,
  onIgnoreGroup,
  labels,
}: VideoCompareModalProps) {
  const safeInitial = Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1)));
  const [activeIndex, setActiveIndex] = useState(safeInitial);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [audioSource, setAudioSource] = useState<AudioSource>('output');
  const [viewMode, setViewMode] = useState<CompareViewMode>(readInitialViewMode);
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [leftError, setLeftError] = useState(false);
  const [rightError, setRightError] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [markingSide, setMarkingSide] = useState<'left' | 'right' | null>(null);

  const leftVideoRef = useRef<HTMLVideoElement | null>(null);
  const rightVideoRef = useRef<HTMLVideoElement | null>(null);
  const panesWrapRef = useRef<HTMLDivElement | null>(null);
  const seekingRef = useRef(false);

  const current = items[activeIndex] ?? items[0];
  const isDualMarkMode = Boolean(onToggleSideMark);

  const reviewedCount = useMemo(
    () => items.filter((item) => item.originalRecycled || item.outputRecycled || item.reviewedKeep).length,
    [items],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(COMPARE_MODE_STORAGE_KEY, viewMode);
    } catch {
      /* ignore storage errors */
    }
  }, [viewMode]);

  // 切换视频条目时重置播放状态与解码错误标记
  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setLeftError(false);
    setRightError(false);
    setDraggingSplit(false);
    const left = leftVideoRef.current;
    const right = rightVideoRef.current;
    if (left) {
      left.pause();
      left.currentTime = 0;
    }
    if (right) {
      right.pause();
      right.currentTime = 0;
    }
  }, [current?.videoId, current?.outputPath]);

  // 同步倍速和音轨静音状态（始终最多只有一侧出声，避免回音）
  useEffect(() => {
    const left = leftVideoRef.current;
    const right = rightVideoRef.current;
    if (left) {
      left.playbackRate = playbackRate;
      left.muted = audioSource !== 'original';
    }
    if (right) {
      right.playbackRate = playbackRate;
      right.muted = audioSource !== 'output';
    }
  }, [playbackRate, audioSource, current?.videoId]);

  const pauseBoth = useCallback(() => {
    leftVideoRef.current?.pause();
    rightVideoRef.current?.pause();
    setPlaying(false);
  }, []);

  const togglePlay = useCallback(async () => {
    const left = leftVideoRef.current;
    const right = rightVideoRef.current;
    if (!left && !right) return;
    if (playing) {
      pauseBoth();
      return;
    }
    const leftPlayable = Boolean(left && !leftError);
    const rightPlayable = Boolean(right && !rightError);
    if (!leftPlayable && !rightPlayable) return;
    // 对齐时间戳后同步启动双视频播放（若原片无法解码则以右侧成品为基准）
    const targetTime = leftPlayable && left ? left.currentTime : (right?.currentTime ?? 0);
    if (leftPlayable && left && rightPlayable && right && Math.abs(right.currentTime - targetTime) > 0.08) {
      try { right.currentTime = targetTime; } catch { /* ignore */ }
    }
    const jobs: Promise<unknown>[] = [];
    if (leftPlayable && left) jobs.push(left.play().catch(() => undefined));
    if (rightPlayable && right) jobs.push(right.play().catch(() => undefined));
    await Promise.all(jobs);
    setPlaying(true);
  }, [playing, pauseBoth, leftError, rightError]);

  const seekBoth = useCallback((nextTime: number) => {
    const clamped = Math.max(0, Math.min(duration || nextTime, nextTime));
    seekingRef.current = true;
    setCurrentTime(clamped);
    if (leftVideoRef.current && !leftError) {
      try { leftVideoRef.current.currentTime = clamped; } catch { /* ignore */ }
    }
    if (rightVideoRef.current && !rightError) {
      try { rightVideoRef.current.currentTime = clamped; } catch { /* ignore */ }
    }
    window.setTimeout(() => { seekingRef.current = false; }, 120);
  }, [duration, leftError, rightError]);

  const stepBy = useCallback((delta: number) => {
    const base = !leftError && leftVideoRef.current
      ? leftVideoRef.current.currentTime
      : (!rightError && rightVideoRef.current ? rightVideoRef.current.currentTime : currentTime);
    seekBoth(base + delta);
  }, [currentTime, seekBoth, leftError, rightError]);

  const goToIndex = useCallback((index: number) => {
    if (index < 0 || index >= items.length) return;
    pauseBoth();
    setActiveIndex(index);
  }, [items.length, pauseBoth]);

  const findNextUnreviewedIndex = useCallback((fromIndex: number): number | null => {
    if (items.length <= 1) return null;
    for (let offset = 1; offset < items.length; offset++) {
      const idx = (fromIndex + offset) % items.length;
      if (!items[idx].originalRecycled && !items[idx].outputRecycled && !items[idx].reviewedKeep) return idx;
    }
    return fromIndex + 1 < items.length ? fromIndex + 1 : null;
  }, [items]);

  const handleToggleSideMark = useCallback(async (side: 'left' | 'right') => {
    if (!current || !onToggleSideMark || markingSide) return;
    setMarkingSide(side);
    try {
      await onToggleSideMark(side, current);
    } finally {
      setMarkingSide(null);
    }
  }, [current, onToggleSideMark, markingSide]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const rect = panesWrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.max(0, Math.min(100, pct)));
  }, []);

  const handleDividerPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingSplit(true);
    updateSplitFromClientX(event.clientX);
  }, [updateSplitFromClientX]);

  const handleDividerPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingSplit) return;
    event.stopPropagation();
    updateSplitFromClientX(event.clientX);
  }, [draggingSplit, updateSplitFromClientX]);

  const handleDividerPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingSplit) return;
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDraggingSplit(false);
  }, [draggingSplit]);

  const handleDividerKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      setSplitPercent((prev) => Math.max(0, prev - (event.shiftKey ? 10 : 2)));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      setSplitPercent((prev) => Math.min(100, prev + (event.shiftKey ? 10 : 2)));
    } else if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      setSplitPercent(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      setSplitPercent(100);
    }
  }, []);

  // 键盘快捷键：Space 播放/暂停，←/→ 快退快进 5 秒（Shift ±1 秒），V 切换并排/卷帘，[ / ] 切换上下条，Esc 关闭
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        if (event.key !== 'Escape') return;
      }
      if (target?.getAttribute('role') === 'slider' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === ' ') {
        event.preventDefault();
        void togglePlay();
      } else if ((event.key === 'v' || event.key === 'V') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setViewMode((prev) => (prev === 'side' ? 'curtain' : 'side'));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepBy(event.shiftKey ? -1 : -5);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepBy(event.shiftKey ? 1 : 5);
      } else if (event.key === '[' && items.length > 1) {
        event.preventDefault();
        goToIndex(Math.max(0, activeIndex - 1));
      } else if (event.key === ']' && items.length > 1) {
        event.preventDefault();
        goToIndex(Math.min(items.length - 1, activeIndex + 1));
      } else if (isDualMarkMode && event.key === '1' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        void handleToggleSideMark('left');
      } else if (isDualMarkMode && event.key === '2' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        void handleToggleSideMark('right');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, togglePlay, stepBy, goToIndex, activeIndex, items.length, isDualMarkMode, handleToggleSideMark]);

  const handleLeftTimeUpdate = useCallback(() => {
    const left = leftVideoRef.current;
    const right = rightVideoRef.current;
    if (!left || leftError || seekingRef.current) return;
    setCurrentTime(left.currentTime);
    // 播放中出现 > 0.14s 漂移时自动拉齐右侧视频，保证画面同步
    if (playing && right && !rightError && right.readyState >= 2) {
      const drift = Math.abs(right.currentTime - left.currentTime);
      if (drift > 0.14) {
        try { right.currentTime = left.currentTime; } catch { /* ignore */ }
      }
    }
  }, [playing, leftError, rightError]);

  const handleRightTimeUpdate = useCallback(() => {
    const right = rightVideoRef.current;
    if (!right || !leftError || seekingRef.current) return;
    setCurrentTime(right.currentTime);
  }, [leftError]);

  const handleLoadedMetadata = useCallback(() => {
    const leftDur = leftVideoRef.current?.duration ?? 0;
    const rightDur = rightVideoRef.current?.duration ?? 0;
    const best = Math.max(
      Number.isFinite(leftDur) ? leftDur : 0,
      Number.isFinite(rightDur) ? rightDur : 0,
    );
    if (best > 0) setDuration(best);
  }, []);

  const handleKeepAndNext = useCallback(() => {
    if (!current) return;
    onMarkKeep(current.videoId);
    const nextIdx = findNextUnreviewedIndex(activeIndex);
    if (nextIdx != null && nextIdx !== activeIndex) {
      goToIndex(nextIdx);
    }
  }, [current, onMarkKeep, findNextUnreviewedIndex, activeIndex, goToIndex]);

  const handleTrashAndNext = useCallback(async () => {
    if (!current || trashing || current.originalRecycled) return;
    pauseBoth();
    setTrashing(true);
    try {
      const ok = await onMoveOriginalToTrash(current);
      if (ok) {
        const nextIdx = findNextUnreviewedIndex(activeIndex);
        if (nextIdx != null && nextIdx !== activeIndex) {
          goToIndex(nextIdx);
        }
      }
    } finally {
      setTrashing(false);
    }
  }, [current, trashing, pauseBoth, onMoveOriginalToTrash, findNextUnreviewedIndex, activeIndex, goToIndex]);

  if (!current) return null;

  const savedBytes = Math.max(0, current.originalSize - current.outputSize);
  const savedPercent = current.originalSize > 0
    ? Math.round((savedBytes / current.originalSize) * 100)
    : 0;

  const originalSrc = api.mediaCompareUrl(current.originalPath);
  const outputSrc = api.mediaCompareUrl(current.outputPath);

  const originalMeta = [
    current.originalCodec ?? '',
    current.originalWidth && current.originalHeight ? `${current.originalWidth}×${current.originalHeight}` : '',
    formatBytes(current.originalSize),
    current.originalBitrateMbps ? formatBitrateMbps(current.originalBitrateMbps) : '',
  ].filter(Boolean).join(' · ');

  const outputMeta = [
    current.outputCodecLabel ?? (isDualMarkMode ? '' : 'HEVC'),
    current.outputWidth && current.outputHeight ? `${current.outputWidth}×${current.outputHeight}` : '',
    formatBytes(current.outputSize),
    current.outputBitrateMbps ? formatBitrateMbps(current.outputBitrateMbps) : '',
  ].filter(Boolean).join(' · ');

  const nextIndex = findNextUnreviewedIndex(activeIndex);
  const isCurtain = viewMode === 'curtain';
  const roundedSplit = Math.round(splitPercent);
  const isLeftMarked = Boolean(current.originalRecycled);
  const isRightMarked = Boolean(current.outputRecycled);
  const headerTitle = current.leftName && current.rightName && current.leftName !== current.rightName
    ? `${current.leftName}  vs  ${current.rightName}`
    : current.name;

  const renderOnVideoMarkButton = (side: 'left' | 'right', inCurtain = false) => {
    const marked = side === 'left' ? isLeftMarked : isRightMarked;
    const busy = markingSide === side;
    const sideText = side === 'left' ? '左侧' : '右侧';
    const shortcutKey = side === 'left' ? '1' : '2';
    return (
      <button
        type="button"
        className={`compare-video-mark-btn${marked ? ' is-marked' : ''}${inCurtain ? ' is-in-curtain' : ''}`}
        disabled={markingSide !== null}
        aria-pressed={marked}
        title={marked
          ? `取消标记${sideText}视频删除（快捷键 ${shortcutKey}）`
          : `标记${sideText}视频删除，移入回收站（快捷键 ${shortcutKey}）`}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          void handleToggleSideMark(side);
        }}
      >
        {busy ? <Loader2 size={13} className="spin" /> : marked ? <RotateCcw size={13} /> : <Trash2 size={13} />}
        <span>{marked ? '已标记删除 · 撤销' : '标记删除'}</span>
      </button>
    );
  };

  return createPortal(
    <div className="compare-modal-backdrop" role="dialog" aria-modal="true" aria-label={labels?.dialogAriaLabel ?? '压缩画质双画面同步对比'}>
      <div className="compare-modal">
        <header className="compare-header">
          <div className="compare-header-left">
            <span className="compare-title-tag">{labels?.titleTag ?? '画质同步对比'}</span>
            <strong className="compare-filename" title={headerTitle}>{headerTitle}</strong>
            {items.length > 1 && (
              <span className="compare-batch-pill">
                第 {activeIndex + 1} / {items.length} 个 · 已验收 {reviewedCount}/{items.length}
              </span>
            )}
          </div>
          <div className="compare-header-right">
            {items.length > 1 && (
              <div className="compare-nav-group">
                <button
                  type="button"
                  className="compare-icon-btn"
                  disabled={activeIndex <= 0}
                  onClick={() => goToIndex(activeIndex - 1)}
                  title="上一个视频 ([)"
                >
                  <ChevronLeft size={16} />
                  <span>上一个</span>
                </button>
                <button
                  type="button"
                  className="compare-icon-btn"
                  disabled={activeIndex >= items.length - 1}
                  onClick={() => goToIndex(activeIndex + 1)}
                  title="下一个视频 (])"
                >
                  <span>下一个</span>
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
            <button type="button" className="compare-close-btn" onClick={onClose} title="关闭 (Esc)" aria-label="关闭对比窗口">
              <X size={16} />
            </button>
          </div>
        </header>

        <div className={`compare-stage${isCurtain ? ' is-curtain' : ''}`}>
          {isCurtain && (
            <div className="compare-curtain-bar">
              <div className="compare-curtain-side">
                <span className="compare-side-badge is-original">{labels?.leftBadge ?? '原片'}</span>
                {isDualMarkMode && isLeftMarked && <span className="compare-pane-marked-tag">已标删</span>}
                {current.leftName && (
                  <strong className="compare-pane-name" title={current.originalPath}>{current.leftName}</strong>
                )}
                <span className="compare-pane-meta" title={current.originalPath}>{originalMeta}</span>
                <button
                  type="button"
                  className="compare-mpv-btn"
                  onClick={() => void api.playVideo(current.originalPath)}
                  title={labels?.leftMpvTitle ?? '用内置 mpv 单独播放原片'}
                >
                  <ExternalLink size={12} /><span>mpv</span>
                </button>
              </div>

              <button
                type="button"
                className="compare-curtain-center-pill"
                onClick={() => setSplitPercent(50)}
                title="点击或双击分割线重置居中 (50%)"
              >
                <span>{roundedSplit}%</span>
                {roundedSplit !== 50 && <small>居中</small>}
              </button>

              <div className="compare-curtain-side is-right">
                {current.rightName && (
                  <strong className="compare-pane-name" title={current.outputPath}>{current.rightName}</strong>
                )}
                <span className="compare-pane-meta" title={current.outputPath}>
                  {outputMeta}
                  {!labels?.hideDeltaRatio && savedPercent > 0 ? ` · 节省 ${savedPercent}%` : ''}
                </span>
                {isDualMarkMode && isRightMarked && <span className="compare-pane-marked-tag">已标删</span>}
                <span className="compare-side-badge is-output">{labels?.rightBadge ?? '压缩成品'}</span>
                <button
                  type="button"
                  className="compare-mpv-btn"
                  onClick={() => void api.playVideo(current.outputPath)}
                  title={labels?.rightMpvTitle ?? '用内置 mpv 单独播放压缩成品'}
                >
                  <ExternalLink size={12} /><span>mpv</span>
                </button>
              </div>
            </div>
          )}

          <div
            ref={panesWrapRef}
            className={`compare-panes-wrap${draggingSplit ? ' is-dragging' : ''}`}
          >
            <div
              className={`compare-pane is-original-pane${isDualMarkMode && isLeftMarked ? ' is-marked-delete' : ''}`}
              style={isCurtain ? { clipPath: `inset(0 ${100 - splitPercent}% 0 0)` } : undefined}
            >
              <div className="compare-pane-bar">
                <span className="compare-side-badge is-original">{labels?.leftBadge ?? '原片'}</span>
                {isDualMarkMode && isLeftMarked && <span className="compare-pane-marked-tag">已标删</span>}
                {current.leftName && (
                  <strong className="compare-pane-name" title={current.originalPath}>{current.leftName}</strong>
                )}
                <span className="compare-pane-meta" title={current.originalPath}>{originalMeta}</span>
                <button
                  type="button"
                  className="compare-mpv-btn"
                  onClick={() => void api.playVideo(current.originalPath)}
                  title={labels?.leftMpvTitle ?? '用内置 mpv 单独播放原片'}
                >
                  <ExternalLink size={12} /><span>mpv</span>
                </button>
              </div>
              <div className={`compare-video-box${zoomed ? ' is-zoomed' : ''}`} onClick={() => void togglePlay()}>
                <video
                  key={originalSrc}
                  ref={leftVideoRef}
                  src={originalSrc}
                  preload="auto"
                  playsInline
                  muted={audioSource !== 'original'}
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleLeftTimeUpdate}
                  onEnded={() => setPlaying(false)}
                  onError={() => setLeftError(true)}
                />
                {isDualMarkMode && !isCurtain && renderOnVideoMarkButton('left')}
                {leftError && !isCurtain && (
                  <div className="compare-video-fallback" onClick={(e) => e.stopPropagation()}>
                    <AlertTriangle size={22} />
                    <strong>浏览器内核无法直接解码该视频封装/编码</strong>
                    <span>可点击下方按钮直接用内置 mpv 打开播放</span>
                    <button type="button" className="compare-fallback-btn" onClick={() => void api.playVideo(current.originalPath)}>
                      {labels?.leftFallbackBtn ?? '用 mpv 播放原片'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className={`compare-pane is-output-pane${isDualMarkMode && isRightMarked ? ' is-marked-delete' : ''}`}>
              <div className="compare-pane-bar">
                <span className="compare-side-badge is-output">{labels?.rightBadge ?? '压缩成品'}</span>
                {isDualMarkMode && isRightMarked && <span className="compare-pane-marked-tag">已标删</span>}
                {current.rightName && (
                  <strong className="compare-pane-name" title={current.outputPath}>{current.rightName}</strong>
                )}
                <span className="compare-pane-meta" title={current.outputPath}>
                  {outputMeta}
                  {!labels?.hideDeltaRatio && savedPercent > 0 ? ` · 节省 ${savedPercent}%` : ''}
                </span>
                <button
                  type="button"
                  className="compare-mpv-btn"
                  onClick={() => void api.playVideo(current.outputPath)}
                  title={labels?.rightMpvTitle ?? '用内置 mpv 单独播放压缩成品'}
                >
                  <ExternalLink size={12} /><span>mpv</span>
                </button>
              </div>
              <div className={`compare-video-box${zoomed ? ' is-zoomed' : ''}`} onClick={() => void togglePlay()}>
                <video
                  key={outputSrc}
                  ref={rightVideoRef}
                  src={outputSrc}
                  preload="auto"
                  playsInline
                  muted={audioSource !== 'output'}
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleRightTimeUpdate}
                  onEnded={() => { if (leftError) setPlaying(false); }}
                  onError={() => setRightError(true)}
                />
                {isDualMarkMode && !isCurtain && renderOnVideoMarkButton('right')}
                {rightError && !isCurtain && (
                  <div className="compare-video-fallback" onClick={(e) => e.stopPropagation()}>
                    <AlertTriangle size={22} />
                    <strong>当前系统缺少 Chromium HEVC 硬解扩展</strong>
                    <span>视频文件本身正常，可点击下方按钮用内置 mpv 直接播放核验</span>
                    <button type="button" className="compare-fallback-btn" onClick={() => void api.playVideo(current.outputPath)}>
                      {labels?.rightFallbackBtn ?? '用 mpv 播放成品'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {isCurtain && (
              <>
                {isDualMarkMode ? (
                  <>
                    <div className="compare-curtain-corner is-left" onClick={(e) => e.stopPropagation()}>
                      <span className="compare-curtain-corner-tag">{labels?.leftBadge ?? '左侧'}</span>
                      {renderOnVideoMarkButton('left', true)}
                    </div>
                    <div className="compare-curtain-corner is-right" onClick={(e) => e.stopPropagation()}>
                      {renderOnVideoMarkButton('right', true)}
                      <span className="compare-curtain-corner-tag">{labels?.rightBadge ?? '右侧'}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <span
                      className="compare-curtain-label is-left"
                      style={{ opacity: splitPercent < 14 ? 0 : 1 }}
                      aria-hidden="true"
                    >
                      {labels?.leftBadge ?? '原片'}
                    </span>
                    <span
                      className="compare-curtain-label is-right"
                      style={{ opacity: splitPercent > 86 ? 0 : 1 }}
                      aria-hidden="true"
                    >
                      {labels?.rightBadge ?? '压缩成品'}
                    </span>
                  </>
                )}

                <div
                  className={`compare-curtain-divider${draggingSplit ? ' is-dragging' : ''}`}
                  style={{ left: `${splitPercent}%` }}
                  role="slider"
                  tabIndex={0}
                  aria-label="卷帘对比分割线"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={roundedSplit}
                  title="左右拖动对比画质，双击居中"
                  onPointerDown={handleDividerPointerDown}
                  onPointerMove={handleDividerPointerMove}
                  onPointerUp={handleDividerPointerUp}
                  onPointerCancel={() => setDraggingSplit(false)}
                  onLostPointerCapture={() => setDraggingSplit(false)}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setSplitPercent(50);
                  }}
                  onKeyDown={handleDividerKeyDown}
                >
                  <span className="compare-curtain-line" aria-hidden="true" />
                  <span className="compare-curtain-handle" aria-hidden="true">
                    <ChevronLeft size={12} />
                    <ChevronRight size={12} />
                  </span>
                </div>

                {(leftError || rightError) && (
                  <div className="compare-video-fallback is-curtain-fallback" onClick={(e) => e.stopPropagation()}>
                    <AlertTriangle size={22} />
                    <strong>
                      {leftError && rightError
                        ? '两侧视频均无法由浏览器内核直接解码'
                        : leftError
                          ? `${labels?.leftBadge ?? '原片'}无法由浏览器内核直接解码`
                          : `${labels?.rightBadge ?? '压缩成品'}缺少 Chromium 硬解扩展`}
                    </strong>
                    <span>视频文件本身正常，可直接用内置 mpv 播放核验，或切回并排模式查看可解码一侧</span>
                    <div className="compare-fallback-actions">
                      {leftError && (
                        <button type="button" className="compare-fallback-btn" onClick={() => void api.playVideo(current.originalPath)}>
                          {labels?.leftFallbackBtn ?? '用 mpv 播放原片'}
                        </button>
                      )}
                      {rightError && (
                        <button type="button" className="compare-fallback-btn" onClick={() => void api.playVideo(current.outputPath)}>
                          {labels?.rightFallbackBtn ?? '用 mpv 播放成品'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="compare-fallback-btn is-secondary"
                        onClick={() => setViewMode('side')}
                      >
                        切回并排对比
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <div className="compare-controls">
          <div className="compare-timeline-row">
            <span className="compare-clock">{formatClock(currentTime)}</span>
            <input
              type="range"
              className="compare-scrubber"
              min={0}
              max={duration || 100}
              step={0.05}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => seekBoth(Number(e.target.value))}
              aria-label="同步播放进度"
            />
            <span className="compare-clock">{formatClock(duration)}</span>
          </div>

          <div className="compare-toolbar-row">
            <div className="compare-transport">
              <button type="button" className="compare-play-btn" onClick={() => void togglePlay()} title="播放/暂停 (Space)">
                {playing ? <Pause size={15} /> : <Play size={15} />}
                <span>{playing ? '暂停' : '同步播放'}</span>
              </button>
              <button type="button" className="compare-step-btn" onClick={() => stepBy(-5)} title="后退 5 秒 (←)">-5s</button>
              <button type="button" className="compare-step-btn" onClick={() => stepBy(-1)} title="后退 1 秒 (Shift+←)">-1s</button>
              <button type="button" className="compare-step-btn" onClick={() => stepBy(1)} title="前进 1 秒 (Shift+→)">+1s</button>
              <button type="button" className="compare-step-btn" onClick={() => stepBy(5)} title="前进 5 秒 (→)">+5s</button>
              <button type="button" className="compare-step-btn" onClick={() => seekBoth(0)} title="回到开头">
                <RotateCcw size={12} />
              </button>
            </div>

            <div className="compare-tools">
              <div className="compare-seg" role="group" aria-label="对比视图模式">
                <button
                  type="button"
                  className={viewMode === 'side' ? 'is-active' : undefined}
                  onClick={() => setViewMode('side')}
                  title="左右并排对比 (V)"
                >
                  <Columns2 size={12} /><span>并排</span>
                </button>
                <button
                  type="button"
                  className={viewMode === 'curtain' ? 'is-active' : undefined}
                  onClick={() => setViewMode('curtain')}
                  title="卷帘滑动对比，拖动分割线逐像素核验细节 (V)"
                >
                  <Layers3 size={12} /><span>卷帘</span>
                </button>
              </div>

              <div className="compare-seg" role="group" aria-label="听觉音轨选择">
                <button
                  type="button"
                  className={audioSource === 'original' ? 'is-active' : undefined}
                  onClick={() => setAudioSource('original')}
                >
                  <Volume2 size={12} /><span>{labels?.leftAudio ?? '听原片'}</span>
                </button>
                <button
                  type="button"
                  className={audioSource === 'output' ? 'is-active' : undefined}
                  onClick={() => setAudioSource('output')}
                >
                  <Volume2 size={12} /><span>{labels?.rightAudio ?? '听成品'}</span>
                </button>
                <button
                  type="button"
                  className={audioSource === 'muted' ? 'is-active' : undefined}
                  onClick={() => setAudioSource('muted')}
                >
                  <VolumeX size={12} /><span>静音</span>
                </button>
              </div>

              <div className="compare-seg" role="group" aria-label="播放倍速">
                {PLAYBACK_RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={playbackRate === rate ? 'is-active' : undefined}
                    onClick={() => setPlaybackRate(rate)}
                  >
                    {rate}x
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={`compare-zoom-btn${zoomed ? ' is-active' : ''}`}
                onClick={() => setZoomed((z) => !z)}
                title="双画面同步放大 2 倍查看细节"
              >
                {zoomed ? <ZoomOut size={13} /> : <ZoomIn size={13} />}
                <span>{zoomed ? '还原画面' : '2x 看细节'}</span>
              </button>
            </div>
          </div>
        </div>

        <footer className="compare-footer">
          <div className="compare-delta-summary">
            {labels?.hideDeltaRatio ? (
              <span>
                {labels?.leftBadge ?? '左侧'} <strong>{formatBytes(current.originalSize)}</strong>
                {' · '}
                {labels?.rightBadge ?? '右侧'} <strong>{formatBytes(current.outputSize)}</strong>
              </span>
            ) : (
              <>
                <span>{formatBytes(current.originalSize)} → <strong>{formatBytes(current.outputSize)}</strong></span>
                {savedBytes > 0 && (
                  <span className="compare-delta-saved">节省 {formatBytes(savedBytes)}（-{savedPercent}%）</span>
                )}
              </>
            )}
            {current.encoder && <span className="compare-delta-enc">{current.encoder}</span>}
            {isDualMarkMode && (
              isLeftMarked && isRightMarked ? (
                <span className="compare-dual-status is-warning">
                  <AlertTriangle size={13} />两侧均已标记删除
                </span>
              ) : isLeftMarked ? (
                <span className="compare-dual-status is-marked">
                  <CheckCircle2 size={13} />已标记左侧删除
                </span>
              ) : isRightMarked ? (
                <span className="compare-dual-status is-marked">
                  <CheckCircle2 size={13} />已标记右侧删除
                </span>
              ) : (
                <span className="compare-dual-hint">点击视频右上角即可直接标记删除（快捷键 1 / 2）</span>
              )
            )}
          </div>

          <div className="compare-decision-actions">
            {isDualMarkMode ? (
              <>
                {onIgnoreGroup && (
                  <button
                    type="button"
                    className="compare-action-btn"
                    onClick={() => void onIgnoreGroup()}
                    title="这两个视频并非重复内容，忽略此组并从查重列表移出"
                  >
                    <EyeOff size={14} />
                    <span>非重复，忽略此组</span>
                  </button>
                )}
                {items.length > 1 && nextIndex != null && nextIndex !== activeIndex && (
                  !isLeftMarked && !isRightMarked ? (
                    <button type="button" className="compare-action-btn" onClick={handleKeepAndNext}>
                      <Check size={14} />
                      <span>{labels?.keepNextAction ?? '保留两者，下一个'}</span>
                    </button>
                  ) : (
                    <button type="button" className="compare-action-btn is-primary" onClick={() => goToIndex(nextIndex)}>
                      <span>看下一个</span>
                      <ChevronRight size={14} />
                    </button>
                  )
                )}
                <button
                  type="button"
                  className={`compare-action-btn${items.length <= 1 || nextIndex == null || nextIndex === activeIndex ? ' is-primary' : ''}`}
                  onClick={onClose}
                >
                  <Check size={14} />
                  <span>完成</span>
                </button>
              </>
            ) : current.originalRecycled ? (
              <>
                <span className="compare-recycled-tag">
                  <CheckCircle2 size={14} />{labels?.recycledTag ?? '原片已移入回收站'}
                </span>
                {nextIndex != null && nextIndex !== activeIndex && (
                  <button type="button" className="compare-action-btn is-primary" onClick={() => goToIndex(nextIndex)}>
                    <span>看下一个</span>
                    <ChevronRight size={14} />
                  </button>
                )}
              </>
            ) : (
              <>
                <button type="button" className="compare-action-btn" onClick={handleKeepAndNext}>
                  <Check size={14} />
                  <span>
                    {nextIndex != null && nextIndex !== activeIndex
                      ? (labels?.keepNextAction ?? '保留两者，下一个')
                      : (labels?.keepAction ?? '保留两者')}
                  </span>
                </button>
                <button
                  type="button"
                  className="compare-action-btn is-trash"
                  disabled={trashing}
                  onClick={() => void handleTrashAndNext()}
                >
                  {trashing ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                  <span>{labels?.trashAction ?? '满意，原片移入回收站'}</span>
                </button>
              </>
            )}
          </div>
        </footer>

        {items.length > 1 && (
          <div className="compare-filmstrip" aria-label="批量验收队列">
            {items.map((item, idx) => {
              const ratio = !labels?.hideDeltaRatio && item.originalSize > 0 && item.outputSize < item.originalSize
                ? Math.round(((item.originalSize - item.outputSize) / item.originalSize) * 100)
                : 0;
              const anyRecycled = item.originalRecycled || Boolean(item.outputRecycled);
              return (
                <button
                  key={item.videoId}
                  type="button"
                  className={`compare-strip-item${idx === activeIndex ? ' is-active' : ''}${anyRecycled ? ' is-recycled' : item.reviewedKeep ? ' is-kept' : ''}`}
                  onClick={() => goToIndex(idx)}
                  title={item.name}
                >
                  <span className="compare-strip-dot" />
                  <span className="compare-strip-name">{idx + 1}. {item.name}</span>
                  {ratio > 0 && <span className="compare-strip-ratio">-{ratio}%</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
