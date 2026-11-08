import { useMemo, useRef, useEffect, useState } from 'react';
import { ArrowLeft, Combine, ChevronDown, Film, Play } from 'lucide-react';
import type { Video } from '../types';
import { groupMergeVideos, type MergeRequest } from '../mergeGroups';
import { defaultMergeName, normalizeMergeName, sourceDirectory } from '../mergeNaming';
import './VideoMergeView.css';

function SelectionBox({ checked, partial = false, disabled = false, label, onChange }: {
  checked: boolean; partial?: boolean; disabled?: boolean; label: string; onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = partial; }, [partial]);
  return <input ref={ref} type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={onChange} />;
}

function sizeLabel(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '大小待获取';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = value > 0 ? Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))) : 0;
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function MergeThumbnail({ video, onPlay }: { video: Video; onPlay: () => void }) {
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const path = video.thumbnail_path;
  return <button type="button" className="merge-view-thumbnail" aria-label={`播放 ${video.name}`} title={`播放 ${video.name}`} onClick={(event) => { event.stopPropagation(); onPlay(); }}>
    {path && !path.startsWith('gradient:') && path !== failedPath
      ? <img src={path} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailedPath(path)} />
      : <Film size={22} strokeWidth={1.5} />}
    <span className="merge-view-play-icon" aria-hidden="true"><Play size={20} fill="currentColor" /></span>
  </button>;
}

function durationLabel(value: number | null): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '时长待获取';
  const seconds = Math.round(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function VideoMergeView({ videos, onMerge, onCancel, onPlay }: {
  videos: Video[]; onPlay: (video: Video, playlist: Video[]) => void; onMerge: (requests: MergeRequest[]) => void; onCancel: () => void;
}) {
  const groups = useMemo(() => groupMergeVideos(videos), [videos]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const ready = groups.map((group) => ({ ...group, included: group.videos.filter((video) => selected.has(video.id)) }));
  const runnable = ready.filter((group) => group.included.length >= 2);
  const incomplete = ready.some((group) => group.included.length === 1);
  const eligible = groups.filter((group) => group.videos.length >= 2).flatMap((group) => group.videos);
  const selectedCount = ready.reduce((sum, group) => sum + group.included.length, 0);
  const allSelected = eligible.length > 0 && eligible.every((video) => selected.has(video.id));
  const toggle = (ids: number[], include: boolean) => setSelected((previous) => {
    const next = new Set(previous);
    for (const id of ids) { if (include) next.add(id); else next.delete(id); }
    return next;
  });
  const submit = () => {
    try {
      const requests = runnable.map((group) => ({ videos: group.included.map((video) => ({ ...video })),
        outputName: normalizeMergeName(names[group.key] ?? defaultMergeName(group.included[0].name)) }));
      if (!requests.length || incomplete) return;
      setError(''); onMerge(requests);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  return <section className="merge-view" aria-label="视频合并视图">
    <header className="merge-view-toolbar">
      <button type="button" onClick={onCancel}><ArrowLeft size={16} />返回列表</button>
      <div className="merge-view-heading"><strong>视频合并</strong><span>{groups.length} 个格式组 · 已选 {selectedCount} 个视频 · {runnable.length} 个任务</span></div>
      <button type="button" className="merge-view-start" disabled={!runnable.length || incomplete} onClick={submit}><Combine size={16} />合并所选组{runnable.length ? `（${runnable.length}）` : ''}</button>
    </header>
    <div className="merge-view-description">按文件格式、分辨率和编码规格分组，组内按时长从短到长合并。支持同盘不同目录；每组生成一个文件。</div>
    <label className="merge-view-select-all"><SelectionBox label="全选可合并组" checked={allSelected} partial={!allSelected && selectedCount > 0} disabled={!eligible.length} onChange={() => toggle(eligible.map((video) => video.id), !allSelected)} />全选可合并组<span>可展开分组，取消不参与合并的视频</span></label>
    {error && <p className="merge-view-error" role="alert">{error}</p>}
    {incomplete && <p className="merge-view-error" role="status">有分组只选了 1 个视频，请补选到至少 2 个，或取消该组。</p>}
    <div className="merge-view-groups">
      {ready.map((group, index) => {
        const count = group.included.length;
        const first = group.included[0] ?? group.videos[0];
        return <div className="merge-view-group" key={group.key}>
          <div className="merge-view-group-heading"><SelectionBox label={`选择第 ${index + 1} 组`} checked={count === group.videos.length} partial={count > 0 && count < group.videos.length} disabled={group.videos.length < 2} onChange={() => toggle(group.videos.map((video) => video.id), count !== group.videos.length)} /><strong>{group.label}</strong><span>{group.videos.length < 2 ? '只有 1 个视频，无法合并' : `已选 ${count} / ${group.videos.length}`}</span></div>
          <div className="merge-view-group-size">源文件合计 {sizeLabel(group.videos.reduce((sum, video) => sum + Math.max(0, video.size || 0), 0))} · 已选 {sizeLabel(group.included.reduce((sum, video) => sum + Math.max(0, video.size || 0), 0))}</div>
          <details onToggle={(event) => { const open = event.currentTarget.open; setExpanded((previous) => { const next = new Set(previous); if (open) next.add(group.key); else next.delete(group.key); return next; }); }}><summary><ChevronDown size={14} />查看 {group.videos.length} 个视频<span>时长升序</span></summary>
            {expanded.has(group.key) && <div className="merge-view-members">{group.videos.map((video, order) => <div className="merge-view-member" key={video.id} onClick={(event) => { if (!(event.target as HTMLElement).closest('button, input') && group.videos.length >= 2) toggle([video.id], !selected.has(video.id)); }}>
              <SelectionBox label={`合并 ${video.name}`} checked={selected.has(video.id)} disabled={group.videos.length < 2} onChange={() => toggle([video.id], !selected.has(video.id))} /><span className="merge-view-order">{order + 1}</span><MergeThumbnail video={video} onPlay={() => onPlay(video, group.videos)} /><span className="merge-view-file"><strong title={video.name}>{video.name}</strong><small title={video.path}>{sourceDirectory(video.path)}</small></span><span className="merge-view-file-stats"><span className="merge-view-size">{sizeLabel(video.size)}</span><span className="merge-view-duration">{durationLabel(video.duration)}</span></span>
            </div>)}</div>}
          </details>
          {count >= 2 && <div className="merge-view-output"><label>输出文件名<input aria-label={`第 ${index + 1} 组输出文件名`} value={names[group.key] ?? defaultMergeName(first.name)} onChange={(event) => setNames((previous) => ({ ...previous, [group.key]: event.target.value }))} /></label><span title={sourceDirectory(first.path)}>保存到：{sourceDirectory(first.path)}</span></div>}
        </div>;
      })}
      {!groups.length && <p>当前列表没有可合并的视频。</p>}
    </div>
  </section>;
}
