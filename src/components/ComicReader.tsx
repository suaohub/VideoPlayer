import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ArrowLeftRight, BookMarked, BookOpen, ChevronLeft, ChevronRight, Columns2, Expand, Eye, EyeOff, List, Loader2, Maximize, Minimize, PanelLeftClose, ScrollText, Search, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Video } from '../types';
import type { ComicBook } from '../comics';
import { api } from '../api';
import './ComicReader.css';

interface ComicReaderProps {
  video: Video;
  playlist?: Video[];
  onSelectComic?: (comic: Video) => void;
  onClose: () => void;
}
type ReadingMode = 'scroll' | 'single' | 'double';

// 计算双页模式在是否启用「封面单页」时的跨页范围与前后步进位置
function getDoubleSpreadSlice(total: number, page: number, coverOffset: boolean): { start: number; count: number } {
  if (total <= 0) return { start: 0, count: 0 };
  const clamped = Math.max(0, Math.min(page, total - 1));
  if (coverOffset && clamped === 0) return { start: 0, count: 1 };
  const start = coverOffset
    ? (clamped % 2 === 1 ? clamped : Math.max(1, clamped - 1))
    : (clamped % 2 === 0 ? clamped : Math.max(0, clamped - 1));
  return { start, count: Math.min(2, total - start) };
}

function getLastDoubleSpreadStart(total: number, coverOffset: boolean): number {
  if (total <= 1) return 0;
  if (coverOffset) return total % 2 === 0 ? total - 1 : total - 2;
  return total % 2 === 0 ? total - 2 : total - 1;
}

function ComicPageImage({ url, alt, root, zoom, loading, fetchPriority, onError }: {
  url: string;
  alt: string;
  root: Element | null;
  zoom: number;
  loading: 'lazy' | 'eager';
  fetchPriority: 'auto' | 'high';
  onError: () => void;
}) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [cachedUrl, setCachedUrl] = useState<string | null>(null);
  const [failedCachedUrl, setFailedCachedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (zoom > 1) return;
    let active = true;
    let requested = false;
    let observer: IntersectionObserver | null = null;
    const prepareCache = () => {
      if (requested) return;
      requested = true;
      void api.getComicReadingCache(url).then(result => {
        if (active && result) setCachedUrl(result);
      }).catch(() => {});
    };

    if (typeof IntersectionObserver === 'undefined') {
      prepareCache();
    } else {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect();
          prepareCache();
        }
      }, { root, rootMargin: '140% 0px' });
      const target = imageRef.current?.closest('.comic-page-frame') ?? imageRef.current;
      if (target) observer.observe(target);
      else prepareCache();
    }

    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [root, url, zoom]);

  const displayCached = zoom <= 1 && cachedUrl !== null && cachedUrl !== failedCachedUrl;
  return <img
    ref={imageRef}
    className="comic-page"
    src={displayCached ? cachedUrl : url}
    alt={alt}
    loading={loading}
    decoding="async"
    fetchPriority={fetchPriority}
    draggable={false}
    data-reading-cache={displayCached ? 'true' : undefined}
    onError={() => {
      if (displayCached && cachedUrl) {
        setFailedCachedUrl(cachedUrl);
        return;
      }
      onError();
    }}
  />;
}

export function ComicReader({ video, playlist, onSelectComic, onClose }: ComicReaderProps) {
  const [book, setBook] = useState<ComicBook | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [chapterIndex, setChapterIndex] = useState(0);
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<ReadingMode>('scroll');
  const [rtl, setRtl] = useState(false);
  const [coverOffset, setCoverOffset] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [chapterQuery, setChapterQuery] = useState('');
  const [width, setWidth] = useState(860);
  const [zoom, setZoom] = useState(1);
  const [fitHeight, setFitHeight] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [imageError, setImageError] = useState('');
  const [panning, setPanning] = useState(false);
  const [folderComics, setFolderComics] = useState<Video[] | null>(null);
  const [continuePromptVisible, setContinuePromptVisible] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const activeChapterBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrollTargetRef = useRef<number | null>(null);
  const wheelFlipUntilRef = useRef(0);
  const continuePromptTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
    engaged: boolean;
  } | null>(null);
  const settingKey = `comic:pos:${video.id}`;
  const zoomSettingKey = `comic:zoom:${video.id}`;
  const chapter = book?.chapters[chapterIndex];
  const pages = chapter?.pages ?? [];
  const doubleSlice = mode === 'double'
    ? getDoubleSpreadSlice(pages.length, page, coverOffset)
    : { start: page, count: 1 };
  const visibleStart = mode === 'double' ? doubleSlice.start : page;
  const visibleCount = mode === 'double' ? doubleSlice.count : 1;
  const spread = mode === 'double' ? visibleCount : 1;
  const totalPages = book?.chapters.reduce((total, item) => total + item.pages.length, 0) ?? 0;
  const precedingPages = book?.chapters.slice(0, chapterIndex).reduce((total, item) => total + item.pages.length, 0) ?? 0;
  const progress = totalPages ? Math.round((precedingPages + visibleStart + visibleCount) / totalPages * 100) : 0;

  // 若从概览页或单本入口打开，自动查询同目录漫画列表以支持末尾连读下一本
  useEffect(() => {
    if ((playlist && playlist.length > 1) || video.folder_id == null) {
      setFolderComics(null);
      return;
    }
    let active = true;
    void api.getVideos({ folderId: video.folder_id, mediaType: 'comic', sortBy: 'name', sortDir: 'asc' })
      .then((items) => {
        if (!active) return;
        const valid = items.filter((item) => item.marked_for_deletion !== 1);
        if (valid.length > 1) setFolderComics(valid);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [playlist, video.folder_id]);

  const effectiveComicList = useMemo(() => {
    if (playlist && playlist.length > 1) return playlist;
    if (folderComics && folderComics.length > 1) return folderComics;
    return [video];
  }, [playlist, folderComics, video]);

  const nextComic = useMemo(() => {
    if (!onSelectComic || effectiveComicList.length <= 1) return null;
    const idx = effectiveComicList.findIndex((item) => item.path === video.path);
    if (idx < 0 || idx >= effectiveComicList.length - 1) return null;
    return effectiveComicList[idx + 1];
  }, [onSelectComic, effectiveComicList, video.path]);

  const filteredChapters = useMemo(() => {
    const list = (book?.chapters ?? []).map((item, index) => ({ item, index }));
    const needle = chapterQuery.trim().toLowerCase();
    if (!needle) return list;
    return list.filter(({ item, index }) => (
      item.name.toLowerCase().includes(needle) || String(index + 1).includes(needle)
    ));
  }, [book?.chapters, chapterQuery]);

  const clearContinuePrompt = useCallback(() => {
    if (continuePromptTimerRef.current != null) {
      window.clearTimeout(continuePromptTimerRef.current);
      continuePromptTimerRef.current = null;
    }
    setContinuePromptVisible(false);
  }, []);

  useEffect(() => () => {
    if (continuePromptTimerRef.current != null) window.clearTimeout(continuePromptTimerRef.current);
  }, []);

  useEffect(() => {
    clearContinuePrompt();
    setChapterQuery('');
  }, [video.path, clearContinuePrompt]);

  useEffect(() => {
    if (sidebarOpen && activeChapterBtnRef.current) {
      activeChapterBtnRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [sidebarOpen, chapterIndex]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setBook(null);
    setError('');
    void Promise.all([
      api.getComicBook(video.path),
      api.getSetting(settingKey),
      api.getSetting('comicReadingMode'),
      api.getSetting('comicPageWidth'),
      api.getSetting(zoomSettingKey),
      api.getSetting('comicReadingRtl'),
      api.getSetting('comicCoverOffset'),
    ])
      .then(([result, saved, savedMode, savedWidth, savedZoom, savedRtl, savedCoverOffset]) => {
        if (!active) return;
        if (!result.success || !result.book?.chapters.length) { setError(result.error ?? '作品目录中没有图片'); return; }
        const nextBook = result.book;
        let initialChapter = Math.max(0, nextBook.chapters.findIndex(item => item.path === nextBook.initialChapterPath));
        let initialPage = 0;
        try {
          const position = JSON.parse(saved ?? '0');
          if (typeof position === 'number') initialPage = position;
          else if (position && typeof position.chapterPath === 'string') {
            initialChapter = Math.max(0, nextBook.chapters.findIndex(item => item.path === position.chapterPath));
            initialPage = Number(position.page) || 0;
          }
        } catch { /* Invalid saved data opens the first page. */ }
        initialPage = Math.max(0, Math.min(Math.floor(initialPage), nextBook.chapters[initialChapter].pages.length - 1));
        setBook(nextBook);
        setChapterIndex(initialChapter);
        setPage(initialPage);
        scrollTargetRef.current = initialPage;
        if (savedMode === 'scroll' || savedMode === 'single' || savedMode === 'double') setMode(savedMode);
        if (savedWidth && Number.isFinite(Number(savedWidth))) setWidth(Math.max(400, Math.min(1400, Number(savedWidth))));
        if (savedZoom && Number.isFinite(Number(savedZoom))) setZoom(Math.max(0.5, Math.min(2.5, Number(savedZoom))));
        else setZoom(1);
        setRtl(savedRtl === '1');
        setCoverOffset(savedCoverOffset === '1');
      }).catch(reason => { if (active) setError(String(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [video.path, settingKey, zoomSettingKey]);

  useEffect(() => {
    void api.getFullscreen().then(setFullscreen);
    return api.onFullscreenChanged(setFullscreen);
  }, []);

  useEffect(() => {
    if (loading || !chapter) return;
    void api.setSetting(settingKey, JSON.stringify({ chapterPath: chapter.path, page }));
    void api.savePlaybackProgress(video.id, precedingPages + page, totalPages, precedingPages + page + spread >= totalPages);
  }, [loading, chapter, page, precedingPages, totalPages, spread, settingKey, video.id]);

  const goChapter = useCallback((index: number, targetPage = 0) => {
    const target = book?.chapters[index];
    if (!target) return;
    const nextPage = Math.max(0, Math.min(targetPage, target.pages.length - 1));
    scrollTargetRef.current = nextPage;
    setChapterIndex(index);
    setPage(nextPage);
    setImageError('');
    if (index === chapterIndex) {
      if (mode === 'scroll') pagesRef.current?.querySelector<HTMLElement>(`[data-page="${nextPage}"]`)?.scrollIntoView({ block: 'start' });
      else viewportRef.current?.scrollTo({ top: 0 });
      scrollTargetRef.current = null;
    }
  }, [book, chapterIndex, mode]);

  const goPage = useCallback((target: number) => {
    clearContinuePrompt();
    if (target < 0 && chapterIndex > 0) {
      const prevLen = book?.chapters[chapterIndex - 1].pages.length ?? 1;
      const prevStart = mode === 'double' ? getLastDoubleSpreadStart(prevLen, coverOffset) : prevLen - 1;
      goChapter(chapterIndex - 1, prevStart);
      return;
    }
    if (target >= pages.length) {
      if (chapterIndex < (book?.chapters.length ?? 1) - 1) {
        goChapter(chapterIndex + 1);
        return;
      }
      if (nextComic && onSelectComic) {
        if (continuePromptVisible) {
          clearContinuePrompt();
          onSelectComic(nextComic);
        } else {
          setContinuePromptVisible(true);
          continuePromptTimerRef.current = window.setTimeout(() => {
            continuePromptTimerRef.current = null;
            setContinuePromptVisible(false);
          }, 4500);
        }
        return;
      }
    }
    const nextPage = Math.max(0, Math.min(target, pages.length - 1));
    setPage(nextPage);
    setImageError('');
    if (mode === 'scroll') pagesRef.current?.querySelector<HTMLElement>(`[data-page="${nextPage}"]`)?.scrollIntoView({ block: 'start' });
    else viewportRef.current?.scrollTo({ top: 0 });
  }, [book, chapterIndex, clearContinuePrompt, continuePromptVisible, coverOffset, goChapter, mode, nextComic, onSelectComic, pages.length]);

  const stepPage = useCallback((direction: -1 | 1) => {
    if (mode !== 'double') {
      goPage(page + direction);
      return;
    }
    if (direction > 0) {
      goPage(visibleStart + visibleCount);
      return;
    }
    if (visibleStart === 0) {
      goPage(-1);
      return;
    }
    if (coverOffset && visibleStart === 1) {
      goPage(0);
      return;
    }
    goPage(Math.max(coverOffset ? 1 : 0, visibleStart - 2));
  }, [coverOffset, goPage, mode, page, visibleCount, visibleStart]);

  useEffect(() => {
    const targetPage = scrollTargetRef.current;
    if (targetPage == null || loading) return;
    const frame = requestAnimationFrame(() => {
      if (mode === 'scroll') pagesRef.current?.querySelector<HTMLElement>(`[data-page="${targetPage}"]`)?.scrollIntoView({ block: 'start' });
      else viewportRef.current?.scrollTo({ top: 0 });
      scrollTargetRef.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [chapterIndex, mode, loading]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || mode !== 'scroll' || loading) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const top = viewport.getBoundingClientRect().top + 40;
        let current = 0;
        for (const element of pagesRef.current?.querySelectorAll<HTMLElement>('[data-page]') ?? []) {
          if (element.getBoundingClientRect().top <= top) current = Number(element.dataset.page);
          else break;
        }
        setPage(current);
      });
    };
    viewport.addEventListener('scroll', onScroll, { passive: true });
    return () => { viewport.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, [chapterIndex, loading, mode]);

  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);

  const closeReader = useCallback(async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const waitExit = reduced ? Promise.resolve() : new Promise(resolve => window.setTimeout(resolve, 220));
    if (await api.getFullscreen()) await api.setFullscreen(false);
    await waitExit;
    onClose();
  }, [onClose]);
  const toggleFullscreen = useCallback(async () => setFullscreen(await api.setFullscreen(!(await api.getFullscreen()))), []);

  const updateZoom = useCallback((nextValue: number | ((current: number) => number)) => {
    setZoom(current => {
      const raw = typeof nextValue === 'function' ? nextValue(current) : nextValue;
      const clamped = Math.round(Math.max(0.5, Math.min(2.5, raw)) * 100) / 100;
      void api.setSetting(zoomSettingKey, String(clamped));
      return clamped;
    });
  }, [zoomSettingKey]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault();
        updateZoom(current => current + (event.deltaY < 0 ? 0.15 : -0.15));
        return;
      }
      // 单页/双页在未放大且不需要纵向滚动时支持鼠标滚轮切页
      if (mode === 'scroll' || zoom > 1 || loading || error) return;
      if (viewport.scrollHeight > viewport.clientHeight + 6) return;
      const dominant = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(dominant) < 8) return;
      event.preventDefault();
      const now = performance.now();
      if (now < wheelFlipUntilRef.current) return;
      wheelFlipUntilRef.current = now + 260;
      stepPage(dominant > 0 ? 1 : -1);
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [error, loading, mode, stepPage, updateZoom, zoom]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(event.target.tagName)) return;
      if (event.key === 'Escape') { void closeReader(); return; }
      if (event.key.toLowerCase() === 'f') { event.preventDefault(); void toggleFullscreen(); }
      if (event.key.toLowerCase() === 'h') { event.preventDefault(); setImmersive(value => !value); return; }
      if (event.key.toLowerCase() === 'c') { event.preventDefault(); setSidebarOpen(value => !value); return; }
      if (event.key === '=' || event.key === '+') { event.preventDefault(); updateZoom(current => current + 0.15); return; }
      if (event.key === '-') { event.preventDefault(); updateZoom(current => current - 0.15); return; }
      if (event.key === '0') { event.preventDefault(); updateZoom(1); return; }
      if (event.key === 'PageUp') { event.preventDefault(); stepPage(-1); return; }
      if (event.key === 'PageDown' || (event.key === ' ' && mode !== 'scroll')) { event.preventDefault(); stepPage(1); return; }
      if (event.key === 'ArrowLeft') { event.preventDefault(); stepPage(mode === 'double' && rtl ? 1 : -1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); stepPage(mode === 'double' && rtl ? -1 : 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeReader, mode, rtl, stepPage, toggleFullscreen, updateZoom]);

  const changeMode = (next: ReadingMode) => {
    scrollTargetRef.current = page;
    setMode(next);
    void api.setSetting('comicReadingMode', next);
  };
  const toggleRtl = () => {
    setRtl(current => {
      const next = !current;
      void api.setSetting('comicReadingRtl', next ? '1' : '0');
      return next;
    });
  };
  const toggleCoverOffset = () => {
    setCoverOffset(current => {
      const next = !current;
      void api.setSetting('comicCoverOffset', next ? '1' : '0');
      return next;
    });
  };

  const handleViewportPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || zoom <= 1 || loading || error) return;
    if (event.target instanceof Element && event.target.closest('button, a, input, .comic-chapter-end')) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (viewport.scrollWidth <= viewport.clientWidth + 2 && viewport.scrollHeight <= viewport.clientHeight + 2) return;
    panStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: viewport.scrollLeft,
      startScrollTop: viewport.scrollTop,
      engaged: false,
    };
  };

  const handleViewportPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    const viewport = viewportRef.current;
    if (!pan || !viewport || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.engaged) {
      if (Math.hypot(dx, dy) < 4) return;
      pan.engaged = true;
      suppressClickRef.current = true;
      setPanning(true);
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    }
    viewport.scrollLeft = pan.startScrollLeft - dx;
    viewport.scrollTop = pan.startScrollTop - dy;
  };

  const finishViewportPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panStateRef.current = null;
    if (pan.engaged) {
      setPanning(false);
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    }
  };

  const handleViewportClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (loading || error) return;
    if (event.target instanceof Element && event.target.closest('button, a, input, .comic-chapter-end, .comic-continue-toast')) return;
    setImmersive(value => !value);
  };

  return <div className={'comic-reader' + (immersive ? ' is-immersive' : '') + (closing ? ' is-closing' : '')} aria-label="图片章节阅读器">
    <header className="comic-topbar">
      <button className="comic-icon-btn" onClick={() => void closeReader()} title="返回媒体库" aria-label="关闭图片阅读器"><ArrowLeft size={20} /></button>
      <div className="comic-identity"><strong title={book?.name ?? video.name}>{book?.name ?? video.name}</strong><span>{chapter?.name ?? '图片阅读'}</span></div>
      <div className="comic-mode-switch" aria-label="阅读方式">
        <button className={mode === 'scroll' ? 'active' : ''} onClick={() => changeMode('scroll')} title="连续滚动阅读"><ScrollText size={15} />滚动</button>
        <button className={mode === 'single' ? 'active' : ''} onClick={() => changeMode('single')} title="单页阅读"><BookOpen size={15} />单页</button>
        <button className={mode === 'double' ? 'active' : ''} onClick={() => changeMode('double')} title="双页阅读"><Columns2 size={15} />双页</button>
      </div>
      <div className="comic-tools">
        <div className="comic-zoom-group" role="group" aria-label="整部缩放比例">
          <button className="comic-icon-btn" onClick={() => updateZoom(current => current - 0.15)} disabled={zoom <= 0.5} title="缩小整部漫画 (-)" aria-label="缩小"><ZoomOut size={15} /></button>
          <button className="comic-zoom-readout" onClick={() => updateZoom(1)} title="点击重置为 100% (0)" aria-label="重置缩放比例">{Math.round(zoom * 100)}%</button>
          <button className="comic-icon-btn" onClick={() => updateZoom(current => current + 0.15)} disabled={zoom >= 2.5} title="放大整部漫画 (+ / Ctrl+滚轮)" aria-label="放大"><ZoomIn size={15} /></button>
        </div>
        {mode === 'double' && (
          <>
            <button
              className={'comic-icon-btn' + (rtl ? ' active' : '')}
              onClick={toggleRtl}
              aria-pressed={rtl}
              title={rtl ? '当前：日漫从右到左翻页（点击切回从左到右）' : '切换日漫从右到左双页顺序'}
            >
              <ArrowLeftRight size={15} />{rtl ? '日漫右翻' : '左翻'}
            </button>
            <button
              className={'comic-icon-btn' + (coverOffset ? ' active' : '')}
              onClick={toggleCoverOffset}
              aria-pressed={coverOffset}
              title={coverOffset ? '当前：封面单独显示，后续跨页对齐（点击关闭）' : '启用封面单页对齐，防止跨页大跨图被拆开'}
            >
              <BookMarked size={15} />封面
            </button>
          </>
        )}
        {mode !== 'scroll' && <button className="comic-icon-btn" onClick={() => setFitHeight(value => !value)} title="切换适高或适宽"><Expand size={16} />{fitHeight ? '适高' : '适宽'}</button>}
        <button className="comic-icon-btn" onClick={() => setImmersive(true)} title="沉浸阅读 (H，点击画面中央恢复)" aria-label="沉浸阅读"><EyeOff size={17} /></button>
        <button className="comic-icon-btn" onClick={() => setSidebarOpen(value => !value)} title="章节目录" aria-label="章节目录" aria-expanded={sidebarOpen}><List size={19} /></button>
        <button className="comic-icon-btn" onClick={() => void toggleFullscreen()} title="全屏 (F)">{fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}</button>
      </div>
    </header>
    <div className="comic-workspace">
      {sidebarOpen && <aside className="comic-sidebar">
        <div className="comic-sidebar-heading"><div><BookOpen size={19} /><strong>章节目录</strong></div><button className="comic-icon-btn" title="收起章节目录" onClick={() => setSidebarOpen(false)}><PanelLeftClose size={16} /></button></div>
        <div className="comic-book-summary"><span>{book?.chapters.length ?? 0} 章 · {totalPages} 张图片</span><span>已读 {progress}%</span><div><i style={{ width: `${progress}%` }} /></div></div>
        {(book?.chapters.length ?? 0) > 5 && (
          <div className="comic-chapter-search">
            <Search size={13} />
            <input
              type="text"
              aria-label="筛选章节目录"
              placeholder="快速筛选章节或话数…"
              value={chapterQuery}
              onChange={(event) => setChapterQuery(event.target.value)}
            />
            {chapterQuery && (
              <button type="button" onClick={() => setChapterQuery('')} aria-label="清空章节筛选">
                <X size={12} />
              </button>
            )}
          </div>
        )}
        <nav className="comic-chapter-list" aria-label="作品章节">
          {filteredChapters.map(({ item, index }) => <button key={item.path} ref={index === chapterIndex ? activeChapterBtnRef : null} className={'comic-chapter' + (index === chapterIndex ? ' active' : '')} aria-current={index === chapterIndex ? 'page' : undefined} onClick={() => goChapter(index)}>
            <span className="comic-chapter-number">{String(index + 1).padStart(2, '0')}</span><span><strong>{item.name}</strong><small>{item.pages.length} 张图片</small></span>{index === chapterIndex && <i />}
          </button>)}
          {chapterQuery.trim() && filteredChapters.length === 0 && (
            <div className="comic-chapter-empty">没有匹配的章节</div>
          )}
        </nav>
      </aside>}
      <main className="comic-reading-area">
        <div
          ref={viewportRef}
          onClick={handleViewportClick}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={finishViewportPan}
          onPointerCancel={finishViewportPan}
          className={`comic-viewport comic-mode-${mode}${mode === 'double' && rtl ? ' comic-rtl' : ''}${fitHeight ? ' comic-fit-height' : ' comic-fit-width'}${zoom !== 1 ? ' is-zoomed' : ''}${zoom > 1 ? ' is-pannable' : ''}${panning ? ' is-panning' : ''}`}
          style={{ '--comic-page-width': `${width}px`, '--comic-zoom': String(zoom) } as CSSProperties}
        >
          {loading && <div className="comic-status"><Loader2 className="comic-spin" size={22} />正在读取作品目录…</div>}
          {error && <div className="comic-status comic-error">{error}</div>}
          {!loading && !error && <div className="comic-pages" ref={pagesRef} key={mode === 'scroll' ? `${chapterIndex}-scroll` : `${chapterIndex}-${mode}-${visibleStart}-${visibleCount}`}>
            {(mode === 'scroll' ? pages : pages.slice(visibleStart, visibleStart + visibleCount)).map((url, index) => {
              const pageIdx = mode === 'scroll' ? index : visibleStart + index;
              const isSoloCover = mode === 'double' && visibleCount === 1;
              return <figure className={'comic-page-frame' + (isSoloCover ? ' is-solo-cover' : '')} data-page={pageIdx} key={url}>
                <ComicPageImage url={url} alt={`${chapter?.name} · 第 ${pageIdx + 1} 张`}
                  root={viewportRef.current} zoom={zoom}
                  loading={mode === 'scroll' && Math.abs(index - page) > 3 ? 'lazy' : 'eager'}
                  fetchPriority={mode === 'scroll' ? 'auto' : 'high'}
                  onError={() => setImageError('部分图片读取失败，请检查磁盘文件')} />
              </figure>;
            })}
            {mode === 'scroll' && (
              <div className="comic-chapter-end">
                <span>{chapterIndex >= (book?.chapters.length ?? 1) - 1 ? '本作品已读完' : '本章已读完'}</span>
                {chapterIndex < (book?.chapters.length ?? 1) - 1 ? (
                  <button onClick={() => goChapter(chapterIndex + 1)}>
                    继续下一章<ChevronRight size={16} />
                  </button>
                ) : nextComic && onSelectComic ? (
                  <button onClick={() => onSelectComic(nextComic)}>
                    连读下一本：{nextComic.name.replace(/\.[^.]+$/, '')}<ChevronRight size={16} />
                  </button>
                ) : (
                  <button disabled>已到作品末尾<ChevronRight size={16} /></button>
                )}
              </div>
            )}
          </div>}
        </div>
        {!loading && !error && <footer className="comic-footer">
          <div className="comic-chapter-navigation"><button title="上一章" aria-label="上一章" disabled={chapterIndex === 0} onClick={() => goChapter(chapterIndex - 1)}><ChevronLeft size={17} /></button><span>{chapterIndex + 1} / {book?.chapters.length} 章</span><button title="下一章" aria-label="下一章" disabled={chapterIndex >= (book?.chapters.length ?? 1) - 1} onClick={() => goChapter(chapterIndex + 1)}><ChevronRight size={17} /></button></div>
          <div className="comic-page-navigation"><button title="上一张" aria-label="上一张" disabled={visibleStart === 0 && chapterIndex === 0} onClick={() => stepPage(-1)}><ChevronLeft size={15} /></button><input type="range" className="comic-slider app-range" aria-label="本章图片进度" min={0} max={Math.max(0, pages.length - 1)} value={visibleStart} onChange={event => goPage(Number(event.target.value))} style={{ '--range-progress': `${pages.length > 1 ? visibleStart / (pages.length - 1) * 100 : 0}%` } as CSSProperties} /><span>{mode === 'double' && visibleCount === 2 ? `${visibleStart + 1}-${visibleStart + 2}` : visibleStart + 1} / {pages.length}</span><button title={precedingPages + visibleStart + visibleCount >= totalPages && nextComic ? `连读下一本：${nextComic.name}` : '下一张'} aria-label="下一张" disabled={precedingPages + visibleStart + visibleCount >= totalPages && !nextComic} onClick={() => stepPage(1)}><ChevronRight size={15} /></button></div>
          {mode === 'scroll' && <label className="comic-width-control">页宽<input type="range" aria-label="图片阅读宽度" min={400} max={1400} step={20} value={width} onChange={event => { setWidth(Number(event.target.value)); void api.setSetting('comicPageWidth', event.target.value); }} /></label>}
        </footer>}
        {continuePromptVisible && nextComic && onSelectComic && (
          <div className="comic-continue-toast" role="status">
            <span>已到本卷末尾，再翻一次或点击连读下一本</span>
            <button type="button" onClick={() => { clearContinuePrompt(); onSelectComic(nextComic); }}>
              <span>{nextComic.name.replace(/\.[^.]+$/, '')}</span>
              <ChevronRight size={14} />
            </button>
          </div>
        )}
        {imageError && <div className="comic-image-error" role="status">{imageError}</div>}
        {immersive && (
          <button
            type="button"
            className="comic-immersive-restore"
            onClick={() => setImmersive(false)}
            title="显示工具栏 (H)"
            aria-label="显示工具栏"
          >
            <Eye size={15} />
            <span>工具栏</span>
          </button>
        )}
      </main>
    </div>
    {mode !== 'scroll' && <div className="comic-preload" aria-hidden="true">{pages.slice(Math.max(0, visibleStart - 2), visibleStart).concat(pages.slice(visibleStart + visibleCount, visibleStart + visibleCount + 2)).map(url => <img key={url} src={url} alt="" loading="eager" decoding="async" fetchPriority="low" />)}</div>}
  </div>;
}
