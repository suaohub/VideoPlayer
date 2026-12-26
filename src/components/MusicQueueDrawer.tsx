import { X } from 'lucide-react';
import type { Video } from '../types';
import { formatTime, parseTitle } from './musicPlayerUtils';

interface MusicQueueDrawerProps {
  open: boolean;
  tracks: Video[];
  currentPath: string;
  isPlaying: boolean;
  onSelectTrack: (track: Video) => void;
  onClose: () => void;
}

export function MusicQueueDrawer({
  open,
  tracks,
  currentPath,
  isPlaying,
  onSelectTrack,
  onClose,
}: MusicQueueDrawerProps) {
  return (
    <aside className={'music-queue' + (open ? ' is-open' : ' is-closing')} aria-label="播放队列">
      <div className="music-queue-heading">
        <div>
          <strong>播放队列</strong>
          <span>当前目录 · 共 {tracks.length} 首</span>
        </div>
        <button className="music-icon-btn" title="收起播放队列" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="music-queue-list">
        {tracks.map((track, index) => {
          const trackDetails = parseTitle(track.name);
          const isCurrent = track.path === currentPath;
          return (
            <button
              key={track.path}
              className={'music-queue-track' + (isCurrent ? ' is-current' : '')}
              onClick={() => onSelectTrack(track)}
              aria-current={isCurrent ? 'true' : undefined}
            >
              <span className="music-queue-index">
                {isCurrent ? (
                  <span className={'music-eq-bars' + (isPlaying ? ' is-animated' : '')} aria-hidden="true">
                    <i /><i /><i />
                  </span>
                ) : String(index + 1).padStart(2, '0')}
              </span>
              <span className="music-queue-track-copy">
                <strong>{trackDetails.title}</strong>
                <small>{trackDetails.artist}</small>
              </span>
              <span className="music-queue-duration">{formatTime(track.duration ?? 0)}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
