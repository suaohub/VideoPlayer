import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, Loader2,
  Pause, Play, RotateCcw, Trash2, Volume2, VolumeX, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { api } from '../api';
import { formatBitrateMbps } from '../compressAdvice';
import './VideoCompareModal.css';

export interface CompareItem {
  videoId: number;
  name: string;
  originalPath: string;
  outputPath: string;
  originalSize: number;
  outputSize: number;
  originalBitrateMbps?: number;
  outputBitrateMbps?: number;
  originalCodec?: string;
  originalWidth?: number;
  originalHeight?: number;
  outputWidth?: number;
  outputHeight?: number;
  encoder?: string;
  originalRecycled: boolean;
  reviewedKeep: boolean;
}

export interface VideoCompareModalProps {
  items: CompareItem[];
  initialIndex: number;
  onClose: () => void;
  onMarkKeep: (videoId: number) => void;
  onMoveOriginalToTrash: (item: CompareItem) => Promise<boolean>;
}

type AudioSource = 'output' | 'original' | 'muted';

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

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
}: VideoCompareModalProps) {
  const safeInitial = Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1)));
  const [activeIndex, setActiveIndex] = useState(safeInitial);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [audioSource, setAudioSource] = useState<AudioSource>('output');
  const [zoomed, setZoomed] = useState(false);
  const [leftError, setLeftError] = useState(false);
  const [rightError, setRightError] = useState(false);
  const [trashing, setTrashing] = useState(false);

  const leftVideoRef = useRef<HTMLVideoElement | null>(null);
  const rightVideoRef = useRef<HTMLVideoElement | null>(null);
  const seekingRef = useRef(false);

  const current = items[activeIndex] ?? items[0];

  const reviewedCount = useMemo(
    () => items.filter((item) => item.originalRecycled || item.reviewedKeep).length,
    [items],
  );

  // 切换视频条目时重置播放状态与解码错误标记
  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setLeftError(false);
    setRightError(false);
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
      if (!items[idx].originalRecycled && !items[idx].reviewedKeep) return idx;
    }
    return fromIndex + 1 < items.length ? fromIndex + 1 : null;
  }, [items]);

  // 键盘快捷键：Space 播放/暂停，←/→ 快退快进 5 秒（Shift ±1 秒），[ / ] 切换上下条，Esc 关闭
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        if (event.key !== 'Escape') return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === ' ') {
        event.preventDefault();
        void togglePlay();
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, togglePlay, stepBy, goToIndex, activeIndex, items.length]);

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
    'HEVC',
    current.outputWidth && current.outputHeight ? `${current.outputWidth}×${current.outputHeight}` : '',
    formatBytes(current.outputSize),
    current.outputBitrateMbps ? formatBitrateMbps(current.outputBitrateMbps) : '',
  ].filter(Boolean).join(' · ');

  const nextIndex = findNextUnreviewedIndex(activeIndex);

  return (
    <div className="compare-modal-backdrop" role="dialog" aria-modal="true" aria-label="压缩画质双画面同步对比">
      <div className="compare-modal">
        <header className="compare-header">
          <div className="compare-header-left">
            <span className="compare-title-tag">画质同步对比</span>
            <strong className="compare-filename" title={current.name}>{current.name}</strong>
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

        <div className="compare-stage">
          <div className="compare-pane">
            <div className="compare-pane-bar">
              <span className="compare-side-badge is-original">原片</span>
              <span className="compare-pane-meta" title={current.originalPath}>{originalMeta}</span>
              <button
                type="button"
                className="compare-mpv-btn"
                onClick={() => void api.playVideo(current.originalPath)}
                title="用内置 mpv 单独播放原片"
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
              {leftError && (
                <div className="compare-video-fallback" onClick={(e) => e.stopPropagation()}>
                  <AlertTriangle size={22} />
                  <strong>浏览器内核无法直接解码该原片封装/编码</strong>
                  <span>可点击下方按钮直接用内置 mpv 打开播放</span>
                  <button type="button" className="compare-fallback-btn" onClick={() => void api.playVideo(current.originalPath)}>
                    用 mpv 播放原片
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="compare-pane">
            <div className="compare-pane-bar">
              <span className="compare-side-badge is-output">压缩成品</span>
              <span className="compare-pane-meta" title={current.outputPath}>
                {outputMeta}
                {savedPercent > 0 ? ` · 节省 ${savedPercent}%` : ''}
              </span>
              <button
                type="button"
                className="compare-mpv-btn"
                onClick={() => void api.playVideo(current.outputPath)}
                title="用内置 mpv 单独播放压缩成品"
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
              {rightError && (
                <div className="compare-video-fallback" onClick={(e) => e.stopPropagation()}>
                  <AlertTriangle size={22} />
                  <strong>当前系统缺少 Chromium HEVC 硬解扩展</strong>
                  <span>压缩成品本身正常，可点击下方按钮用内置 mpv 直接播放核验</span>
                  <button type="button" className="compare-fallback-btn" onClick={() => void api.playVideo(current.outputPath)}>
                    用 mpv 播放成品
                  </button>
                </div>
              )}
            </div>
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
              <div className="compare-seg" role="group" aria-label="听觉音轨选择">
                <button
                  type="button"
                  className={audioSource === 'original' ? 'is-active' : undefined}
                  onClick={() => setAudioSource('original')}
                >
                  <Volume2 size={12} /><span>听原片</span>
                </button>
                <button
                  type="button"
                  className={audioSource === 'output' ? 'is-active' : undefined}
                  onClick={() => setAudioSource('output')}
                >
                  <Volume2 size={12} /><span>听成品</span>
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
            <span>{formatBytes(current.originalSize)} → <strong>{formatBytes(current.outputSize)}</strong></span>
            {savedBytes > 0 && (
              <span className="compare-delta-saved">节省 {formatBytes(savedBytes)}（-{savedPercent}%）</span>
            )}
            {current.encoder && <span className="compare-delta-enc">{current.encoder}</span>}
          </div>

          <div className="compare-decision-actions">
            {current.originalRecycled ? (
              <>
                <span className="compare-recycled-tag">
                  <CheckCircle2 size={14} />原片已移入回收站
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
                  <span>{nextIndex != null && nextIndex !== activeIndex ? '保留两者，下一个' : '保留两者'}</span>
                </button>
                <button
                  type="button"
                  className="compare-action-btn is-trash"
                  disabled={trashing}
                  onClick={() => void handleTrashAndNext()}
                >
                  {trashing ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                  <span>满意，原片移入回收站</span>
                </button>
              </>
            )}
          </div>
        </footer>

        {items.length > 1 && (
          <div className="compare-filmstrip" aria-label="批量验收队列">
            {items.map((item, idx) => {
              const ratio = item.originalSize > 0 && item.outputSize < item.originalSize
                ? Math.round(((item.originalSize - item.outputSize) / item.originalSize) * 100)
                : 0;
              return (
                <button
                  key={item.videoId}
                  type="button"
                  className={`compare-strip-item${idx === activeIndex ? ' is-active' : ''}${item.originalRecycled ? ' is-recycled' : item.reviewedKeep ? ' is-kept' : ''}`}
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
    </div>
  );
}
