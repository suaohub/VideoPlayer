import { useEffect, useRef } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, FileVideo, FolderOpen, ListX, Loader2, Play, RotateCcw, Square, Trash2, X } from 'lucide-react';
import type { Video, MergeProgressInfo } from '../types';
import type { MergeOutputSettings } from '../mergeOutput';
import { sourceDirectory } from '../mergeNaming';
import { durationLabel } from '../mergeGroups';
import './VideoMergeTaskPanel.css';

export interface MergeTaskGroup {
  id: number;
  videos: Video[];
  status: 'waiting' | 'running' | 'success' | 'error' | 'canceled';
  progress: number;
  outputName: string;
  outputDirectory?: string;
  outputSettings?: MergeOutputSettings;
  outputPath?: string;
  label?: string;
  error?: string;
  warning?: string;
  info?: MergeProgressInfo;
  sourcesMarked?: boolean;
}

const phases: Record<MergeProgressInfo['phase'], string> = {
  checking: '检查素材', copying: '直接拼接', encoding: '重新编码', verifying: '检查成品', publishing: '正在保存', complete: '正在入库',
};

function taskStatus(group: MergeTaskGroup): string {
  if (group.status === 'success') return '已生成';
  if (group.status === 'error') return '生成失败';
  if (group.status === 'canceled') return '已取消';
  if (group.status === 'waiting') return '排队中';
  const info = group.info;
  if (!info) return '准备素材';
  if (info.phase === 'checking' && info.totalClips) return '检查素材 ' + Math.min(info.totalClips, (info.checkedClips ?? 0) + 1) + ' / ' + info.totalClips;
  return phases[info.phase];
}

export function VideoMergeTaskPanel({ groups, progress, busy, cancelling = false, cleanupId, onClose, onPlay, onReveal, onMarkSources, onCancel, onRetry, onClear }: {
  groups: MergeTaskGroup[]; progress: number | null; busy: boolean; cleanupId: number | null;
  onClose: () => void; onPlay: (path: string) => void; onReveal: (path: string) => void;
  onMarkSources: (group: MergeTaskGroup) => void;
  cancelling?: boolean; onCancel?: () => void; onRetry?: (groupId?: number) => void;
  onClear: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  const completed = groups.filter(group => group.status === 'success').length;
  const failed = groups.filter(group => group.status === 'error').length;
  const canceled = groups.filter(group => group.status === 'canceled').length;
  const current = groups.find(group => group.status === 'running');
  const pending = busy && completed + failed + canceled < groups.length;
  const percent = Math.round(Math.max(0, Math.min(1, progress ?? 0)) * 100);
  return <section className="merge-task-panel" role="dialog" aria-label="合并任务" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <header className="merge-task-panel-head">
      <div className="merge-task-title"><span><FileVideo size={19} /></span><div><h2>合并任务</h2><p>{pending ? '可关闭面板，在主界面继续浏览。' : '成品与本次任务结果'}</p></div></div>
      <button ref={closeRef} type="button" onClick={onClose} aria-label="关闭合并任务面板"><X size={18} /></button>
    </header>
    <div className="merge-task-overall">
      <div role="status"><strong>{pending ? cancelling ? '正在停止' : current ? taskStatus(current) : '准备合并'
        : failed || canceled ? completed ? '部分完成' : failed ? '合并失败' : '已取消' : '合并完成'}</strong>
        <span>{pending ? completed + failed + canceled + ' / ' + groups.length + ' 项已处理' : completed + ' 个成品'
          + (failed ? ' · ' + failed + ' 项失败' : '') + (canceled ? ' · ' + canceled + ' 项已取消' : '')}</span></div>
      {pending && <progress max={100} value={percent || undefined} aria-label="合并整体进度" />}
    </div>
    <div className="merge-task-groups">{groups.map(group => {
      const outputPath = group.status === 'success' ? group.outputPath : undefined;
      const destination = outputPath ?? (group.status === 'running' ? group.info?.outputPath : undefined);
      const filename = destination?.replace(/^.*[\\/]/, '') ?? group.outputName;
      const directory = destination ? sourceDirectory(destination) : group.outputDirectory ?? sourceDirectory(group.videos[0]?.path ?? '');
      const status = taskStatus(group);
      const specs = group.info?.width && group.info.height ? [
        group.info.width + ' × ' + group.info.height, group.info.fps ? +group.info.fps.toFixed(2) + ' fps' : '',
        group.info.duration ? durationLabel(group.info.duration) : '',
      ].filter(Boolean).join(' · ') : '';
      return <article key={group.id} className={'merge-task-group is-' + group.status}>
        <header className="merge-task-group-head">
          <span className="merge-task-file-icon">{group.status === 'running' ? <Loader2 size={17} className="merge-task-status-spin" /> : group.status === 'success' ? <CheckCircle2 size={17} /> : group.status === 'error' ? <AlertCircle size={17} /> : <FileVideo size={17} />}</span>
          <div><h3 title={filename}>{filename}</h3><p title={directory}>{directory}</p></div>
          <span className="merge-task-group-status">{status}{group.status === 'running' && group.progress > 0 ? ' · ' + Math.round(group.progress * 100) + '%' : ''}</span>
        </header>
        {group.status === 'running' && group.progress > 0 && <progress max={1} value={group.progress} aria-label={filename + ' 合并进度'} />}
        {group.status === 'running' && group.info?.currentClip && <p className="merge-task-note" title={group.info.currentClip}>正在检查：{group.info.currentClip.replace(/^.*[\\/]/, '')}</p>}
        {group.info?.note && <p className="merge-task-note">{group.info.note}</p>}
        {group.error && <p className="merge-task-error">{group.error}</p>}
        {group.warning && <p className="merge-task-note">{group.warning}</p>}
        {specs && (group.status === 'running' || outputPath) && <p className="merge-task-note">{specs}{group.info?.encoder ? ' · ' + group.info.encoder : ''}{group.info?.decoder ? ' · ' + group.info.decoder : ''}</p>}
        {!busy && onRetry && (group.status === 'error' || group.status === 'canceled') && <div className="merge-task-result-actions">
          <button type="button" disabled={cleanupId != null} onClick={() => onRetry(group.id)}><RotateCcw size={14} />重试这组</button>
        </div>}
        {outputPath && <div className="merge-task-result-actions">
          <button type="button" className="merge-task-play" onClick={() => onPlay(outputPath)}><Play size={14} />播放成品</button>
          <button type="button" onClick={() => onReveal(outputPath)}><FolderOpen size={15} />打开位置</button>
          {group.sourcesMarked ? <span>原片已移入回收站</span> :
            <button type="button" className="merge-task-cleanup" disabled={busy || cleanupId != null} onClick={() => onMarkSources(group)}><Trash2 size={14} />{cleanupId === group.id ? '处理中…' : '原片移入回收站'}</button>}
        </div>}
        <details className="merge-task-details">
          <summary><ChevronDown size={14} />{group.videos.length} 个片段{group.info?.method ? ' · ' + (group.info.method === 'copy' ? '直接拼接' : '重新编码') : ''}{group.info?.encoderDetails?.length ? ' · 编码详情' : ''}</summary>
          {group.label && <p>{group.label}</p>}
          {group.info?.encoderDetails?.map(detail => <p key={detail}>{detail}</p>)}
          <ol>{group.videos.map(video => <li key={video.id} title={video.path}>{video.name}</li>)}</ol>
        </details>
      </article>;
    })}</div>
    <footer>
      <span>{pending ? '关闭面板后仍会继续合并。' : completed ? '验片后可把原片移入应用回收站。' : '原片已保留。'}</span>
      {pending && onCancel && <button type="button" disabled={cancelling} onClick={onCancel}><Square size={13} />{cancelling ? '正在停止…' : '停止任务'}</button>}
      {!busy && failed + canceled > 1 && onRetry && <button type="button" disabled={cleanupId != null} onClick={() => onRetry()}><RotateCcw size={14} />重试未完成项</button>}
      {completed + failed + canceled > 0 && <button type="button" disabled={busy || cleanupId != null} onClick={onClear}><ListX size={14} />清除已结束任务</button>}
    </footer>
  </section>;
}
