import { useEffect, useRef } from 'react';
import { CheckCircle2, FileText, FolderOpen, LoaderCircle, X } from 'lucide-react';
import type { AudioCaptionTask, AudioCaptionTaskItem } from '../types';
import { audioCaptionTaskCounts, audioCaptionTaskLabels, audioCaptionTaskPercent, isAudioCaptionTaskActive } from '../audioCaptionTasks';
import './AudioCaptionTaskPanel.css';

export function AudioCaptionTaskStatus({ task, onOpen, onDismiss }: {
  task: AudioCaptionTask; onOpen: () => void; onDismiss: () => void;
}) {
  const active = isAudioCaptionTaskActive(task);
  const counts = audioCaptionTaskCounts(task);
  return <div className="caption-task-status">
    <button type="button" className="caption-task-trigger" onClick={onOpen} aria-label="查看字幕后台任务" title={audioCaptionTaskLabels[task.status]}>
      {active ? <LoaderCircle size={14} className="caption-task-spin" /> : <FileText size={14} />}
      <span>{active ? `字幕任务 ${counts.settled} / ${task.items.length}` : audioCaptionTaskLabels[task.status]}</span>
      {active && <progress max={100} value={audioCaptionTaskPercent(task)} aria-label="字幕任务整体进度" />}
    </button>
    {!active && <button type="button" className="caption-task-dismiss" onClick={onDismiss} aria-label="清除字幕任务结果"><X size={13} /></button>}
  </div>;
}

const itemLabels: Record<AudioCaptionTaskItem['status'], string> = {
  waiting: '等待中', running: '正在识别', generated: '已生成', migrated: '已迁移',
  skipped: '已有歌词', failed: '失败', canceled: '已取消',
};

export function AudioCaptionTaskPanel({ task, onClose, onCancel, onDismiss, onReveal }: {
  task: AudioCaptionTask; onClose: () => void; onCancel: () => void;
  onDismiss: () => void; onReveal: (path: string) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const active = isAudioCaptionTaskActive(task);
  const counts = audioCaptionTaskCounts(task);
  const current = task.items[task.currentIndex];
  return <section className="caption-task-panel" role="dialog" aria-label="字幕后台任务" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <header>
      <div><FileText size={20} /><div><h2>字幕后台任务</h2><p>{task.model === 'small' ? '高精度模型' : '标准模型'} · {task.language === 'zh' ? '中文' : task.language === 'en' ? '英语' : '自动识别'}</p></div></div>
      <button ref={closeRef} type="button" onClick={onClose} aria-label="收起字幕任务面板"><X size={18} /></button>
    </header>
    <div className="caption-task-overall">
      <div><strong>{audioCaptionTaskLabels[task.status]}</strong><span>{counts.settled} / {task.items.length} 首</span></div>
      {active && <progress max={100} value={audioCaptionTaskPercent(task)} aria-label="字幕整体进度" />}
      <p>生成或迁移 {counts.completed} · 跳过 {counts.skipped} · 失败 {counts.failed}{counts.canceled ? ` · 已取消 ${counts.canceled}` : ''}</p>
      {active && current && <div className="caption-task-current"><span title={current.path}>{current.name}</span><span>{task.progress?.message ?? '正在准备'}{task.progress?.percent != null ? ` ${Math.round(task.progress.percent)}%` : ''}</span></div>}
    </div>
    <div className="caption-task-items">{task.items.map(item => <article key={item.path} className={'caption-task-item is-' + item.status}>
      <div className="caption-task-item-heading">
        {item.status === 'running' ? <LoaderCircle size={16} className="caption-task-spin" />
          : item.status === 'generated' || item.status === 'migrated' ? <CheckCircle2 size={16} /> : <FileText size={16} />}
        <div><strong title={item.path}>{item.name}</strong><span>{itemLabels[item.status]}{item.lrcLocation === 'sidecar' ? ' · 音频同目录 LRC' : item.lrcLocation === 'appdata' ? ' · MediaNest 数据目录' : ''}</span></div>
        {item.lrcLocation === 'sidecar' && <button type="button" onClick={() => onReveal(item.path)} aria-label={'打开歌词位置 ' + item.name}><FolderOpen size={15} /></button>}
      </div>
      {item.error && <p className="caption-task-error">{item.error}</p>}
      {item.warning && <p>{item.warning}</p>}
    </article>)}</div>
    <footer>
      <span>{active ? '切换歌曲或关闭播放页后继续生成' : `已处理 ${counts.completed + counts.skipped + counts.failed} 首音频`}</span>
      {active ? <button type="button" onClick={onCancel} disabled={task.status === 'canceling'}>{task.status === 'canceling' ? '正在停止' : '停止任务'}</button>
        : <button type="button" onClick={onDismiss}>清除结果</button>}
    </footer>
  </section>;
}
