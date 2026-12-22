import { useEffect, useRef } from 'react';
import { CheckCircle2, ExternalLink, FileText, FolderOpen, LoaderCircle, RotateCcw, X } from 'lucide-react';
import type { AudioCaptionTask, AudioCaptionTaskItem } from '../types';
import {
  audioCaptionOverwriteLabels,
  audioCaptionSpeedLabels,
  audioCaptionTaskCounts,
  audioCaptionTaskLabels,
  audioCaptionTaskPercent,
  isAudioCaptionTaskActive,
} from '../audioCaptionTasks';
import './AudioCaptionTaskPanel.css';

export function AudioCaptionTaskStatus({ task, onOpen, onDismiss }: {
  task: AudioCaptionTask; onOpen: () => void; onDismiss: () => void;
}) {
  const active = isAudioCaptionTaskActive(task);
  const counts = audioCaptionTaskCounts(task);
  return <div className="caption-task-status">
    <button type="button" className="caption-task-trigger" onClick={onOpen} aria-label="查看字幕后台任务" title={audioCaptionTaskLabels[task.status]}>
      {active ? <LoaderCircle size={14} className="caption-task-spin" /> : <FileText size={14} />}
      <span>{active ? `音频转文字 ${counts.settled} / ${task.items.length}` : audioCaptionTaskLabels[task.status]}</span>
      {active && <progress max={100} value={audioCaptionTaskPercent(task)} aria-label="字幕任务整体进度" />}
    </button>
    {!active && <button type="button" className="caption-task-dismiss" onClick={onDismiss} aria-label="清除字幕任务结果"><X size={13} /></button>}
  </div>;
}

const itemLabels: Record<AudioCaptionTaskItem['status'], string> = {
  waiting: '等待中', running: '正在识别', generated: '已生成', migrated: '已迁移',
  skipped: '已跳过', failed: '失败', canceled: '已取消',
};

export function AudioCaptionTaskPanel({
  task,
  onClose,
  onCancel,
  onDismiss,
  onReveal,
  onRetry,
  onRemoveItem,
  onOpenWorkbench,
}: {
  task: AudioCaptionTask;
  onClose: () => void;
  onCancel: () => void;
  onDismiss: () => void;
  onReveal: (path: string) => void;
  onRetry?: (trackPaths?: string[]) => void;
  onRemoveItem?: (path: string) => void;
  onOpenWorkbench?: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const active = isAudioCaptionTaskActive(task);
  const counts = audioCaptionTaskCounts(task);
  const retryableCount = counts.failed + counts.canceled;
  const current = task.items[task.currentIndex];
  return <section className="caption-task-panel" role="dialog" aria-label="音频转文字后台任务" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <header>
      <div>
        <FileText size={20} />
        <div>
          <h2>音频转文字任务</h2>
          <p>
            {task.model === 'small' ? '高精度模型' : '标准模型'}
            {' · '}{task.language === 'zh' ? '中文' : task.language === 'en' ? '英语' : '自动'}
            {' · '}{audioCaptionSpeedLabels[task.speedMode ?? 'balanced']}
            {' · '}{audioCaptionOverwriteLabels[task.overwritePolicy ?? 'skip']}
          </p>
        </div>
      </div>
      <div className="caption-task-header-actions">
        {onOpenWorkbench && (
          <button type="button" onClick={onOpenWorkbench} title="打开音频转文字工作台">
            <ExternalLink size={13} /><span>工作台</span>
          </button>
        )}
        <button ref={closeRef} type="button" className="caption-task-close-btn" onClick={onClose} aria-label="收起字幕任务面板"><X size={18} /></button>
      </div>
    </header>
    <div className="caption-task-overall">
      <div><strong>{audioCaptionTaskLabels[task.status]}</strong><span>{counts.settled} / {task.items.length} 首</span></div>
      {active && <progress max={100} value={audioCaptionTaskPercent(task)} aria-label="字幕整体进度" />}
      <p>成功 {counts.completed} · 跳过 {counts.skipped} · 失败 {counts.failed}{counts.canceled ? ` · 已取消 ${counts.canceled}` : ''}{counts.waiting ? ` · 等待 ${counts.waiting}` : ''}</p>
      {active && current && <div className="caption-task-current"><span title={current.path}>{current.name}</span><span>{task.progress?.message ?? '正在准备'}{task.progress?.percent != null ? ` ${Math.round(task.progress.percent)}%` : ''}</span></div>}
    </div>
    <div className="caption-task-items">{task.items.map(item => <article key={item.path} className={'caption-task-item is-' + item.status}>
      <div className="caption-task-item-heading">
        {item.status === 'running' ? <LoaderCircle size={16} className="caption-task-spin" />
          : item.status === 'generated' || item.status === 'migrated' ? <CheckCircle2 size={16} /> : <FileText size={16} />}
        <div>
          <strong title={item.path}>{item.name}</strong>
          <span>
            {itemLabels[item.status]}
            {item.skipReason ? ` · ${item.skipReason}` : ''}
            {item.lrcLocation === 'sidecar' ? ' · 音频同目录 LRC' : item.lrcLocation === 'appdata' ? ' · MediaNest 数据目录' : ''}
          </span>
        </div>
        {item.status === 'waiting' && onRemoveItem && (
          <button type="button" onClick={() => onRemoveItem(item.path)} aria-label={'移除等待项 ' + item.name} title="从队列移除"><X size={14} /></button>
        )}
        {(item.status === 'failed' || item.status === 'canceled') && onRetry && task.status !== 'canceling' && (
          <button type="button" onClick={() => onRetry([item.path])} aria-label={'重试 ' + item.name} title="重新识别"><RotateCcw size={13} /></button>
        )}
        {item.lrcLocation === 'sidecar' && <button type="button" onClick={() => onReveal(item.path)} aria-label={'打开歌词位置 ' + item.name} title="打开所在文件夹"><FolderOpen size={14} /></button>}
      </div>
      {item.error && <p className="caption-task-error">{item.error}</p>}
      {item.warning && <p>{item.warning}</p>}
    </article>)}</div>
    <footer>
      <span>{active ? '切换页面或关闭播放页后继续在后台识别' : `已处理 ${counts.completed + counts.skipped + counts.failed} 首音频`}</span>
      <div className="caption-task-footer-actions">
        {retryableCount > 0 && onRetry && task.status !== 'canceling' && (
          <button type="button" className="is-accent" onClick={() => onRetry()}>
            <RotateCcw size={12} /><span>重试 ({retryableCount})</span>
          </button>
        )}
        {active
          ? <button type="button" onClick={onCancel} disabled={task.status === 'canceling'}>{task.status === 'canceling' ? '正在停止' : '停止任务'}</button>
          : <button type="button" onClick={onDismiss}>清除结果</button>}
      </div>
    </footer>
  </section>;
}
