import type { CSSProperties, WheelEvent } from 'react';
import { ChevronUp, Music2, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { formatTime, WheelMouseIcon } from './musicPlayerUtils';

interface MusicMiniPlayerProps {
  title: string;
  artwork: string | null;
  activeLyricText: string;
  isPlaying: boolean;
  paused: boolean;
  position: number;
  duration: number;
  progress: number;
  volume: number;
  muted: boolean;
  compactCorner: boolean;
  liftAboveBar: boolean;
  showMaxHint: boolean;
  onDismissMaxHint: () => void;
  onWheel: (event: WheelEvent<HTMLElement>) => void;
  onSeekTo: (value: number) => void;
  onClearArtwork: () => void;
  onExpand?: () => void;
  onSelectRelative: (direction: -1 | 1) => void;
  onTogglePause: () => void;
  onChangeVolume: (value: number) => void;
  onToggleMute: () => void;
  onClose: () => void;
}

export function MusicMiniPlayer({
  title,
  artwork,
  activeLyricText,
  isPlaying,
  paused,
  position,
  duration,
  progress,
  volume,
  muted,
  compactCorner,
  liftAboveBar,
  showMaxHint,
  onDismissMaxHint,
  onWheel,
  onSeekTo,
  onClearArtwork,
  onExpand,
  onSelectRelative,
  onTogglePause,
  onChangeVolume,
  onToggleMute,
  onClose,
}: MusicMiniPlayerProps) {
  return (
    <aside
      className={
        'music-mini-player'
        + (isPlaying ? ' is-playing' : '')
        + (compactCorner ? ' is-compact-corner' : '')
        + (liftAboveBar ? ' is-lifted' : '')
      }
      aria-label="后台音频播放条"
      onWheel={onWheel}
    >
      {showMaxHint && (
        <div className="music-wheel-hint is-mini-hint" role="status">
          <WheelMouseIcon direction="up" />
          <span>悬停向上滚轮，可展开全屏播放</span>
          <button type="button" className="music-wheel-hint-close" onClick={onDismissMaxHint} aria-label="关闭提示">
            <X size={12} />
          </button>
        </div>
      )}
      <div
        className="music-mini-progress"
        role="slider"
        aria-label="播放进度"
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.floor(duration))}
        aria-valuenow={Math.floor(position)}
        tabIndex={0}
        onClick={event => {
          if (duration <= 0) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
          onSeekTo(ratio * duration);
        }}
      >
        <span className="music-mini-progress-fill" style={{ width: `${progress}%` }} />
      </div>

      <button
        type="button"
        className="music-mini-main"
        onClick={() => { onDismissMaxHint(); onExpand?.(); }}
        title="点击展开音频播放器"
      >
        <span className="music-mini-disc" aria-hidden="true">
          {artwork ? (
            <img src={artwork} alt="" onError={onClearArtwork} />
          ) : (
            <span className="music-mini-disc-core">
              <Music2 size={14} strokeWidth={2} />
            </span>
          )}
        </span>
        <span className="music-mini-copy">
          <strong className="music-mini-title">{title}</strong>
          <span className={'music-mini-sub' + (activeLyricText ? ' is-lyric' : '')}>
            {activeLyricText || `${formatTime(position)} / ${formatTime(duration)}`}
          </span>
        </span>
      </button>

      <div className="music-mini-controls">
        <button
          type="button"
          className="music-mini-btn"
          onClick={() => onSelectRelative(-1)}
          aria-label="上一首"
          title="上一首"
        >
          <SkipBack size={15} />
        </button>
        <button
          type="button"
          className="music-mini-play"
          onClick={onTogglePause}
          aria-label={paused ? '播放' : '暂停'}
          title={paused ? '播放' : '暂停'}
        >
          {paused ? <Play size={15} fill="currentColor" /> : <Pause size={15} fill="currentColor" />}
        </button>
        <button
          type="button"
          className="music-mini-btn"
          onClick={() => onSelectRelative(1)}
          aria-label="下一首"
          title="下一首"
        >
          <SkipForward size={15} />
        </button>
        <div
          className="music-mini-volume"
          onWheel={event => {
            event.preventDefault();
            event.stopPropagation();
            const delta = event.deltaY < 0 ? 5 : -5;
            const base = muted ? 0 : volume;
            onChangeVolume(Math.min(100, Math.max(0, base + delta)));
          }}
        >
          <button
            type="button"
            className="music-mini-btn"
            onClick={onToggleMute}
            aria-label={muted || volume === 0 ? '取消静音' : '静音'}
            title={`音量 ${muted ? 0 : volume}%（点击静音，滚轮微调）`}
          >
            {muted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
          <div className="music-mini-volume-popover" role="group" aria-label="调整音量">
            <span className="music-mini-volume-value">{muted ? 0 : volume}%</span>
            <input
              type="range"
              min={0}
              max={100}
              value={muted ? 0 : volume}
              aria-label="迷你播放器音量"
              onChange={event => onChangeVolume(Number(event.target.value))}
              style={{ '--range-progress': `${muted ? 0 : volume}%` } as CSSProperties}
            />
          </div>
        </div>
        {!compactCorner && (
          <button
            type="button"
            className="music-mini-btn"
            onClick={() => onExpand?.()}
            aria-label="展开播放器"
            title="展开全屏播放器"
          >
            <ChevronUp size={16} />
          </button>
        )}
        <button
          type="button"
          className="music-mini-btn is-close"
          onClick={onClose}
          aria-label="停止并关闭音频"
          title="停止播放并关闭"
        >
          <X size={15} />
        </button>
      </div>
    </aside>
  );
}
