import { useRef, useState, useEffect, useCallback, useLayoutEffect, useMemo } from 'react';
import type { MouseEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Film } from 'lucide-react';
import { OrganizeCategory, Video, LibraryViewMode } from '../types';
import { api } from '../api';
import { findTarget, keysToDir, Rect } from '../spatialNav';
import { computeMasonry, type CardLayout } from '../masonry';
import { computeListLayout, visibleListRange } from '../listLayout';
import { isAudioFile, isComicExt, isTextFile, isVideoFile } from '../media';
import { VideoCard } from './VideoCard';
import { VideoListRow } from './VideoListRow';
import {
  BatchActionBar,
  CategoryTooltipPortal,
  StampActionBar,
  VideoContextMenuPortal,
} from './VideoGridOverlays';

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
  // 入场动效单向门闩：仅在目录/视图切换后的首个 520ms 且未发生滚动时启用，
  // 防止滚动到底再滚回顶部或虚拟化重挂载卡片时反复重播入场动画。
  const [isEntering, setIsEntering] = useState(true);
  const isEnteringRef = useRef(true);
  isEnteringRef.current = isEntering;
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
    isEnteringRef.current = true;
    setIsEntering(true);
    const timer = window.setTimeout(() => {
      isEnteringRef.current = false;
      setIsEntering(false);
    }, 520);
    return () => window.clearTimeout(timer);
  }, [contentTransitionKey, viewMode]);

  // 追踪 scroll 位置（按 SCROLL_BUCKET 分桶更新，显著减少滚动期无效重渲染）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onScroll = () => {
      if (isEnteringRef.current && el.scrollTop > 0) {
        isEnteringRef.current = false;
        setIsEntering(false);
      }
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
      <div key={`${contentTransitionKey}-${viewMode}`} className={`video-grid-content${viewMode === 'list' ? ' video-grid-content-list' : ''}${isEntering ? ' is-entering' : ''}`}>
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
              animationDelay={isEntering ? Math.min(index, 18) * 16 : 0}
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
                animationDelay={isEntering ? Math.min(i, 18) * 16 : 0}
              />
            );
          })}
          {categoryTooltipEnabled && !stampMode && categoryTooltipTarget && (
            <CategoryTooltipPortal
              targetVideo={videos.find((video) => video.id === categoryTooltipTarget.videoId) ?? categoryTooltipTarget.video}
              rect={categoryTooltipTarget.rect}
              tooltipElRef={categoryTooltipElRef}
              activeOrganizeCategories={activeOrganizeCategories}
              categoryActionBusy={categoryActionBusy}
              onClearHideTimer={clearCategoryTooltipHideTimer}
              onScheduleHide={scheduleCategoryTooltipHide}
              onApplyCategory={(videoId, categoryId, rect) => {
                void applyCategoryFromTooltip(videoId, categoryId, rect);
              }}
              canCreateCategory={Boolean(onCreateOrganizeCategory)}
              tooltipCreateOpen={tooltipCreateOpen}
              setTooltipCreateOpen={setTooltipCreateOpen}
              tooltipCreateInputRef={tooltipCreateInputRef}
              newTooltipCategoryName={newTooltipCategoryName}
              setNewTooltipCategoryName={setNewTooltipCategoryName}
              creatingTooltipCategory={creatingTooltipCategory}
              onCreateTooltipCategory={(videoId, rect) => {
                void handleCreateTooltipCategory(videoId, rect);
              }}
            />
          )}
          {contextMenu && (
            <VideoContextMenuPortal
              video={contextMenu.video}
              x={contextMenu.x}
              y={contextMenu.y}
              onCompressVideo={onCompressVideo}
              onClose={() => setContextMenu(null)}
            />
          )}
        </div>
      )}
      </div>
      {selectionMode && (onBatchSetOrganizeCategory || showFavorited) && (
        <BatchActionBar
          selectedCount={selectedIds.size}
          batchActionBusy={batchActionBusy}
          showFavorited={showFavorited}
          hasSelectedVideo={hasSelectedVideo}
          canBatchCategorize={Boolean(onBatchSetOrganizeCategory)}
          visibleCategoryButtons={visibleCategoryButtons}
          extraCategories={extraCategories}
          moreCategoriesOpen={moreCategoriesOpen}
          setMoreCategoriesOpen={setMoreCategoriesOpen}
          canCreateCategory={Boolean(onCreateOrganizeCategory)}
          newBatchCategoryName={newBatchCategoryName}
          setNewBatchCategoryName={setNewBatchCategoryName}
          canCompressVideos={Boolean(onCompressVideos)}
          onSelectAll={() => updateSelectedIds(new Set(selectableIds))}
          onBatchCategory={(categoryId) => { void handleBatchCategory(categoryId); }}
          onCreateBatchCategory={() => { void handleCreateBatchCategory(); }}
          onCompressSelected={() => {
            const targets = videos.filter((video) => selectedIds.has(video.id) && isVideoFile(video.ext));
            if (targets.length === 0) return;
            updateSelectionMode(false);
            updateSelectedIds(new Set());
            setMoreCategoriesOpen(false);
            onCompressVideos?.(targets);
          }}
          onBatchUnfavorite={handleBatchFavoriteAction}
          onCancel={() => { updateSelectionMode(false); updateSelectedIds(new Set()); setMoreCategoriesOpen(false); }}
        />
      )}
      {stampMode && !selectionMode && (
        <StampActionBar
          armedStampCategory={armedStampCategory}
          stampedCount={stampedCount}
          stampCategoryId={stampCategoryId}
          stampVisibleCategories={stampVisibleCategories}
          stampExtraCategories={stampExtraCategories}
          stampMoreOpen={stampMoreOpen}
          setStampMoreOpen={setStampMoreOpen}
          canCreateCategory={Boolean(onCreateOrganizeCategory)}
          newStampCategoryName={newStampCategoryName}
          setNewStampCategoryName={setNewStampCategoryName}
          onSelectCategory={(categoryId) => onStampCategoryChange?.(categoryId)}
          onCreateStampCategory={() => { void handleCreateStampCategory(); }}
          onExit={() => onStampModeChange?.(false)}
        />
      )}
    </div>
  );
}
