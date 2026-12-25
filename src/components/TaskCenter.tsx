import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  PauseCircle,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { BackgroundTaskKind, BackgroundTaskSummary } from '../types';
import './TaskCenter.css';

interface TaskCenterProps {
  tasks: BackgroundTaskSummary[];
  onNavigateTask: (kind: BackgroundTaskKind) => void;
  onCancelTask: (taskId: string) => void;
  onDismissTask: (taskId: string) => void;
  onDismissCompleted: () => void;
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
  onNavigateTask,
  onCancelTask,
  onDismissTask,
  onDismissCompleted,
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

  if (tasks.length === 0) return null;

  const activeTasks = tasks.filter((task) => isActiveStatus(task.status));
  const finishedTasks = tasks.filter((task) => !isActiveStatus(task.status));
  const primaryActive = activeTasks[0];
  const hasFailed = finishedTasks.some((task) => task.status === 'failed');
  const activePercent = primaryActive?.progress != null ? Math.round(primaryActive.progress * 100) : null;

  return (
    <div className="task-center" ref={rootRef} style={{ WebkitAppRegion: 'no-drag' }}>
      <button
        type="button"
        className={`task-center-pill${activeTasks.length > 0 ? ' is-running' : hasFailed ? ' is-warning' : ' is-done'}`}
        aria-expanded={open}
        aria-label="后台任务中心"
        title="查看全部后台任务进度"
        onClick={() => setOpen((prev) => !prev)}
      >
        {activeTasks.length > 0 ? (
          <Loader2 size={13} className="spin" />
        ) : hasFailed ? (
          <XCircle size={13} />
        ) : (
          <CheckCircle2 size={13} />
        )}
        <span className="task-center-pill-label">
          {activeTasks.length > 1
            ? `${activeTasks.length} 个后台任务`
            : activeTasks.length === 1
              ? `${primaryActive.title}${activePercent != null ? ` ${activePercent}%` : ''}`
              : `任务完成 (${finishedTasks.length})`}
        </span>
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
            {tasks.map((task) => {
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
            })}
          </div>
        </div>
      )}
    </div>
  );
}
