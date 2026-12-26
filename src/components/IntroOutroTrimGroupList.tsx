import { Film, Loader2 } from 'lucide-react';
import { formatBytes } from '../formatBytes';
import type { TrimBatchProgress, TrimPatternGroup, VideoSkipMarker } from '../types';
import type { GroupSpaceStats, QueuedTrimGroupTask } from './introOutroTrimUtils';

interface IntroOutroTrimGroupListProps {
  groups: TrimPatternGroup[];
  groupedVideos: number;
  scannedVideos: number;
  activeGroupId: string | null;
  runningTrimTask: QueuedTrimGroupTask | null;
  trimQueue: QueuedTrimGroupTask[];
  trimProgress: TrimBatchProgress | null;
  groupSpaceStats: Record<string, GroupSpaceStats>;
  savedSkipMarkers: Record<string, VideoSkipMarker>;
  onSelectGroup: (groupId: string) => void;
}

export function IntroOutroTrimGroupList({
  groups,
  groupedVideos,
  scannedVideos,
  activeGroupId,
  runningTrimTask,
  trimQueue,
  trimProgress,
  groupSpaceStats,
  savedSkipMarkers,
  onSelectGroup,
}: IntroOutroTrimGroupListProps) {
  return (
    <aside className="trim-group-list" aria-label="片头片尾分组列表">
      <div className="trim-list-header">
        <span>识别到 {groups.length} 个样式分组</span>
        <small>共 {groupedVideos} / {scannedVideos} 个视频</small>
      </div>
      <div className="trim-list-scroll">
        {groups.map((group) => {
          const isActive = activeGroupId === group.id;
          const isRunningGroup = runningTrimTask?.groupId === group.id;
          const queuePos = trimQueue.findIndex((t) => t.groupId === group.id);
          const stats = groupSpaceStats[group.id];
          const doneCount = stats?.doneCount ?? 0;
          const actualSavedBytes = stats?.actualSavedBytes ?? 0;
          const skipMarkedCount = group.items.filter((item) => Boolean(savedSkipMarkers[item.path.toLowerCase()])).length;
          return (
            <button
              key={group.id}
              type="button"
              className={`trim-group-card${isActive ? ' is-active' : ''}${isRunningGroup ? ' is-running' : ''}`}
              onClick={() => onSelectGroup(group.id)}
            >
              <div className="trim-group-card-top">
                <strong>{group.label}</strong>
                <span className={`trim-kind-badge is-${group.kind}`}>
                  {group.kind === 'both' ? '头+尾' : group.kind === 'intro' ? '片头' : '片尾'}
                </span>
              </div>
              <div className="trim-group-card-meta">
                <span><Film size={12} /> {group.items.length} 个视频</span>
                <span>相似度 {group.confidence}%</span>
              </div>
              <div className="trim-group-card-hints">
                {isRunningGroup && (
                  <span className="is-running">
                    <Loader2 size={11} className="spin" />
                    裁剪中 {trimProgress ? `${trimProgress.current}/${trimProgress.total}` : '…'}
                  </span>
                )}
                {!isRunningGroup && queuePos >= 0 && (
                  <span className="is-queued">排队 #{queuePos + 1}</span>
                )}
                {group.suggestedIntroSec > 0 && <span>预估片头 ~{group.suggestedIntroSec}s</span>}
                {group.suggestedOutroSec > 0 && <span>预估片尾 ~{group.suggestedOutroSec}s</span>}
                {skipMarkedCount > 0 && (
                  <span className="is-estimate" title="已保存播放跳过标记（不修改原视频文件）">
                    已设跳过 {skipMarkedCount}/{group.items.length}
                  </span>
                )}
                {doneCount > 0 && (
                  <span
                    className="is-done"
                    title={stats && stats.actualOriginalBytes > 0
                      ? `原体积 ${formatBytes(stats.actualOriginalBytes)} → 裁后 ${formatBytes(stats.actualOutputBytes)}`
                      : undefined}
                  >
                    已裁 {doneCount}{actualSavedBytes > 0 ? ` · 已省 ${formatBytes(actualSavedBytes)}` : ''}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
