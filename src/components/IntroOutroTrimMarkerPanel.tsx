import type { RefObject } from 'react';
import { AlertTriangle, Clock3, ExternalLink, Loader2, Pause, Play } from 'lucide-react';
import { api } from '../api';
import { formatBytes } from '../formatBytes';
import type { TrimVideoItem } from '../types';
import { clampCutSec, formatClockPrecise, formatClockShort, type GroupMarkState } from './introOutroTrimUtils';

interface IntroOutroTrimMarkerPanelProps {
  repVideo: TrimVideoItem;
  activeMark: GroupMarkState;
  videoRef: RefObject<HTMLVideoElement | null>;
  previewReadyPath: string | null;
  previewError: boolean;
  previewVersion: number;
  playing: boolean;
  currentTime: number;
  effectiveDuration: number;
  introHighlightPct: number;
  outroHighlightPct: number;
  onTogglePlay: () => void;
  onSeekTo: (nextTime: number) => void;
  onStepBy: (delta: number) => void;
  onLoadedDuration: (duration: number) => void;
  onTimeUpdate: (time: number) => void;
  onEnded: () => void;
  onPreviewError: () => void;
  onUpdateMark: (updater: (prev: GroupMarkState) => GroupMarkState) => void;
}

export function IntroOutroTrimMarkerPanel({
  repVideo,
  activeMark,
  videoRef,
  previewReadyPath,
  previewError,
  previewVersion,
  playing,
  currentTime,
  effectiveDuration,
  introHighlightPct,
  outroHighlightPct,
  onTogglePlay,
  onSeekTo,
  onStepBy,
  onLoadedDuration,
  onTimeUpdate,
  onEnded,
  onPreviewError,
  onUpdateMark,
}: IntroOutroTrimMarkerPanelProps) {
  return (
    <div className="trim-marker-card">
      <div className="trim-marker-head">
        <div className="trim-marker-title">
          <span className="trim-rep-tag">代表视频标点</span>
          <strong title={repVideo.path}>{repVideo.name}</strong>
          <span className="trim-rep-meta">
            {formatClockShort(effectiveDuration)} · {formatBytes(repVideo.size)}
            {repVideo.width && repVideo.height ? ` · ${repVideo.width}×${repVideo.height}` : ''}
          </span>
        </div>
        <button
          type="button"
          className="trim-ghost-btn"
          onClick={() => void api.playVideo(repVideo.path)}
          title="用内置 mpv 打开此视频"
        >
          <ExternalLink size={13} />
          <span>mpv 播放</span>
        </button>
      </div>

      <div className="trim-player-wrap">
        {previewReadyPath === repVideo.path && !previewError ? (() => {
          const baseCompareUrl = api.mediaCompareUrl(repVideo.path);
          const previewSrc = `${baseCompareUrl}${baseCompareUrl.includes('?') ? '&' : '?'}v=${previewVersion}`;
          return (
            <video
              key={`${repVideo.path}::${previewVersion}`}
              ref={videoRef}
              src={previewSrc}
              preload="auto"
              playsInline
              onClick={onTogglePlay}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) onLoadedDuration(d);
              }}
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onEnded={onEnded}
              onError={onPreviewError}
            />
          );
        })() : previewError ? (
          <div className="trim-player-fallback">
            <AlertTriangle size={22} />
            <strong>浏览器内核无法直接预览该编码格式</strong>
            <span>可点击右上角用内置 mpv 查看片头/片尾秒数，直接在下方输入秒数即可批量裁剪（FFmpeg 不受影响）</span>
          </div>
        ) : (
          <div className="trim-player-fallback">
            <Loader2 size={20} className="spin" />
            <span>正在载入代表视频预览…</span>
          </div>
        )}
      </div>

      <div className="trim-timeline-wrap">
        <div className="trim-timeline-bar">
          {introHighlightPct > 0 && (
            <span className="trim-cut-zone is-intro" style={{ width: `${introHighlightPct}%` }} />
          )}
          {outroHighlightPct > 0 && (
            <span className="trim-cut-zone is-outro" style={{ width: `${outroHighlightPct}%` }} />
          )}
          <input
            type="range"
            className="trim-scrubber"
            min={0}
            max={effectiveDuration || 100}
            step={0.1}
            value={Math.min(currentTime, effectiveDuration || 100)}
            onChange={(e) => onSeekTo(Number(e.target.value))}
            aria-label="代表视频预览进度"
          />
        </div>
        <div className="trim-transport-row">
          <div className="trim-transport-left">
            <button type="button" className="trim-play-btn" onClick={onTogglePlay} disabled={previewError}>
              {playing ? <Pause size={14} /> : <Play size={14} />}
              <span>{playing ? '暂停' : '播放'}</span>
            </button>
            <button type="button" className="trim-step-btn" onClick={() => onStepBy(-5)}>-5s</button>
            <button type="button" className="trim-step-btn" onClick={() => onStepBy(-1)}>-1s</button>
            <button type="button" className="trim-step-btn" onClick={() => onStepBy(-0.2)}>-0.2s</button>
            <button type="button" className="trim-step-btn" onClick={() => onStepBy(0.2)}>+0.2s</button>
            <button type="button" className="trim-step-btn" onClick={() => onStepBy(1)}>+1s</button>
            <button type="button" className="trim-step-btn" onClick={() => onStepBy(5)}>+5s</button>
          </div>
          <span className="trim-clock-readout">
            <Clock3 size={13} />
            <strong>{formatClockPrecise(currentTime)}</strong> / {formatClockPrecise(effectiveDuration)}
          </span>
        </div>
      </div>

      <div className="trim-cut-panels">
        <div className={`trim-cut-box${activeMark.enableIntro ? ' is-enabled' : ''}`}>
          <label className="trim-cut-toggle">
            <input
              type="checkbox"
              checked={activeMark.enableIntro}
              onChange={(e) => onUpdateMark((p) => ({ ...p, enableIntro: e.target.checked }))}
            />
            <strong>跳过片头（播放时自动跳过开头）</strong>
          </label>
          <div className="trim-cut-controls">
            <span className="trim-cut-label">跳过前</span>
            <input
              type="number"
              className="trim-sec-input"
              min={0}
              max={Math.max(0, Math.floor(effectiveDuration - 2))}
              step={0.1}
              disabled={!activeMark.enableIntro}
              value={activeMark.introCutSec}
              onChange={(e) => onUpdateMark((p) => ({
                ...p,
                introCutSec: clampCutSec(Number(e.target.value), Math.max(0, effectiveDuration - 2)),
              }))}
            />
            <span className="trim-cut-unit">秒</span>
            <button
              type="button"
              className="trim-mark-btn"
              onClick={() => onUpdateMark((p) => ({
                ...p,
                enableIntro: true,
                introCutSec: clampCutSec(currentTime, Math.max(0, effectiveDuration - 2)),
              }))}
            >
              设为当前画面 ({formatClockPrecise(currentTime)})
            </button>
            <button
              type="button"
              className="trim-ghost-btn"
              disabled={!activeMark.enableIntro}
              onClick={() => onSeekTo(activeMark.introCutSec)}
            >
              跳到此处
            </button>
          </div>
        </div>

        <div className={`trim-cut-box${activeMark.enableOutro ? ' is-enabled' : ''}`}>
          <label className="trim-cut-toggle">
            <input
              type="checkbox"
              checked={activeMark.enableOutro}
              onChange={(e) => onUpdateMark((p) => ({ ...p, enableOutro: e.target.checked }))}
            />
            <strong>跳过片尾（到达片尾自动切下一集）</strong>
          </label>
          <div className="trim-cut-controls">
            <span className="trim-cut-label">跳过最后</span>
            <input
              type="number"
              className="trim-sec-input"
              min={0}
              max={Math.max(0, Math.floor(effectiveDuration - 2))}
              step={0.1}
              disabled={!activeMark.enableOutro}
              value={activeMark.outroCutSec}
              onChange={(e) => onUpdateMark((p) => ({
                ...p,
                outroCutSec: clampCutSec(Number(e.target.value), Math.max(0, effectiveDuration - 2)),
              }))}
            />
            <span className="trim-cut-unit">秒</span>
            <button
              type="button"
              className="trim-mark-btn"
              onClick={() => onUpdateMark((p) => ({
                ...p,
                enableOutro: true,
                outroCutSec: clampCutSec(effectiveDuration - currentTime, Math.max(0, effectiveDuration - 2)),
              }))}
            >
              从当前画面跳到结尾 (剩 {Math.max(0, effectiveDuration - currentTime).toFixed(1)}s)
            </button>
            <button
              type="button"
              className="trim-ghost-btn"
              disabled={!activeMark.enableOutro}
              onClick={() => onSeekTo(Math.max(0, effectiveDuration - activeMark.outroCutSec))}
            >
              跳到此处
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
