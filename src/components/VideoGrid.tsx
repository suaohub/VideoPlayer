import { memo, useRef, useState, useEffect, useCallback, useLayoutEffect, useMemo } from 'react';
import type { MouseEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Film, Music2, BookOpen, RefreshCw, FolderOpen, Heart, Plus, Stamp, Eraser, Minimize2, X } from 'lucide-react';
import { OrganizeCategory, Video, LibraryViewMode } from '../types';
import { api } from '../api';
import { formatBytes } from '../formatBytes';
import { findTarget, keysToDir, Rect } from '../spatialNav';
import { computeMasonry, CardLayout, CARD_INFO_HEIGHT } from '../masonry';
import { computeListLayout, visibleListRange } from '../listLayout';
import { isAudioFile, isTextFile, isComicExt, isVideoFile } from '../media';

interface VideoGridProps {
  videos: Video[];
  /** 筛选条件改变时变化，用于触发内容切换动效。 */
  contentTransitionKey?: string;
  cardSize: number;
  onCardSizeChange: (n: number) => void;
  cardSizeRange: [number, number];
  onPlay: (video: Video, playlist?: Video[]) => void;
  onToggleFavorite: (videoId: number) => void;
  onBatchUnfavorite: (videoIds: number[]) => void;
  showFavorited: boolean;
  onRegenerateThumbnail: (videoId: number) => void;
  regeneratingThumbnailIds: Set<number>;
  selectionMode?: boolean;
  selectedIds?: Set<number>;
  onToggleSelect?: (videoId: number, event?: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;
  onSelectionModeChange?: (active: boolean) => void;
  onSelectedIdsChange?: (selectedIds: Set<number>) => void;
  stampMode?: boolean;
  stampCategoryId?: number | null;
  onStampCategoryChange?: (categoryId: number | null) => void;
  onStampModeChange?: (active: boolean) => void;
  onMarkForDeletion?: (videoId: number) => void;
  hiddenVideoIds?: Set<number>;
  organizeCategories?: OrganizeCategory[];
  onSetOrganizeCategory?: (videoId: number, categoryId: number | null) => void | Promise<boolean | void>;
  onBatchSetOrganizeCategory?: (videoIds: number[], categoryId: number | null) => boolean | Promise<boolean>;
  onCreateOrganizeCategory?: (name: string) => void | Promise<unknown>;
  categoryTooltipEnabled?: boolean;
  hoverPreviewEnabled?: boolean;
  viewMode?: LibraryViewMode;
  focusTargetVideoId?: number | null;
  onFocusTargetHandled?: () => void;
  onCompressVideo?: (video: Video) => void;
  onCompressVideos?: (videos: Video[]) => void;
}

const GAP = 12;
const CONTENT_PADDING = 16;
// 视口外上下各预渲染这么多像素，配合滚动分桶兼顾流畅度与低图片解码内存峰值
const OVERSCAN = 320;
const SCROLL_BUCKET = 160;
const SPATIAL_BUCKET_SIZE = 512;
const VERTICAL_REPEAT_DELAY = 420;
const VERTICAL_REPEAT_INTERVAL = 190;
const EMPTY_HIDDEN_IDS = new Set<number>();
const EMPTY_ORGANIZE_CATEGORIES: OrganizeCategory[] = [];
type MoveBehavior = 'auto' | 'smooth' | 'linear';

function formatSize(bytes: number): string {
  return formatBytes(bytes);
}

function formatMediaSpecs(video: Video): string[] {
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

function formatDuration(sec: number | null): string {
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const BOOK_COVER_TONES = ['linen', 'sage', 'slate', 'rose', 'indigo', 'sand'] as const;

function bookCoverTone(name: string): (typeof BOOK_COVER_TONES)[number] {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  return BOOK_COVER_TONES[Math.abs(hash) % BOOK_COVER_TONES.length];
}

function Thumb({ video, height }: { video: Video; height: number }) {
  const tp = video.thumbnail_path;
  const audioOnly = isAudioFile(video.path);
  const textOnly = isTextFile(video.path);
  const comicItem = isComicExt(video.ext);
  const compactThumb = height <= 80;
  const base: React.CSSProperties = {
    width: '100%', height, flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  };

  if (comicItem) {
    // 漫画封面 = 首页图（comic:// URL）；无封面时退化为占位块。角标标注"漫画"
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
    const tone = bookCoverTone(cleanTitle);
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
            <span className="media-cover-book-tag">TXT</span>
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

interface VideoCardProps {
  video: Video;
  animationDelay: number;
  x: number;
  y: number;
  width: number;
  height: number;
  focused: boolean;
  animate: boolean;
  onFocus: (videoId: number) => void;
  onPlay: (video: Video) => void;
  onToggleFavorite: (videoId: number) => void;
  onRegenerateThumbnail: (videoId: number) => void;
  regenerating: boolean;
  cardRef: (videoId: number, el: HTMLDivElement | null) => void;
  selectionMode: boolean;
  selectionDisabled: boolean;
  isSelected: boolean;
  onToggleSelect: (videoId: number, event?: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;
  stampMode: boolean;
  stampCategoryId: number | null;
  stampCategoryName: string | null;
  onStamp: (video: Video) => void;
  organizeCategories: OrganizeCategory[];
  onCategoryTooltipEnter?: (video: Video, element: HTMLDivElement) => void;
  onCategoryTooltipLeave?: () => void;
  hoverPreviewEnabled?: boolean;
  onContextMenu?: (video: Video, event: MouseEvent<HTMLDivElement>) => void;
  lastPointerPosRef: React.MutableRefObject<{ x: number; y: number } | null>;
  /** 播放退出后短暂屏蔽过期的鼠标移动事件，避免它覆盖恢复中的键盘焦点。 */
  pointerFocusSuppressedUntilRef?: React.MutableRefObject<number>;
}

type HoverSpriteEntry = { url: string; frameCount: number; duration: number };
const hoverPreviewCache = new Map<number, HoverSpriteEntry>();
const HOVER_PREVIEW_CACHE_LIMIT = 240;
function cacheHoverPreview(videoId: number, entry: HoverSpriteEntry) {
  if (hoverPreviewCache.has(videoId)) hoverPreviewCache.delete(videoId);
  hoverPreviewCache.set(videoId, entry);
  if (hoverPreviewCache.size > HOVER_PREVIEW_CACHE_LIMIT) {
    const oldest = hoverPreviewCache.keys().next().value;
    if (oldest !== undefined) hoverPreviewCache.delete(oldest);
  }
}
const hoverPreviewFailedAt = new Map<number, number>();
const HOVER_RETRY_COOLDOWN_MS = 15000;

const VideoCard = memo(function VideoCard({ video, animationDelay, x, y, width, height, focused, animate, onFocus, onPlay, onToggleFavorite, onRegenerateThumbnail, regenerating, cardRef, selectionMode, selectionDisabled, isSelected, onToggleSelect, stampMode, stampCategoryId, stampCategoryName, onStamp, organizeCategories, onCategoryTooltipEnter, onCategoryTooltipLeave, hoverPreviewEnabled = true, onContextMenu, lastPointerPosRef, pointerFocusSuppressedUntilRef }: VideoCardProps) {
  const [hover, setHover] = useState(false);
  const [scrubEngaged, setScrubEngaged] = useState(false);
  const [sprite, setSprite] = useState<HoverSpriteEntry | null>(() => hoverPreviewCache.get(video.id) ?? null);
  const [spriteLoading, setSpriteLoading] = useState(false);
  const scrubTimerRef = useRef<number | null>(null);
  const scrubRafRef = useRef<number | null>(null);
  const scrubRatioRef = useRef<number>(0);
  const thumbBoxRef = useRef<HTMLDivElement | null>(null);
  const thumbRectRef = useRef<{ left: number; width: number } | null>(null);
  const spriteLayerRef = useRef<HTMLDivElement | null>(null);
  const scrubBarFillRef = useRef<HTMLSpanElement | null>(null);
  const scrubTimeRef = useRef<HTMLSpanElement | null>(null);
  const spriteRef = useRef<HoverSpriteEntry | null>(sprite);
  spriteRef.current = sprite;
  const mountedRef = useRef(true);
  const setCardRef = useCallback((el: HTMLDivElement | null) => cardRef(video.id, el), [cardRef, video.id]);
  const durLabel = formatDuration(video.duration);
  const comicItem = isComicExt(video.ext);
  const mediaSpecs = formatMediaSpecs(video);
  const thumbHeight = height - CARD_INFO_HEIGHT;
  const stampMatched = stampMode && stampCategoryId != null && video.organize_category_id === stampCategoryId;
  const canScrub = hoverPreviewEnabled && isVideoFile(video.ext) && (video.duration ?? 0) > 2 && !selectionMode && !stampMode;

  const paintScrubFrame = useCallback((ratio: number) => {
    const activeSprite = spriteRef.current;
    if (!activeSprite || activeSprite.frameCount <= 0) return;
    const clamped = Math.max(0, Math.min(0.9999, ratio));
    const frameIndex = Math.min(activeSprite.frameCount - 1, Math.max(0, Math.floor(clamped * activeSprite.frameCount)));
    const posX = activeSprite.frameCount > 1 ? (frameIndex / (activeSprite.frameCount - 1)) * 100 : 0;
    if (spriteLayerRef.current) {
      spriteLayerRef.current.style.backgroundPosition = `${posX}% 50%`;
    }
    if (scrubBarFillRef.current) {
      scrubBarFillRef.current.style.width = `${Math.round(clamped * 1000) / 10}%`;
    }
    if (scrubTimeRef.current) {
      const sec = Math.max(0, Math.round(clamped * (activeSprite.duration || video.duration || 0)));
      const label = formatDuration(sec) || '0:00';
      scrubTimeRef.current.textContent = width >= 210 && durLabel ? `${label} / ${durLabel}` : label;
    }
  }, [durLabel, video.duration, width]);

  const stopScrubbing = useCallback(() => {
    if (scrubTimerRef.current != null) {
      window.clearTimeout(scrubTimerRef.current);
      scrubTimerRef.current = null;
    }
    if (scrubRafRef.current != null) {
      window.cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    }
    thumbRectRef.current = null;
    setScrubEngaged(false);
    setSpriteLoading(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const cached = hoverPreviewCache.get(video.id) ?? null;
    setSprite(cached);
    spriteRef.current = cached;
    setScrubEngaged(false);
    setSpriteLoading(false);
    return () => {
      mountedRef.current = false;
      if (scrubTimerRef.current != null) {
        window.clearTimeout(scrubTimerRef.current);
        scrubTimerRef.current = null;
      }
      if (scrubRafRef.current != null) {
        window.cancelAnimationFrame(scrubRafRef.current);
        scrubRafRef.current = null;
      }
    };
  }, [video.id]);

  useEffect(() => {
    if (!canScrub) {
      stopScrubbing();
    }
  }, [canScrub, stopScrubbing]);

  // 雪碧图刚加载完且鼠标仍在卡片上时，立刻同步当前鼠标位置对应的帧
  useEffect(() => {
    if (scrubEngaged && sprite) {
      paintScrubFrame(scrubRatioRef.current);
    }
  }, [scrubEngaged, sprite, paintScrubFrame]);

  const handleThumbEnter = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!canScrub) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0) {
      thumbRectRef.current = { left: rect.left, width: rect.width };
      scrubRatioRef.current = Math.max(0, Math.min(0.9999, (event.clientX - rect.left) / rect.width));
    }
    const cached = hoverPreviewCache.get(video.id);
    if (cached) {
      setSprite(cached);
      spriteRef.current = cached;
      setScrubEngaged(true);
      return;
    }
    const lastFail = hoverPreviewFailedAt.get(video.id);
    if (lastFail && Date.now() - lastFail < HOVER_RETRY_COOLDOWN_MS) {
      return;
    }
    if (scrubTimerRef.current != null) window.clearTimeout(scrubTimerRef.current);
    // 停留 360ms 再启动预览抓取，避免快速划过或直接点击播放时触发 FFmpeg 抢占 I/O
    scrubTimerRef.current = window.setTimeout(() => {
      scrubTimerRef.current = null;
      if (!mountedRef.current) return;
      setScrubEngaged(true);
      setSpriteLoading(true);
      void api.getHoverPreview(video.id)
        .then((res) => {
          if (!mountedRef.current) return;
          if (res?.ok && res.url && res.frameCount && res.frameCount > 0) {
            const entry: HoverSpriteEntry = {
              url: res.url,
              frameCount: res.frameCount,
              duration: res.duration ?? video.duration ?? 0,
            };
            cacheHoverPreview(video.id, entry);
            hoverPreviewFailedAt.delete(video.id);
            spriteRef.current = entry;
            setSprite(entry);
          } else {
            hoverPreviewFailedAt.set(video.id, Date.now());
          }
        })
        .catch(() => {
          hoverPreviewFailedAt.set(video.id, Date.now());
        })
        .finally(() => {
          if (mountedRef.current) setSpriteLoading(false);
        });
    }, 360);
  }, [canScrub, video.id, video.duration]);

  const handleThumbMove = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!canScrub) return;
    const rect = thumbRectRef.current;
    if (!rect || rect.width <= 0) return;
    scrubRatioRef.current = Math.max(0, Math.min(0.9999, (event.clientX - rect.left) / rect.width));
    // 仅在雪碧图就绪后按帧直接操作 DOM，彻底消除每像素 React 重渲染
    if (!spriteRef.current || scrubRafRef.current != null) return;
    scrubRafRef.current = window.requestAnimationFrame(() => {
      scrubRafRef.current = null;
      paintScrubFrame(scrubRatioRef.current);
    });
  }, [canScrub, paintScrubFrame]);

  const handleThumbLeave = useCallback(() => {
    stopScrubbing();
  }, [stopScrubbing]);

  const scrubbingActive = canScrub && scrubEngaged && sprite !== null && sprite.frameCount > 0;

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    stopScrubbing();
    onFocus(video.id);
    event.currentTarget.focus({ preventScroll: true });
    if (selectionMode) {
      onToggleSelect(video.id, event);
    } else if (stampMode) {
      if (event.altKey) onPlay(video);
      else onStamp(video);
    } else {
      onPlay(video);
    }
  };

  return (
    <div
      ref={setCardRef}
      data-video-id={video.id}
      tabIndex={-1}
      onClick={handleClick}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu?.(video, event);
      }}
      onPointerMove={(event) => {
        // 只在鼠标真正移动时才改变焦点，避免返回列表时因鼠标悬停而抢占焦点
        const last = lastPointerPosRef.current;
        const focusSuppressed = (pointerFocusSuppressedUntilRef?.current ?? 0) > performance.now();
        if (!focusSuppressed) {
          if (last) {
            const moved = Math.abs(event.clientX - last.x) > 2 || Math.abs(event.clientY - last.y) > 2;
            if (moved) {
              onFocus(video.id);
              event.currentTarget.focus({ preventScroll: true });
            }
          } else {
            // 第一次进入卡片，允许改变焦点
            onFocus(video.id);
            event.currentTarget.focus({ preventScroll: true });
          }
        }
        lastPointerPosRef.current = { x: event.clientX, y: event.clientY };
        setHover(true);
      }}
      onMouseEnter={(event) => {
        if (!selectionMode && !stampMode) onCategoryTooltipEnter?.(video, event.currentTarget);
      }}
      onMouseLeave={() => {
        setHover(false);
        handleThumbLeave();
        if (!selectionMode && !stampMode) onCategoryTooltipLeave?.();
      }}
      className={'video-card glass' + (focused ? ' video-card-focused' : '') + (stampMode ? ' is-stamp-mode' : '') + (stampMatched ? ' is-stamp-matched' : '')}
      style={{
        position: 'absolute',
        left: Math.round(x),
        top: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
        borderRadius: 14,
        overflow: 'hidden',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: focused
          ? '0 0 0 2px var(--focus-ring)'
          : isSelected
          ? '0 0 0 2px var(--accent)'
          : 'var(--shadow-card)',
        transition: animate
          ? 'left 0.14s cubic-bezier(0.22,0.61,0.36,1), top 0.14s cubic-bezier(0.22,0.61,0.36,1), width 0.14s ease-out, height 0.14s ease-out, box-shadow 0.15s ease'
          : 'box-shadow 0.15s ease',
        animationDelay: `${animationDelay}ms`,
      }}
    >
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div
        ref={thumbBoxRef}
        style={{ position: 'relative' }}
        onMouseEnter={handleThumbEnter}
        onMouseMove={handleThumbMove}
        onMouseLeave={handleThumbLeave}
        onPointerDown={stopScrubbing}
      >
        <Thumb video={video} height={thumbHeight} />
        {scrubbingActive && (
          <>
            <div
              ref={spriteLayerRef}
              className="video-card-scrub-sprite"
              style={{
                backgroundImage: `url("${sprite.url}")`,
                backgroundSize: `${sprite.frameCount * 100}% 100%`,
                backgroundPosition: '0% 50%',
              }}
              aria-hidden="true"
            />
            <div className="video-card-scrub-bar" aria-hidden="true">
              <span ref={scrubBarFillRef} style={{ width: '0%' }} />
            </div>
          </>
        )}
        {canScrub && scrubEngaged && spriteLoading && !sprite && (
          <div className="video-card-scrub-loading" aria-hidden="true" />
        )}
        {!selectionMode && !stampMode && video.has_captions && isAudioFile(video.path) && (
          <span className="video-card-caption-badge" title="已有本地歌词 / 字幕">字幕</span>
        )}
        {scrubbingActive ? (
          <span ref={scrubTimeRef} className="video-card-scrub-time">
            {durLabel || '0:00'}
          </span>
        ) : durLabel ? (
          <span style={{
            position: 'absolute', right: 6, bottom: 6,
            background: 'rgba(0,0,0,0.75)', color: '#fff',
            fontSize: 11, padding: '2px 6px', borderRadius: 4,
            fontVariantNumeric: 'tabular-nums',
          }}>{durLabel}</span>
        ) : null}
        {isVideoFile(video.ext) && video.organize_category_id != null && (() => {
          const category = organizeCategories.find((item) => item.id === video.organize_category_id);
          return category ? (
            <span
              style={{
                position: 'absolute', left: 6, bottom: 6,
                maxWidth: 'calc(100% - 72px)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                background: 'color-mix(in srgb, var(--accent) 88%, #111)',
                color: '#fff', fontSize: 10, padding: '2px 6px', borderRadius: 4,
                boxShadow: '0 2px 8px rgba(0,0,0,.22)',
                zIndex: 2,
              }}
              title={`整理分类：${category.name}`}
            >
              {category.name}
            </span>
          ) : null;
        })()}
        {/* 选择模式：显示复选框 */}
        {selectionMode && !selectionDisabled && (
          <div
            style={{
              position: 'absolute', top: 6, left: 6,
              width: 24, height: 24,
              background: isSelected ? 'var(--accent)' : 'rgba(0,0,0,0.6)',
              backdropFilter: 'blur(8px)',
              border: '2px solid ' + (isSelected ? 'var(--accent)' : 'rgba(255,255,255,0.4)'),
              borderRadius: 4,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#fff',
              fontWeight: 'bold',
              fontSize: 16,
            }}
          >
            {isSelected && '✓'}
          </div>
        )}
        {/* 印章模式：悬停显示将要盖上的分类提示，不遮挡相邻卡片 */}
        {stampMode && hover && (
          <div className={`video-card-stamp-hint${stampMatched || stampCategoryId == null ? ' is-clear' : ''}`}>
            {stampCategoryId == null
              ? (video.organize_category_id != null ? '× 清除分类' : '已未分类')
              : stampMatched
                ? `× 取消「${stampCategoryName}」`
                : `+ ${stampCategoryName}`}
          </div>
        )}
        {/* 收藏按钮：悬停时显示在右上角（非选择模式） */}
        {!selectionMode && !stampMode && hover && (
          <>
          {!isAudioFile(video.path) && !isTextFile(video.path) && !isComicExt(video.ext) && (
            <button
              onClick={(e) => { e.stopPropagation(); onRegenerateThumbnail(video.id); }}
              disabled={regenerating}
              style={{
                position: 'absolute', top: 6, right: 44, zIndex: 4,
                width: 32, height: 32,
                background: 'color-mix(in srgb, var(--surface-elevated) 94%, transparent)',
                backdropFilter: 'blur(var(--glass-blur)) saturate(1.1)',
                WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(1.1)',
                border: '1px solid var(--glass-border)',
                borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: regenerating ? 'wait' : 'pointer',
                transition: 'all 0.2s ease',
                color: 'var(--accent)',
                opacity: regenerating ? 0.7 : 1,
                boxShadow: 'var(--glass-highlight)',
              }}
              title="重新生成缩略图"
            >
              <RefreshCw size={15} strokeWidth={1.9} className={regenerating ? 'spin' : undefined} />
            </button>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); onToggleFavorite(video.id); }}
            style={{
              position: 'absolute', top: 6, right: 6, zIndex: 4,
              width: 32, height: 32,
              background: 'color-mix(in srgb, var(--surface-elevated) 94%, transparent)',
              backdropFilter: 'blur(var(--glass-blur)) saturate(1.1)',
              WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(1.1)',
              border: '1px solid var(--glass-border)',
              borderRadius: '50%',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              color: video.favorited ? '#ff375f' : 'var(--text-primary)',
              boxShadow: 'var(--glass-highlight)',
            }}
            title={video.favorited ? '取消收藏' : '收藏'}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill={video.favorited ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
            </svg>
          </button>
          </>
        )}
      </div>
      <div className="video-card-copy" style={{ padding: '6px 10px', flex: 1, minHeight: 0 }}>
        <div className="video-card-name" style={{
          fontSize: 13, fontWeight: 500, lineHeight: 1.3,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          marginBottom: 3,
        }} title={video.name}>
          {video.name}
        </div>
        <div className="video-card-meta" style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: '14px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={comicItem ? `漫画 · ${video.size} 页` : [video.ext.replace('.', '').toUpperCase(), formatSize(video.size), ...mediaSpecs].join(' · ')}>
          {comicItem ? `漫画 · ${video.size} 页` : [video.ext.replace('.', '').toUpperCase(), formatSize(video.size), ...mediaSpecs].join(' · ')}
        </div>
      </div>
      </div>
    </div>
  );
});

const VideoListRow = memo(function VideoListRow({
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
}: {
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
}) {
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
      onClick={(event) => selectionMode ? onToggleSelect(video.id, event) : stampMode ? (event.altKey ? onPlay(video) : onStamp(video)) : onPlay(video)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat || !canActivateKeyboard()) return;
          selectionMode ? onToggleSelect(video.id, event) : stampMode ? onStamp(video) : onPlay(video);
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

export function VideoGrid({ videos, contentTransitionKey = '', cardSize, onCardSizeChange, cardSizeRange, onPlay, onToggleFavorite, onBatchUnfavorite, showFavorited, onRegenerateThumbnail, regeneratingThumbnailIds, selectionMode: externalSelectionMode, selectedIds: externalSelectedIds, onToggleSelect: externalOnToggleSelect, onSelectionModeChange, onSelectedIdsChange, stampMode = false, stampCategoryId = null, onStampCategoryChange, onStampModeChange, onMarkForDeletion, hiddenVideoIds, organizeCategories = EMPTY_ORGANIZE_CATEGORIES, onSetOrganizeCategory = () => {}, onBatchSetOrganizeCategory, onCreateOrganizeCategory, categoryTooltipEnabled = true, hoverPreviewEnabled = true, viewMode = 'grid', focusTargetVideoId = null, onFocusTargetHandled, onCompressVideo, onCompressVideos }: VideoGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // 用 Map 存 ref，key=video.id，虚拟化后 index 不再稳定
  const cardEls = useRef<Map<number, HTMLDivElement | null>>(new Map());
  const registerListRow = useCallback((videoId: number, el: HTMLDivElement | null) => {
    if (el) cardEls.current.set(videoId, el);
    else cardEls.current.delete(videoId);
  }, []);

  const handleCardContextMenu = useCallback((video: Video, event: MouseEvent<HTMLDivElement>) => {
    setContextMenu({ video, x: event.clientX, y: event.clientY });
  }, []);
  const pendingListFocus = useRef<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  // 多选模式状态：收藏管理和批量整理共用同一套选择逻辑。
  const [internalSelectionMode, setInternalSelectionMode] = useState(false);
  const [internalSelectedIds, setInternalSelectedIds] = useState<Set<number>>(new Set());
  const [moreCategoriesOpen, setMoreCategoriesOpen] = useState(false);
  const [newBatchCategoryName, setNewBatchCategoryName] = useState('');
  const [batchActionBusy, setBatchActionBusy] = useState(false);
  const [categoryActionBusy, setCategoryActionBusy] = useState(false);
  const [tooltipCreateOpen, setTooltipCreateOpen] = useState(false);
  const [newTooltipCategoryName, setNewTooltipCategoryName] = useState('');
  const [creatingTooltipCategory, setCreatingTooltipCategory] = useState(false);
  const tooltipCreateOpenRef = useRef(false);
  tooltipCreateOpenRef.current = tooltipCreateOpen;
  const tooltipCreateInputRef = useRef<HTMLInputElement | null>(null);
  const categoryTooltipElRef = useRef<HTMLDivElement | null>(null);
  const [categoryTooltipTarget, setCategoryTooltipTarget] = useState<{
    video: Video;
    videoId: number;
    element: HTMLDivElement;
    rect: {
      left: number;
      top: number;
      right: number;
      bottom: number;
      width: number;
      height: number;
    };
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ video: Video; x: number; y: number } | null>(null);
  const [stampedCount, setStampedCount] = useState(0);
  const [stampMoreOpen, setStampMoreOpen] = useState(false);
  const [newStampCategoryName, setNewStampCategoryName] = useState('');
  const stampModeRef = useRef(stampMode);
  stampModeRef.current = stampMode;
  const stampCategoryIdRef = useRef(stampCategoryId);
  stampCategoryIdRef.current = stampCategoryId;
  const onStampModeChangeRef = useRef(onStampModeChange);
  onStampModeChangeRef.current = onStampModeChange;
  const onStampCategoryChangeRef = useRef(onStampCategoryChange);
  onStampCategoryChangeRef.current = onStampCategoryChange;
  const activeOrganizeCategoriesRef = useRef<OrganizeCategory[]>([]);
  const categoryTooltipHideTimer = useRef<number | null>(null);
  const categoryTooltipSyncFrame = useRef<number | null>(null);

  // 使用外部传入的选择状态（如果有），否则使用内部状态
  const selectionMode = externalSelectionMode ?? internalSelectionMode;
  const organizeSelection = Boolean(onBatchSetOrganizeCategory) && !showFavorited;
  const selectedIds = externalSelectedIds ?? internalSelectedIds;
  const updateSelectionMode = useCallback((next: boolean) => {
    if (onSelectionModeChange) {
      onSelectionModeChange(next);
    } else {
      setInternalSelectionMode(next);
    }
  }, [onSelectionModeChange]);
  const updateSelectedIds = useCallback((nextOrUpdater: Set<number> | ((previous: Set<number>) => Set<number>)) => {
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(selectedIds) : nextOrUpdater;
    if (externalSelectedIds && onSelectedIdsChange) {
      onSelectedIdsChange(next);
    } else if (!externalSelectedIds) {
      setInternalSelectedIds(next);
    }
  }, [externalSelectedIds, onSelectedIdsChange, selectedIds]);

  const focusedIndexRef = useRef(focusedIndex);
  focusedIndexRef.current = focusedIndex;
  const focusedVideoIdRef = useRef<number | null>(null);
  const videosRef = useRef(videos);
  videosRef.current = videos;
  const onPlayRef = useRef(onPlay);
  const selectionModeRef = useRef(selectionMode);
  const [containerWidth, setContainerWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [animate, setAnimate] = useState(false);
  const cardSizeRef = useRef(cardSize);
  cardSizeRef.current = cardSize;
  const pressedKeys = useRef<Set<string>>(new Set());
  const comboTimer = useRef<number | null>(null);
  const verticalRepeatStartTimer = useRef<number | null>(null);
  const verticalRepeatTimer = useRef<number | null>(null);
  const heldVerticalKey = useRef<'ArrowUp' | 'ArrowDown' | null>(null);
  const scrollAnimation = useRef<number | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const cardSizeFrame = useRef<number | null>(null);
  selectionModeRef.current = selectionMode;
  const hiddenIds = hiddenVideoIds ?? EMPTY_HIDDEN_IDS;
  const selectableIds = useMemo(() => new Set(videos
    .filter((video) => !hiddenIds.has(video.id) && (!organizeSelection || isVideoFile(video.ext)))
    .map((video) => video.id)), [videos, hiddenIds, organizeSelection]);
  const handleToggleSelect = useCallback((videoId: number, event?: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
    if (!selectableIds.has(videoId)) return;
    if (externalOnToggleSelect) {
      externalOnToggleSelect(videoId, event);
    } else {
      updateSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(videoId)) next.delete(videoId);
        else next.add(videoId);
        return next;
      });
    }
  }, [externalOnToggleSelect, selectableIds, updateSelectedIds]);
  const lastPointerPos = useRef<{ x: number; y: number } | null>(null);
  // Enter 播放时记住原始卡片，mpv 退出后恢复到这张卡片，而不是恢复到鼠标最后经过的位置。
  const playbackFocusVideoIdRef = useRef<number | null>(null);
  const pointerFocusSuppressedUntilRef = useRef(0);
  const keyboardActivationBlockedUntilRef = useRef(0);
  const canActivateKeyboard = useCallback(() => (
    performance.now() >= keyboardActivationBlockedUntilRef.current
  ), []);
  const hiddenIdsRef = useRef(hiddenIds);
  hiddenIdsRef.current = hiddenIds;

  const focusVideoById = useCallback((videoId: number, preventScroll = true) => {
    const index = videosRef.current.findIndex((video) => (
      video.id === videoId && !hiddenIdsRef.current.has(video.id)
    ));
    if (index < 0) return false;
    focusedVideoIdRef.current = videoId;
    focusedIndexRef.current = index;
    setFocusedIndex(index);
    cardEls.current.get(videoId)?.focus({ preventScroll });
    return true;
  }, []);

  const handlePlayFromGrid = useCallback((video: Video) => {
    playbackFocusVideoIdRef.current = video.id;
    focusVideoById(video.id);
    const playlist = videosRef.current.filter((item) => (
      !isAudioFile(item.path) && !isTextFile(item.path) && !isComicExt(item.ext)
    ));
    onPlay(video, playlist);
  }, [focusVideoById, onPlay]);
  onPlayRef.current = handlePlayFromGrid;

  // mpv 退出后恢复播放前的卡片焦点。Tooltip 仍由卡片自己的 mouse enter/leave 管理，
  // 这里只处理键盘焦点，避免两套交互互相覆盖。
  useEffect(() => {
    const off = api.onStopped(() => {
      // Focus returns while the mpv exit key may still be held down.
      keyboardActivationBlockedUntilRef.current = performance.now() + 400;
      const videoId = playbackFocusVideoIdRef.current;
      playbackFocusVideoIdRef.current = null;
      if (videoId == null) return;
      pointerFocusSuppressedUntilRef.current = performance.now() + 320;
      lastPointerPos.current = null;
      window.requestAnimationFrame(() => {
        focusVideoById(videoId);
      });
    });
    return () => off?.();
  }, [focusVideoById]);

  const clearCategoryTooltipHideTimer = useCallback(() => {
    if (categoryTooltipHideTimer.current != null) {
      window.clearTimeout(categoryTooltipHideTimer.current);
      categoryTooltipHideTimer.current = null;
    }
  }, []);

  const stopCategoryTooltipSync = useCallback(() => {
    if (categoryTooltipSyncFrame.current != null) {
      window.cancelAnimationFrame(categoryTooltipSyncFrame.current);
      categoryTooltipSyncFrame.current = null;
    }
  }, []);

  // 卡片分类后会触发布局位移动画。tooltip 需要在动画期间逐帧跟随，
  // 否则卡片已经前移，浮层仍会停留在原来的纵向位置。
  const syncCategoryTooltip = useCallback((
    videoId: number,
    element: HTMLDivElement,
    duration = 460,
  ) => {
    stopCategoryTooltipSync();
    const startedAt = performance.now();
    const update = () => {
      if (!element.isConnected) {
        categoryTooltipSyncFrame.current = null;
        return;
      }
      const rect = element.getBoundingClientRect();
      setCategoryTooltipTarget((current) => {
        if (!current || current.videoId !== videoId || current.element !== element) return current;
        const nextRect = {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
        const unchanged = Math.abs(current.rect.left - nextRect.left) < 0.5
          && Math.abs(current.rect.top - nextRect.top) < 0.5
          && Math.abs(current.rect.width - nextRect.width) < 0.5
          && Math.abs(current.rect.height - nextRect.height) < 0.5;
        return unchanged ? current : { ...current, rect: nextRect };
      });
      if (performance.now() - startedAt < duration) {
        categoryTooltipSyncFrame.current = window.requestAnimationFrame(update);
      } else {
        categoryTooltipSyncFrame.current = null;
      }
    };
    categoryTooltipSyncFrame.current = window.requestAnimationFrame(update);
  }, [stopCategoryTooltipSync]);

  const showCategoryTooltip = useCallback((video: Video, element: HTMLDivElement) => {
    if (tooltipCreateOpenRef.current) return;
    clearCategoryTooltipHideTimer();
    if (!isVideoFile(video.ext)) {
      stopCategoryTooltipSync();
      setCategoryTooltipTarget(null);
      return;
    }
    const rect = element.getBoundingClientRect();
    setCategoryTooltipTarget({
      video,
      videoId: video.id,
      element,
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
    });
    syncCategoryTooltip(video.id, element);
  }, [clearCategoryTooltipHideTimer, stopCategoryTooltipSync, syncCategoryTooltip]);

  // 分类后卡片会从当前列表消失。沿用原卡片的位置寻找下一张卡片，
  // 让浮层自动接管，连续点击同一个分类时不需要反复移入移出。
  const continueCategoryTooltip = useCallback((
    previousVideoId: number,
    previousRect: { left: number; top: number; width: number; height: number },
  ) => {
    const anchorX = previousRect.left + previousRect.width / 2;
    const anchorY = previousRect.top + previousRect.height / 2;
    let attempts = 0;
    const seekNext = () => {
      window.requestAnimationFrame(() => {
        attempts += 1;
        const previousElement = cardEls.current.get(previousVideoId);
        const previousStillVisible = previousElement?.isConnected
          && videosRef.current.some((video) => video.id === previousVideoId);
        if (previousStillVisible) {
          const previousVideo = videosRef.current.find((video) => video.id === previousVideoId);
          if (previousVideo && previousElement) showCategoryTooltip(previousVideo, previousElement);
          return;
        }

        const candidates = Array.from(cardEls.current.entries())
          .map(([videoId, element]) => ({ videoId, element }))
          .filter((item): item is { videoId: number; element: HTMLDivElement } => (
            item.videoId !== previousVideoId && Boolean(item.element?.isConnected)
            && isVideoFile(videosRef.current.find((video) => video.id === item.videoId)?.ext ?? '')
          ))
          .map(({ videoId, element }) => {
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const containsAnchor = anchorX >= rect.left
              && anchorX <= rect.right
              && anchorY >= rect.top
              && anchorY <= rect.bottom;
            return {
              videoId,
              element,
              containsAnchor,
              distance: Math.abs(centerX - anchorX) * 2 + Math.abs(centerY - anchorY),
            };
          })
          .sort((first, second) => (
            Number(second.containsAnchor) - Number(first.containsAnchor)
            || first.distance - second.distance
          ));
        const next = candidates[0];
        const nextVideo = next && videosRef.current.find((video) => video.id === next.videoId);
        if (next && nextVideo) {
          showCategoryTooltip(nextVideo, next.element);
          return;
        }
        if (attempts < 4) {
          seekNext();
        } else {
          setCategoryTooltipTarget(null);
        }
      });
    };
    seekNext();
  }, [showCategoryTooltip]);

  const applyCategoryFromTooltip = useCallback(async (
    videoId: number,
    categoryId: number | null,
    targetRect: { left: number; top: number; width: number; height: number },
  ) => {
    if (!onSetOrganizeCategory || categoryActionBusy
      || !isVideoFile(videosRef.current.find((video) => video.id === videoId)?.ext ?? '')) return;
    setCategoryActionBusy(true);
    try {
      const result = await onSetOrganizeCategory(videoId, categoryId);
      if (result === false) return;
      continueCategoryTooltip(videoId, targetRect);
    } finally {
      setCategoryActionBusy(false);
    }
  }, [categoryActionBusy, continueCategoryTooltip, onSetOrganizeCategory]);

  const refreshCategoryTooltipPosition = useCallback(() => {
    const target = categoryTooltipTarget;
    if (!target || !target.element.isConnected) return;
    const rect = target.element.getBoundingClientRect();
    setCategoryTooltipTarget((current) => {
      if (!current || current.videoId !== target.videoId || current.element !== target.element) return current;
      return {
        ...current,
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      };
    });
  }, [categoryTooltipTarget]);

  const scheduleCategoryTooltipHide = useCallback(() => {
    if (tooltipCreateOpenRef.current) return;
    clearCategoryTooltipHideTimer();
    categoryTooltipHideTimer.current = window.setTimeout(() => {
      categoryTooltipHideTimer.current = null;
      stopCategoryTooltipSync();
      setCategoryTooltipTarget(null);
    }, 140);
  }, [clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

  useEffect(() => {
    if (!tooltipCreateOpen) return;
    window.requestAnimationFrame(() => tooltipCreateInputRef.current?.focus());
    const handleOutsidePointerDown = (event: PointerEvent) => {
      const targetNode = event.target as Node | null;
      if (targetNode && categoryTooltipElRef.current?.contains(targetNode)) return;
      setTooltipCreateOpen(false);
      setNewTooltipCategoryName('');
      clearCategoryTooltipHideTimer();
      stopCategoryTooltipSync();
      setCategoryTooltipTarget(null);
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
  }, [tooltipCreateOpen, clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

  useEffect(() => {
    if (!categoryTooltipTarget) {
      setTooltipCreateOpen(false);
      setNewTooltipCategoryName('');
    }
  }, [categoryTooltipTarget]);

  useEffect(() => () => {
    clearCategoryTooltipHideTimer();
    stopCategoryTooltipSync();
  }, [clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

  useEffect(() => {
    if (!categoryTooltipEnabled) {
      clearCategoryTooltipHideTimer();
      stopCategoryTooltipSync();
      setCategoryTooltipTarget(null);
    }
  }, [categoryTooltipEnabled, clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!selectionMode && !stampMode) return;
    clearCategoryTooltipHideTimer();
    stopCategoryTooltipSync();
    setCategoryTooltipTarget(null);
  }, [selectionMode, stampMode, clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

  useEffect(() => {
    if (!stampMode) {
      setStampedCount(0);
      setStampMoreOpen(false);
    }
  }, [stampMode]);

  const handleStampVideo = useCallback(async (video: Video) => {
    if (!isVideoFile(video.ext) || !onSetOrganizeCategory || categoryActionBusy) return;
    const armedId = stampCategoryIdRef.current;
    const nextCategoryId = armedId == null
      ? null
      : video.organize_category_id === armedId
        ? null
        : armedId;
    if (armedId == null && video.organize_category_id == null) return;
    setCategoryActionBusy(true);
    try {
      const result = await onSetOrganizeCategory(video.id, nextCategoryId);
      if (result !== false) {
        setStampedCount((count) => count + 1);
      }
    } finally {
      setCategoryActionBusy(false);
    }
  }, [categoryActionBusy, onSetOrganizeCategory]);
  const handleStampVideoRef = useRef(handleStampVideo);
  handleStampVideoRef.current = handleStampVideo;

  // Tooltip 使用 fixed + body portal；普通浏览滚动时立即收起以避免每帧强制回流和毛玻璃重绘，
  // 仅在展开「新建分类」输入框时跟随定位。
  useEffect(() => {
    if (!categoryTooltipTarget) return;
    const onResize = () => refreshCategoryTooltipPosition();
    const onScroll = () => {
      if (tooltipCreateOpenRef.current) {
        refreshCategoryTooltipPosition();
        return;
      }
      clearCategoryTooltipHideTimer();
      stopCategoryTooltipSync();
      setCategoryTooltipTarget(null);
    };
    const el = containerRef.current;
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    el?.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      el?.removeEventListener('scroll', onScroll);
    };
  }, [categoryTooltipTarget, refreshCategoryTooltipPosition, clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

  // 文件离开当前筛选结果后，清掉残留选择，避免对不可见文件执行批量操作。
  useEffect(() => {
    if (externalSelectedIds && !onSelectedIdsChange) return;
    updateSelectedIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => selectableIds.has(id)));
      if (next.size === prev.size && Array.from(next).every((id) => prev.has(id))) return prev;
      return next;
    });
  }, [selectableIds, externalSelectedIds, onSelectedIdsChange, updateSelectedIds]);

  useEffect(() => {
    if (externalSelectionMode === false && !externalSelectedIds && internalSelectedIds.size > 0) {
      setInternalSelectedIds(new Set());
    }
  }, [externalSelectionMode, externalSelectedIds, internalSelectedIds.size]);

  // 测量容器宽度和高度
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setContainerWidth(el.clientWidth - 32);
      setViewportHeight(el.clientHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A directory switch replaces the content behind the same scroll container.
  // Reset it before paint so the new list never animates in from the previous
  // directory's scroll position.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (scrollAnimation.current != null) {
      cancelAnimationFrame(scrollAnimation.current);
      scrollAnimation.current = null;
    }
    el.scrollTop = 0;
    setScrollTop(0);
  }, [contentTransitionKey, viewMode]);

  // 追踪 scroll 位置（按 SCROLL_BUCKET 分桶更新，显著减少滚动期无效重渲染）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onScroll = () => {
      if (scrollFrame.current != null) return;
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = null;
        const rawTop = el.scrollTop;
        const atBottom = rawTop + el.clientHeight >= el.scrollHeight - 4;
        const bucketTop = rawTop <= 0
          ? 0
          : atBottom
            ? rawTop
            : Math.floor(rawTop / SCROLL_BUCKET) * SCROLL_BUCKET;
        setScrollTop((prev) => (prev === bucketTop ? prev : bucketTop));
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (scrollFrame.current != null) {
        cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = null;
      }
    };
  }, []);

  // 首帧后开启动画
  useEffect(() => {
    const t = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(t);
  }, []);



  // Ctrl+滚轮缩放
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const [min, max] = cardSizeRange;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const step = -e.deltaY * 0.5;
      const next = Math.max(min, Math.min(max, Math.round(cardSizeRef.current + step)));
      // 合并同一帧内的高频 Ctrl+滚轮事件，避免每个 wheel 都重算瀑布流。
      cardSizeRef.current = next;
      if (cardSizeFrame.current == null) {
        cardSizeFrame.current = requestAnimationFrame(() => {
          cardSizeFrame.current = null;
          onCardSizeChange(cardSizeRef.current);
        });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (cardSizeFrame.current != null) {
        cancelAnimationFrame(cardSizeFrame.current);
        cardSizeFrame.current = null;
      }
    };
  }, [onCardSizeChange, cardSizeRange]);

  // List rows use their own coordinates; masonry geometry cannot position list focus.
  const { layouts, totalHeight } = useMemo(
    () => viewMode === 'list'
      ? computeListLayout(videos, Math.max(760, containerWidth))
      : computeMasonry(videos, containerWidth, cardSize, GAP),
    [videos, containerWidth, cardSize, viewMode]
  );

  // 空间分桶索引：避免瀑布流滚动时 O(N) 扫描全量卡片
  const spatialBuckets = useMemo(() => {
    if (viewMode === 'list') return null;
    const buckets = new Map<number, number[]>();
    for (let i = 0; i < layouts.length; i++) {
      const L = layouts[i];
      const startBucket = Math.floor(L.y / SPATIAL_BUCKET_SIZE);
      const endBucket = Math.floor((L.y + L.height) / SPATIAL_BUCKET_SIZE);
      for (let b = startBucket; b <= endBucket; b++) {
        let list = buckets.get(b);
        if (!list) {
          list = [];
          buckets.set(b, list);
        }
        list.push(i);
      }
    }
    return buckets;
  }, [layouts, viewMode]);

  // 虚拟化：只渲染视口 ± OVERSCAN 范围内的卡片（外加当前焦点卡片）
  const visibleIndices = useMemo(() => {
    const top = scrollTop - CONTENT_PADDING - OVERSCAN;
    const bottom = scrollTop - CONTENT_PADDING + viewportHeight + OVERSCAN;
    const set = new Set<number>();
    if (viewMode === 'list') {
      const [start, end] = visibleListRange(layouts.length, top, bottom);
      for (let index = start; index < end; index++) set.add(index);
      return set;
    }
    if (!spatialBuckets) return set;
    const startBucket = Math.floor(Math.max(0, top) / SPATIAL_BUCKET_SIZE);
    const endBucket = Math.floor(Math.max(0, bottom) / SPATIAL_BUCKET_SIZE);
    for (let b = startBucket; b <= endBucket; b++) {
      const bucket = spatialBuckets.get(b);
      if (!bucket) continue;
      for (let k = 0; k < bucket.length; k++) {
        const i = bucket[k];
        const L = layouts[i];
        if (L.y + L.height >= top && L.y <= bottom) set.add(i);
      }
    }
    return set;
  }, [layouts, spatialBuckets, scrollTop, viewportHeight, viewMode]);

  const renderedLayouts = useMemo(() => {
    const rendered: Array<{ layout: CardLayout; index: number }> = [];
    const indices = new Set(visibleIndices);
    if (focusedIndex >= 0 && focusedIndex < layouts.length) indices.add(focusedIndex);
    for (const index of Array.from(indices).sort((a, b) => a - b)) {
      const layout = layouts[index];
      if (hiddenIds.has(layout.video.id)) continue;
      rendered.push({ layout, index });
    }
    return rendered;
  }, [layouts, hiddenIds, visibleIndices, focusedIndex]);

  // An offscreen keyboard target mounts in this commit, then receives DOM focus.
  useLayoutEffect(() => {
    const videoId = pendingListFocus.current;
    if (videoId == null) return;
    pendingListFocus.current = null;
    cardEls.current.get(videoId)?.focus({ preventScroll: true });
  }, [renderedLayouts]);

  useEffect(() => {
    const current = focusedIndexRef.current;
    const currentLayout = current >= 0 ? layouts[current] : undefined;
    if (currentLayout && !hiddenIds.has(currentLayout.video.id)) return;

    let nextIndex = -1;
    for (let i = Math.max(0, current + 1); i < layouts.length; i++) {
      if (!hiddenIds.has(layouts[i].video.id)) {
        nextIndex = i;
        break;
      }
    }
    if (nextIndex < 0) {
      for (let i = Math.min(current - 1, layouts.length - 1); i >= 0; i--) {
        if (!hiddenIds.has(layouts[i].video.id)) {
          nextIndex = i;
          break;
        }
      }
    }
    focusedVideoIdRef.current = nextIndex >= 0 ? layouts[nextIndex].video.id : null;
    focusedIndexRef.current = nextIndex;
    setFocusedIndex(nextIndex);
  }, [layouts, hiddenIds]);

  // 用布局坐标（而非 DOM getBoundingClientRect）构建 Rect 列表，
  // 使空间导航对全部卡片有效，不受虚拟化影响
  const getLayoutRects = useCallback((): Rect[] => {
    const st = containerRef.current?.scrollTop ?? 0;
    return layouts.map((L: CardLayout, index: number) => ({ L, index }))
      .filter(({ L }) => !hiddenIds.has(L.video.id))
      .map(({ L, index }) => {
        const top = L.y - st;
        const bottom = top + L.height;
        return {
          index,
          left: L.x, top, right: L.x + L.width, bottom,
          cx: L.x + L.width / 2,
          cy: top + L.height / 2,
        };
      });
  }, [layouts, hiddenIds]);

  const stopVerticalRepeat = useCallback(() => {
    if (verticalRepeatStartTimer.current != null) {
      clearTimeout(verticalRepeatStartTimer.current);
      verticalRepeatStartTimer.current = null;
    }
    if (verticalRepeatTimer.current != null) {
      clearInterval(verticalRepeatTimer.current);
      verticalRepeatTimer.current = null;
    }
    heldVerticalKey.current = null;
  }, []);

  // 滚动目标卡片到可视区，linear 用于长按上下键，避免滚动速度忽快忽慢。
  const scrollIntoView = useCallback((index: number, behavior: MoveBehavior = 'smooth') => {
    const L = layouts[index];
    if (!L) return;
    const container = containerRef.current;
    if (!container) return;
    const viewportTop = container.scrollTop;
    const viewportBottom = viewportTop + container.clientHeight;
    const cardTop = L.y + CONTENT_PADDING;
    const cardBottom = cardTop + L.height;
    let targetTop = viewportTop;

    if (cardTop < viewportTop) {
      targetTop = cardTop;
    } else if (cardBottom > viewportBottom) {
      targetTop = cardBottom - container.clientHeight;
    }

    targetTop = Math.max(0, Math.min(targetTop, container.scrollHeight - container.clientHeight));
    if (Math.abs(targetTop - container.scrollTop) < 1) return;

    if (scrollAnimation.current != null) {
      cancelAnimationFrame(scrollAnimation.current);
      scrollAnimation.current = null;
    }

    if (behavior === 'linear') {
      const startTop = container.scrollTop;
      const startedAt = performance.now();
      const duration = 180;
      const animateScroll = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / duration);
        container.scrollTop = startTop + (targetTop - startTop) * progress;
        if (progress < 1) {
          scrollAnimation.current = requestAnimationFrame(animateScroll);
        } else {
          scrollAnimation.current = null;
        }
      };
      scrollAnimation.current = requestAnimationFrame(animateScroll);
    } else {
      container.scrollTo({ top: targetTop, behavior });
    }
  }, [layouts]);

  // 视频列表变化时重置焦点
  useEffect(() => {
    const previousId = focusedVideoIdRef.current;
    const preservedIndex = previousId == null
      ? -1
      : videos.findIndex((video) => video.id === previousId);
    // 当前卡片被删除后，它的 id 已经不在新列表里。此时保留删除前的索引，
    // 让焦点落到同一位置的下一项，而不是回到列表第一项。
    const previousIndex = focusedIndexRef.current;
    const fallbackIndex = preservedIndex >= 0 ? preservedIndex : previousIndex;
    let nextIndex = preservedIndex >= 0 && !hiddenIds.has(videos[preservedIndex].id)
      ? preservedIndex
      : -1;
    if (nextIndex < 0) {
      for (let i = Math.max(0, fallbackIndex); i < videos.length; i++) {
        if (!hiddenIds.has(videos[i].id)) {
          nextIndex = i;
          break;
        }
      }
    }
    if (nextIndex < 0) {
      for (let i = Math.min(fallbackIndex - 1, videos.length - 1); i >= 0; i--) {
        if (!hiddenIds.has(videos[i].id)) {
          nextIndex = i;
          break;
        }
      }
    }
    if (nextIndex < 0 && videos.length > 0 && preservedIndex < 0) {
      nextIndex = videos.findIndex((video) => !hiddenIds.has(video.id));
    }
    focusedVideoIdRef.current = nextIndex >= 0 ? videos[nextIndex].id : null;
    focusedIndexRef.current = nextIndex;
    setFocusedIndex(nextIndex);
  }, [videos, hiddenIds]);

  // 外部跳转定位（例如从健康中心缩略图失败日志点击路径跳回对应卡片并聚焦）
  useEffect(() => {
    if (focusTargetVideoId == null) return;
    const index = videos.findIndex((video) => video.id === focusTargetVideoId && !hiddenIds.has(video.id));
    if (index < 0) return;
    pointerFocusSuppressedUntilRef.current = performance.now() + 600;
    lastPointerPos.current = null;
    pendingListFocus.current = focusTargetVideoId;
    focusedVideoIdRef.current = focusTargetVideoId;
    focusedIndexRef.current = index;
    setFocusedIndex(index);
    scrollIntoView(index, 'smooth');
    onFocusTargetHandled?.();
  }, [focusTargetVideoId, videos, hiddenIds, scrollIntoView, onFocusTargetHandled]);

  const move = useCallback((behavior: MoveBehavior = 'smooth') => {
    const dir = keysToDir(pressedKeys.current);
    if (!dir) return;
    const current = focusedIndexRef.current;
    if (current < 0) {
      const firstVisibleIndex = videos.findIndex((video) => !hiddenIds.has(video.id));
      if (firstVisibleIndex >= 0) {
        pendingListFocus.current = videos[firstVisibleIndex].id;
        focusedVideoIdRef.current = videos[firstVisibleIndex].id;
        focusedIndexRef.current = firstVisibleIndex;
        setFocusedIndex(firstVisibleIndex);
        scrollIntoView(firstVisibleIndex, behavior);
      }
      return;
    }

    const target = findTarget(getLayoutRects(), current, dir);
    if (target < 0 || target === current) return;
    pendingListFocus.current = videos[target].id;
    focusedVideoIdRef.current = videos[target].id;
    focusedIndexRef.current = target;
    setFocusedIndex(target);
    scrollIntoView(target, behavior);
  }, [videos, hiddenIds, scrollIntoView, getLayoutRects, viewMode]);

  const startVerticalRepeat = useCallback((key: 'ArrowUp' | 'ArrowDown') => {
    stopVerticalRepeat();
    heldVerticalKey.current = key;
    verticalRepeatStartTimer.current = window.setTimeout(() => {
      verticalRepeatStartTimer.current = null;
      verticalRepeatTimer.current = window.setInterval(() => {
        if (!pressedKeys.current.has(key)) {
          stopVerticalRepeat();
          return;
        }
        move('linear');
      }, VERTICAL_REPEAT_INTERVAL);
    }, VERTICAL_REPEAT_DELAY);
  }, [move, stopVerticalRepeat]);

  // 键盘监听
  useEffect(() => {
    const isArrow = (k: string) =>
      k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight';

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isControl = !!target?.closest(
        'button, input, textarea, select, option, a, [contenteditable="true"]'
      );
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable || isControl) return;
      if (isArrow(e.key)) {
        e.preventDefault();
        const wasPressed = pressedKeys.current.has(e.key);
        const hasAnotherKey = pressedKeys.current.size > 0 && !wasPressed;
        pressedKeys.current.add(e.key);

        if (e.repeat || wasPressed) {
          if (comboTimer.current != null) {
            clearTimeout(comboTimer.current);
            comboTimer.current = null;
          }
          // 上下键由自定义节奏处理，忽略浏览器过快的 repeat 事件。
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') move('auto');
          return;
        }

        if (hasAnotherKey) {
          stopVerticalRepeat();
          if (comboTimer.current != null) {
            clearTimeout(comboTimer.current);
            comboTimer.current = null;
          }
          move('smooth');
        } else if (comboTimer.current == null) {
          // 留出短暂窗口识别同时按下的两个方向键。
          comboTimer.current = window.setTimeout(() => {
            comboTimer.current = null;
            move('smooth');
          }, 60);
        }
        if (!hasAnotherKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          startVerticalRepeat(e.key);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (e.repeat || !canActivateKeyboard()) return;
        const current = focusedIndexRef.current;
        const currentVideos = videosRef.current;
        if (current >= 0 && currentVideos[current]) {
          if (selectionModeRef.current) {
            handleToggleSelect(currentVideos[current].id);
          } else if (stampModeRef.current) {
            void handleStampVideoRef.current(currentVideos[current]);
          } else {
            onPlayRef.current(currentVideos[current]);
          }
        }
      } else if (e.key === 'Escape' && selectionModeRef.current) {
        updateSelectionMode(false);
        updateSelectedIds(new Set());
      } else if (e.key === 'Escape' && stampModeRef.current) {
        onStampModeChangeRef.current?.(false);
      } else if (stampModeRef.current && !e.ctrlKey && !e.metaKey && !e.altKey && /^[0-9]$/.test(e.key)) {
        const digit = Number(e.key);
        if (digit === 0) {
          onStampCategoryChangeRef.current?.(null);
        } else {
          const targetCategory = activeOrganizeCategoriesRef.current[digit - 1];
          if (targetCategory) onStampCategoryChangeRef.current?.(targetCategory.id);
        }
      } else if (e.key === 'Delete' && onMarkForDeletion) {
        const current = focusedIndexRef.current;
        const currentVideos = videosRef.current;
        if (current >= 0 && currentVideos[current]) {
          onMarkForDeletion(currentVideos[current].id);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      pressedKeys.current.delete(e.key);
      if (e.key === heldVerticalKey.current) stopVerticalRepeat();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      pressedKeys.current.clear();
      stopVerticalRepeat();
      if (scrollAnimation.current != null) {
        cancelAnimationFrame(scrollAnimation.current);
        scrollAnimation.current = null;
      }
      if (comboTimer.current != null) { clearTimeout(comboTimer.current); comboTimer.current = null; }
    };
  }, [move, startVerticalRepeat, stopVerticalRepeat, updateSelectionMode, updateSelectedIds, canActivateKeyboard, handleToggleSelect]);

  const handleBatchCategory = async (categoryId: number | null) => {
    if (!onBatchSetOrganizeCategory || selectedIds.size === 0 || batchActionBusy) return;
    setBatchActionBusy(true);
    try {
      const ids = videos.filter((video) => selectedIds.has(video.id) && isVideoFile(video.ext)).map((video) => video.id);
      if (ids.length === 0) return;
      const success = await onBatchSetOrganizeCategory(ids, categoryId);
      if (!success) return;
      updateSelectedIds(new Set());
      updateSelectionMode(false);
      setMoreCategoriesOpen(false);
    } finally {
      setBatchActionBusy(false);
    }
  };

  const handleBatchFavoriteAction = () => {
    if (selectedIds.size === 0 || batchActionBusy) return;
    onBatchUnfavorite(Array.from(selectedIds));
    updateSelectedIds(new Set());
    updateSelectionMode(false);
  };

  const handleCreateBatchCategory = async () => {
    const name = newBatchCategoryName.trim();
    if (!name || !onCreateOrganizeCategory) return;
    const created = await onCreateOrganizeCategory(name);
    if (created !== false) setNewBatchCategoryName('');
  };

  const handleCreateTooltipCategory = async (
    videoId: number,
    targetRect: { left: number; top: number; width: number; height: number },
  ) => {
    const name = newTooltipCategoryName.trim();
    if (!name || !onCreateOrganizeCategory || creatingTooltipCategory || categoryActionBusy) return;
    setCreatingTooltipCategory(true);
    try {
      const created = await onCreateOrganizeCategory(name);
      if (created === false) {
        tooltipCreateInputRef.current?.focus();
        return;
      }
      setNewTooltipCategoryName('');
      setTooltipCreateOpen(false);
      tooltipCreateOpenRef.current = false;
      if (created && typeof created === 'object' && 'id' in created && typeof (created as { id?: unknown }).id === 'number') {
        await applyCategoryFromTooltip(videoId, (created as { id: number }).id, targetRect);
      }
    } finally {
      setCreatingTooltipCategory(false);
    }
  };

  const handleCreateStampCategory = async () => {
    const name = newStampCategoryName.trim();
    if (!name || !onCreateOrganizeCategory) return;
    const created = await onCreateOrganizeCategory(name);
    if (created !== false) {
      setNewStampCategoryName('');
      if (created && typeof created === 'object' && 'id' in created && typeof (created as { id?: unknown }).id === 'number') {
        onStampCategoryChange?.((created as { id: number }).id);
      }
    }
  };

  // 停用分类保留历史标记，但不参与新的快速分类和批量分类操作。
  const activeOrganizeCategories = useMemo(
    () => organizeCategories.filter((category) => category.enabled !== 0),
    [organizeCategories],
  );
  activeOrganizeCategoriesRef.current = activeOrganizeCategories;
  const visibleCategoryButtons = useMemo(() => activeOrganizeCategories.slice(0, 3), [activeOrganizeCategories]);
  const extraCategories = useMemo(() => activeOrganizeCategories.slice(3), [activeOrganizeCategories]);
  const stampVisibleCategories = useMemo(() => activeOrganizeCategories.slice(0, 6), [activeOrganizeCategories]);
  const stampExtraCategories = useMemo(() => activeOrganizeCategories.slice(6), [activeOrganizeCategories]);
  const armedStampCategory = useMemo(
    () => activeOrganizeCategories.find((category) => category.id === stampCategoryId) ?? null,
    [activeOrganizeCategories, stampCategoryId],
  );
  const hasSelectedVideo = useMemo(
    () => selectedIds.size > 0 && videos.some((video) => selectedIds.has(video.id) && isVideoFile(video.ext)),
    [videos, selectedIds],
  );

  return (
    <div
      ref={containerRef}
      onContextMenu={(event) => {
        event.preventDefault();
        const card = (event.target as HTMLElement).closest<HTMLElement>('[data-video-id]');
        const videoId = card ? Number(card.dataset.videoId) : NaN;
        const video = videos.find((item) => item.id === videoId);
        if (video) setContextMenu({ video, x: event.clientX, y: event.clientY });
      }}
      style={{ height: '100%', overflowY: 'auto', overflowX: 'hidden', padding: 16, overscrollBehaviorY: 'contain', WebkitOverflowScrolling: 'touch', scrollbarGutter: 'stable' }}
    >
      <div key={`${contentTransitionKey}-${viewMode}`} className={`video-grid-content${viewMode === 'list' ? ' video-grid-content-list' : ''}`}>
      {videos.length === 0 ? (
        <div className="video-grid-empty">
          <div className="empty-state-icon"><Film size={25} strokeWidth={1.7} /></div>
          <div className="empty-state-title">这里还没有媒体</div>
          <div className="empty-state-hint">从顶部导入文件夹或媒体文件，建立你的本地收藏。</div>
        </div>
      ) : viewMode === 'list' ? (
        <div className="video-list" role="list" aria-label="媒体列表" style={{ height: totalHeight }}>
          {renderedLayouts.map(({ layout, index }) => (
            <VideoListRow
              key={layout.video.id}
              layout={layout}
              animationDelay={Math.min(index, 18) * 16}
              focused={index === focusedIndex}
              organizeCategories={organizeCategories}
              selectionMode={selectionMode}
              selectionDisabled={organizeSelection && !isVideoFile(layout.video.ext)}
              selected={selectedIds.has(layout.video.id)}
              stampMode={stampMode && isVideoFile(layout.video.ext)}
              stampCategoryId={stampCategoryId}
              onPlay={handlePlayFromGrid}
              onToggleFavorite={onToggleFavorite}
              onToggleSelect={handleToggleSelect}
              onStamp={handleStampVideo}
              onFocus={focusVideoById}
              canActivateKeyboard={canActivateKeyboard}
              cardRef={registerListRow}
            />
          ))}
        </div>
      ) : (
        <div style={{ position: 'relative', height: totalHeight }}>
          {renderedLayouts.map(({ layout: L, index: i }) => {
            return (
              <VideoCard
                key={L.video.id}
                video={L.video}
                x={L.x}
                y={L.y}
                width={L.width}
                height={L.height}
                focused={i === focusedIndex}
                animate={animate}
                onFocus={focusVideoById}
                onPlay={handlePlayFromGrid}
                onToggleFavorite={onToggleFavorite}
                onRegenerateThumbnail={onRegenerateThumbnail}
                regenerating={regeneratingThumbnailIds.has(L.video.id)}
                cardRef={registerListRow}
                selectionMode={selectionMode}
                selectionDisabled={organizeSelection && !isVideoFile(L.video.ext)}
                isSelected={selectedIds.has(L.video.id)}
                onToggleSelect={handleToggleSelect}
                stampMode={stampMode && isVideoFile(L.video.ext)}
                stampCategoryId={stampCategoryId}
                stampCategoryName={armedStampCategory?.name ?? null}
                onStamp={handleStampVideo}
                organizeCategories={organizeCategories}
                onCategoryTooltipEnter={!selectionMode && !stampMode && categoryTooltipEnabled ? showCategoryTooltip : undefined}
                onCategoryTooltipLeave={!selectionMode && !stampMode && categoryTooltipEnabled ? scheduleCategoryTooltipHide : undefined}
                hoverPreviewEnabled={hoverPreviewEnabled}
                onContextMenu={handleCardContextMenu}
                lastPointerPosRef={lastPointerPos}
                pointerFocusSuppressedUntilRef={pointerFocusSuppressedUntilRef}
                animationDelay={Math.min(i, 18) * 16}
              />
            );
          })}
          {categoryTooltipEnabled && !stampMode && categoryTooltipTarget && (() => {
            const targetVideo = videos.find((video) => video.id === categoryTooltipTarget.videoId) ?? categoryTooltipTarget.video;
            const viewportPadding = 8;
            // Tooltip 与目标卡片保持同宽，分类按钮在内部自动换行。
            const tooltipWidth = Math.min(
              Math.max(1, Math.round(categoryTooltipTarget.rect.width)),
              window.innerWidth - viewportPadding * 2,
            );
            const left = Math.max(
              viewportPadding,
              Math.min(categoryTooltipTarget.rect.left, window.innerWidth - tooltipWidth - viewportPadding),
            );
            const top = categoryTooltipTarget.rect.bottom + 8 <= window.innerHeight - 8
              ? categoryTooltipTarget.rect.bottom + 8
              : Math.max(8, categoryTooltipTarget.rect.top - 44);
            return createPortal(
              <div
                ref={categoryTooltipElRef}
                className="category-tooltip"
                style={{
                  position: 'fixed',
                  left,
                  top,
                  display: 'flex',
                  alignItems: 'center',
                  alignContent: 'flex-start',
                  flexWrap: 'wrap',
                  gap: 6,
                  width: tooltipWidth,
                  boxSizing: 'border-box',
                  padding: '6px 7px',
                  borderRadius: 'var(--radius-lg)',
                  background: 'color-mix(in srgb, var(--surface-elevated) 94%, transparent)',
                  border: '1px solid var(--line-default)',
                  color: 'var(--text-primary)',
                  backdropFilter: 'blur(24px) saturate(1.25)',
                  WebkitBackdropFilter: 'blur(24px) saturate(1.25)',
                  overflowX: 'hidden',
                  overflowY: 'auto',
                  maxHeight: `min(240px, calc(100vh - ${viewportPadding * 2}px))`,
                  zIndex: 9999,
                  boxShadow: 'var(--shadow-lg)',
                  pointerEvents: 'auto',
                }}
                onMouseEnter={clearCategoryTooltipHideTimer}
                onMouseLeave={scheduleCategoryTooltipHide}
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  className={`category-tooltip-button${targetVideo.organize_category_id == null ? ' is-selected' : ''}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    void applyCategoryFromTooltip(
                      targetVideo.id,
                      null,
                      categoryTooltipTarget.rect,
                    );
                  }}
                  disabled={categoryActionBusy}
                  title="取消分类"
                  style={{
                    flex: '0 0 auto',
                    maxWidth: '100%',
                    height: 27,
                    padding: '0 10px',
                    border: '1px solid ' + (targetVideo.organize_category_id == null ? 'var(--accent)' : 'var(--line-default)'),
                    borderRadius: 'var(--radius-sm)',
                    background: targetVideo.organize_category_id == null ? 'var(--accent)' : 'var(--bg-hover)',
                    color: targetVideo.organize_category_id == null ? 'var(--accent-contrast)' : 'var(--text-primary)',
                    fontSize: 11,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  未分类
                </button>
                {activeOrganizeCategories.map((category) => (
                  <button
                    key={category.id}
                    className={`category-tooltip-button${targetVideo.organize_category_id === category.id ? ' is-selected' : ''}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void applyCategoryFromTooltip(
                        targetVideo.id,
                        category.id,
                        categoryTooltipTarget.rect,
                      );
                    }}
                    disabled={categoryActionBusy}
                    title={`标记为「${category.name}」`}
                    aria-label={`设置为分类：${category.name}`}
                    style={{
                      flex: '0 0 auto',
                      maxWidth: '100%',
                      height: 27,
                      minWidth: 0,
                      padding: '0 10px',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      border: '1px solid ' + (targetVideo.organize_category_id === category.id ? 'var(--accent)' : 'var(--line-default)'),
                      borderRadius: 'var(--radius-sm)',
                      background: targetVideo.organize_category_id === category.id ? 'var(--accent)' : 'var(--bg-hover)',
                      color: targetVideo.organize_category_id === category.id ? 'var(--accent-contrast)' : 'var(--text-primary)',
                      fontSize: 11,
                      cursor: 'pointer',
                    }}
                  >
                    {category.name}
                  </button>
                ))}
                {onCreateOrganizeCategory ? (
                  tooltipCreateOpen ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void handleCreateTooltipCategory(targetVideo.id, categoryTooltipTarget.rect);
                      }}
                      style={{
                        flex: '1 1 100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        minWidth: 0,
                        marginTop: 2,
                      }}
                    >
                      <input
                        ref={tooltipCreateInputRef}
                        className="category-tooltip-input"
                        value={newTooltipCategoryName}
                        onChange={(event) => setNewTooltipCategoryName(event.target.value)}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            setTooltipCreateOpen(false);
                            setNewTooltipCategoryName('');
                          }
                        }}
                        disabled={creatingTooltipCategory}
                        aria-label="新建整理分类名称"
                        placeholder="输入分类名，回车创建…"
                        maxLength={80}
                        style={{
                          flex: '1 1 auto',
                          minWidth: 0,
                          height: 27,
                          padding: '0 9px',
                          border: '1px solid var(--line-default)',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-hover)',
                          color: 'var(--text-primary)',
                          fontSize: 11,
                          outline: 'none',
                        }}
                      />
                      <button
                        type="submit"
                        className="category-tooltip-button is-selected"
                        disabled={creatingTooltipCategory || !newTooltipCategoryName.trim()}
                        title="创建并应用分类"
                        aria-label="创建并应用分类"
                        style={{
                          flex: '0 0 auto',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 27,
                          height: 27,
                          padding: 0,
                          border: '1px solid var(--accent)',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--accent)',
                          color: 'var(--accent-contrast)',
                          cursor: creatingTooltipCategory || !newTooltipCategoryName.trim() ? 'default' : 'pointer',
                          opacity: creatingTooltipCategory || !newTooltipCategoryName.trim() ? 0.5 : 1,
                        }}
                      >
                        <Plus size={13} />
                      </button>
                      <button
                        type="button"
                        className="category-tooltip-button"
                        disabled={creatingTooltipCategory}
                        onClick={(event) => {
                          event.stopPropagation();
                          setTooltipCreateOpen(false);
                          setNewTooltipCategoryName('');
                        }}
                        title="取消"
                        aria-label="取消新建分类"
                        style={{
                          flex: '0 0 auto',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 27,
                          height: 27,
                          padding: 0,
                          border: '1px solid var(--line-default)',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-hover)',
                          color: 'var(--text-secondary)',
                          cursor: 'pointer',
                        }}
                      >
                        <X size={12} />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="category-tooltip-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        clearCategoryTooltipHideTimer();
                        setTooltipCreateOpen(true);
                      }}
                      disabled={categoryActionBusy}
                      title="直接新建整理分类"
                      aria-label="新建分类"
                      style={{
                        flex: '0 0 auto',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        height: 27,
                        padding: '0 9px',
                        border: '1px dashed var(--line-default)',
                        borderRadius: 'var(--radius-sm)',
                        background: 'transparent',
                        color: 'var(--text-secondary)',
                        fontSize: 11,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <Plus size={12} />
                      <span>{activeOrganizeCategories.length === 0 ? '新建分类' : '新建'}</span>
                    </button>
                  )
                ) : activeOrganizeCategories.length === 0 && (
                  <span style={{ color: 'var(--text-secondary)', fontSize: 11, whiteSpace: 'nowrap', padding: '0 4px' }}>
                    请先在设置中创建或启用分类
                  </span>
                )}
              </div>,
              document.body,
            );
          })()}
          {contextMenu && (() => {
            const canCompress = Boolean(onCompressVideo && isVideoFile(contextMenu.video.ext));
            return createPortal(
              <div
                role="menu"
                className="app-context-menu"
                onClick={(event) => event.stopPropagation()}
                style={{ left: Math.min(contextMenu.x, window.innerWidth - 238), top: Math.min(contextMenu.y, window.innerHeight - (canCompress ? 112 : 70)) }}
              >
                {canCompress && (
                  <button
                    role="menuitem"
                    className="app-context-menu-item"
                    onClick={() => { onCompressVideo?.(contextMenu.video); setContextMenu(null); }}
                  >
                    <Minimize2 size={15} />
                    高画质压缩…
                  </button>
                )}
                <button
                  role="menuitem"
                  className="app-context-menu-item"
                  onClick={() => { void window.electronAPI.openVideoDirectory(contextMenu.video.path); setContextMenu(null); }}
                >
                  <FolderOpen size={15} />
                  在资源管理器中打开视频目录
                </button>
              </div>,
              document.body,
            );
          })()}
        </div>
      )}
      </div>
      {selectionMode && (onBatchSetOrganizeCategory || showFavorited) && (
        <div
          className={`batch-action-bar${selectedIds.size === 0 ? ' is-empty' : ''}`}
          aria-label="批量操作"
          onClick={(event) => event.stopPropagation()}
        >
          <span className="batch-action-bar-count">{selectedIds.size === 0 ? '先选择要整理的视频' : <>已选择 <strong>{selectedIds.size}</strong> 项</>}</span>
          <button
            className="batch-action-bar-secondary"
            onClick={() => updateSelectedIds(new Set(selectableIds))}
            disabled={batchActionBusy}
          >
            全选
          </button>
          {onBatchSetOrganizeCategory && (!showFavorited || hasSelectedVideo) && (
            <>
              {visibleCategoryButtons.map((category) => (
                <button
                  key={category.id}
                  className="batch-action-bar-category"
                  onClick={() => void handleBatchCategory(category.id)}
                  disabled={selectedIds.size === 0 || batchActionBusy}
                  title={`将选中文件标记为「${category.name}」`}
                >
                  {category.name}
                </button>
              ))}
              <button
                className="batch-action-bar-category"
                onClick={() => void handleBatchCategory(null)}
                disabled={selectedIds.size === 0 || batchActionBusy}
                title="取消选中文件的整理分类"
              >
                未分类
              </button>
              {extraCategories.length > 0 && (
                <div className="batch-action-bar-more">
                  <button
                    className="batch-action-bar-secondary"
                    onClick={() => setMoreCategoriesOpen((open) => !open)}
                    disabled={selectedIds.size === 0 || batchActionBusy}
                    aria-expanded={moreCategoriesOpen}
                  >
                    更多
                  </button>
                  {moreCategoriesOpen && (
                    <div className="batch-action-bar-menu" role="menu">
                      {extraCategories.map((category) => (
                        <button
                          key={category.id}
                          className="batch-action-bar-menu-item"
                          onClick={() => void handleBatchCategory(category.id)}
                          disabled={batchActionBusy}
                          title={`将选中文件标记为「${category.name}」`}
                        >
                          {category.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {onCreateOrganizeCategory && (
                <form
                  className="batch-action-bar-create"
                  onSubmit={(event) => { event.preventDefault(); void handleCreateBatchCategory(); }}
                >
                  <input
                    value={newBatchCategoryName}
                    onChange={(event) => setNewBatchCategoryName(event.target.value)}
                    aria-label="新建整理分类名称"
                    placeholder="新建分类…"
                    maxLength={80}
                  />
                  <button type="submit" disabled={!newBatchCategoryName.trim()} title="新建分类">
                    <Plus size={14} />
                  </button>
                </form>
              )}
            </>
          )}
          {onCompressVideos && hasSelectedVideo && (
            <button
              className="batch-action-bar-secondary"
              onClick={() => {
                const targets = videos.filter((video) => selectedIds.has(video.id) && isVideoFile(video.ext));
                if (targets.length === 0) return;
                updateSelectionMode(false);
                updateSelectedIds(new Set());
                setMoreCategoriesOpen(false);
                onCompressVideos(targets);
              }}
              disabled={selectedIds.size === 0 || batchActionBusy}
              title="将所选视频加入高画质压缩队列"
            >
              压缩所选视频
            </button>
          )}
          {showFavorited && (
            <button
              className="batch-action-bar-danger"
              onClick={handleBatchFavoriteAction}
              disabled={selectedIds.size === 0 || batchActionBusy}
            >
              移出收藏
            </button>
          )}
          <button
            className="batch-action-bar-cancel"
            onClick={() => { updateSelectionMode(false); updateSelectedIds(new Set()); setMoreCategoriesOpen(false); }}
            disabled={batchActionBusy}
          >
            取消
          </button>
        </div>
      )}
      {stampMode && !selectionMode && (
        <div
          className="batch-action-bar stamp-action-bar"
          aria-label="印章分类栏"
          onClick={(event) => event.stopPropagation()}
        >
          <span className={`stamp-active-badge${armedStampCategory ? '' : ' is-eraser'}`}>
            {armedStampCategory ? <Stamp size={14} strokeWidth={2.2} /> : <Eraser size={14} strokeWidth={2.2} />}
            <span className="stamp-active-badge-label">当前印章</span>
            <strong>{armedStampCategory ? armedStampCategory.name : '清除分类'}</strong>
            {stampedCount > 0 && <span className="stamp-action-bar-tally">· 已标 {stampedCount}</span>}
          </span>
          {stampVisibleCategories.map((category, index) => (
            <button
              key={category.id}
              className={`batch-action-bar-category stamp-brush-pill${stampCategoryId === category.id ? ' is-armed' : ''}`}
              aria-pressed={stampCategoryId === category.id}
              onClick={() => { onStampCategoryChange?.(category.id); setStampMoreOpen(false); }}
              title={`切换印章为「${category.name}」（快捷键 ${index + 1}），Alt+点击卡片临时播放`}
            >
              <span className="stamp-key-index" aria-hidden="true">{index + 1}</span>
              {category.name}
            </button>
          ))}
          {stampExtraCategories.length > 0 && (
            <div className="batch-action-bar-more">
              <button
                className={`batch-action-bar-secondary${stampExtraCategories.some((c) => c.id === stampCategoryId) ? ' is-armed' : ''}`}
                onClick={() => setStampMoreOpen((open) => !open)}
                aria-expanded={stampMoreOpen}
              >
                更多
              </button>
              {stampMoreOpen && (
                <div className="batch-action-bar-menu" role="menu">
                  {stampExtraCategories.map((category) => (
                    <button
                      key={category.id}
                      className={`batch-action-bar-menu-item${stampCategoryId === category.id ? ' is-armed' : ''}`}
                      onClick={() => { onStampCategoryChange?.(category.id); setStampMoreOpen(false); }}
                    >
                      {category.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button
            className={`batch-action-bar-category stamp-brush-pill stamp-eraser-pill${stampCategoryId == null ? ' is-armed' : ''}`}
            aria-pressed={stampCategoryId == null}
            onClick={() => { onStampCategoryChange?.(null); setStampMoreOpen(false); }}
            title="点击卡片清除其整理分类"
          >
            <Eraser size={13} strokeWidth={1.9} /><span>清除分类</span>
          </button>
          {onCreateOrganizeCategory && (
            <form
              className="batch-action-bar-create"
              onSubmit={(event) => { event.preventDefault(); void handleCreateStampCategory(); }}
            >
              <input
                value={newStampCategoryName}
                onChange={(event) => setNewStampCategoryName(event.target.value)}
                aria-label="新建印章分类名称"
                placeholder="新建分类…"
                maxLength={80}
              />
              <button type="submit" disabled={!newStampCategoryName.trim()} title="新建并选中分类">
                <Plus size={14} />
              </button>
            </form>
          )}
          <button
            className="batch-action-bar-cancel"
            onClick={() => { onStampModeChange?.(false); setStampMoreOpen(false); }}
            title="退出印章分类模式 (Esc)"
          >
            退出
          </button>
        </div>
      )}
    </div>
  );
}
