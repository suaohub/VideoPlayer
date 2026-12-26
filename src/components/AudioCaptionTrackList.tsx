import { AlertCircle, AudioLines, CheckCircle2, FolderOpen, Loader2, Play, RotateCcw, X } from 'lucide-react';
import type { AudioCaptionTask, AudioCaptionTaskItem, AudioCaptionTrackInspection, Video } from '../types';
import { formatBytes } from '../formatBytes';
import { audioCaptionPathKey } from '../audioCaptionTasks';

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatElapsed(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${s}s`;
}

function parentFolderLabel(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= 1) return '';
  return parts[parts.length - 2];
}

const TASK_ITEM_LABELS: Record<AudioCaptionTaskItem['status'], string> = {
  waiting: '排队中',
  running: '识别中',
  generated: '已生成',
  migrated: '已迁移',
  skipped: '已跳过',
  failed: '失败',
  canceled: '已取消',
};

interface AudioCaptionTrackListProps {
  loading: boolean;
  totalTracksCount: number;
  filteredTracks: Video[];
  inspections: Record<string, AudioCaptionTrackInspection>;
  taskItemByPath: Map<string, AudioCaptionTaskItem>;
  selectedPaths: Set<string>;
  captionTask: AudioCaptionTask | null;
  onToggleSelect: (trackPath: string, shiftKey: boolean) => void;
  onRemoveQueueItem: (trackPath: string) => void;
  onRetryTrack: (trackPath: string) => void;
  onPlayAudio: (video: Video, playlist: Video[]) => void;
}

export function AudioCaptionTrackList({
  loading,
  totalTracksCount,
  filteredTracks,
  inspections,
  taskItemByPath,
  selectedPaths,
  captionTask,
  onToggleSelect,
  onRemoveQueueItem,
  onRetryTrack,
  onPlayAudio,
}: AudioCaptionTrackListProps) {
  return (
    <div className="caption-wb-list">
      {loading && totalTracksCount === 0 ? (
        <div className="caption-wb-empty">
          <Loader2 size={24} className="caption-wb-spin" />
          <strong>正在扫描音频库与歌词状态…</strong>
        </div>
      ) : filteredTracks.length === 0 ? (
        <div className="caption-wb-empty">
          <AudioLines size={28} />
          <strong>{totalTracksCount === 0 ? '媒体库中还没有音频文件' : '当前筛选条件下没有匹配的音频'}</strong>
          <span>{totalTracksCount === 0 ? '先导入包含 MP3 / FLAC / M4A / WAV 的文件夹即可批量识别。' : '尝试切换状态筛选或清空搜索词。'}</span>
        </div>
      ) : (
        filteredTracks.map((track) => {
          const key = audioCaptionPathKey(track.path);
          const inspection = inspections[key];
          const taskItem = taskItemByPath.get(key);
          const isSelected = selectedPaths.has(key);
          const isRunningThis = taskItem?.status === 'running';
          const runningPercent = isRunningThis && captionTask?.progress?.filePath
            && audioCaptionPathKey(captionTask.progress.filePath) === key
            ? captionTask.progress.percent
            : null;
          const folderName = parentFolderLabel(track.path);
          const durText = formatDuration(track.duration);

          const captionBadge = (() => {
            if (!inspection) {
              return track.has_captions
                ? { text: '已有歌词', tone: 'ok' as const }
                : { text: '未识别', tone: 'muted' as const };
            }
            if (!inspection.hasCaption) {
              return { text: '未识别', tone: 'muted' as const };
            }
            if (inspection.lrcLocation === 'appdata' && !inspection.sidecarLrcExists) {
              return { text: '缓存歌词（待迁移）', tone: 'warn' as const };
            }
            if (inspection.model === 'small') {
              return { text: '高精度 LRC', tone: 'ok' as const };
            }
            if (inspection.model === 'base') {
              return { text: '标准模型 LRC', tone: 'info' as const };
            }
            return { text: '本地歌词', tone: 'ok' as const };
          })();

          return (
            <article
              key={track.id}
              className={
                'caption-wb-item'
                + (isSelected ? ' is-selected' : '')
                + (taskItem ? ` is-task-${taskItem.status}` : '')
              }
            >
              <div className="caption-wb-item-top">
                <input
                  type="checkbox"
                  className="caption-wb-check"
                  checked={isSelected}
                  disabled={isRunningThis}
                  onChange={() => {}}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleSelect(track.path, event.shiftKey);
                  }}
                  aria-label={`选择 ${track.name}`}
                />

                <div
                  className="caption-wb-item-main"
                  onClick={(event) => {
                    if (!isRunningThis) onToggleSelect(track.path, event.shiftKey);
                  }}
                >
                  <div className="caption-wb-item-name" title={track.path}>
                    {track.name}
                  </div>
                  <div className="caption-wb-item-meta">
                    <span>{track.ext.replace('.', '').toUpperCase() || 'AUDIO'}</span>
                    {durText && <><span>·</span><span>{durText}</span></>}
                    {track.size > 0 && <><span>·</span><span>{formatBytes(track.size)}</span></>}
                    {folderName && <><span>·</span><span title={track.path}>{folderName}</span></>}
                  </div>
                </div>

                <div className="caption-wb-item-right">
                  <span className={`caption-wb-badge is-${captionBadge.tone}`}>
                    {captionBadge.text}
                  </span>

                  {taskItem && (
                    <span className={`caption-wb-task-badge is-${taskItem.status}`}>
                      {taskItem.status === 'running' && <Loader2 size={11} className="caption-wb-spin" />}
                      {(taskItem.status === 'generated' || taskItem.status === 'migrated') && <CheckCircle2 size={11} />}
                      {taskItem.status === 'failed' && <AlertCircle size={11} />}
                      <span>
                        {TASK_ITEM_LABELS[taskItem.status]}
                        {isRunningThis && runningPercent != null ? ` ${Math.round(runningPercent)}%` : ''}
                        {!isRunningThis && taskItem.elapsedMs ? ` · ${formatElapsed(taskItem.elapsedMs)}` : ''}
                      </span>
                    </span>
                  )}

                  {taskItem?.status === 'waiting' && (
                    <button
                      type="button"
                      className="caption-wb-icon-btn"
                      title="从等待队列移除"
                      aria-label={`从队列移除 ${track.name}`}
                      onClick={() => onRemoveQueueItem(track.path)}
                    >
                      <X size={14} />
                    </button>
                  )}

                  {(taskItem?.status === 'failed' || taskItem?.status === 'canceled') && captionTask?.status !== 'canceling' && (
                    <button
                      type="button"
                      className="caption-wb-icon-btn is-accent"
                      title="单独重试这首音频"
                      aria-label={`重试 ${track.name}`}
                      onClick={() => onRetryTrack(track.path)}
                    >
                      <RotateCcw size={13} />
                    </button>
                  )}

                  <button
                    type="button"
                    className="caption-wb-icon-btn"
                    title="播放试听并查看歌词"
                    aria-label={`播放 ${track.name}`}
                    onClick={() => onPlayAudio(track, filteredTracks)}
                  >
                    <Play size={13} />
                  </button>

                  <button
                    type="button"
                    className="caption-wb-icon-btn"
                    title="在资源管理器中显示"
                    aria-label={`打开目录 ${track.name}`}
                    onClick={() => { void window.electronAPI?.openVideoDirectory(track.path); }}
                  >
                    <FolderOpen size={13} />
                  </button>
                </div>
              </div>

              {isRunningThis && (
                <div className="caption-wb-item-progress">
                  <div className="caption-wb-progress-bar is-thin">
                    <div
                      className="caption-wb-progress-fill"
                      style={{ width: `${Math.max(4, runningPercent ?? 8)}%` }}
                    />
                  </div>
                  <span>{captionTask?.progress?.message ?? '正在准备本地识别'}</span>
                </div>
              )}

              {(taskItem?.error || taskItem?.warning || taskItem?.skipReason) && (
                <div className={'caption-wb-item-note' + (taskItem.error ? ' is-error' : taskItem.warning ? ' is-warn' : '')}>
                  {taskItem.error || taskItem.warning || taskItem.skipReason}
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
