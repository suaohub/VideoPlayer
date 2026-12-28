import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { Video } from '../types';
import { isVideoFile } from '../media';

export interface CategoryTooltipRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface CategoryTooltipTarget {
  video: Video;
  videoId: number;
  element: HTMLDivElement;
  rect: CategoryTooltipRect;
}

interface UseVideoGridCategoryTooltipOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  cardEls: MutableRefObject<Map<number, HTMLDivElement | null>>;
  videosRef: MutableRefObject<Video[]>;
  categoryTooltipEnabled: boolean;
  allowNonVideoTooltip?: boolean;
  selectionMode: boolean;
  stampMode: boolean;
  categoryActionBusy: boolean;
  setCategoryActionBusy: (busy: boolean) => void;
  onSetOrganizeCategory?: (videoId: number, categoryId: number | null) => void | Promise<boolean | void>;
  onCreateOrganizeCategory?: (name: string) => void | Promise<unknown>;
}

export function useVideoGridCategoryTooltip({
  containerRef,
  cardEls,
  videosRef,
  categoryTooltipEnabled,
  allowNonVideoTooltip = false,
  selectionMode,
  stampMode,
  categoryActionBusy,
  setCategoryActionBusy,
  onSetOrganizeCategory,
  onCreateOrganizeCategory,
}: UseVideoGridCategoryTooltipOptions) {
  const [tooltipCreateOpen, setTooltipCreateOpen] = useState(false);
  const [newTooltipCategoryName, setNewTooltipCategoryName] = useState('');
  const [creatingTooltipCategory, setCreatingTooltipCategory] = useState(false);
  const tooltipCreateOpenRef = useRef(false);
  tooltipCreateOpenRef.current = tooltipCreateOpen;
  const tooltipCreateInputRef = useRef<HTMLInputElement | null>(null);
  const categoryTooltipElRef = useRef<HTMLDivElement | null>(null);
  const [categoryTooltipTarget, setCategoryTooltipTarget] = useState<CategoryTooltipTarget | null>(null);
  const categoryTooltipHideTimer = useRef<number | null>(null);
  const categoryTooltipSyncFrame = useRef<number | null>(null);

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
    if (!allowNonVideoTooltip && !isVideoFile(video.ext)) {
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
  }, [allowNonVideoTooltip, clearCategoryTooltipHideTimer, stopCategoryTooltipSync, syncCategoryTooltip]);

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
  }, [cardEls, videosRef, showCategoryTooltip]);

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
  }, [categoryActionBusy, setCategoryActionBusy, continueCategoryTooltip, onSetOrganizeCategory, videosRef]);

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

  const handleCreateTooltipCategory = useCallback(async (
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
  }, [newTooltipCategoryName, onCreateOrganizeCategory, creatingTooltipCategory, categoryActionBusy, applyCategoryFromTooltip]);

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
    if (!selectionMode && !stampMode) return;
    clearCategoryTooltipHideTimer();
    stopCategoryTooltipSync();
    setCategoryTooltipTarget(null);
  }, [selectionMode, stampMode, clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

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
  }, [categoryTooltipTarget, containerRef, refreshCategoryTooltipPosition, clearCategoryTooltipHideTimer, stopCategoryTooltipSync]);

  return {
    categoryTooltipTarget,
    categoryTooltipElRef,
    tooltipCreateOpen,
    setTooltipCreateOpen,
    tooltipCreateInputRef,
    newTooltipCategoryName,
    setNewTooltipCategoryName,
    creatingTooltipCategory,
    clearCategoryTooltipHideTimer,
    showCategoryTooltip,
    scheduleCategoryTooltipHide,
    applyCategoryFromTooltip,
    handleCreateTooltipCategory,
  };
}
