import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import { Theme, Video } from '../types';
import { api } from '../api';
import {
  buildChunks,
  findNextSearchOffset,
  findSearchMatches,
  FONT_FAMILIES,
  FONT_MAX,
  FONT_MIN,
  LINE_HEIGHTS,
  loadZhConverter,
  PAPER_TINTS,
  PARA_GAPS,
  parseParagraphs,
  ZH_MODES,
  type Chapter,
  type FontFamilyKey,
  type LineHeightKey,
  type PaperTintKey,
  type ParaGapKey,
  type ReaderBookmark,
  type ReaderTheme,
  type ReadMode,
  type ZhConverterFn,
  type ZhModeKey,
} from './textReaderUtils';
import {
  TextReaderFlipLayer,
  TextReaderSearchPanel,
  TextReaderTocDrawer,
  TextReaderTopbar,
} from './TextReaderPanels';
import { useTextReaderBookFlip } from './useTextReaderBookFlip';
import { useTextReaderTts } from './useTextReaderTts';
import { TextReaderTtsControl } from './TextReaderTtsControl';
import './TextReader.css';

interface TextReaderProps {
  video: Video;
  onClose: () => void;
  appTheme: Theme;
}

export function TextReader({ video, onClose, appTheme }: TextReaderProps) {
  const [content, setContent] = useState('');
  const [explicitChapters, setExplicitChapters] = useState<Chapter[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fontSize, setFontSize] = useState(20);
  const [theme, setTheme] = useState<ReaderTheme>(appTheme === 'night' ? 'night' : 'day');
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [chunkIdx, setChunkIdx] = useState(0);   // 当前渲染的块
  const [showToc, setShowToc] = useState(false);
  const [tocSection, setTocSection] = useState<'chapters' | 'bookmarks'>('chapters');
  const [bookmarks, setBookmarks] = useState<ReaderBookmark[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMessage, setSearchMessage] = useState('');
  const [searchResultLimit, setSearchResultLimit] = useState(100);
  const [activeSearchOffset, setActiveSearchOffset] = useState<number | null>(null);
  const [paraGap, setParaGap] = useState<ParaGapKey>('normal');
  const [fontFamily, setFontFamily] = useState<FontFamilyKey>('serif');
  const [lineHeightKey, setLineHeightKey] = useState<LineHeightKey>('normal');
  const [paperTint, setPaperTint] = useState<PaperTintKey>('ivory');
  const [zhMode, setZhMode] = useState<ZhModeKey>('original');
  const [zhConverter, setZhConverter] = useState<ZhConverterFn | null>(null);
  const [typographyOpen, setTypographyOpen] = useState(false);
  const [ttsOpen, setTtsOpen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [readMode, setReadMode] = useState<ReadMode>('horizontal');
  const [spread, setSpread] = useState<1 | 2>(1); // 横向双页
  const [pageStep, setPageStep] = useState(1);    // 每次翻页的步进像素（双页含栏间距）
  const [posOffset, setPosOffset] = useState(0);  // 当前阅读位置的字符偏移（进度/章节高亮/持久化）

  const viewportRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const wheelFlipUntilRef = useRef(0);
  const pageWidthRef = useRef(1);
  const lastClipSizeRef = useRef({ w: 0, h: 0 });
  // 待恢复的字符偏移（加载完成/重排后跳转到对应块与页）
  const pendingOffsetRef = useRef<number | null>(null);
  // 跨块后退：落到上一块最后一页
  const pendingLastPageRef = useRef(false);
  // 滚动模式跨块：落到新块顶部/底部
  const pendingScrollRef = useRef<'top' | 'bottom' | null>(null);
  const searchMatchRef = useRef<{ query: string; offset: number } | null>(null);
  const activeSearchOffsetRef = useRef<number | null>(null);
  const previousSearchOpenRef = useRef(searchOpen);
  activeSearchOffsetRef.current = activeSearchOffset;

  // 按需懒加载 OpenCC 简繁转换词典（默认原文模式零加载开销）
  useEffect(() => {
    if (zhMode === 'original') {
      setZhConverter(null);
      return;
    }
    let active = true;
    void loadZhConverter(zhMode).then((fn) => {
      if (active) setZhConverter(() => fn);
    }).catch((err) => {
      console.error('[reader] failed to load opencc converter:', err);
      if (active) setZhConverter(null);
    });
    return () => { active = false; };
  }, [zhMode]);

  const explicitChapterOffsets = useMemo(
    () => (explicitChapters && explicitChapters.length > 0 ? new Set(explicitChapters.map((c) => c.offset)) : undefined),
    [explicitChapters],
  );
  const paras = useMemo(() => parseParagraphs(content, explicitChapterOffsets), [content, explicitChapterOffsets]);
  const chunks = useMemo(() => buildChunks(paras), [paras]);
  const chapters = useMemo<Chapter[]>(
    () => (explicitChapters && explicitChapters.length > 0
      ? explicitChapters.map((c) => ({ title: zhConverter ? zhConverter(c.title) : c.title, offset: c.offset }))
      : paras.filter((p) => p.isChapter).map((p) => ({
        title: zhConverter ? zhConverter(p.text) : p.text,
        offset: p.offset,
      }))),
    [explicitChapters, paras, zhConverter],
  );
  const searchMatches = useMemo(() => findSearchMatches(content, searchQuery), [content, searchQuery]);
  // 当前块下标做一次夹取，防止内容切换后越界
  const safeChunk = chunks.length > 0 ? Math.min(chunkIdx, chunks.length - 1) : 0;
  const currentOffsetRef = useRef<() => number>(() => 0);
  const jumpToOffsetRef = useRef<(offset: number) => void>(() => {});

  const tts = useTextReaderTts({
    paras,
    zhConverter,
    bookKey: `${video.id}:${video.path}`,
    getCurrentOffset: () => currentOffsetRef.current(),
    onFollowOffset: (offset) => jumpToOffsetRef.current(offset),
  });

  // 只渲染当前块的段落；换块时 .reader-columns 用 key 重挂载，不触发翻页动画
  const chunkNodes = useMemo(() => {
    const c = chunks[safeChunk];
    if (!c) return null;
    const trimmedQuery = searchQuery.trim();
    const convertedQuery = zhConverter && trimmedQuery ? zhConverter(trimmedQuery) : trimmedQuery;
    const out: ReactElement[] = [];
    for (let i = c.start; i < c.end; i++) {
      const p = paras[i];
      const text = zhConverter ? zhConverter(p.text) : p.text;
      let body: ReactElement | string = text;
      if (searchOpen && activeSearchOffset != null && activeSearchOffset >= p.offset && activeSearchOffset < p.offset + p.text.length && convertedQuery) {
        const expectedStart = Math.min(text.length, Math.max(0, activeSearchOffset - p.offset));
        const matchIdx = zhConverter
          ? (() => {
            const lower = text.toLocaleLowerCase();
            const needle = convertedQuery.toLocaleLowerCase();
            const near = lower.indexOf(needle, Math.max(0, expectedStart - 4));
            return near >= 0 ? near : lower.indexOf(needle);
          })()
          : expectedStart;
        const start = matchIdx >= 0 ? matchIdx : expectedStart;
        const len = convertedQuery.length;
        body = <>{text.slice(0, start)}<mark className="reader-search-highlight">{text.slice(start, start + len)}</mark>{text.slice(start + len)}</>;
      }
      out.push(
        <p
          key={i}
          data-off={p.offset}
          className={'reader-para' + (p.isChapter ? ' reader-para-chapter' : '') + (tts.speakingParaIdx === i ? ' reader-para-speaking' : '')}
        >{body}</p>,
      );
    }
    return out;
  }, [chunks, safeChunk, paras, zhConverter, searchOpen, activeSearchOffset, searchQuery, tts.speakingParaIdx]);
  const settingKey = `reader:pos:${video.id}`;
  const bookmarksKey = `reader:bookmarks:${video.id}`;

  // 字符偏移 -> 所在块下标（块按 startOffset 升序，二分）
  const chunkOf = useCallback((offset: number): number => {
    let lo = 0, hi = chunks.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (chunks[mid].startOffset <= offset) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans;
  }, [chunks]);

  // 读取文件 + 恢复设置
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setContent('');
    setExplicitChapters(null);
    setPage(0);
    setChunkIdx(0);
    clearBookFlipRef.current();

    (async () => {
      // 设置读取与文件读取并行发出，避免多次串行 IPC 往返把打开拖慢
      const [savedFont, savedTheme, savedGap, savedFontFamily, savedLineHeight, savedPaperTint, savedZhMode, savedMode, savedSpread, savedPos, savedBookmarks, result] = await Promise.all([
        api.getSetting('readerFontSize'),
        api.getSetting('readerTheme'),
        api.getSetting('readerParaGap'),
        api.getSetting('readerFontFamily'),
        api.getSetting('readerLineHeight'),
        api.getSetting('readerPaperTint'),
        api.getSetting('readerZhMode'),
        api.getSetting('readerMode'),
        api.getSetting('readerSpread'),
        api.getSetting(settingKey),
        api.getSetting(bookmarksKey),
        api.readTextFile(video.path),
      ]);
      if (!active) return;
      if (savedFont) setFontSize(Number(savedFont));
      if (savedTheme) setTheme(savedTheme as ReaderTheme);
      else setTheme(appTheme === 'night' ? 'night' : 'day');
      if (savedGap && PARA_GAPS.some((g) => g.key === savedGap)) setParaGap(savedGap as ParaGapKey);
      if (savedFontFamily && FONT_FAMILIES.some((f) => f.key === savedFontFamily)) setFontFamily(savedFontFamily as FontFamilyKey);
      if (savedLineHeight && LINE_HEIGHTS.some((l) => l.key === savedLineHeight)) setLineHeightKey(savedLineHeight as LineHeightKey);
      if (savedPaperTint && PAPER_TINTS.some((p) => p.key === savedPaperTint)) setPaperTint(savedPaperTint as PaperTintKey);
      if (savedZhMode && ZH_MODES.some((z) => z.key === savedZhMode)) setZhMode(savedZhMode as ZhModeKey);
      if (savedMode === 'horizontal' || savedMode === 'vertical' || savedMode === 'scroll') setReadMode(savedMode);
      if (savedSpread === '2') setSpread(2);
      const startOff = savedPos ? Number(savedPos) : 0;
      try {
        const parsed = JSON.parse(savedBookmarks ?? '[]') as ReaderBookmark[];
        setBookmarks(Array.isArray(parsed) ? parsed.filter(item => item && Number.isFinite(item.offset) && item.offset >= 0 && typeof item.label === 'string' && typeof item.title === 'string') : []);
      } catch {
        setBookmarks([]);
      }
      pendingOffsetRef.current = startOff;
      setPosOffset(startOff);

      if (result.success && result.content != null) {
        setContent(result.content);
        setExplicitChapters(Array.isArray(result.chapters) && result.chapters.length > 0 ? result.chapters : null);
      } else {
        setError(result.error ?? '读取失败');
      }
      setLoading(false);
    })();

    return () => { active = false; };
  }, [video.path, video.id, settingKey, bookmarksKey]);

  // 当前页首段字符偏移：取块内 data-off 中，其页码 <= 当前页的最后一个（与 transform 无关）
  const pageToOffset = useCallback((): number => {
    const cols = columnsRef.current;
    const step = pageWidthRef.current;
    const c = chunks[safeChunk];
    if (!cols || step <= 0 || !c) return c?.startOffset ?? 0;
    const cr = cols.getBoundingClientRect();
    const nodes = cols.querySelectorAll<HTMLElement>('[data-off]');
    let off = c.startOffset;
    for (const el of nodes) {
      const rects = el.getClientRects();
      const lastRect = rects[rects.length - 1] ?? el.getBoundingClientRect();
      const end = readMode === 'vertical' ? lastRect.bottom - cr.top : lastRect.right - cr.left;
      off = Number(el.dataset.off);
      if (end > page * step) break;
    }
    return off;
  }, [chunks, safeChunk, readMode, page]);

  // 当前阅读位置字符偏移：滚动模式用裁剪区左上角命中段落，翻页模式用 pageToOffset
  const currentOffset = useCallback((): number => {
    if (readMode === 'scroll') {
      const clip = clipRef.current;
      if (!clip) return chunks[safeChunk]?.startOffset ?? 0;
      const r = clip.getBoundingClientRect();
      const range = (document as any).caretRangeFromPoint?.(r.left + 4, r.top + 4) as Range | null;
      let node: Node | null = range?.startContainer ?? null;
      while (node && node !== clip) {
        const el = node instanceof HTMLElement ? node : node.parentElement;
        if (el?.dataset?.off != null) return Number(el.dataset.off);
        node = node.parentElement;
      }
      return chunks[safeChunk]?.startOffset ?? 0;
    }
    return pageToOffset();
  }, [readMode, pageToOffset, chunks, safeChunk]);

  // 重排当前块：设页宽/页高、算块内总页数，并消化待定的偏移/末页/滚动定位
  const relayout = useCallback(() => {
    const clip = clipRef.current;
    const cols = columnsRef.current;
    if (!clip || !cols) return;
    const rect = clip.getBoundingClientRect();
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (w <= 0 || h <= 0) return;
    lastClipSizeRef.current = { w, h };

    // 待恢复偏移落在别的块：先切块，本次不排（切块后 effect 会再次调用）
    if (pendingOffsetRef.current != null) {
      const tc = chunkOf(pendingOffsetRef.current);
      if (tc !== safeChunk) { setChunkIdx(tc); return; }
    }

    if (readMode === 'scroll') {
      cols.style.columnWidth = 'auto';
      cols.style.columnCount = '1';
      cols.style.columnGap = '0px';
      cols.style.width = `${w}px`;
      cols.style.height = 'auto';
      cols.style.transform = 'none';
      setPageCount(1);
      const off = pendingOffsetRef.current;
      const sc = pendingScrollRef.current;
      pendingOffsetRef.current = null;
      pendingScrollRef.current = null;
      requestAnimationFrame(() => {
        if (sc === 'bottom') { clip.scrollTop = clip.scrollHeight; return; }
        if (sc === 'top') { clip.scrollTop = 0; return; }
        if (off != null) {
          const nodes = cols.querySelectorAll<HTMLElement>('[data-off]');
          let target: HTMLElement | null = null;
          for (const el of nodes) {
            if (Number(el.dataset.off) <= off) target = el; else break;
          }
          const match = cols.querySelector<HTMLElement>('.reader-search-highlight');
          clip.scrollTop = match && off === activeSearchOffsetRef.current ? match.offsetTop : target?.offsetTop ?? 0;
        }
      });
      return;
    }

    let count: number;
    if (readMode === 'vertical') {
      pageWidthRef.current = h;
      setPageStep(h);
      cols.style.columnWidth = 'auto';
      cols.style.columnCount = '1';
      cols.style.columnGap = '0px';
      cols.style.width = `${w}px`;
      cols.style.height = 'auto';
      count = Math.max(1, Math.round(cols.scrollHeight / h));
    } else {
      // 双页多栏布局中，每两栏之间及跨页相邻两栏之间都存在 column-gap，
      // 因此每次翻页步进必须为 w + gutter，且保证 (w - gutter) 为偶数以避免 0.5px 累积偏移。
      // 纸张双页模式留出更宽的书脊中缝，让中缝折痕阴影不压到正文字符。
      let gutter = spread === 2
        ? (theme === 'paper'
          ? Math.min(72, Math.max(48, Math.round(w * 0.06)))
          : Math.min(44, Math.max(28, Math.round(w * 0.035))))
        : 0;
      if (spread === 2 && (w - gutter) % 2 !== 0) gutter += 1;
      const colW = spread === 2 ? Math.max(1, (w - gutter) / 2) : w;
      const step = w + gutter;
      pageWidthRef.current = step;
      setPageStep(step);
      cols.style.columnCount = spread === 2 ? '2' : '1';
      cols.style.width = `${w}px`;
      cols.style.columnWidth = `${colW}px`;
      cols.style.columnGap = `${gutter}px`;
      cols.style.height = `${h}px`;
      count = Math.max(1, Math.ceil((cols.scrollWidth + gutter - 1) / step));
    }
    setPageCount(count);

    if (pendingLastPageRef.current) {
      pendingLastPageRef.current = false;
      pendingOffsetRef.current = null;
      setPage(count - 1);
    } else if (pendingOffsetRef.current != null) {
      const off = pendingOffsetRef.current;
      pendingOffsetRef.current = null;
      // 重排后 page 状态还是旧值，直接按块内相对位置算目标页
      const cols2 = cols;
      const cr = cols2.getBoundingClientRect();
      const nodes = cols2.querySelectorAll<HTMLElement>('[data-off]');
      let target: HTMLElement | null = null;
      for (const el of nodes) { if (Number(el.dataset.off) <= off) target = el; else break; }
      let tp = 0;
      if (target) {
        const match = cols.querySelector<HTMLElement>('.reader-search-highlight');
        const located = match && off === activeSearchOffsetRef.current ? match : target;
        const rr = located.getClientRects()[0] ?? located.getBoundingClientRect();
        const step = pageWidthRef.current;
        const pos = readMode === 'vertical' ? rr.top - cr.top : rr.left - cr.left;
        tp = Math.max(0, Math.floor((pos + 1) / step));
      }
      setPage(Math.min(tp, count - 1));
    } else {
      setPage((p) => Math.min(p, count - 1));
    }
  }, [chunkOf, safeChunk, readMode, spread, theme]);

  // 内容/字号/字体/行距/段距/简繁/主题/模式/沉浸/块变化后重排（page 变化不重排，只走 transform）
  useLayoutEffect(() => {
    if (loading) return;
    relayout();
  }, [content, fontSize, fontFamily, lineHeightKey, paraGap, zhConverter, theme, readMode, spread, immersive, safeChunk, loading, relayout]);

  const lastChunk = chunks.length - 1;
  const startBookFlipRef = useRef<(direction: 'next' | 'prev', targetChunk: number) => void>(() => {});
  const clearBookFlipRef = useRef<() => void>(() => {});

  const prevPage = useCallback(() => {
    if (readMode === 'scroll') {
      const clip = clipRef.current;
      if (!clip) return;
      if (clip.scrollTop <= 2) {
        if (safeChunk > 0) { pendingScrollRef.current = 'bottom'; setChunkIdx(safeChunk - 1); }
      } else {
        clip.scrollBy({ top: -clip.clientHeight * 0.9, behavior: 'smooth' });
      }
      return;
    }
    if (page > 0) {
      startBookFlipRef.current('prev', safeChunk);
      setPage(page - 1);
      return;
    }
    if (safeChunk > 0) {
      startBookFlipRef.current('prev', safeChunk - 1);
      pendingLastPageRef.current = true;
      setPage(0);
      setChunkIdx(safeChunk - 1);
    }
  }, [readMode, page, safeChunk]);

  const nextPage = useCallback(() => {
    if (readMode === 'scroll') {
      const clip = clipRef.current;
      if (!clip) return;
      if (clip.scrollTop + clip.clientHeight >= clip.scrollHeight - 2) {
        if (safeChunk < lastChunk) { pendingScrollRef.current = 'top'; setChunkIdx(safeChunk + 1); }
      } else {
        clip.scrollBy({ top: clip.clientHeight * 0.9, behavior: 'smooth' });
      }
      return;
    }
    if (page < pageCount - 1) {
      startBookFlipRef.current('next', safeChunk);
      setPage(page + 1);
      return;
    }
    if (safeChunk < lastChunk) {
      startBookFlipRef.current('next', safeChunk + 1);
      setPage(0);
      setChunkIdx(safeChunk + 1);
    }
  }, [readMode, page, pageCount, safeChunk, lastChunk]);

  const {
    pageFlip,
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
  } = useTextReaderBookFlip({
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
  });
  startBookFlipRef.current = startBookFlip;
  clearBookFlipRef.current = clearBookFlip;

  useLayoutEffect(() => {
    if (previousSearchOpenRef.current === searchOpen) return;
    previousSearchOpenRef.current = searchOpen;
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    relayout();
  }, [searchOpen, currentOffset, relayout, clearBookFlip]);

  useLayoutEffect(() => {
    if (activeSearchOffset == null) return;
    clearBookFlip();
    pendingOffsetRef.current = activeSearchOffset;
    relayout();
  }, [activeSearchOffset, relayout, clearBookFlip]);

  useLayoutEffect(() => {
    const reader = readerRef.current;
    const topbar = reader?.querySelector<HTMLElement>('.reader-topbar');
    if (!reader || !topbar) return;
    const observer = new ResizeObserver(() => reader.style.setProperty('--reader-topbar-height', `${topbar.offsetHeight}px`));
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);

  const relayoutRef = useRef(relayout);
  relayoutRef.current = relayout;
  currentOffsetRef.current = currentOffset;

  // 窗口或阅读裁剪区尺寸变化后保持当前偏移重排（含全屏、搜索栏显隐、主题边距变化）
  useEffect(() => {
    if (loading) return;
    const clip = clipRef.current;
    const onResize = () => {
      if (!clip || !columnsRef.current) return;
      const rect = clip.getBoundingClientRect();
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      if (w <= 0 || h <= 0) return;
      if (w === lastClipSizeRef.current.w && h === lastClipSizeRef.current.h) return;
      clearBookFlip();
      if (pendingOffsetRef.current == null) {
        pendingOffsetRef.current = currentOffsetRef.current();
      }
      relayoutRef.current();
    };
    const observer = clip ? new ResizeObserver(onResize) : null;
    if (clip && observer) observer.observe(clip);
    window.addEventListener('resize', onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [loading, clearBookFlip]);

  // 翻页模式支持鼠标滚轮/触控板横滑翻页（带冷却节流，避免一次滚动连跳多页）
  useEffect(() => {
    if (loading || error || readMode === 'scroll') return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (showToc || typographyOpen || ttsOpen) return;
      if (event.target instanceof Element && event.target.closest('.reader-toc, .reader-search-panel, .reader-typography-popover')) return;
      const dominant = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(dominant) < 8) return;
      event.preventDefault();
      const now = performance.now();
      if (now < wheelFlipUntilRef.current) return;
      const cooldown = theme === 'paper' && readMode === 'horizontal' && spread === 2 ? 420 : 280;
      wheelFlipUntilRef.current = now + cooldown;
      if (dominant > 0) nextPage();
      else prevPage();
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [loading, error, readMode, showToc, typographyOpen, ttsOpen, theme, spread, nextPage, prevPage]);

  // 滚动模式：滚到底/顶继续滚时自动进入下/上一块
  useEffect(() => {
    if (loading || readMode !== 'scroll') return;
    const clip = clipRef.current;
    if (!clip) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; setPosOffset(currentOffset()); });
    };
    const onWheel = (e: WheelEvent) => {
      const atBottom = clip.scrollTop + clip.clientHeight >= clip.scrollHeight - 2;
      const atTop = clip.scrollTop <= 2;
      if (e.deltaY > 0 && atBottom && safeChunk < lastChunk) {
        pendingScrollRef.current = 'top'; setChunkIdx(safeChunk + 1);
      } else if (e.deltaY < 0 && atTop && safeChunk > 0) {
        pendingScrollRef.current = 'bottom'; setChunkIdx(safeChunk - 1);
      }
    };
    clip.addEventListener('scroll', onScroll, { passive: true });
    clip.addEventListener('wheel', onWheel, { passive: true });
    onScroll();
    return () => {
      clip.removeEventListener('scroll', onScroll);
      clip.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [loading, readMode, currentOffset, safeChunk, lastChunk]);

  // 翻页模式：页/块变化后（等 transform 落定）读回当前偏移
  useEffect(() => {
    if (loading || readMode === 'scroll') return;
    const t = setTimeout(() => setPosOffset(currentOffset()), 60);
    return () => clearTimeout(t);
  }, [page, safeChunk, loading, readMode, currentOffset]);

  // 偏移变化后持久化进度
  useEffect(() => {
    if (loading) return;
    const t = setTimeout(() => { api.setSetting(settingKey, String(posOffset)); }, 300);
    return () => clearTimeout(t);
  }, [posOffset, loading, settingKey]);

  // 阅读断点同时写入统一播放历史；稍作防抖，避免滚动时频繁落库。
  useEffect(() => {
    if (loading || posOffset <= 0 || content.length === 0) return;
    const t = window.setTimeout(() => {
      void api.savePlaybackProgress(video.id, posOffset, content.length);
    }, 1200);
    return () => window.clearTimeout(t);
  }, [posOffset, content.length, loading, video.id]);

  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);

  const closeReader = useCallback(async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    tts.stop();
    setClosing(true);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const waitExit = reduced ? Promise.resolve() : new Promise(resolve => window.setTimeout(resolve, 220));
    if (!loading) {
      const offset = currentOffset();
      api.setSetting(settingKey, String(offset));
      if (offset > 0 && content.length > 0) await api.savePlaybackProgress(video.id, offset, content.length);
    }
    if (await api.getFullscreen()) await api.setFullscreen(false);
    await waitExit;
    onClose();
  }, [loading, settingKey, currentOffset, content.length, video.id, onClose, tts.stop]);

  // 同步系统全屏状态
  useEffect(() => {
    (async () => setIsFullscreen(await api.getFullscreen()))();
    const off = api.onFullscreenChanged((on) => setIsFullscreen(on));
    return () => { off?.(); };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const on = await api.setFullscreen(!(await api.getFullscreen()));
    setIsFullscreen(on);
  }, []);

  // 键盘：左右/PageUp/PageDown 翻页，F 全屏，Esc 关闭（全屏时先退全屏），Delete 标记删除
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName))) return;
      if (e.key === 'Escape') {
        if (await api.getFullscreen()) { await api.setFullscreen(false); return; }
        closeReader();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); prevPage(); }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); nextPage(); }
      if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); }
      if (e.key === 'h' || e.key === 'H') { e.preventDefault(); setTypographyOpen(false); setImmersive((v) => !v); }
      if (e.key === 'Delete') {
        e.preventDefault();
        await api.toggleMarkedForDeletion(video.id);
        closeReader();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeReader, prevPage, nextPage, toggleFullscreen, video.id]);

  const changeFont = (delta: number) => {
    clearBookFlip();
    setFontSize((f) => {
      const next = Math.max(FONT_MIN, Math.min(FONT_MAX, f + delta));
      pendingOffsetRef.current = currentOffset();
      api.setSetting('readerFontSize', String(next));
      return next;
    });
  };
  const changeTheme = (t: ReaderTheme) => {
    if (t === theme) return;
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    setTheme(t);
    api.setSetting('readerTheme', t);
  };
  const changeGap = (key: ParaGapKey) => {
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    setParaGap(key);
    api.setSetting('readerParaGap', key);
  };
  const changeFontFamily = (key: FontFamilyKey) => {
    if (key === fontFamily) return;
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    setFontFamily(key);
    api.setSetting('readerFontFamily', key);
  };
  const changeLineHeight = (key: LineHeightKey) => {
    if (key === lineHeightKey) return;
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    setLineHeightKey(key);
    api.setSetting('readerLineHeight', key);
  };
  const changePaperTint = (key: PaperTintKey) => {
    setPaperTint(key);
    api.setSetting('readerPaperTint', key);
    if (theme !== 'paper') {
      clearBookFlip();
      pendingOffsetRef.current = currentOffset();
      setTheme('paper');
      api.setSetting('readerTheme', 'paper');
    }
  };
  const changeZhMode = (key: ZhModeKey) => {
    if (key === zhMode) return;
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    setZhMode(key);
    api.setSetting('readerZhMode', key);
  };
  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressStageClickRef.current) {
      suppressStageClickRef.current = false;
      return;
    }
    if (loading || error || showToc || searchOpen) return;
    if (typographyOpen || ttsOpen) { setTypographyOpen(false); setTtsOpen(false); return; }
    if (event.target instanceof Element && event.target.closest('button, a, input, mark')) return;
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5;
    // 仅点击阅读区中央 48% 区域切换沉浸阅读，避免误触左右翻页边区
    if (ratio >= 0.26 && ratio <= 0.74) {
      setImmersive((v) => !v);
    }
  };
  const changeMode = (mode: ReadMode) => {
    if (mode === readMode) return;
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    setReadMode(mode);
    api.setSetting('readerMode', mode);
  };
  const toggleSpread = () => {
    clearBookFlip();
    pendingOffsetRef.current = currentOffset();
    setSpread((s) => {
      const next: 1 | 2 = s === 1 ? 2 : 1;
      api.setSetting('readerSpread', String(next));
      return next;
    });
  };
  const jumpToChapter = (ch: Chapter) => {
    setShowToc(false);
    clearBookFlip();
    const tc = chunkOf(ch.offset);
    pendingOffsetRef.current = ch.offset;
    setPosOffset(ch.offset);
    if (tc !== safeChunk) { setChunkIdx(tc); return; }
    relayout(); // 同块内直接重定位
  };

  const jumpToOffset = (offset: number) => {
    clearBookFlip();
    const safeOffset = Math.max(0, Math.min(content.length - 1, offset));
    const targetChunk = chunkOf(safeOffset);
    pendingOffsetRef.current = safeOffset;
    setPosOffset(safeOffset);
    if (targetChunk !== safeChunk) { setChunkIdx(targetChunk); return; }
    relayout();
  };
  jumpToOffsetRef.current = jumpToOffset;

  const toggleBookmark = () => {
    const offset = currentOffset();
    const chapter = [...chapters].reverse().find(item => item.offset <= offset);
    const existing = bookmarks.find(item => Math.abs(item.offset - offset) < 80);
    const next = existing
      ? bookmarks.filter(item => item !== existing)
      : [...bookmarks, { offset, title: chapter?.title ?? '正文', label: chapter?.title ?? '阅读位置 · ' + overallPct + '%' }]
        .sort((left, right) => left.offset - right.offset);
    setBookmarks(next);
    void api.setSetting(bookmarksKey, JSON.stringify(next));
  };

  const searchText = (direction: -1 | 1) => {
    const query = searchQuery.trim();
    if (!query) { setSearchMessage('输入关键词以查找正文'); return; }
    const start = searchMatchRef.current?.query === query
      ? searchMatchRef.current.offset
      : currentOffset() - (direction > 0 ? 1 : 0);
    const hit = findNextSearchOffset(content, query, start, direction);
    if (!hit) { setSearchMessage('没有找到匹配内容'); return; }
    searchMatchRef.current = { query, offset: hit.offset };
    setActiveSearchOffset(hit.offset);
    setSearchMessage(`${hit.index + 1} / ${hit.total}`);
    jumpToOffset(hit.offset);
  };

  // 当前所在章节（用于目录高亮），统一按 posOffset 判定
  const activeChapterIdx = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < chapters.length; i++) {
      if (chapters[i].offset <= posOffset) idx = i; else break;
    }
    return idx;
  }, [chapters, posOffset]);

  const gapEm = PARA_GAPS.find((g) => g.key === paraGap)?.em ?? 0.7;
  const activeFontStack = FONT_FAMILIES.find((f) => f.key === fontFamily)?.stack ?? FONT_FAMILIES[0].stack;
  const activeLineHeight = LINE_HEIGHTS.find((l) => l.key === lineHeightKey)?.value ?? 2.02;
  const px = -page * pageStep;
  const columnsTransform =
    readMode === 'scroll' ? 'none'
    : readMode === 'vertical' ? `translateY(${px}px)`
    : `translateX(${px}px)`;
  const totalChars = content.length || 1;
  const overallPct = Math.min(100, Math.max(0, Math.round((posOffset / totalChars) * 100)));

  return (
    <div ref={readerRef} className={`text-reader theme-${theme} paper-tint-${paperTint}${searchOpen ? ' search-open' : ''}${immersive ? ' is-immersive' : ''}${closing ? ' is-closing' : ''}`}>
      {/* 顶栏 */}
      <TextReaderTopbar
        bookTitle={video.name}
        searchOpen={searchOpen}
        hasBookmarkHere={bookmarks.some(item => Math.abs(item.offset - posOffset) < 80)}
        fontSize={fontSize}
        typographyOpen={typographyOpen}
        fontFamily={fontFamily}
        lineHeightKey={lineHeightKey}
        theme={theme}
        paperTint={paperTint}
        zhMode={zhMode}
        readMode={readMode}
        spread={spread}
        paraGap={paraGap}
        isFullscreen={isFullscreen}
        extraTools={(
          <TextReaderTtsControl
            supported={tts.supported}
            open={ttsOpen}
            status={tts.status}
            rate={tts.rate}
            voices={tts.voices}
            selectedVoiceUri={tts.selectedVoiceUri}
            sleepMinutes={tts.sleepMinutes}
            sleepRemainingSec={tts.sleepRemainingSec}
            disabled={loading || Boolean(error) || paras.length === 0}
            onSetOpen={(next) => {
              setImmersive(false);
              setTypographyOpen(false);
              setTtsOpen(next);
            }}
            onTogglePlayPause={tts.togglePlayPause}
            onStop={tts.stop}
            onStepParagraph={tts.stepParagraph}
            onChangeRate={tts.changeRate}
            onChangeVoice={tts.changeVoice}
            onChangeSleepMinutes={tts.changeSleepMinutes}
          />
        )}
        onToggleToc={() => { setImmersive(false); setTypographyOpen(false); setTtsOpen(false); setShowToc((s) => !s); }}
        onToggleSearch={() => { setImmersive(false); setTypographyOpen(false); setTtsOpen(false); setSearchOpen(open => !open); setSearchMessage(''); }}
        onToggleBookmark={toggleBookmark}
        onChangeFont={changeFont}
        onSetTypographyOpen={setTypographyOpen}
        onChangeFontFamily={changeFontFamily}
        onChangeLineHeight={changeLineHeight}
        onChangePaperTint={changePaperTint}
        onChangeZhMode={changeZhMode}
        onEnterImmersive={() => { setTypographyOpen(false); setImmersive(true); }}
        onChangeMode={changeMode}
        onToggleSpread={toggleSpread}
        onChangeGap={changeGap}
        onChangeTheme={changeTheme}
        onToggleFullscreen={toggleFullscreen}
        onClose={closeReader}
      />

      {searchOpen && (
        <TextReaderSearchPanel
          content={content}
          chapters={chapters}
          searchQuery={searchQuery}
          searchMessage={searchMessage}
          searchMatches={searchMatches}
          searchResultLimit={searchResultLimit}
          activeSearchOffset={activeSearchOffset}
          onChangeQuery={(value) => {
            setSearchQuery(value);
            setSearchResultLimit(100);
            setSearchMessage('');
            setActiveSearchOffset(null);
            searchMatchRef.current = null;
          }}
          onSearchDirection={searchText}
          onSelectMatch={(offset, index) => {
            searchMatchRef.current = { query: searchQuery.trim(), offset };
            setActiveSearchOffset(offset);
            setSearchMessage(`${index + 1} / ${searchMatches.length}`);
            jumpToOffset(offset);
          }}
          onLoadMore={() => setSearchResultLimit(limit => limit + 100)}
          onClose={() => setSearchOpen(false)}
        />
      )}

      {/* 目录抽屉 */}
      {showToc && (
        <TextReaderTocDrawer
          bookTitle={video.name}
          overallPct={overallPct}
          tocSection={tocSection}
          chapters={chapters}
          activeChapterIdx={activeChapterIdx}
          bookmarks={bookmarks}
          onChangeSection={setTocSection}
          onJumpToChapter={jumpToChapter}
          onJumpToBookmark={(offset) => { setShowToc(false); jumpToOffset(offset); }}
          onDeleteBookmark={(item) => {
            const next = bookmarks.filter(bookmark => bookmark !== item);
            setBookmarks(next);
            void api.setSetting(bookmarksKey, JSON.stringify(next));
          }}
          onClose={() => setShowToc(false)}
        />
      )}

      {/* 阅读区 */}
      <div
        className={`reader-viewport reader-mode-${readMode}${readMode === 'horizontal' && spread === 2 ? ' reader-spread-2' : ''}`}
        ref={viewportRef}
      >
        {loading && <div className="reader-status">正在加载...</div>}
        {error && <div className="reader-status reader-error">{error}</div>}
        <div
          className="reader-page-stage"
          onClick={handleStageClick}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={(event) => finishStageDrag(event, false)}
          onPointerCancel={(event) => finishStageDrag(event, true)}
        >
          <div className="reader-clip" ref={clipRef}>
            {!loading && !error && (
              <div
                key={safeChunk}
                className={`reader-columns${readMode === 'horizontal' && spread === 2 ? ' reader-columns-double' : ''}`}
                ref={columnsRef}
                style={{
                  fontSize,
                  fontFamily: activeFontStack,
                  lineHeight: activeLineHeight,
                  transform: columnsTransform,
                  ['--para-gap' as string]: `${gapEm}em`,
                }}
              >
                {chunkNodes}
              </div>
            )}
          </div>
          {pageFlip && theme === 'paper' && readMode === 'horizontal' && spread === 2 && (
            <TextReaderFlipLayer
              pageFlip={pageFlip}
              flipLayerRef={flipLayerRef}
              flipUnderHostRef={flipUnderHostRef}
              flipStaticHostRef={flipStaticHostRef}
              flipFrontHostRef={flipFrontHostRef}
              flipBackHostRef={flipBackHostRef}
              onAutoFlipEnd={finishAutoFlip}
            />
          )}
        </div>

        {/* 左右点击翻页热区 */}
        {!loading && !error && (
          <>
            <button className="reader-tap reader-tap-left" onClick={prevPage} aria-label="上一页">
              <ChevronLeft size={28} />
            </button>
            <button className="reader-tap reader-tap-right" onClick={nextPage} aria-label="下一页">
              <ChevronRight size={28} />
            </button>
          </>
        )}

        {/* 沉浸模式下右上角轻量化恢复按钮，避免鼠标用户找不到退出入口 */}
        {immersive && (
          <button
            type="button"
            className="reader-immersive-restore"
            onClick={() => setImmersive(false)}
            title="显示工具栏 (H)"
            aria-label="显示工具栏"
          >
            <Eye size={15} />
            <span>工具栏</span>
          </button>
        )}
      </div>

      {/* 底栏：章节 / 页码 / 全书进度 */}
      <div className="reader-footer">
        <span className="reader-footer-chapter">{chapters[activeChapterIdx]?.title ?? video.name}</span>
        <input className="reader-progress-slider app-range" aria-label="阅读进度" type="range" min={0} max={Math.max(1, content.length - 1)} value={Math.min(posOffset, Math.max(1, content.length - 1))} style={{ '--range-progress': overallPct + '%' } as React.CSSProperties}
          onChange={event => jumpToOffset(Number(event.target.value))} />
        <span className="reader-footer-page">
          {readMode === 'scroll'
            ? `${overallPct}%`
            : `${page + 1}/${pageCount} · ${overallPct}%`}
        </span>
      </div>
    </div>
  );
}
