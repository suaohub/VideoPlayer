import { useCallback, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { Film, Play, X } from 'lucide-react';
import { durationLabel } from '../mergeGroups';
import type { Video } from '../types';

export function MergeClipCard({ video, laneId, index, codec, duration, width, height, dropTarget, onPlay, onRemove, onCardKeyDown }: {
  video: Video;
  laneId: string;
  index: number;
  codec: string;
  duration: number | null;
  width: number | null;
  height: number | null;
  dropTarget: boolean;
  onPlay: () => void;
  onRemove?: () => void;
  onCardKeyDown: React.KeyboardEventHandler<HTMLLIElement>;
}) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: video.id, data: { laneId, type: 'clip' },
  });
  const { setNodeRef: setDropRef } = useDroppable({ id: video.id, data: { laneId, type: 'clip' } });
  const setRefs = useCallback((node: HTMLLIElement | null) => {
    setNodeRef(node);
    setDropRef(node);
  }, [setNodeRef, setDropRef]);
  const thumbnail = video.thumbnail_path;
  return <li ref={setRefs} {...listeners} tabIndex={0} aria-describedby={attributes['aria-describedby']}
    aria-label={video.name} onKeyDown={onCardKeyDown} data-merge-clip={video.id}
    className={'merge-clip' + (isDragging ? ' is-dragging' : '') + (dropTarget ? ' is-drop-target' : '')}>
    <span className="merge-clip-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
    <button type="button" className="merge-clip-preview" aria-label={'预览 ' + video.name} onClick={onPlay}>
      {thumbnail && thumbnail !== failedImage && !thumbnail.startsWith('gradient:')
        ? <img src={thumbnail} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailedImage(thumbnail)} />
        : <Film size={20} strokeWidth={1.5} aria-hidden="true" />}
      <span className="merge-clip-play"><Play size={15} fill="currentColor" aria-hidden="true" /></span>
      <span className="merge-clip-duration">{durationLabel(duration)}</span>
    </button>
    <div className="merge-clip-info">
      <strong title={video.path}>{video.name}</strong>
      <div className="merge-clip-meta">
        <span className="merge-clip-codec">{codec}</span>
        <span className="merge-clip-dot" aria-hidden="true">·</span>
        <span>{width && height ? `${width}×${height}` : '待获取'}</span>
        <span className="merge-clip-dot" aria-hidden="true">·</span>
        <span>{video.ext.replace(/^\./, '').toUpperCase()}</span>
      </div>
    </div>
    {onRemove && (
      <button
        type="button"
        className="merge-clip-remove"
        aria-label={'移出 ' + video.name}
        title="从合并中移出 (Delete)"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); onRemove(); }}
      >
        <X size={14} />
      </button>
    )}
  </li>;
}
