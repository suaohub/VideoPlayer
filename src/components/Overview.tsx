import { useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Dices,
  Film,
  FolderOpen,
  Heart,
  Images,
  Music2,
  Play,
  Sparkles,
} from 'lucide-react';
import { RecentPlayback, Video } from '../types';
import type { MediaType } from '../types';
import { isAudioFile, isComicExt, isTextFile } from '../media';
import { formatBytes } from '../formatBytes';
import { detectLetterboxCrop, type LetterboxCrop } from '../utils/letterboxDetect';
import './Overview.css';
import { ThemeScene } from './ThemeScene';
import type { ThemePalette } from '../themePalettes';

interface OverviewProps {
  themePalette: ThemePalette;
  recentAdded: Video[];
  continueWatching: RecentPlayback[];
  favorites: Video[];
  totalVideos: number;
  totalFolders: number;
  totalFavorites: number;
  loading: boolean;
  onPlay: (video: Video, playlist?: Video[]) => void;
  onOpenLibrary: () => void;
  onOpenFavorites: () => void;
  onOpenMediaType: (type: MediaType) => void;
  onImport: () => void;
  onOpenBlindBox?: () => void;
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds)) return '';
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  return `${minutes}:${secs.toString().padStart(2, '0')}`;
}

function formatCharCount(chars: number | null | undefined): string {
  if (!chars || !Number.isFinite(chars) || chars <= 0) return '0 字';
  const total = Math.round(chars);
  if (total >= 10_000) return `${(total / 10_000).toFixed(1)} 万字`;
  return `${total.toLocaleString()} 字`;
}

const BOOK_COVER_TONES = ['linen', 'sage', 'slate', 'rose', 'indigo', 'sand'] as const;

function bookCoverTone(name: string): (typeof BOOK_COVER_TONES)[number] {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  return BOOK_COVER_TONES[Math.abs(hash) % BOOK_COVER_TONES.length];
}

function formatFileSize(bytes: number): string {
  return formatBytes(bytes);
}

function getResolution(video: Video): string {
  return video.width && video.height ? `${video.width} × ${video.height}` : '';
}

function getQualityLabel(video: Video): string {
  const longEdge = Math.max(video.width ?? 0, video.height ?? 0);
  if (longEdge >= 3840) return '4K UHD';
  if (longEdge >= 1920) return '1080P';
  return '';
}

function getMediaDetails(video: Video): string[] {
  const codecNames: Record<string, string> = { hevc: 'HEVC', h265: 'HEVC', h264: 'H.264', av1: 'AV1', vp9: 'VP9', avc: 'AVC', prores: 'ProRes' };
  const audioNames: Record<string, string> = { aac: 'AAC', ac3: 'AC-3', eac3: 'E-AC-3', truehd: 'TrueHD', dts: 'DTS', dca: 'DTS', flac: 'FLAC', alac: 'ALAC', mp3: 'MP3', opus: 'Opus', pcm_s16le: 'PCM', pcm_s24le: 'PCM' };
  const audioCodec = video.audio_codec?.toLowerCase() ?? '';
  const channelLabel = video.audio_channels
    ? (video.audio_channel_layout && /5\.1|7\.1|stereo|mono/i.test(video.audio_channel_layout)
      ? video.audio_channel_layout.replace(/stereo/i, '2.0').replace(/mono/i, '1.0')
      : ({ 1: '1.0', 2: '2.0', 6: '5.1', 8: '7.1' } as Record<number, string>)[video.audio_channels] ?? `${video.audio_channels}ch`)
    : '';
  const losslessCodecs = new Set(['flac', 'alac', 'ape', 'wavpack', 'truehd', 'mlp', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le']);
  return [
    getResolution(video),
    video.video_codec ? `${codecNames[video.video_codec.toLowerCase()] ?? video.video_codec.toUpperCase()}${video.video_bit_depth ? ` ${video.video_bit_depth}bit` : ''}` : '',
    audioCodec ? `${audioNames[audioCodec] ?? video.audio_codec?.toUpperCase()}${channelLabel ? ` ${channelLabel}` : ''}` : '',
    formatFileSize(video.size),
    losslessCodecs.has(audioCodec) ? '无损音频' : '',
  ].filter(Boolean);
}

function formatRelativeTime(timestamp: number, immediate = '刚刚播放'): string {
  const delta = Date.now() - timestamp;
  if (!Number.isFinite(delta) || delta < 60_000) return immediate;
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(timestamp).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
}

function mediaKind(item: Pick<RecentPlayback, 'ext'>): string {
  const ext = (item.ext ?? '').toLowerCase();
  if (ext === '.comic') return '漫画';
  if (ext === '.txt') return '小说';
  if (['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wma'].includes(ext)) return '音频';
  return '视频';
}

/** 横屏视频的封面比例（宽/高）；章节型/竖屏/未知比例返回 null，沿用 3:4 竖版海报。 */
function landscapeCoverRatio(video: Video): number | null {
  if (mediaKind({ ext: video.ext }) !== '视频') return null;
  const ratio = video.aspect_ratio ?? (video.width && video.height ? video.width / video.height : 0);
  if (!Number.isFinite(ratio) || ratio < 1.15) return null;
  return Math.min(2.4, ratio);
}

/** 竖屏视频（如 9:16）或漫画封面：在 16:9 卡片中采用柔焦底衬 + 居中完整展示，避免上下裁切人像或标题。 */
function isPortraitMedia(video: Video): boolean {
  if (isComicExt(video.ext)) return true;
  if (isAudioFile(video.path) || isTextFile(video.path)) return false;
  const ratio = video.aspect_ratio ?? (video.width && video.height ? video.width / video.height : 0);
  return Number.isFinite(ratio) && ratio > 0 && ratio < 0.92;
}

function toVideo(item: RecentPlayback): Video | null {
  if (item.id == null || !item.name) return null;
  return {
    id: item.id,
    path: item.path,
    name: item.name,
    ext: item.ext ?? '',
    size: item.size ?? 0,
    duration: item.duration,
    width: item.width ?? null,
    height: item.height ?? null,
    aspect_ratio: item.aspect_ratio ?? null,
    video_codec: item.video_codec ?? null,
    video_bit_depth: item.video_bit_depth ?? null,
    audio_codec: item.audio_codec ?? null,
    audio_channels: item.audio_channels ?? null,
    audio_channel_layout: item.audio_channel_layout ?? null,
    thumbnail_path: item.thumbnail_path ?? null,
    folder_id: item.folder_id ?? null,
    added_at: item.added_at ?? item.last_played_at,
    mtime: item.mtime ?? item.last_played_at,
    favorited: item.favorited ?? 0,
    marked_for_deletion: item.marked_for_deletion ?? 0,
    marked_for_deletion_at: item.marked_for_deletion_at ?? null,
    organize_category_id: item.organize_category_id ?? null,
  };
}

function Thumbnail({ video, compact = false, preservePortrait = false }: { video: Video; compact?: boolean; preservePortrait?: boolean }) {
  const thumbnail = video.thumbnail_path;
  const [imageLoaded, setImageLoaded] = useState(false);
  const [naturalPortrait, setNaturalPortrait] = useState(false);
  const [letterboxCrop, setLetterboxCrop] = useState<LetterboxCrop | null>(null);

  if (isTextFile(video.path)) {
    const cleanTitle = video.name.replace(/\.[^.]+$/, '');
    const tone = bookCoverTone(cleanTitle);
    return (
      <div className={`overview-thumb media-cover-book is-tone-${tone}${compact ? ' is-compact' : ''}`}>
        <span className="media-cover-book-spine" aria-hidden="true" />
        {compact ? (
          <BookOpen size={22} strokeWidth={1.6} />
        ) : (
          <div className="media-cover-book-body">
            <span className="media-cover-book-tag">TXT</span>
            <strong className="media-cover-book-title">{cleanTitle}</strong>
            <span className="media-cover-book-rule" aria-hidden="true" />
          </div>
        )}
      </div>
    );
  }

  if (isAudioFile(video.path)) {
    return (
      <div className="overview-thumb overview-thumb-audio">
        <Music2 size={compact ? 30 : 54} strokeWidth={1.35} />
        <span>音频</span>
      </div>
    );
  }

  if (thumbnail?.startsWith('gradient:')) {
    const [first, second] = thumbnail.replace('gradient:', '').split(',');
    return (
      <div
        className="overview-thumb overview-thumb-gradient overview-thumb-visual is-loaded"
        style={{ background: `linear-gradient(135deg, ${first}, ${second})` }}
      >
        <Film size={compact ? 22 : 34} strokeWidth={1.5} />
      </div>
    );
  }

  if (thumbnail) {
    const portrait = preservePortrait && (isPortraitMedia(video) || naturalPortrait);
    const handleImageLoad = (event: SyntheticEvent<HTMLImageElement>) => {
      const img = event.currentTarget;
      const isNaturalPortrait = preservePortrait && img.naturalWidth > 0 && img.naturalHeight > 0 && img.naturalWidth / img.naturalHeight < 0.92;
      if (isNaturalPortrait) {
        setNaturalPortrait(true);
        setLetterboxCrop(null);
      } else if (!isPortraitMedia(video)) {
        setLetterboxCrop(detectLetterboxCrop(img));
      }
      setImageLoaded(true);
    };
    const cropStyle = letterboxCrop
      ? ({
          '--thumb-crop-scale': String(letterboxCrop.scale),
          '--thumb-crop-shift-y': `${letterboxCrop.shiftYPercent}%`,
        } as CSSProperties)
      : undefined;
    if (portrait) {
      return (
        <>
          <img className="overview-thumb-ambient" src={thumbnail} alt="" aria-hidden="true" loading="lazy" />
          <img
            className={`overview-thumb overview-thumb-visual is-portrait-contain${imageLoaded ? ' is-loaded' : ''}`}
            src={thumbnail}
            crossOrigin="anonymous"
            alt=""
            loading="lazy"
            onLoad={handleImageLoad}
            onError={() => setImageLoaded(true)}
          />
        </>
      );
    }
    return (
      <img
        className={`overview-thumb overview-thumb-visual${imageLoaded ? ' is-loaded' : ''}`}
        style={cropStyle}
        src={thumbnail}
        crossOrigin="anonymous"
        alt=""
        loading="lazy"
        onLoad={handleImageLoad}
        onError={() => setImageLoaded(true)}
      />
    );
  }

  if (isComicExt(video.ext)) {
    return (
      <div className="overview-thumb overview-thumb-empty">
        <BookOpen size={compact ? 22 : 34} strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <div className="overview-thumb overview-thumb-empty">
      <Film size={compact ? 22 : 34} strokeWidth={1.5} />
    </div>
  );
}

function MediaCard({
  video,
  progress,
  meta,
  className,
  onPlay,
  playlist,
}: {
  video: Video;
  progress?: number;
  meta?: string;
  className?: string;
  onPlay: (video: Video, playlist?: Video[]) => void;
  playlist?: Video[];
}) {
  const progressValue = progress != null ? Math.min(1, Math.max(0, progress)) : 0;
  const isText = isTextFile(video.path);
  const isComic = isComicExt(video.ext);
  const isReading = isText || isComic;
  return (
    <button className={`overview-media-card${className ? ` ${className}` : ''}`} onClick={() => onPlay(video, playlist)} title={`${isReading ? '阅读' : '播放'} ${video.name}`}>
      <div className={`overview-media-art${isAudioFile(video.path) ? ' overview-media-art-audio' : ''}${isText ? ' overview-media-art-book' : ''}${isPortraitMedia(video) ? ' is-portrait-stage' : ''}`}>
        <Thumbnail video={video} compact preservePortrait />
        {progress == null && getQualityLabel(video) && <span className="overview-media-quality">{getQualityLabel(video)}</span>}
        {progress == null && !isReading && video.duration != null && video.duration > 0 && <span className="overview-media-duration">{formatDuration(video.duration)}</span>}
        {progress != null && <span className="overview-media-kind">{mediaKind(video)}</span>}
        <span className="overview-card-play">{isReading ? <BookOpen size={14} strokeWidth={2.2} /> : <Play size={15} fill="currentColor" />}</span>
        {progress != null && progressValue > 0 && (
          <span className="overview-progress-track"><span style={{ width: `${progressValue * 100}%` }} /></span>
        )}
      </div>
      <div className="overview-media-copy">
        <span className="overview-media-name">{video.name}</span>
        <span className="overview-media-meta">{meta ?? formatRelativeTime(video.added_at, '刚刚入库')}</span>
      </div>
    </button>
  );
}

function SectionHeading({
  icon,
  title,
  count,
  action,
  onAction,
  subtitle,
  controls,
}: {
  icon: React.ReactNode;
  title: string;
  count?: number;
  action?: string;
  onAction?: () => void;
  subtitle?: string;
  controls?: React.ReactNode;
}) {
  return (
    <div className="overview-section-heading">
      <div className="overview-section-title"><span className="overview-section-icon">{icon}</span><h2>{title}</h2>{count != null && <span className="overview-section-count">{count}</span>}{subtitle && <span className="overview-section-subtitle">{subtitle}</span>}</div>
      {controls}
      {action && onAction && <button className="overview-section-action" onClick={onAction}>{action}<ArrowRight size={14} /></button>}
    </div>
  );
}

export function Overview({
  themePalette,
  recentAdded,
  continueWatching,
  favorites,
  totalVideos,
  totalFolders,
  totalFavorites,
  loading,
  onPlay,
  onOpenLibrary,
  onOpenFavorites,
  onOpenMediaType,
  onImport,
  onOpenBlindBox,
}: OverviewProps) {
  const continueRowRef = useRef<HTMLDivElement>(null);
  const [heroCropEntry, setHeroCropEntry] = useState<{ src: string; crop: LetterboxCrop | null } | null>(null);
  const scrollContinue = (direction: number) => {
    const row = continueRowRef.current;
    if (!row) return;
    row.scrollBy({ left: direction * row.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  const validContinue = continueWatching
    .filter((item) => item.completed !== 1 && item.marked_for_deletion !== 1 && item.position > 0)
    .map((item) => ({ item, video: toVideo(item) }))
    .filter((entry): entry is { item: RecentPlayback; video: Video } => entry.video != null)
    .slice(0, 8);
  const hero = validContinue[0];
  const featuredVideo = hero?.video ?? recentAdded[0] ?? null;
  const heroProgress = hero
    ? Math.round(Math.min(1, (hero.item.position || 0) / (hero.item.duration || hero.video.duration || 1)) * 100)
    : null;
  const companionVideos = [...recentAdded, ...favorites]
    .filter((video, index, all) => video.id !== featuredVideo?.id && all.findIndex((item) => item.id === video.id) === index)
    .slice(0, 4);
  const featuredIsNovel = featuredVideo ? isTextFile(featuredVideo.path) : false;
  const featuredIsComic = featuredVideo ? isComicExt(featuredVideo.ext) : false;
  const featuredIsAudio = featuredVideo ? isAudioFile(featuredVideo.path) : false;
  const featuredIsReading = featuredIsNovel || featuredIsComic;
  const featuredHasImageThumb = Boolean(
    featuredVideo
    && !featuredIsNovel
    && !featuredIsAudio
    && featuredVideo.thumbnail_path
    && !featuredVideo.thumbnail_path.startsWith('gradient:'),
  );
  // HD / 4K 横屏视频采用全出血影院主视觉；低分辨率老片与书籍音频保持右侧精致框图避免放大发糊
  const featuredCinemaBleed = Boolean(
    featuredHasImageThumb
    && !featuredIsComic
    && !isPortraitMedia(featuredVideo!)
    && ((featuredVideo?.width ?? 0) >= 640 || !featuredVideo?.width),
  );
  const featuredDetails = featuredVideo
    ? featuredIsNovel
      ? [
          'TXT 小说',
          hero?.item.duration && hero.item.duration > 0 ? `约 ${formatCharCount(hero.item.duration)}` : '',
          formatFileSize(featuredVideo.size),
        ].filter(Boolean)
      : featuredIsComic
        ? [
            '漫画',
            hero?.item.duration && hero.item.duration > 0
              ? `共 ${Math.floor(hero.item.duration)} 页`
              : featuredVideo.size > 0 ? `${featuredVideo.size} 页` : '',
          ].filter(Boolean)
        : getMediaDetails(featuredVideo)
    : [];
  const featuredQuality = featuredVideo ? getQualityLabel(featuredVideo) : '';
  const heroLabel = hero
    ? featuredIsNovel
      ? `继续阅读 · ${formatRelativeTime(hero.item.last_played_at, '刚刚阅读')}`
      : featuredIsComic
        ? `继续漫画 · ${formatRelativeTime(hero.item.last_played_at, '刚刚阅读')}`
        : featuredIsAudio
          ? `继续收听 · ${formatRelativeTime(hero.item.last_played_at, '刚刚播放')}`
          : `继续${mediaKind(hero.item)} · ${formatRelativeTime(hero.item.last_played_at, '刚刚播放')}`
    : '来自最近添加';
  const heroSubtitle = hero
    ? featuredIsReading
      ? '从上次离开的地方继续阅读'
      : featuredIsAudio
        ? '从上次离开的地方继续收听'
        : '从上次离开的地方继续播放'
    : featuredIsReading ? '打开这部作品开始阅读' : '打开这部作品';
  const heroProgressLabel = hero
    ? featuredIsNovel
      ? `已读 ${formatCharCount(hero.item.position)}${hero.item.duration && hero.item.duration > 0 ? ` / ${formatCharCount(hero.item.duration)}` : ''}`
      : featuredIsComic
        ? (() => {
          const currentPage = Math.max(1, Math.floor(hero.item.position) + 1);
          const totalPages = hero.item.duration && hero.item.duration > 0 ? Math.floor(hero.item.duration) : 0;
          return totalPages > 0
            ? `已读至第 ${Math.min(currentPage, totalPages)} 页 / 共 ${totalPages} 页`
            : `已读至第 ${currentPage} 页`;
        })()
        : featuredIsAudio
          ? `已收听 ${formatDuration(hero.item.position)}`
          : `已观看 ${formatDuration(hero.item.position)}`
    : '';
  const heroActionLabel = featuredIsReading
    ? (hero ? '继续阅读' : '阅读')
    : featuredIsAudio
      ? (hero ? '继续收听' : '播放')
      : '播放';

  return (
    <div className="overview-page">
      <div className="overview-wall-heading overview-enter-title">
        <div className="overview-wall-title">
          <h1>{hero ? '接着看下去' : '概览'}</h1>
          <p>{hero ? '从上次停下的地方继续。' : '本地影音与阅读收藏一览。'}</p>
        </div>
        <div className="overview-heading-actions">
          <span className="overview-heading-count">{totalVideos.toLocaleString()} 部作品</span>
          {onOpenBlindBox && (
            <button
              type="button"
              className="overview-blindbox-action"
              onClick={onOpenBlindBox}
              title="今晚看点什么：按条件随机翻牌抽选作品"
            >
              <Dices size={14} />抽一张
            </button>
          )}
          <button className="overview-secondary-action" onClick={onOpenLibrary}>浏览媒体库<ArrowRight size={14} /></button>
        </div>
      </div>
      <div className="overview-featured-layout">
      {featuredVideo ? (
        <button
          className={`overview-hero-feature overview-enter-feature${featuredCinemaBleed ? ' is-cinema-bleed' : ''}`}
          onClick={() => onPlay(featuredVideo, hero ? validContinue.map(({ video }) => video) : recentAdded)}
          title={`${heroActionLabel} ${featuredVideo.name}`}
        >
          {featuredCinemaBleed && featuredVideo.thumbnail_path ? (() => {
            const activeHeroCrop = heroCropEntry?.src === featuredVideo.thumbnail_path ? heroCropEntry.crop : null;
            return (
              <>
                <img
                  className="overview-hero-backdrop"
                  src={featuredVideo.thumbnail_path}
                  crossOrigin="anonymous"
                  alt=""
                  style={activeHeroCrop ? ({ '--hero-crop-scale': String(activeHeroCrop.scale), '--hero-crop-shift-y': `${activeHeroCrop.shiftYPercent}%` } as CSSProperties) : undefined}
                  onLoad={(event) => setHeroCropEntry({ src: featuredVideo.thumbnail_path!, crop: detectLetterboxCrop(event.currentTarget) })}
                />
                <span className="overview-hero-vignette" aria-hidden="true" />
              </>
            );
          })() : (
            <>
              <ThemeScene palette={themePalette} />
              <div
                className={`overview-hero-poster${landscapeCoverRatio(featuredVideo) ? ' is-landscape' : ''}`}
                style={landscapeCoverRatio(featuredVideo) ? ({ '--poster-ratio': String(landscapeCoverRatio(featuredVideo)) } as CSSProperties) : undefined}
              ><Thumbnail video={featuredVideo} /></div>
            </>
          )}
          <span className="overview-hero-kicker"><i aria-hidden="true" />{heroLabel}</span>
          {featuredQuality && <span className="overview-hero-quality">{featuredQuality}</span>}
          <div className="overview-hero-feature-copy">
            <strong>{featuredVideo.name}</strong>
            {featuredDetails.length > 0 && <div className="overview-hero-meta">{featuredDetails.map((detail) => <span key={detail}>{detail}</span>)}</div>}
            {heroProgress != null ? (
              <div className="overview-hero-progress">
                <span className="overview-hero-progress-track"><i style={{ width: `${heroProgress}%` }} /></span>
                <span className="overview-hero-progress-label">{heroProgressLabel} · {heroProgress}%</span>
              </div>
            ) : (
              <span className="overview-hero-subtitle">{heroSubtitle}</span>
            )}
            <div className="overview-hero-cta-row">
              <span className="overview-hero-play">{featuredIsReading ? <BookOpen size={14} strokeWidth={2.2} /> : <Play size={14} fill="currentColor" />}<span>{hero ? (featuredIsReading ? '继续阅读' : featuredIsAudio ? '继续收听' : '继续播放') : heroActionLabel}</span></span>
            </div>
          </div>
        </button>
      ) : (
        <div className="overview-hero-empty overview-enter-feature">
          <ThemeScene palette={themePalette} />
          <span className="overview-hero-empty-art"><Film size={44} strokeWidth={1.3} /></span>
          <div><span className="overview-eyebrow">本地媒体库</span><h2>导入你的影音与阅读收藏</h2><p>支持本地视频、无损音乐、小说与漫画，内置 mpv 与 FFmpeg 开箱即用。</p><button className="overview-primary-action" onClick={onImport}><FolderOpen size={15} />导入媒体</button></div>
        </div>
      )}

      <aside className="overview-collection-rail overview-enter-rail" aria-label="片单推荐">
        <div className="overview-rail-heading"><strong>待看推荐</strong><span>{companionVideos.length > 0 ? `${companionVideos.length} 部` : ''}</span></div>
        {companionVideos.length > 0 ? companionVideos.map((video, index) => {
          const isPickReading = isTextFile(video.path) || isComicExt(video.ext);
          return (
            <button className="overview-pick-card" key={video.id} onClick={() => onPlay(video, companionVideos)} title={`${isPickReading ? '阅读' : '播放'} ${video.name}`}>
              <span className="overview-pick-index">0{index + 1}</span>
              <div className="overview-pick-art"><Thumbnail video={video} compact /></div>
              <span className="overview-pick-copy"><strong>{video.name}</strong><small>{[!isPickReading ? formatDuration(video.duration) : '', getQualityLabel(video) || mediaKind(video)].filter(Boolean).join(' · ')}</small></span>
              <ChevronRight size={14} />
            </button>
          );
        }) : (
          <>
            <div className="overview-rail-stat overview-rail-stat-primary"><Film size={16} /><span>片库内容</span><strong>{totalVideos.toLocaleString()}</strong></div>
            <div className="overview-rail-stat"><Heart size={16} /><span>收藏作品</span><strong>{totalFavorites.toLocaleString()}</strong></div>
            <div className="overview-rail-stat"><FolderOpen size={16} /><span>媒体目录</span><strong>{totalFolders.toLocaleString()}</strong></div>
          </>
        )}
        <button className="overview-rail-link" onClick={onOpenLibrary}>探索全部作品<ArrowRight size={14} /></button>
      </aside>
      </div>

      {loading && <div className="overview-loading"><span />正在整理你的媒体空间…</div>}

      {validContinue.length > 0 && (
        <section id="overview-continue" className="overview-section">
          <SectionHeading icon={<Clock3 size={14} />} title="继续播放" subtitle={`上次播放队列 (${validContinue.length} 部)`} controls={<div className="overview-shelf-controls"><button aria-label="向左浏览继续播放" onClick={() => scrollContinue(-1)}><ChevronLeft size={15} /></button><button aria-label="向右浏览继续播放" onClick={() => scrollContinue(1)}><ChevronRight size={15} /></button></div>} />
          <div className="overview-card-row overview-continue-row" ref={continueRowRef}>
            {validContinue.map(({ item, video }) => {
              const progress = item.duration && item.duration > 0 ? item.position / item.duration : 0;
              const isReadingItem = isTextFile(video.path) || isComicExt(video.ext);
              return <MediaCard key={item.path} video={video} className="overview-continue-card" progress={progress} meta={`${mediaKind(item)} · ${Math.round(Math.min(1, progress) * 100)}% · ${formatRelativeTime(item.last_played_at, isReadingItem ? '刚刚阅读' : '刚刚播放')}`} onPlay={onPlay} playlist={validContinue.map((entry) => entry.video)} />;
            })}
          </div>
        </section>
      )}

      <div className="overview-library-strip overview-enter-stats" aria-label="片库统计">
        <div className="overview-library-stats">
          <div className="overview-library-stat"><span className="overview-library-stat-copy"><small>库藏视频</small><strong>{loading ? '—' : totalVideos.toLocaleString()}</strong></span></div>
          <div className="overview-library-stat"><span className="overview-library-stat-copy"><small>媒体目录</small><strong>{loading ? '—' : totalFolders.toLocaleString()}</strong></span></div>
          <div className="overview-library-stat"><span className="overview-library-stat-copy"><small>收藏作品</small><strong>{loading ? '—' : totalFavorites.toLocaleString()}</strong></span></div>
        </div>
        <div className="overview-quick-filters">
          <div className="overview-quick-heading"><strong>快速筛选</strong><span>进入片库</span></div>
          <div className="overview-quick-actions" aria-label="按媒体类型浏览">
            <button onClick={() => onOpenMediaType('all')}>全部</button>
            <button onClick={() => onOpenMediaType('video')}>视频</button>
            <button onClick={() => onOpenMediaType('audio')}><Music2 size={12} />音频</button>
            <button onClick={() => onOpenMediaType('text')}><BookOpen size={12} />小说</button>
            <button onClick={() => onOpenMediaType('comic')}><Images size={12} />漫画</button>
          </div>
        </div>
      </div>

      <section id="overview-recent" className="overview-section">
        <SectionHeading icon={<Sparkles size={14} />} title="最近添加" action="查看全部" onAction={onOpenLibrary} />
        {recentAdded.length > 0 ? (
          <div className="overview-poster-grid">{recentAdded.slice(0, 8).map((video) => <MediaCard key={video.id} video={video} className="overview-poster-grid-card" onPlay={onPlay} playlist={recentAdded} />)}</div>
        ) : (
          <div className="overview-inline-empty"><Film size={18} /><span>导入媒体后，最近添加的内容会显示在这里。</span><button onClick={onImport}>开始导入</button></div>
        )}
      </section>

      {favorites.length > 0 && (
      <section id="overview-favorites" className="overview-section">
          <SectionHeading icon={<Heart size={16} />} title="收藏" count={totalFavorites} action="打开收藏" onAction={onOpenFavorites} />
          <div className="overview-card-row">{favorites.slice(0, 8).map((video) => <MediaCard key={video.id} video={video} onPlay={onPlay} playlist={favorites} />)}</div>
        </section>
      )}
    </div>
  );
}
