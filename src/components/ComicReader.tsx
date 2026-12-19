import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Columns2, Expand, List, Loader2, Maximize, Minimize, PanelLeftClose, ScrollText, ZoomIn, ZoomOut } from 'lucide-react';
import { Video } from '../types';
import type { ComicBook } from '../comics';
import { api } from '../api';
import './ComicReader.css';

interface ComicReaderProps { video: Video; onClose: () => void }
type ReadingMode = 'scroll' | 'single' | 'double';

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

export function ComicReader({ video, onClose }: ComicReaderProps) {
  const [book, setBook] = useState<ComicBook | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [chapterIndex, setChapterIndex] = useState(0);
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<ReadingMode>('scroll');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [width, setWidth] = useState(860);
  const [zoom, setZoom] = useState(1);
  const [fitHeight, setFitHeight] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [imageError, setImageError] = useState('');
  const viewportRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const scrollTargetRef = useRef<number | null>(null);
  const settingKey = `comic:pos:${video.id}`;
  const zoomSettingKey = `comic:zoom:${video.id}`;
  const chapter = book?.chapters[chapterIndex];
  const pages = chapter?.pages ?? [];
  const spread = mode === 'double' ? 2 : 1;
  const totalPages = book?.chapters.reduce((total, item) => total + item.pages.length, 0) ?? 0;
  const precedingPages = book?.chapters.slice(0, chapterIndex).reduce((total, item) => total + item.pages.length, 0) ?? 0;
  const progress = totalPages ? Math.round((precedingPages + page + 1) / totalPages * 100) : 0;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setBook(null);
    setError('');
    void Promise.all([api.getComicBook(video.path), api.getSetting(settingKey), api.getSetting('comicReadingMode'), api.getSetting('comicPageWidth'), api.getSetting(zoomSettingKey)])
      .then(([result, saved, savedMode, savedWidth, savedZoom]) => {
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
    if (target < 0 && chapterIndex > 0) { goChapter(chapterIndex - 1, (book?.chapters[chapterIndex - 1].pages.length ?? 1) - spread); return; }
    if (target >= pages.length && chapterIndex < (book?.chapters.length ?? 1) - 1) { goChapter(chapterIndex + 1); return; }
    const nextPage = Math.max(0, Math.min(target, pages.length - 1));
    setPage(nextPage);
    setImageError('');
    if (mode === 'scroll') pagesRef.current?.querySelector<HTMLElement>(`[data-page="${nextPage}"]`)?.scrollIntoView({ block: 'start' });
    else viewportRef.current?.scrollTo({ top: 0 });
  }, [book, chapterIndex, goChapter, mode, pages.length, spread]);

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
      if (!event.ctrlKey) return;
      event.preventDefault();
      updateZoom(current => current + (event.deltaY < 0 ? 0.15 : -0.15));
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [updateZoom]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(event.target.tagName)) return;
      if (event.key === 'Escape') { void closeReader(); return; }
      if (event.key.toLowerCase() === 'f') { event.preventDefault(); void toggleFullscreen(); }
      if (event.key === '=' || event.key === '+') { event.preventDefault(); updateZoom(current => current + 0.15); return; }
      if (event.key === '-') { event.preventDefault(); updateZoom(current => current - 0.15); return; }
      if (event.key === '0') { event.preventDefault(); updateZoom(1); return; }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); goPage(page - spread); }
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || (event.key === ' ' && mode !== 'scroll')) { event.preventDefault(); goPage(page + spread); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeReader, goPage, mode, page, spread, toggleFullscreen, updateZoom]);

  const changeMode = (next: ReadingMode) => {
    scrollTargetRef.current = page;
    setMode(next);
    void api.setSetting('comicReadingMode', next);
  };

  return <div className={'comic-reader' + (closing ? ' is-closing' : '')} aria-label="图片章节阅读器">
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
        {mode !== 'scroll' && <button className="comic-icon-btn" onClick={() => setFitHeight(value => !value)} title="切换适高或适宽"><Expand size={16} />{fitHeight ? '适高' : '适宽'}</button>}
        <button className="comic-icon-btn" onClick={() => setSidebarOpen(value => !value)} title="章节目录" aria-label="章节目录" aria-expanded={sidebarOpen}><List size={19} /></button>
        <button className="comic-icon-btn" onClick={() => void toggleFullscreen()} title="全屏 (F)">{fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}</button>
      </div>
    </header>
    <div className="comic-workspace">
      {sidebarOpen && <aside className="comic-sidebar">
        <div className="comic-sidebar-heading"><div><BookOpen size={19} /><strong>章节目录</strong></div><button className="comic-icon-btn" title="收起章节目录" onClick={() => setSidebarOpen(false)}><PanelLeftClose size={16} /></button></div>
        <div className="comic-book-summary"><span>{book?.chapters.length ?? 0} 章 · {totalPages} 张图片</span><span>已读 {progress}%</span><div><i style={{ width: `${progress}%` }} /></div></div>
        <nav className="comic-chapter-list" aria-label="作品章节">
          {book?.chapters.map((item, index) => <button key={item.path} className={'comic-chapter' + (index === chapterIndex ? ' active' : '')} aria-current={index === chapterIndex ? 'page' : undefined} onClick={() => goChapter(index)}>
            <span className="comic-chapter-number">{String(index + 1).padStart(2, '0')}</span><span><strong>{item.name}</strong><small>{item.pages.length} 张图片</small></span>{index === chapterIndex && <i />}
          </button>)}
        </nav>
      </aside>}
      <main className="comic-reading-area">
        <div ref={viewportRef} className={`comic-viewport comic-mode-${mode}${fitHeight ? ' comic-fit-height' : ' comic-fit-width'}${zoom !== 1 ? ' is-zoomed' : ''}`} style={{ '--comic-page-width': `${width}px`, '--comic-zoom': String(zoom) } as CSSProperties}>
          {loading && <div className="comic-status"><Loader2 className="comic-spin" size={22} />正在读取作品目录…</div>}
          {error && <div className="comic-status comic-error">{error}</div>}
          {!loading && !error && <div className="comic-pages" ref={pagesRef} key={`${chapterIndex}-${mode}`}>
            {(mode === 'scroll' ? pages : pages.slice(page, page + spread)).map((url, index) => <figure className="comic-page-frame" data-page={mode === 'scroll' ? index : page + index} key={url}>
              <ComicPageImage url={url} alt={`${chapter?.name} · 第 ${(mode === 'scroll' ? index : page + index) + 1} 张`}
                root={viewportRef.current} zoom={zoom}
                loading={mode === 'scroll' && Math.abs(index - page) > 3 ? 'lazy' : 'eager'}
                fetchPriority={mode === 'scroll' ? 'auto' : 'high'}
                onError={() => setImageError('部分图片读取失败，请检查磁盘文件')} />
            </figure>)}
            {mode === 'scroll' && <div className="comic-chapter-end"><span>本章已读完</span><button onClick={() => goChapter(chapterIndex + 1)} disabled={chapterIndex >= (book?.chapters.length ?? 1) - 1}>{chapterIndex >= (book?.chapters.length ?? 1) - 1 ? '已到作品末尾' : '继续下一章'}<ChevronRight size={16} /></button></div>}
          </div>}
        </div>
        {!loading && !error && <footer className="comic-footer">
          <div className="comic-chapter-navigation"><button title="上一章" aria-label="上一章" disabled={chapterIndex === 0} onClick={() => goChapter(chapterIndex - 1)}><ChevronLeft size={17} /></button><span>{chapterIndex + 1} / {book?.chapters.length} 章</span><button title="下一章" aria-label="下一章" disabled={chapterIndex >= (book?.chapters.length ?? 1) - 1} onClick={() => goChapter(chapterIndex + 1)}><ChevronRight size={17} /></button></div>
          <div className="comic-page-navigation"><button title="上一张" aria-label="上一张" disabled={page === 0 && chapterIndex === 0} onClick={() => goPage(page - spread)}><ChevronLeft size={15} /></button><input type="range" className="comic-slider app-range" aria-label="本章图片进度" min={0} max={Math.max(0, pages.length - 1)} value={page} onChange={event => goPage(Number(event.target.value))} style={{ '--range-progress': `${pages.length > 1 ? page / (pages.length - 1) * 100 : 0}%` } as CSSProperties} /><span>{page + 1} / {pages.length}</span><button title="下一张" aria-label="下一张" disabled={precedingPages + page + spread >= totalPages} onClick={() => goPage(page + spread)}><ChevronRight size={15} /></button></div>
          {mode === 'scroll' && <label className="comic-width-control">页宽<input type="range" aria-label="图片阅读宽度" min={400} max={1400} step={20} value={width} onChange={event => { setWidth(Number(event.target.value)); void api.setSetting('comicPageWidth', event.target.value); }} /></label>}
        </footer>}
        {imageError && <div className="comic-image-error" role="status">{imageError}</div>}
      </main>
    </div>
    {mode !== 'scroll' && <div className="comic-preload" aria-hidden="true">{pages.slice(Math.max(0, page - spread), page).concat(pages.slice(page + spread, page + spread * 2)).map(url => <img key={url} src={url} alt="" loading="eager" decoding="async" fetchPriority="low" />)}</div>}
  </div>;
}
