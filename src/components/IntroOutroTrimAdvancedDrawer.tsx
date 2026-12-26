import { ChevronDown, Scissors, Trash2, X } from 'lucide-react';
import { formatBytes } from '../formatBytes';
import type { TrimCutMode } from '../types';
import type { GroupSpaceStats } from './introOutroTrimUtils';

interface IntroOutroTrimAdvancedDrawerProps {
  open: boolean;
  anyTrimBusy: boolean;
  activeGroupLocked: boolean;
  activeGroupRunning: boolean;
  activeGroupQueueIndex: number;
  activeGroupId: string;
  activeStats: GroupSpaceStats | undefined;
  cutMode: TrimCutMode;
  trashOriginal: boolean;
  canTrimActiveGroup: boolean;
  selectedCount: number;
  onToggleOpen: () => void;
  onChangeCutMode: (mode: TrimCutMode) => void;
  onChangeTrashOriginal: (checked: boolean) => void;
  onCancelCurrentTrim: () => void;
  onRemoveQueuedGroup: (groupId: string) => void;
  onExecuteGroupTrim: () => void;
}

export function IntroOutroTrimAdvancedDrawer({
  open,
  anyTrimBusy,
  activeGroupLocked,
  activeGroupRunning,
  activeGroupQueueIndex,
  activeGroupId,
  activeStats,
  cutMode,
  trashOriginal,
  canTrimActiveGroup,
  selectedCount,
  onToggleOpen,
  onChangeCutMode,
  onChangeTrashOriginal,
  onCancelCurrentTrim,
  onRemoveQueuedGroup,
  onExecuteGroupTrim,
}: IntroOutroTrimAdvancedDrawerProps) {
  const expanded = open || anyTrimBusy;

  return (
    <div className={`trim-advanced-drawer${expanded ? ' is-open' : ''}`}>
      <button
        type="button"
        className="trim-advanced-toggle"
        aria-expanded={expanded}
        onClick={onToggleOpen}
      >
        <Scissors size={13} />
        <span>物理裁剪视频（高级 · 会生成新文件，不再匹配原云盘秒传）</span>
        {anyTrimBusy && <span className="trim-advanced-busy-dot">进行中</span>}
        <ChevronDown size={14} className={`trim-advanced-chevron${expanded ? ' is-open' : ''}`} />
      </button>

      {expanded && (
        <div className="trim-advanced-body">
          <div className="trim-batch-options">
            <div className="trim-seg" role="group" aria-label="裁剪模式">
              <button
                type="button"
                className={cutMode === 'copy' ? 'is-active' : undefined}
                disabled={activeGroupLocked}
                onClick={() => onChangeCutMode('copy')}
                title="纯流拷贝 -c copy，1～3 秒完成，100% 原画质零损"
              >
                极速纯无损 (-c copy)
              </button>
              <button
                type="button"
                className={cutMode === 'smart' ? 'is-active' : undefined}
                disabled={activeGroupLocked}
                onClick={() => onChangeCutMode('smart')}
                title="仅切点附近 1～3 秒局部重编码，其余整段正片无损拼接，帧级精准"
              >
                精准无损 (Smart Cut)
              </button>
            </div>

            <label className="trim-check-opt" title="裁剪校验通过后，将原文件移入系统回收站并用成品原地替换">
              <input
                type="checkbox"
                checked={trashOriginal}
                disabled={activeGroupLocked}
                onChange={(e) => onChangeTrashOriginal(e.target.checked)}
              />
              <span><Trash2 size={12} />原片移入回收站并原地替换</span>
            </label>
          </div>

          <div className="trim-batch-actions">
            {activeStats && (
              <>
                {activeStats.estimatedSavedBytes > 0 && (
                  <span
                    className="trim-savings-pill is-estimate"
                    title={`按 ${activeStats.estimatedSelectedCount} 个已选视频的裁剪时长比例估算（原总计 ${formatBytes(activeStats.estimatedOriginalBytes)}）${trashOriginal ? '' : '；当前保留原片，清理原片后可释放'}`}
                  >
                    预计节省 ~{formatBytes(activeStats.estimatedSavedBytes)}
                  </span>
                )}
                {activeStats.doneCount > 0 && activeStats.actualSavedBytes > 0 && (
                  <span
                    className="trim-savings-pill is-saved"
                    title={activeStats.actualOriginalBytes > 0
                      ? `本组已裁 ${activeStats.doneCount} 个视频：${formatBytes(activeStats.actualOriginalBytes)} → ${formatBytes(activeStats.actualOutputBytes)}${activeStats.keptCount === 0 ? '' : activeStats.trashedCount === 0 ? '（保留原片，清理原片后可释放）' : '（部分原片已保留，清理后可释放）'}`
                      : `本组已裁 ${activeStats.doneCount} 个视频`}
                  >
                    {activeStats.keptCount === 0
                      ? `已节省 ${formatBytes(activeStats.actualSavedBytes)}`
                      : activeStats.trashedCount === 0
                        ? `裁后缩减 ${formatBytes(activeStats.actualSavedBytes)}（保留原片）`
                        : `裁后缩减 ${formatBytes(activeStats.actualSavedBytes)}（部分保留原片）`}
                  </span>
                )}
              </>
            )}
            {activeGroupRunning ? (
              <button
                type="button"
                className="trim-btn is-danger"
                onClick={onCancelCurrentTrim}
              >
                <X size={15} />
                <span>停止当前组</span>
              </button>
            ) : activeGroupQueueIndex >= 0 ? (
              <button
                type="button"
                className="trim-btn is-danger"
                onClick={() => onRemoveQueuedGroup(activeGroupId)}
              >
                <X size={15} />
                <span>取消排队 (#{activeGroupQueueIndex + 1})</span>
              </button>
            ) : (
              <button
                type="button"
                className="trim-btn"
                disabled={!canTrimActiveGroup}
                onClick={onExecuteGroupTrim}
              >
                <Scissors size={15} />
                <span>{anyTrimBusy ? `加入裁剪队列 (${selectedCount} 个)` : `物理裁剪已选 (${selectedCount} 个)`}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
