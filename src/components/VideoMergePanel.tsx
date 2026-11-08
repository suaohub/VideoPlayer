import { memo, useState } from 'react';
import { createPortal } from 'react-dom';
import { closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowLeft, ArrowRight, ArrowUp, Check, Film, FolderOpen, GripVertical, X } from 'lucide-react';
import type { Video } from '../types';
import { defaultMergeName, normalizeMergeName, sourceDirectory } from '../mergeNaming';

interface Props {
  videos: Video[];
  busy: boolean;
  onMove: (index: number, delta: number) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onRemove: (id: number) => void;
  onMerge: (outputName: string) => void;
  onCancel: () => void;
  progress: number | null;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${minutes}:${String(rest).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '待估算';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

type ClipProps = Pick<Props, 'busy' | 'onMove' | 'onRemove'> & { video: Video; index: number; count: number };

const ClipContent = memo(function ClipContent({ video, index, count, busy, onMove, onRemove }: ClipProps) {
  return <>
    <div className="video-merge-thumb-wrap">
      {video.thumbnail_path && !video.thumbnail_path.startsWith('gradient:') ? <img src={video.thumbnail_path} alt="" draggable={false} className="video-merge-thumb" /> : <div className="video-merge-thumb-placeholder"><Film size={25} /></div>}
      <span className="video-merge-card-index">{index + 1}</span><span className="video-merge-card-duration">{video.duration ? formatDuration(video.duration) : '待获取'}</span>
    </div>
    <div className="video-merge-card-name" title={video.name}><GripVertical size={13} /><span>{video.name}</span></div>
    <div className="video-merge-card-meta">{video.width && video.height ? `${video.width}×${video.height}` : '视频'} · {formatBytes(video.size)}</div>
    <div className="video-merge-card-actions" onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      <button type="button" onClick={() => onMove(index, -1)} disabled={busy || index === 0} title="上移"><ArrowLeft size={13} /></button>
      <button type="button" onClick={() => onMove(index, 1)} disabled={busy || index === count - 1} title="下移"><ArrowRight size={13} /></button>
      <button type="button" onClick={() => onRemove(video.id)} disabled={busy} title="移除"><X size={13} /></button>
    </div>
  </>;
});

function SortableClip(props: ClipProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.video.id, disabled: props.busy,
    transition: { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' },
  });
  return <div ref={setNodeRef} className={`video-merge-track-entry${isDragging ? ' is-drag-source' : ''}`}
    style={{ transform: CSS.Transform.toString(transform), transition }}>
    <article className="video-merge-card" {...attributes} {...listeners} aria-label={`拖动片段 ${props.index + 1}：${props.video.name}`}>
      <ClipContent {...props} />
    </article>
  </div>;
}

export function VideoMergePanel({ videos, busy, onMove, onReorder, onRemove, onMerge, onCancel, progress }: Props) {
  const [activeId, setActiveId] = useState<number | null>(null);
  const defaultName = defaultMergeName(videos[0]?.name ?? '视频');
  const [nameDraft, setNameDraft] = useState({ defaultName, value: defaultName });
  const outputName = nameDraft.defaultName === defaultName ? nameDraft.value : defaultName;
  let nameError = '';
  try { normalizeMergeName(outputName); } catch (error) { nameError = error instanceof Error ? error.message : String(error); }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const totalDuration = videos.reduce((sum, video) => sum + (typeof video.duration === 'number' && video.duration > 0 ? video.duration : 0), 0);
  const unknownDurationCount = videos.filter((video) => !(typeof video.duration === 'number' && video.duration > 0)).length;
  const totalSize = videos.reduce((sum, video) => sum + (Number.isFinite(video.size) ? video.size : 0), 0);

  const activeIndex = videos.findIndex((video) => video.id === activeId);

  return (
    <div className="video-merge-panel" role="dialog" aria-label="合并视频操作">
      <div className="video-merge-panel-head">
        <div className="video-merge-panel-title"><span className="video-merge-title-icon"><Film size={18} /></span><div className="video-merge-title-copy"><strong>合并视频</strong><span>拖拽片段来调整播放顺序</span></div></div>
        <div className="video-merge-panel-head-actions"><span className="video-merge-count">{videos.length} 个片段</span><button type="button" className="video-merge-close" onClick={onCancel} disabled={busy} aria-label="关闭"><X size={17} /></button></div>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter}
        onDragStart={({ active }) => setActiveId(Number(active.id))}
        onDragCancel={() => setActiveId(null)}
        onDragEnd={({ active, over }) => {
          if (!busy && over && active.id !== over.id) {
            const from = videos.findIndex((video) => video.id === active.id);
            const to = videos.findIndex((video) => video.id === over.id);
            if (from >= 0 && to >= 0) onReorder(from, to);
          }
          setActiveId(null);
        }}>
        <div className="video-merge-track-wrap"><div className="video-merge-track-label"><span><GripVertical size={14} />播放顺序</span><span>从左到右输出</span></div>
          <SortableContext items={videos.map((video) => video.id)} strategy={horizontalListSortingStrategy}>
            <div className="video-merge-track">
              {videos.map((video, index) => <SortableClip key={video.id} video={video} index={index} count={videos.length} busy={busy} onMove={onMove} onRemove={onRemove} />)}
              {videos.length === 0 && <div className="video-merge-empty"><GripVertical size={17} />请选择要合并的视频片段</div>}
            </div>
          </SortableContext>
        </div>
        {createPortal(<DragOverlay dropAnimation={{ duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' }}>
          {activeIndex >= 0 && <article className="video-merge-card video-merge-drag-overlay"><ClipContent video={videos[activeIndex]} index={activeIndex} count={videos.length} busy onMove={onMove} onRemove={onRemove} /></article>}
        </DragOverlay>, document.body)}
      </DndContext>
      <div className="video-merge-settings">
        <div className="video-merge-setting-card"><span className="video-merge-setting-label">输出格式</span><strong>MP4</strong><span className="video-merge-setting-note"><Check size={13} /> 自动处理</span></div>
        <div className="video-merge-setting-card video-merge-setting-wide"><span className="video-merge-setting-label">输出规格</span><strong title="规格兼容时直接拼接；需要转码时按最大画面素材选择分辨率，并保留最高帧率。">根据素材自动选择</strong></div>
        <div className="video-merge-setting-card video-merge-setting-wide"><span className="video-merge-setting-label">保存目录</span><strong title={sourceDirectory(videos[0]?.path ?? '')}><FolderOpen size={14} /> {sourceDirectory(videos[0]?.path ?? '') || '源视频所在目录'}</strong></div>
      </div>
      <div className="video-merge-name-setting"><label htmlFor="merge-output-name">输出文件名</label><input id="merge-output-name" value={outputName} disabled={busy || videos.length === 0} onChange={(event) => setNameDraft({ defaultName, value: event.target.value })} aria-invalid={!!nameError} aria-describedby="merge-name-help" /><span id="merge-name-help" className={nameError ? 'merge-task-error-text' : ''}>{nameError || '重名自动加序号；分组合并时按各组首个视频命名，可在任务面板修改等待中的分组。'}</span></div>
      <div className="video-merge-panel-foot"><div className="video-merge-summary"><span><small>总时长</small><strong>{totalDuration > 0 ? formatDuration(totalDuration) : '待获取'}</strong>{unknownDurationCount > 0 && totalDuration > 0 && <em>部分时长待获取</em>}</span><span><small>源文件总大小</small><strong>{formatBytes(totalSize)}</strong></span></div><div className="video-merge-actions"><button type="button" className="video-merge-secondary" onClick={onCancel} disabled={busy}>取消</button><button type="button" className="video-merge-primary" onClick={() => onMerge(normalizeMergeName(outputName))} disabled={busy || videos.length < 2 || !!nameError}>{busy ? `正在合并 ${Math.round((progress ?? 0) * 100)}%` : '开始合并'}{!busy && <ArrowUp size={15} className="video-merge-start-icon" />}</button></div></div>
      {busy && <div className="video-merge-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((progress ?? 0) * 100)}><div className="video-merge-progress-fill" style={{ width: `${Math.max(2, Math.round((progress ?? 0) * 100))}%` }} /></div>}
    </div>
  );
}
