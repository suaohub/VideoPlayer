import { useCallback, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type MutableRefObject, type RefObject } from 'react';
import type { LibraryViewMode, OrganizeCategory, Video } from '../types';
import type { CardLayout } from '../masonry';
import { findTarget, keysToDir, type Rect } from '../spatialNav';

const CONTENT_PADDING = 16;
const VERTICAL_REPEAT_DELAY = 420;
const VERTICAL_REPEAT_INTERVAL = 190;
type MoveBehavior = 'auto' | 'smooth' | 'linear';

interface UseVideoGridKeyboardNavOptions {
  videos: Video[];
  layouts: CardLayout[];
  hiddenIds: Set<number>;
  viewMode: LibraryViewMode;
  containerRef: RefObject<HTMLDivElement | null>;
  scrollAnimation: MutableRefObject<number | null>;
  pendingListFocus: MutableRefObject<number | null>;
  focusedIndexRef: MutableRefObject<number>;
  focusedVideoIdRef: MutableRefObject<number | null>;
  setFocusedIndex: (index: number) => void;
  videosRef: MutableRefObject<Video[]>;
  onPlayRef: MutableRefObject<(video: Video) => void>;
  selectionModeRef: MutableRefObject<boolean>;
  stampModeRef: MutableRefObject<boolean>;
  onStampModeChangeRef: MutableRefObject<((active: boolean) => void) | undefined>;
  onStampCategoryChangeRef: MutableRefObject<((categoryId: number | null) => void) | undefined>;
  activeOrganizeCategoriesRef: MutableRefObject<OrganizeCategory[]>;
  handleStampVideoRef: MutableRefObject<(video: Video) => Promise<void>>;
  lastPointerPos: MutableRefObject<{ x: number; y: number } | null>;
  pointerFocusSuppressedUntilRef: MutableRefObject<number>;
  focusTargetVideoId: number | null;
  onFocusTargetHandled?: () => void;
  canActivateKeyboard: () => boolean;
  handleToggleSelect: (videoId: number, event?: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;
  updateSelectionMode: (next: boolean) => void;
  updateSelectedIds: (next: Set<number> | ((prev: Set<number>) => Set<number>)) => void;
  onMarkForDeletion?: (videoId: number) => void;
}

export function useVideoGridKeyboardNav({
  videos,
  layouts,
  hiddenIds,
  viewMode,
  containerRef,
  scrollAnimation,
  pendingListFocus,
  focusedIndexRef,
  focusedVideoIdRef,
  setFocusedIndex,
  videosRef,
  onPlayRef,
  selectionModeRef,
  stampModeRef,
  onStampModeChangeRef,
  onStampCategoryChangeRef,
  activeOrganizeCategoriesRef,
  handleStampVideoRef,
  lastPointerPos,
  pointerFocusSuppressedUntilRef,
  focusTargetVideoId,
  onFocusTargetHandled,
  canActivateKeyboard,
  handleToggleSelect,
  updateSelectionMode,
  updateSelectedIds,
  onMarkForDeletion,
}: UseVideoGridKeyboardNavOptions) {
  const pressedKeys = useRef<Set<string>>(new Set());
  const comboTimer = useRef<number | null>(null);
  const verticalRepeatStartTimer = useRef<number | null>(null);
  const verticalRepeatTimer = useRef<number | null>(null);
  const heldVerticalKey = useRef<'ArrowUp' | 'ArrowDown' | null>(null);
  const onMarkForDeletionRef = useRef(onMarkForDeletion);
  onMarkForDeletionRef.current = onMarkForDeletion;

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
  }, [layouts, hiddenIds, focusedIndexRef, focusedVideoIdRef, setFocusedIndex]);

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
  }, [layouts, hiddenIds, containerRef]);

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
  }, [layouts, containerRef, scrollAnimation]);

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
  }, [videos, hiddenIds, focusedIndexRef, focusedVideoIdRef, setFocusedIndex]);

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
  }, [focusTargetVideoId, videos, hiddenIds, scrollIntoView, onFocusTargetHandled, pointerFocusSuppressedUntilRef, lastPointerPos, pendingListFocus, focusedVideoIdRef, focusedIndexRef, setFocusedIndex]);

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
  }, [videos, hiddenIds, scrollIntoView, getLayoutRects, viewMode, pendingListFocus, focusedVideoIdRef, focusedIndexRef, setFocusedIndex]);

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
      } else if (e.key === 'Delete' && onMarkForDeletionRef.current) {
        const current = focusedIndexRef.current;
        const currentVideos = videosRef.current;
        if (current >= 0 && currentVideos[current]) {
          onMarkForDeletionRef.current(currentVideos[current].id);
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
  }, [
    move,
    startVerticalRepeat,
    stopVerticalRepeat,
    updateSelectionMode,
    updateSelectedIds,
    canActivateKeyboard,
    handleToggleSelect,
    focusedIndexRef,
    videosRef,
    selectionModeRef,
    stampModeRef,
    handleStampVideoRef,
    onPlayRef,
    onStampModeChangeRef,
    onStampCategoryChangeRef,
    activeOrganizeCategoriesRef,
    scrollAnimation,
  ]);
}
