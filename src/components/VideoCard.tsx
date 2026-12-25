import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../api';
import { CARD_INFO_HEIGHT } from '../masonry';
import { isAudioFile, isComicExt, isTextFile, isVideoFile } from '../media';
import type { OrganizeCategory, Video } from '../types';
import { formatDuration, formatMediaSpecs, formatSize, Thumb } from './VideoGridThumb';

export interface VideoCardProps {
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

export const VideoCard = memo(function VideoCard({
  video,
  animationDelay,
  x,
  y,
  width,
  height,
  focused,
  animate,
  onFocus,
  onPlay,
  onToggleFavorite,
  onRegenerateThumbnail,
  regenerating,
  cardRef,
  selectionMode,
  selectionDisabled,
  isSelected,
  onToggleSelect,
  stampMode,
  stampCategoryId,
  stampCategoryName,
  onStamp,
  organizeCategories,
  onCategoryTooltipEnter,
  onCategoryTooltipLeave,
  hoverPreviewEnabled = true,
  onContextMenu,
  lastPointerPosRef,
  pointerFocusSuppressedUntilRef,
}: VideoCardProps) {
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
          {stampMode && hover && (
            <div className={`video-card-stamp-hint${stampMatched || stampCategoryId == null ? ' is-clear' : ''}`}>
              {stampCategoryId == null
                ? (video.organize_category_id != null ? '× 清除分类' : '已未分类')
                : stampMatched
                  ? `× 取消「${stampCategoryName}」`
                  : `+ ${stampCategoryName}`}
            </div>
          )}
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
