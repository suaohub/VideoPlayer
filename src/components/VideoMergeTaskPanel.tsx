import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Film, Loader2, X } from 'lucide-react';
import type { Video, MergeProgressInfo } from '../types';
import './VideoMergeTaskPanel.css';
import { normalizeMergeName, sourceDirectory } from '../mergeNaming';

export type MergeGroupStatus = 'waiting' | 'running' | 'success' | 'error' | 'canceled' | 'skipped';
export interface MergeTaskGroup {
  id: number;
  videos: Video[];
  status: MergeGroupStatus;
  progress: number;
  outputPath?: string;
  error?: string;
  info?: MergeProgressInfo;
  outputName?: string;
}

const labels: Record<MergeGroupStatus, string> = {
  waiting: '等待处理', running: '正在合并', success: '已完成',
  error: '合并失败', canceled: '已取消', skipped: '已跳过',
};
const phases: Record<MergeProgressInfo['phase'], string> = {
  checking: '检查素材', copying: '直接拼接', encoding: '重新编码', verifying: '校验输出', complete: '已完成',
};

export function VideoMergeTaskPanel({ groups, progress, busy, onClose, onRename }: {
  groups: MergeTaskGroup[]; progress: number | null; busy: boolean; onClose: () => void;
  onRename?: (id: number, name: string) => boolean;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); previousFocus?.focus(); };
  }, [onClose]);
  const completed = groups.filter((group) => group.status === 'success').length;
  const pending = groups.some((group) => group.status === 'running' || group.status === 'waiting');
  const percent = Math.round(Math.max(0, Math.min(1, progress ?? 0)) * 100);
  return <section className="merge-task-panel" role="dialog" aria-label="合并任务">
    <header className="merge-task-panel-head">
      <div><h2>合并任务</h2><p>{groups.length} 个分组 · 已完成 {completed} 组</p></div>
      <button ref={closeRef} type="button" onClick={onClose} aria-label="关闭合并任务面板"><X size={18} /></button>
    </header>
    <div className="merge-task-overall">
      <div><strong>{busy ? (pending ? '正在处理' : '合并处理已结束') : '任务已结束'}</strong><span>整体进度 {percent}%</span></div>
      <progress max={100} value={percent} aria-label="合并整体进度" />
    </div>
    <div className="merge-task-groups">{groups.map((group, index) => <details key={group.id} className={`merge-task-group is-${group.status}`} open>
      <summary>
        <ChevronDown size={15} className="merge-task-chevron" />
        <strong>第 {index + 1} 组</strong><span>{group.videos.length} 个视频</span>
        <span className="merge-task-group-status">{group.status === 'running' && <Loader2 size={13} className="merge-task-status-spin" />}{group.status === 'success' && <CheckCircle2 size={13} />}{group.status === 'running' && group.info ? phases[group.info.phase] : labels[group.status]}{group.status === 'running' ? ` ${Math.round(group.progress * 100)}%` : ''}</span>
      </summary>
      {group.status === 'running' && <progress max={1} value={group.progress} aria-label={`第 ${index + 1} 组合并进度`} />}
      {group.info?.method && <p className="merge-task-output">{group.info.method === 'copy' ? '直接拼接 · 保留原始画质' : '重新编码'}{group.info.width && group.info.height ? ` · ${group.info.width}×${group.info.height}` : ''}{group.info.fps ? ` · ${Number(group.info.fps.toFixed(2))} 帧` : ''}</p>}
      {group.info?.note && <p className="merge-task-output">{group.info.note}</p>}
      {group.info?.encoder && <p className="merge-task-output">{group.info.encoder}</p>}
      {group.outputName && <TaskOutputName key={`${group.id}-${group.outputName}`} group={group} onRename={onRename} />}
      <ol>{group.videos.map((video) => <li key={video.id}>
        {video.thumbnail_path && !video.thumbnail_path.startsWith('gradient:') ? <img src={video.thumbnail_path} alt="" /> : <span className="merge-task-video-placeholder"><Film size={17} /></span>}
        <div><strong title={video.name}>{video.name}</strong><span title={video.path}>{video.path}</span></div>
        <small>{video.width && video.height ? `${video.width}×${video.height}` : '规格待获取'}</small>
      </li>)}</ol>
      {group.outputPath && <p className="merge-task-output" title={group.outputPath}>输出：{group.outputPath}</p>}
      {group.error && <p className="merge-task-error">{group.error}</p>}
      {group.status === 'skipped' && <p className="merge-task-output">本组只有一个视频，已跳过合并。</p>}
    </details>)}</div>
    <footer>{busy ? '关闭面板后，合并会继续进行。' : '任务详情将保留到下一次合并开始。'}</footer>
  </section>;
}

function TaskOutputName({ group, onRename }: { group: MergeTaskGroup; onRename?: (id: number, name: string) => boolean }) {
  const [draft, setDraft] = useState(group.outputName ?? '');
  const [error, setError] = useState('');
  const editable = group.status === 'waiting' && !!onRename;
  return <div className="merge-task-name-setting"><label htmlFor={`merge-name-${group.id}`}>输出文件名</label>
    {editable ? <form onSubmit={(event) => {
      event.preventDefault();
      try { const name = normalizeMergeName(draft); if (onRename?.(group.id, name)) { setDraft(name); setError(''); } else setError('本组已开始处理，无法修改'); }
      catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    }}><input id={`merge-name-${group.id}`} value={draft} onChange={(event) => setDraft(event.target.value)} aria-label={`第 ${group.id + 1} 组输出文件名`} /><button type="submit">保存名称</button></form> : <strong>{(group.outputPath ?? group.info?.outputPath)?.replace(/^.*[\\/]/, '') ?? group.outputName}</strong>}
    <small title={sourceDirectory(group.videos[0]?.path ?? '')}>{sourceDirectory(group.videos[0]?.path ?? '')}</small>
    {editable && <small>仅等待中的分组可修改；保存后生效，重名自动加序号。</small>}
    {error && <small role="alert" className="merge-task-error-text">{error}</small>}
  </div>;
}
