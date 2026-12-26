import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import {
  applyDragFlipVisuals,
  BOOK_FLIP_DURATION_MS,
  type PageFlipState,
  type ReaderTheme,
  type ReadMode,
} from './textReaderUtils';

interface UseTextReaderBookFlipOptions {
  theme: ReaderTheme;
  readMode: ReadMode;
  spread: 1 | 2;
  loading: boolean;
  error: string | null;
  showToc: boolean;
  typographyOpen: boolean;
  page: number;
  pageCount: number;
  pageStep: number;
  safeChunk: number;
  lastChunk: number;
  columnsRef: RefObject<HTMLDivElement | null>;
  setPage: (page: number) => void;
  prevPage: () => void;
  nextPage: () => void;
}

export function useTextReaderBookFlip({
  theme,
  readMode,
  spread,
  loading,
  error,
  showToc,
  typographyOpen,
  page,
  pageCount,
  pageStep,
  safeChunk,
  lastChunk,
  columnsRef,
  setPage,
  prevPage,
  nextPage,
}: UseTextReaderBookFlipOptions) {
  const [pageFlip, setPageFlip] = useState<PageFlipState | null>(null);
  const flipLayerRef = useRef<HTMLDivElement>(null);
  const flipUnderHostRef = useRef<HTMLDivElement>(null);
  const flipStaticHostRef = useRef<HTMLDivElement>(null);
  const flipFrontHostRef = useRef<HTMLDivElement>(null);
  const flipBackHostRef = useRef<HTMLDivElement>(null);
  const flipIdRef = useRef(0);
  const flipMountedIdRef = useRef(0);
  const flipTimerRef = useRef<number | null>(null);
  const dragTweenRafRef = useRef<number | null>(null);
  const suppressStageClickRef = useRef(false);
  const dragSessionRef = useRef<{
    pointerId: number;
    direction: 'next' | 'prev';
    startX: number;
    startY: number;
    stageWidth: number;
    lastX: number;
    lastTime: number;
    velocity: number;
    engaged: boolean;
    progress: number;
    targetPage: number | null;
    crossChunk: boolean;
  } | null>(null);

  const cancelDragTween = useCallback(() => {
    if (dragTweenRafRef.current != null) {
      cancelAnimationFrame(dragTweenRafRef.current);
      dragTweenRafRef.current = null;
    }
    dragSessionRef.current = null;
  }, []);

  const clearBookFlip = useCallback(() => {
    cancelDragTween();
    setPageFlip(null);
  }, [cancelDragTween]);

  // 将翻页前后两张多栏文本快照注入 3D 书页前后表面（位于 relayout 之后，确保跨块或末页定位已在绘制前同步落定）
  useLayoutEffect(() => {
    if (!pageFlip) {
      flipMountedIdRef.current = 0;
      return;
    }
    if (pageFlip.mode === 'drag' && pageFlip.commitPage != null && page === pageFlip.commitPage) {
      setPageFlip(null);
      return;
    }
    if (flipMountedIdRef.current !== pageFlip.id) {
      flipMountedIdRef.current = pageFlip.id;
      if (flipStaticHostRef.current) {
        const staticNode = pageFlip.oldClone.cloneNode(true) as HTMLElement;
        staticNode.style.transition = 'none';
        flipStaticHostRef.current.replaceChildren(staticNode);
      }
      if (flipFrontHostRef.current) {
        const frontNode = pageFlip.oldClone.cloneNode(true) as HTMLElement;
        frontNode.style.transition = 'none';
        flipFrontHostRef.current.replaceChildren(frontNode);
      }
      if (pageFlip.mode === 'drag' && pageFlip.targetClone) {
        if (flipUnderHostRef.current) {
          const underNode = pageFlip.targetClone.cloneNode(true) as HTMLElement;
          underNode.style.transition = 'none';
          flipUnderHostRef.current.replaceChildren(underNode);
        }
        if (flipBackHostRef.current) {
          const backNode = pageFlip.targetClone.cloneNode(true) as HTMLElement;
          backNode.style.transition = 'none';
          flipBackHostRef.current.replaceChildren(backNode);
        }
        applyDragFlipVisuals(flipLayerRef.current, pageFlip.direction, dragSessionRef.current?.progress ?? 0);
      }
    }
    if (pageFlip.mode === 'auto' && safeChunk === pageFlip.targetChunk && columnsRef.current && flipBackHostRef.current) {
      const backNode = columnsRef.current.cloneNode(true) as HTMLElement;
      backNode.style.transition = 'none';
      backNode.style.transform = `translateX(${-page * pageStep}px)`;
      flipBackHostRef.current.replaceChildren(backNode);
    }
  }, [pageFlip, page, pageStep, safeChunk, columnsRef]);

  useEffect(() => {
    if (flipTimerRef.current != null) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
    if (!pageFlip || pageFlip.mode !== 'auto') return;
    const activeId = pageFlip.id;
    flipTimerRef.current = window.setTimeout(() => {
      flipTimerRef.current = null;
      setPageFlip((current) => (current?.id === activeId ? null : current));
    }, BOOK_FLIP_DURATION_MS + 120);
    return () => {
      if (flipTimerRef.current != null) {
        window.clearTimeout(flipTimerRef.current);
        flipTimerRef.current = null;
      }
    };
  }, [pageFlip]);

  useEffect(() => () => { cancelDragTween(); }, [cancelDragTween]);

  // 纸张 + 横向双页模式下启动实体 3D 翻书动画（减弱动态效果时自动跳过）
  const startBookFlip = useCallback((direction: 'next' | 'prev', targetChunk: number) => {
    if (theme !== 'paper' || readMode !== 'horizontal' || spread !== 2 || loading || error) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const cols = columnsRef.current;
    if (!cols) return;
    cancelDragTween();
    const oldClone = cols.cloneNode(true) as HTMLElement;
    oldClone.style.transition = 'none';
    oldClone.style.transform = `translateX(${-page * pageStep}px)`;
    flipIdRef.current += 1;
    setPageFlip({ id: flipIdRef.current, mode: 'auto', direction, oldClone, targetChunk });
  }, [theme, readMode, spread, loading, error, page, pageStep, columnsRef, cancelDragTween]);

  // 纸张 + 横向双页：鼠标按住左右外缘 28% 区域拖动即可跟手 3D 翻书
  const handleStagePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || loading || error || showToc || typographyOpen) return;
    if (theme !== 'paper' || readMode !== 'horizontal' || spread !== 2) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (event.target instanceof Element && event.target.closest('button, a, input, mark')) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    let direction: 'next' | 'prev' | null = null;
    let targetPage: number | null = null;
    let crossChunk = false;
    if (ratio >= 0.72) {
      if (page < pageCount - 1) { direction = 'next'; targetPage = page + 1; }
      else if (safeChunk < lastChunk) { direction = 'next'; crossChunk = true; }
    } else if (ratio <= 0.28) {
      if (page > 0) { direction = 'prev'; targetPage = page - 1; }
      else if (safeChunk > 0) { direction = 'prev'; crossChunk = true; }
    }
    if (!direction) return;
    cancelDragTween();
    dragSessionRef.current = {
      pointerId: event.pointerId,
      direction,
      startX: event.clientX,
      startY: event.clientY,
      stageWidth: rect.width,
      lastX: event.clientX,
      lastTime: performance.now(),
      velocity: 0,
      engaged: false,
      progress: 0,
      targetPage,
      crossChunk,
    };
  }, [loading, error, showToc, typographyOpen, theme, readMode, spread, page, pageCount, safeChunk, lastChunk, cancelDragTween]);

  const handleStagePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    const signedDx = session.direction === 'next' ? -dx : dx;
    if (!session.engaged) {
      if (signedDx < 10 || Math.abs(dy) > Math.abs(dx) * 1.15) return;
      session.engaged = true;
      suppressStageClickRef.current = true;
      window.getSelection()?.removeAllRanges();
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      if (!session.crossChunk && session.targetPage != null && columnsRef.current) {
        const oldClone = columnsRef.current.cloneNode(true) as HTMLElement;
        oldClone.style.transition = 'none';
        oldClone.style.transform = `translateX(${-page * pageStep}px)`;
        const targetClone = columnsRef.current.cloneNode(true) as HTMLElement;
        targetClone.style.transition = 'none';
        targetClone.style.transform = `translateX(${-session.targetPage * pageStep}px)`;
        flipIdRef.current += 1;
        setPageFlip({
          id: flipIdRef.current,
          mode: 'drag',
          direction: session.direction,
          oldClone,
          targetClone,
          targetChunk: safeChunk,
        });
      }
    }
    const now = performance.now();
    const dt = Math.max(1, now - session.lastTime);
    const stepDelta = session.direction === 'next' ? session.lastX - event.clientX : event.clientX - session.lastX;
    session.velocity = stepDelta / dt;
    session.lastX = event.clientX;
    session.lastTime = now;
    const span = Math.max(240, session.stageWidth * 0.72);
    const nextProgress = Math.max(0, Math.min(1, signedDx / span));
    session.progress = nextProgress;
    if (!session.crossChunk) {
      applyDragFlipVisuals(flipLayerRef.current, session.direction, nextProgress);
    }
  }, [columnsRef, page, pageStep, safeChunk]);

  const finishStageDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>, canceled: boolean) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    dragSessionRef.current = null;
    if (session.engaged) {
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    }
    if (!session.engaged) return;
    const recentVelocity = performance.now() - session.lastTime <= 80 ? session.velocity : 0;
    const shouldCommit = !canceled && (session.progress >= 0.36 || (recentVelocity >= 0.45 && session.progress >= 0.08));
    if (session.crossChunk) {
      if (shouldCommit) {
        if (session.direction === 'next') nextPage();
        else prevPage();
      }
      return;
    }
    const fromP = session.progress;
    const toP = shouldCommit ? 1 : 0;
    const targetPage = session.targetPage;
    const direction = session.direction;
    const duration = Math.max(160, Math.round(Math.abs(toP - fromP) * (shouldCommit ? 420 : 340)));
    const startAt = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startAt) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const currentP = fromP + (toP - fromP) * eased;
      applyDragFlipVisuals(flipLayerRef.current, direction, currentP);
      if (t < 1) {
        dragTweenRafRef.current = requestAnimationFrame(tick);
        return;
      }
      dragTweenRafRef.current = null;
      if (shouldCommit && targetPage != null) {
        setPageFlip((current) => (current && current.mode === 'drag' ? { ...current, commitPage: targetPage } : null));
        setPage(targetPage);
      } else {
        setPageFlip(null);
      }
    };
    dragTweenRafRef.current = requestAnimationFrame(tick);
  }, [nextPage, prevPage, setPage]);

  const finishAutoFlip = useCallback((doneId: number) => {
    setPageFlip((current) => (current?.id === doneId ? null : current));
  }, []);

  return {
    pageFlip,
    setPageFlip,
    flipLayerRef,
    flipUnderHostRef,
    flipStaticHostRef,
    flipFrontHostRef,
    flipBackHostRef,
    suppressStageClickRef,
    clearBookFlip,
    startBookFlip,
    finishAutoFlip,
    handleStagePointerDown,
    handleStagePointerMove,
    finishStageDrag,
  };
}
