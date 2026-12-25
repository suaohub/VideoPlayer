import { memo, useCallback } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from 'react';
import { Heart } from 'lucide-react';
import type { CardLayout } from '../masonry';
import { isAudioFile, isVideoFile } from '../media';
import type { OrganizeCategory, Video } from '../types';
import { formatMediaSpecs, formatSize, Thumb } from './VideoGridThumb';

export interface VideoListRowProps {
  layout: CardLayout;
  animationDelay: number;
  focused: boolean;
  organizeCategories: OrganizeCategory[];
  selectionMode: boolean;
  selectionDisabled: boolean;
  selected: boolean;
  stampMode: boolean;
  stampCategoryId: number | null;
  onPlay: (video: Video) => void;
  onToggleFavorite: (videoId: number) => void;
  onToggleSelect: (videoId: number, event?: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;
  onStamp: (video: Video) => void;
  onFocus: (videoId: number) => void;
  canActivateKeyboard: () => boolean;
  cardRef: (videoId: number, el: HTMLDivElement | null) => void;
}

export const VideoListRow = memo(function VideoListRow({
  layout,
  animationDelay,
  focused,
  organizeCategories,
  selectionMode,
  selectionDisabled,
  selected,
  stampMode,
  stampCategoryId,
  onPlay,
  onToggleFavorite,
  onToggleSelect,
  onStamp,
  onFocus,
  canActivateKeyboard,
  cardRef,
}: VideoListRowProps) {
  const video = layout.video;
  const setRowRef = useCallback((el: HTMLDivElement | null) => cardRef(video.id, el), [cardRef, video.id]);
  const category = isVideoFile(video.ext) ? organizeCategories.find((item) => item.id === video.organize_category_id) : undefined;
  const modified = video.mtime ? new Date(video.mtime).toLocaleDateString() : '—';
  const mediaSpecs = formatMediaSpecs(video);
  const stampMatched = stampMode && stampCategoryId != null && video.organize_category_id === stampCategoryId;

  return (
    <div
      ref={setRowRef}
      className={`video-list-row${focused ? ' is-focused' : ''}${selectionMode ? ' is-selection-mode' : ''}${selected ? ' is-selected' : ''}${stampMode ? ' is-stamp-mode' : ''}${stampMatched ? ' is-stamp-matched' : ''}`}
      style={{ position: 'absolute', left: 0, right: 0, top: layout.y, height: layout.height, animationDelay: `${animationDelay}ms` }}
      data-video-id={video.id}
      role="button"
      tabIndex={0}
      onFocus={(event) => {
        if (event.target === event.currentTarget) onFocus(video.id);
      }}
      onClick={(event) => (selectionMode ? onToggleSelect(video.id, event) : stampMode ? (event.altKey ? onPlay(video) : onStamp(video)) : onPlay(video))}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat || !canActivateKeyboard()) return;
          if (selectionMode) onToggleSelect(video.id, event);
          else if (stampMode) onStamp(video);
          else onPlay(video);
        }
      }}
    >
      {selectionMode && <span className={selectionDisabled ? undefined : `video-list-check${selected ? ' is-selected' : ''}`}>{selected ? '✓' : ''}</span>}
      <div className="video-list-thumb"><Thumb video={video} height={64} /></div>
      <div className="video-list-main">
        <strong className="video-list-name" title={video.name}>{video.name}</strong>
        <span className="video-list-path" title={video.path}>{video.path}</span>
        {mediaSpecs.length > 0 && <span className="video-list-specs" title={mediaSpecs.join(' · ')}>{mediaSpecs.join(' · ')}</span>}
      </div>
      <span className="video-list-type">{video.ext.replace('.', '').toUpperCase()}</span>
      <span className="video-list-size">{formatSize(video.size)}</span>
      <span className="video-list-date">{modified}</span>
      {video.has_captions && isAudioFile(video.path) && (
        <span className="video-list-caption-badge" title="已有本地歌词 / 字幕">字幕</span>
      )}
      {category && <span className="video-list-category">{category.name}</span>}
      <button
        type="button"
        className={`video-list-favorite${video.favorited ? ' is-active' : ''}`}
        onClick={(event) => { event.stopPropagation(); onToggleFavorite(video.id); }}
        aria-label={video.favorited ? '取消收藏' : '收藏'}
        title={video.favorited ? '取消收藏' : '收藏'}
      >
        <Heart size={16} fill={video.favorited ? 'currentColor' : 'none'} />
      </button>
    </div>
  );
});
