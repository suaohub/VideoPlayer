import type { CSSProperties } from 'react';
import { BookOpen, Music2 } from 'lucide-react';
import { formatBytes } from '../formatBytes';
import { isAudioFile, isComicExt, isTextFile } from '../media';
import type { Video } from '../types';

export function formatSize(bytes: number): string {
  return formatBytes(bytes);
}

export function formatMediaSpecs(video: Video): string[] {
  const codecNames: Record<string, string> = {
    hevc: 'HEVC', h265: 'HEVC', h264: 'H.264', avc: 'AVC', av1: 'AV1', vp9: 'VP9', prores: 'ProRes',
  };
  const audioNames: Record<string, string> = {
    aac: 'AAC', ac3: 'AC-3', eac3: 'E-AC-3', truehd: 'TrueHD', dts: 'DTS', dca: 'DTS', flac: 'FLAC',
    alac: 'ALAC', mp3: 'MP3', opus: 'Opus', pcm_s16le: 'PCM', pcm_s24le: 'PCM',
  };
  const channels = video.audio_channels
    ? (video.audio_channel_layout && /5\.1|7\.1|stereo|mono/i.test(video.audio_channel_layout)
      ? video.audio_channel_layout.replace(/stereo/i, '2.0').replace(/mono/i, '1.0')
      : ({ 1: '1.0', 2: '2.0', 6: '5.1', 8: '7.1' } as Record<number, string>)[video.audio_channels] ?? `${video.audio_channels}ch`)
    : '';
  return [
    video.width && video.height ? `${video.width}×${video.height}` : '',
    video.video_codec ? `${codecNames[video.video_codec.toLowerCase()] ?? video.video_codec.toUpperCase()}${video.video_bit_depth ? ` ${video.video_bit_depth}bit` : ''}` : '',
    video.audio_codec ? `${audioNames[video.audio_codec.toLowerCase()] ?? video.audio_codec.toUpperCase()}${channels ? ` ${channels}` : ''}` : '',
  ].filter(Boolean);
}

export function formatDuration(sec: number | null): string {
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const BOOK_COVER_TONES = ['linen', 'sage', 'slate', 'rose', 'indigo', 'sand'] as const;

export function bookCoverTone(name: string): (typeof BOOK_COVER_TONES)[number] {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  return BOOK_COVER_TONES[Math.abs(hash) % BOOK_COVER_TONES.length];
}

export function Thumb({ video, height }: { video: Video; height: number }) {
  const tp = video.thumbnail_path;
  const audioOnly = isAudioFile(video.path);
  const textOnly = isTextFile(video.path);
  const comicItem = isComicExt(video.ext);
  const compactThumb = height <= 80;
  const base: CSSProperties = {
    width: '100%', height, flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  };

  if (comicItem) {
    return (
      <div style={{ ...base, background: '#000', position: 'relative' }}>
        {tp
          ? <img src={tp} alt={video.name} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          : <BookOpen size={compactThumb ? 22 : 42} strokeWidth={1.35} color="#fff" />}
        {!compactThumb && (
          <span className="media-cover-comic-badge">漫画</span>
        )}
      </div>
    );
  }

  if (textOnly) {
    const cleanTitle = video.name.replace(/\.[^.]+$/, '');
    const extTag = video.ext.replace('.', '').toUpperCase() || 'TXT';
    const tone = bookCoverTone(cleanTitle);
    if (tp && !tp.startsWith('gradient:')) {
      return (
        <div style={{ ...base, background: '#16161a', position: 'relative' }}>
          <img
            src={tp}
            alt={video.name}
            loading="lazy"
            decoding="async"
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
          {!compactThumb && (
            <span className="media-cover-comic-badge">{extTag}</span>
          )}
        </div>
      );
    }
    return (
      <div
        className={`media-cover-book is-tone-${tone}${compactThumb ? ' is-compact' : ''}`}
        style={{ width: '100%', height, flexShrink: 0 }}
      >
        <span className="media-cover-book-spine" aria-hidden="true" />
        {compactThumb ? (
          <BookOpen size={20} strokeWidth={1.6} />
        ) : (
          <div className="media-cover-book-body">
            <span className="media-cover-book-tag">{extTag}</span>
            <strong className="media-cover-book-title">{cleanTitle}</strong>
            <span className="media-cover-book-rule" aria-hidden="true" />
          </div>
        )}
      </div>
    );
  }

  if (audioOnly) {
    const cleanTitle = video.name.replace(/\.[^.]+$/, '');
    const ext = video.ext.replace('.', '').toUpperCase() || 'AUDIO';
    const tone = bookCoverTone(cleanTitle);
    return (
      <div
        className={`media-cover-audio is-tone-${tone}${compactThumb ? ' is-compact' : ''}`}
        style={{ width: '100%', height, flexShrink: 0 }}
      >
        {compactThumb ? (
          <Music2 size={20} strokeWidth={1.6} />
        ) : (
          <>
            <span className="media-cover-vinyl" aria-hidden="true">
              <span className="media-cover-vinyl-core">
                <Music2 size={18} strokeWidth={1.8} />
              </span>
            </span>
            <span className="media-cover-audio-ext">{ext}</span>
          </>
        )}
      </div>
    );
  }

  if (tp && tp.startsWith('gradient:')) {
    const [c1, c2] = tp.replace('gradient:', '').split(',');
    return (
      <div style={{ ...base, background: `linear-gradient(135deg, ${c1} 0%, ${c2} 100%)`, color: 'rgba(255,255,255,0.85)', fontSize: 30 }}>
        <span style={{ filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.3))' }}>▶</span>
      </div>
    );
  }

  if (tp) {
    return (
      <div style={{ ...base, background: '#000' }}>
        <img src={tp} alt={video.name} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      </div>
    );
  }

  return (
    <div style={{ ...base, background: 'var(--bg-hover)', color: 'var(--text-secondary)', fontSize: 30 }}>▶</div>
  );
}
