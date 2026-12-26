import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  PauseCircle,
  Power,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { AutoShutdownState, BackgroundTaskKind, BackgroundTaskSummary } from '../types';
import './TaskCenter.css';

interface TaskCenterProps {
  tasks: BackgroundTaskSummary[];
  autoShutdown: AutoShutdownState;
  onNavigateTask: (kind: BackgroundTaskKind) => void;
  onCancelTask: (taskId: string) => void;
  onDismissTask: (taskId: string) => void;
  onDismissCompleted: () => void;
  onToggleAutoShutdown: (enabled: boolean) => void;
  onCancelAutoShutdown: () => void;
  onExecuteShutdownNow: () => void;
}

function isActiveStatus(status: BackgroundTaskSummary['status']): boolean {
  return status === 'running' || status === 'paused' || status === 'canceling';
}

function statusText(status: BackgroundTaskSummary['status']): string {
  switch (status) {
    case 'running': return '进行中';
    case 'paused': return '已暂停';
    case 'canceling': return '正在取消';
    case 'completed': return '已完成';
    case 'failed': return '失败';
    case 'canceled': return '已取消';
  }
}

export function TaskCenter({
  tasks,
  autoShutdown,
  onNavigateTask,
  onCancelTask,
  onDismissTask,
  onDismissCompleted,
  onToggleAutoShutdown,
  onCancelAutoShutdown,
  onExecuteShutdownNow,
}: TaskCenterProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (autoShutdown.countdownSec == null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancelAutoShutdown();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [autoShutdown.countdownSec, onCancelAutoShutdown]);

  const activeTasks = tasks.filter((task) => isActiveStatus(task.status));
  const finishedTasks = tasks.filter((task) => !isActiveStatus(task.status));
  const showTrigger = tasks.length > 0 || autoShutdown.armed || autoShutdown.countdownSec != null;

  if (!showTrigger) return null;

  const primaryActive = activeTasks[0];
  const hasFailed = finishedTasks.some((task) => task.status === 'failed');
  const activePercent = primaryActive?.progress != null ? Math.round(primaryActive.progress * 100) : null;
  const countdownActive = autoShutdown.countdownSec != null;

  return (
    <>
      <div className="task-center" ref={rootRef} style={{ WebkitAppRegion: 'no-drag' }}>
        <button
          type="button"
          className={`task-center-pill${countdownActive ? ' is-shutdown' : activeTasks.length > 0 ? ' is-running' : hasFailed ? ' is-warning' : ' is-done'}`}
          aria-expanded={open}
          aria-label="后台任务中心"
          title={autoShutdown.armed ? '查看全部后台任务进度（已开启完成后自动关机）' : '查看全部后台任务进度'}
          onClick={() => setOpen((prev) => !prev)}
        >
          {countdownActive ? (
            <Power size={13} />
          ) : activeTasks.length > 0 ? (
            <Loader2 size={13} className="spin" />
          ) : hasFailed ? (
            <XCircle size={13} />
          ) : (
            <CheckCircle2 size={13} />
          )}
          <span className="task-center-pill-label">
            {countdownActive
              ? `将在 ${autoShutdown.countdownSec}s 后关机`
              : activeTasks.length > 1
                ? `${activeTasks.length} 个后台任务`
                : activeTasks.length === 1
                  ? `${primaryActive.title}${activePercent != null ? ` ${activePercent}%` : ''}`
                  : finishedTasks.length > 0
                    ? `任务完成 (${finishedTasks.length})`
                    : '自动关机待命'}
          </span>
          {autoShutdown.armed && !countdownActive && (
            <Power size={11} className="task-center-pill-power" aria-hidden="true" />
          )}
        </button>

        {open && (
          <div className="task-center-popover" role="dialog" aria-label="后台任务中心">
            <div className="task-center-header">
              <div className="task-center-title">
                <Activity size={14} />
                <strong>后台任务中心</strong>
                <span>{activeTasks.length > 0 ? `${activeTasks.length} 项运行中` : `${tasks.length} 项记录`}</span>
              </div>
              <div className="task-center-header-actions">
                {finishedTasks.length > 0 && (
                  <button
                    type="button"
                    className="task-center-clear"
                    onClick={onDismissCompleted}
                    title="清除已完成记录"
                  >
                    <Trash2 size={12} />
                    <span>清空已完成</span>
                  </button>
                )}
                <button type="button" className="task-center-close" onClick={() => setOpen(false)} aria-label="关闭任务中心">
                  <X size={13} />
                </button>
              </div>
            </div>

            <div className="task-center-list">
              {tasks.length === 0 ? (
                <div className="task-center-empty">当前没有进行中的后台任务</div>
              ) : (
                tasks.map((task) => {
                  const active = isActiveStatus(task.status);
                  const pct = task.progress != null ? Math.max(0, Math.min(100, Math.round(task.progress * 100))) : null;
                  return (
                    <article key={task.id} className={`task-center-item is-${task.status}`}>
                      <div className="task-center-item-top">
                        <div className="task-center-item-meta">
                          <span className="task-center-item-icon" aria-hidden="true">
                            {task.status === 'running' || task.status === 'canceling' ? (
                              <Loader2 size={14} className="spin" />
                            ) : task.status === 'paused' ? (
                              <PauseCircle size={14} />
                            ) : task.status === 'completed' ? (
                              <CheckCircle2 size={14} />
                            ) : (
                              <XCircle size={14} />
                            )}
                          </span>
                          <div className="task-center-item-copy">
                            <strong>{task.title}</strong>
                            <small title={task.detail}>{task.detail || statusText(task.status)}</small>
                          </div>
                        </div>
                        <div className="task-center-item-actions">
                          {task.canNavigate && (
                            <button
                              type="button"
                              className="task-center-action"
                              onClick={() => {
                                setOpen(false);
                                onNavigateTask(task.kind);
                              }}
                              title="前往对应页面查看详情"
                            >
                              <span>查看</span>
                              <ArrowUpRight size={12} />
                            </button>
                          )}
                          {active && task.canCancel && task.status !== 'canceling' && (
                            <button
                              type="button"
                              className="task-center-action is-danger"
                              onClick={() => onCancelTask(task.id)}
                              title="取消该任务"
                            >
                              <Square size={10} />
                              <span>取消</span>
                            </button>
                          )}
                          {!active && (
                            <button
                              type="button"
                              className="task-center-dismiss"
                              onClick={() => onDismissTask(task.id)}
                              aria-label={`移除 ${task.title} 记录`}
                              title="移除记录"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>
                      </div>

                      {active && (
                        <div className="task-center-progress-row">
                          <div className="task-center-bar">
                            <span
                              className={`task-center-bar-fill${pct == null ? ' is-indeterminate' : ''}`}
                              style={pct != null ? { width: `${Math.max(3, pct)}%` } : undefined}
                            />
                          </div>
                          <span className="task-center-pct">{pct != null ? `${pct}%` : statusText(task.status)}</span>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>

            <div className={`task-center-shutdown-row${autoShutdown.armed ? ' is-armed' : ''}`}>
              <div className="task-center-shutdown-copy">
                <Power size={14} />
                <div>
                  <strong>任务完成后自动关机</strong>
                  <small>
                    {countdownActive
                      ? `全部任务已完成，将在 ${autoShutdown.countdownSec} 秒后关机`
                      : autoShutdown.armed
                        ? (activeTasks.length > 0
                          ? `当前 ${activeTasks.length} 项任务结束后倒计时 60 秒关机`
                          : '已开启，将在下一批任务全部完成后自动关机')
                        : '全部后台任务完成后倒计时 60 秒关闭电脑'}
                  </small>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoShutdown.armed}
                aria-label="任务完成后自动关机"
                className={`task-center-switch${autoShutdown.armed ? ' is-on' : ''}`}
                onClick={() => onToggleAutoShutdown(!autoShutdown.armed)}
              >
                <span />
              </button>
            </div>
          </div>
        )}
      </div>

      {countdownActive && createPortal(
        <div className="task-shutdown-overlay" role="alertdialog" aria-modal="true" aria-label="自动关机倒计时">
          <div className="task-shutdown-dialog">
            <div className="task-shutdown-icon">
              <Power size={24} />
            </div>
            <h3>全部后台任务已完成</h3>
            <p>
              系统将在 <strong>{autoShutdown.countdownSec}</strong> 秒后自动关闭电脑。如仍有未保存的工作，请立即取消。
            </p>
            <div className="task-shutdown-progress">
              <span style={{ width: `${Math.max(0, Math.min(100, ((autoShutdown.countdownSec ?? 0) / 60) * 100))}%` }} />
            </div>
            <div className="task-shutdown-actions">
              <button type="button" className="task-shutdown-now" onClick={onExecuteShutdownNow}>
                立即关机
              </button>
              <button type="button" className="task-shutdown-cancel" autoFocus onClick={onCancelAutoShutdown}>
                取消关机 (Esc)
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
