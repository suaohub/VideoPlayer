import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export type MergeTaskState = 'idle' | 'running' | 'success' | 'partial' | 'error' | 'canceled';

export interface MergeTaskStatusProps {
  state: MergeTaskState;
  count: number;
  progress: number | null;
  onOpen?: () => void;
  onDismiss?: () => void;
}

export function MergeTaskStatus({ state, count, progress, onOpen, onDismiss }: MergeTaskStatusProps) {
  const running = state === 'running';
  const percent = Math.round(Math.max(0, Math.min(1, progress ?? 0)) * 100);
  const terminal = !running && state !== 'idle';
  return <span className={'merge-toolbar-status-wrap is-' + state}>
    <button type="button" className={'merge-toolbar-status is-' + state}
      title={running ? '查看合并任务 · 当前进度 ' + percent + '%' : '查看合并任务详情'}
      disabled={!onOpen || state === 'idle'} onClick={onOpen}>
      {state === 'success' ? <CheckCircle2 size={14} aria-hidden="true" />
        : state === 'error' || state === 'partial' || state === 'canceled' ? <AlertCircle size={14} aria-hidden="true" />
        : <span className="merge-status-light" aria-hidden="true" />}
      <span>后台合并任务 ({count})</span>
      {running && <progress max={100} value={percent} aria-label="当前合并进度" />}
      {state === 'success' && <span>已完成</span>}
      {state === 'partial' && <span>部分完成</span>}
      {state === 'error' && <span>失败</span>}
      {state === 'canceled' && <span>已取消</span>}
    </button>
    {terminal && onDismiss && <button type="button" className="merge-toolbar-status-dismiss"
      aria-label="隐藏合并状态" title="隐藏状态提示，保留任务结果" onClick={onDismiss}><X size={13} /></button>}
  </span>;
}
