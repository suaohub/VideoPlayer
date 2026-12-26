import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { X, List, Minus, Plus, ChevronLeft, ChevronRight, Maximize, Minimize, BookmarkPlus, Search, Trash2, Type, EyeOff, Eye } from 'lucide-react';
import { Theme, Video } from '../types';
import { api } from '../api';
import './TextReader.css';

interface TextReaderProps {
  video: Video;
  onClose: () => void;
  appTheme: Theme;
}

type ReaderTheme = 'paper' | 'day' | 'night';
// 翻页模式：横向翻页（多栏左右）/ 竖向翻页（整屏上下）/ 滚动（连续纵向滚动）
type ReadMode = 'horizontal' | 'vertical' | 'scroll';

interface Chapter {
  title: string;
  offset: number; // 在全文中的字符偏移
}

interface ReaderBookmark extends Chapter {
  label: string;
}

// 纸张双页 3D 翻书动画快照：支持自动翻页（auto）与鼠标按住页缘跟手拖动翻页（drag）
interface PageFlipState {
  id: number;
  mode: 'auto' | 'drag';
  direction: 'next' | 'prev';
  oldClone: HTMLElement;
  targetClone?: HTMLElement;
  targetChunk: number;
  commitPage?: number;
}

const BOOK_FLIP_DURATION_MS = 580;

function applyDragFlipVisuals(layer: HTMLElement | null, direction: 'next' | 'prev', rawProgress: number) {
  if (!layer) return;
  const p = Math.max(0, Math.min(1, rawProgress));
  const angle = direction === 'next' ? -p * 180 : p * 180;
  const under = Math.max(0, 1 - p / 0.58);
  const land = Math.max(0, (p - 0.42) / 0.58);
  const sinArc = Math.sin(p * Math.PI);
  const frontShade = p <= 0.5 ? sinArc : 0;
  const backShade = p >= 0.5 ? sinArc : 0;
  layer.style.setProperty('--flip-angle', `${angle.toFixed(2)}deg`);
  layer.style.setProperty('--flip-under-op', (under * 0.92).toFixed(3));
  layer.style.setProperty('--flip-under-sx', (0.04 + under * 0.96).toFixed(3));
  layer.style.setProperty('--flip-land-op', (land * 0.88).toFixed(3));
  layer.style.setProperty('--flip-land-sx', (0.04 + land * 0.96).toFixed(3));
  layer.style.setProperty('--flip-front-op', frontShade.toFixed(3));
  layer.style.setProperty('--flip-back-op', backShade.toFixed(3));
}

// 虚拟化分块：任意时刻只把一个 chunk 的段落挂进 DOM，避免整本书一次性进多栏布局
interface ChunkRange {
  start: number;       // 段落起始下标（含）
  end: number;         // 段落结束下标（不含）
  startOffset: number; // 该块首段字符偏移
}
// 单块字数：达到软阈值遇章节即断，超过硬上限强制断（应对超长章节/无章节长文）
const CHUNK_SOFT = 12000;
const CHUNK_HARD = 24000;

const FONT_MIN = 14;
const FONT_MAX = 32;
const THEMES: { key: ReaderTheme; label: string }[] = [
  { key: 'paper', label: '纸张' },
  { key: 'day', label: '日间' },
  { key: 'night', label: '夜间' },
];
const READ_MODES: { key: ReadMode; label: string }[] = [
  { key: 'horizontal', label: '横向' },
  { key: 'vertical', label: '竖向' },
  { key: 'scroll', label: '滚动' },
];

// 段落间距档位（对应段落下外边距，单位 em）
type ParaGapKey = 'compact' | 'normal' | 'loose';
const PARA_GAPS: { key: ParaGapKey; label: string; em: number }[] = [
  { key: 'compact', label: '紧凑', em: 0.15 },
  { key: 'normal', label: '标准', em: 0.7 },
  { key: 'loose', label: '宽松', em: 1.3 },
];

type FontFamilyKey = 'serif' | 'kaiti' | 'fangsong' | 'sans';
const FONT_FAMILIES: { key: FontFamilyKey; label: string; stack: string }[] = [
  { key: 'serif', label: '思源宋体', stack: "'Noto Serif SC','Source Han Serif SC','Songti SC','STSong','FZShuSong-Z01','PMingLiU','Microsoft YaHei UI',Georgia,serif" },
  { key: 'kaiti', label: '楷体', stack: "'KaiTi','STKaiti','Kaiti SC','Noto Serif SC',Georgia,serif" },
  { key: 'fangsong', label: '仿宋', stack: "'FangSong','STFangsong','FangSong SC','Noto Serif SC',Georgia,serif" },
  { key: 'sans', label: '雅黑', stack: "'Microsoft YaHei UI','Segoe UI','PingFang SC',sans-serif" },
];

type LineHeightKey = 'compact' | 'normal' | 'loose';
const LINE_HEIGHTS: { key: LineHeightKey; label: string; value: number }[] = [
  { key: 'compact', label: '紧凑', value: 1.75 },
  { key: 'normal', label: '适中', value: 2.02 },
  { key: 'loose', label: '舒展', value: 2.32 },
];

type PaperTintKey = 'ivory' | 'aged' | 'celadon';
const PAPER_TINTS: { key: PaperTintKey; label: string; swatch: string }[] = [
  { key: 'ivory', label: '象牙棉纸', swatch: '#f6eedc' },
  { key: 'aged', label: '古籍羊皮', swatch: '#edd9b4' },
  { key: 'celadon', label: '淡青宣纸', swatch: '#e2ecde' },
];

type ZhModeKey = 'original' | 't2s' | 's2t';
const ZH_MODES: { key: ZhModeKey; label: string }[] = [
  { key: 'original', label: '原文' },
  { key: 't2s', label: '转简体' },
  { key: 's2t', label: '转繁体' },
];
type ZhConverterFn = (text: string) => string;
let t2sConverterPromise: Promise<ZhConverterFn> | null = null;
let s2tConverterPromise: Promise<ZhConverterFn> | null = null;

function loadZhConverter(mode: Exclude<ZhModeKey, 'original'>): Promise<ZhConverterFn> {
  if (mode === 't2s') {
    t2sConverterPromise ??= import('opencc-js/t2cn').then((mod) => {
      const Converter = mod.Converter ?? mod.default?.Converter;
      return Converter({ from: 't', to: 'cn' });
    });
    return t2sConverterPromise;
  }
  s2tConverterPromise ??= import('opencc-js/cn2t').then((mod) => {
    const Converter = mod.Converter ?? mod.default?.Converter;
    return Converter({ from: 'cn', to: 'tw' });
  });
  return s2tConverterPromise;
}

// 章节标题正则：第X章/回/节/卷/话/篇 + 序章/楔子/引子/番外/尾声
const CHAPTER_RE = new RegExp(
  '^\\s*(' +
  '第[0-9零一二三四五六七八九十百千两]+[章回节卷话篇集部]' +
  '|序章|序言|楔子|引子|前言|后记|尾声|番外[^\\n]*|第[0-9零一二三四五六七八九十百千两]+)' +
  '[^\\n]{0,30}$',
);

interface Para {
  text: string;
  offset: number;   // 该段首字符在全文中的偏移
  isChapter: boolean;
}

// 把全文切成段落：丢弃空行，每段记录其在原文中的起始偏移（用于进度/章节定位）
function parseParagraphs(text: string, explicitChapterOffsets?: Set<number>): Para[] {
  const paras: Para[] = [];
  let offset = 0;
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      const paraOffset = offset + line.indexOf(trimmed);
      const isChapter = explicitChapterOffsets && explicitChapterOffsets.size > 0
        ? explicitChapterOffsets.has(paraOffset)
        : (trimmed.length <= 40 && CHAPTER_RE.test(trimmed));
      paras.push({ text: trimmed, offset: paraOffset, isChapter });
    }
    offset += line.length + 1; // +1 为被 split 掉的 \n
  }
  return paras;
}

// 把段落序列切成块：遇章节且已积够软阈值 -> 自然断；累计超硬上限 -> 强制断
function buildChunks(paras: Para[]): ChunkRange[] {
  if (paras.length === 0) return [];
  const chunks: ChunkRange[] = [];
  let start = 0;
  let chars = 0;
  for (let i = 0; i < paras.length; i++) {
    const boundary = i > start && paras[i].isChapter;
    if (i > start && ((boundary && chars >= CHUNK_SOFT) || chars >= CHUNK_HARD)) {
      chunks.push({ start, end: i, startOffset: paras[start].offset });
      start = i;
      chars = 0;
    }
    chars += paras[i].text.length;
  }
  chunks.push({ start, end: paras.length, startOffset: paras[start].offset });
  return chunks;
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
  const [immersive, setImmersive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [readMode, setReadMode] = useState<ReadMode>('horizontal');
  const [spread, setSpread] = useState<1 | 2>(1); // 横向双页
  const [pageStep, setPageStep] = useState(1);    // 每次翻页的步进像素（双页含栏间距）
  const [posOffset, setPosOffset] = useState(0);  // 当前阅读位置的字符偏移（进度/章节高亮/持久化）
  const [pageFlip, setPageFlip] = useState<PageFlipState | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const typographyRef = useRef<HTMLDivElement>(null);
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
  const searchMatches = useMemo(() => {
    const needle = searchQuery.trim().toLocaleLowerCase();
    if (!needle) return [];
    const haystack = content.toLocaleLowerCase();
    const matches: number[] = [];
    let offset = haystack.indexOf(needle);
    while (offset >= 0) {
      matches.push(offset);
      offset = haystack.indexOf(needle, offset + needle.length);
    }
    return matches;
  }, [content, searchQuery]);
  // 当前块下标做一次夹取，防止内容切换后越界
  const safeChunk = chunks.length > 0 ? Math.min(chunkIdx, chunks.length - 1) : 0;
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
          className={'reader-para' + (p.isChapter ? ' reader-para-chapter' : '')}
        >{body}</p>,
      );
    }
    return out;
  }, [chunks, safeChunk, paras, zhConverter, searchOpen, activeSearchOffset, searchQuery]);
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
    setPageFlip(null);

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
  }, [pageFlip, page, pageStep, safeChunk]);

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

  useLayoutEffect(() => {
    const reader = readerRef.current;
    const topbar = reader?.querySelector<HTMLElement>('.reader-topbar');
    if (!reader || !topbar) return;
    const observer = new ResizeObserver(() => reader.style.setProperty('--reader-topbar-height', `${topbar.offsetHeight}px`));
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);

  const relayoutRef = useRef(relayout);
  const currentOffsetRef = useRef(currentOffset);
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
  }, [loading]);

  const lastChunk = chunks.length - 1;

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
  }, [theme, readMode, spread, loading, error, page, pageStep, cancelDragTween]);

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
      startBookFlip('prev', safeChunk);
      setPage(page - 1);
      return;
    }
    if (safeChunk > 0) {
      startBookFlip('prev', safeChunk - 1);
      pendingLastPageRef.current = true;
      setPage(0);
      setChunkIdx(safeChunk - 1);
    }
  }, [readMode, page, safeChunk, startBookFlip]);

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
      startBookFlip('next', safeChunk);
      setPage(page + 1);
      return;
    }
    if (safeChunk < lastChunk) {
      startBookFlip('next', safeChunk + 1);
      setPage(0);
      setChunkIdx(safeChunk + 1);
    }
  }, [readMode, page, pageCount, safeChunk, lastChunk, startBookFlip]);

  // 点击排版弹出层外部自动收起
  useEffect(() => {
    if (!typographyOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!typographyRef.current?.contains(event.target as Node)) {
        setTypographyOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [typographyOpen]);

  // 翻页模式支持鼠标滚轮/触控板横滑翻页（带冷却节流，避免一次滚动连跳多页）
  useEffect(() => {
    if (loading || error || readMode === 'scroll') return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (showToc || typographyOpen) return;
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
  }, [loading, error, readMode, showToc, typographyOpen, theme, spread, nextPage, prevPage]);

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
  }, [loading, settingKey, currentOffset, content.length, video.id, onClose]);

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
  // 纸张 + 横向双页：鼠标按住左右外缘 28% 区域拖动即可跟手 3D 翻书
  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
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
  };
  const handleStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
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
  };
  const finishStageDrag = (event: React.PointerEvent<HTMLDivElement>, canceled: boolean) => {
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
  };
  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressStageClickRef.current) {
      suppressStageClickRef.current = false;
      return;
    }
    if (loading || error || showToc || searchOpen) return;
    if (typographyOpen) { setTypographyOpen(false); return; }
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
    const haystack = content.toLocaleLowerCase();
    const needle = query.toLocaleLowerCase();
    const start = searchMatchRef.current?.query === query
      ? searchMatchRef.current.offset
      : currentOffset() - (direction > 0 ? 1 : 0);
    const found = direction > 0
      ? (haystack.indexOf(needle, start + 1) >= 0 ? haystack.indexOf(needle, start + 1) : haystack.indexOf(needle))
      : (haystack.lastIndexOf(needle, Math.max(0, start - 1)) >= 0
        ? haystack.lastIndexOf(needle, Math.max(0, start - 1))
        : haystack.lastIndexOf(needle));
    if (found < 0) { setSearchMessage('没有找到匹配内容'); return; }
    searchMatchRef.current = { query, offset: found };
    setActiveSearchOffset(found);
    const precedingMatches = haystack.slice(0, found).split(needle).length - 1;
    const totalMatches = haystack.split(needle).length - 1;
    setSearchMessage((precedingMatches + 1) + ' / ' + totalMatches);
    jumpToOffset(found);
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
      <div className="reader-topbar">
        <button className="reader-icon-btn" onClick={() => { setImmersive(false); setTypographyOpen(false); setShowToc((s) => !s); }} title="目录">
          <List size={20} />
        </button>
        <div className="reader-book-identity"><span>正在阅读</span><div className="reader-title" title={video.name}>{video.name}</div></div>
        <div className="reader-tools">
          <button className={'reader-icon-btn' + (searchOpen ? ' active' : '')} onClick={() => { setImmersive(false); setTypographyOpen(false); setSearchOpen(open => !open); setSearchMessage(''); }} title="查找正文"><Search size={17} /></button>
          <button className={'reader-icon-btn' + (bookmarks.some(item => Math.abs(item.offset - posOffset) < 80) ? ' active' : '')} onClick={toggleBookmark} title="添加或移除当前位置书签"><BookmarkPlus size={17} /></button>
          <button className="reader-icon-btn" onClick={() => changeFont(-2)} title="缩小字号"><Minus size={18} /></button>
          <span className="reader-font-size">{fontSize}</span>
          <button className="reader-icon-btn" onClick={() => changeFont(2)} title="放大字号"><Plus size={18} /></button>
          <div className="reader-typography-anchor" ref={typographyRef}>
            <button
              className={'reader-icon-btn' + (typographyOpen ? ' active' : '')}
              onClick={() => setTypographyOpen((open) => !open)}
              title="排版与纸色设置"
              aria-label="排版与纸色设置"
              aria-expanded={typographyOpen}
            >
              <Type size={17} />
            </button>
            {typographyOpen && (
              <div className="reader-typography-popover" role="dialog" aria-label="排版与纸色设置">
                <div className="reader-typo-section">
                  <span className="reader-typo-label">阅读字体</span>
                  <div className="reader-typo-grid is-cols-2">
                    {FONT_FAMILIES.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        className={'reader-typo-chip' + (fontFamily === f.key ? ' active' : '')}
                        style={{ fontFamily: f.stack }}
                        onClick={() => changeFontFamily(f.key)}
                      >{f.label}</button>
                    ))}
                  </div>
                </div>
                <div className="reader-typo-section">
                  <span className="reader-typo-label">行距</span>
                  <div className="reader-typo-grid is-cols-3">
                    {LINE_HEIGHTS.map((l) => (
                      <button
                        key={l.key}
                        type="button"
                        className={'reader-typo-chip' + (lineHeightKey === l.key ? ' active' : '')}
                        onClick={() => changeLineHeight(l.key)}
                      >{l.label}</button>
                    ))}
                  </div>
                </div>
                <div className="reader-typo-section">
                  <span className="reader-typo-label">纸张色调</span>
                  <div className="reader-typo-grid is-cols-3">
                    {PAPER_TINTS.map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        className={'reader-typo-chip is-tint' + (theme === 'paper' && paperTint === p.key ? ' active' : '')}
                        onClick={() => changePaperTint(p.key)}
                      >
                        <i className="reader-typo-swatch" style={{ background: p.swatch }} />
                        <span>{p.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="reader-typo-section">
                  <span className="reader-typo-label">简繁转换</span>
                  <div className="reader-typo-grid is-cols-3">
                    {ZH_MODES.map((z) => (
                      <button
                        key={z.key}
                        type="button"
                        className={'reader-typo-chip' + (zhMode === z.key ? ' active' : '')}
                        onClick={() => changeZhMode(z.key)}
                      >{z.label}</button>
                    ))}
                  </div>
                </div>
                <div className="reader-typo-footer">
                  <button
                    type="button"
                    className="reader-typo-immersive-btn"
                    onClick={() => { setTypographyOpen(false); setImmersive(true); }}
                  >
                    <EyeOff size={14} />
                    <span>进入沉浸阅读（按 H 或点击页中恢复）</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="reader-theme-group" title="翻页效果">
            {READ_MODES.map((m) => (
              <button
                key={m.key}
                className={'reader-theme-btn' + (readMode === m.key ? ' active' : '')}
                onClick={() => changeMode(m.key)}
              >{m.label}</button>
            ))}
          </div>
          {readMode === 'horizontal' && (
            <button
              className={'reader-theme-btn' + (spread === 2 ? ' active' : '')}
              onClick={toggleSpread}
              title={spread === 1 ? '单页（点击切换双页）' : '双页（点击切换单页）'}
            >{spread === 1 ? '单页' : '双页'}</button>
          )}
          <div className="reader-theme-group" title="段落间距">
            {PARA_GAPS.map((g) => (
              <button
                key={g.key}
                className={'reader-theme-btn' + (paraGap === g.key ? ' active' : '')}
                onClick={() => changeGap(g.key)}
              >{g.label}</button>
            ))}
          </div>
          <div className="reader-theme-group">
            {THEMES.map((t) => (
              <button
                key={t.key}
                className={'reader-theme-btn' + (theme === t.key ? ' active' : '')}
                onClick={() => changeTheme(t.key)}
              >{t.label}</button>
            ))}
          </div>
          <button className="reader-icon-btn" onClick={toggleFullscreen} title="全屏 (F)">
            {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>
          <button className="reader-icon-btn" onClick={closeReader} title="关闭 (Esc)"><X size={20} /></button>
        </div>
      </div>

      {searchOpen && <aside className="reader-search-panel" aria-label="正文搜索">
        <div className="reader-search-heading"><div><Search size={18} /><strong>搜索正文</strong></div><button className="reader-icon-btn" title="关闭正文搜索" onClick={() => setSearchOpen(false)}><X size={17} /></button></div>
        <form className="reader-search" onSubmit={event => { event.preventDefault(); searchText(1); }}>
          <div className="reader-search-field"><Search size={16} /><input autoFocus aria-label="查找正文" placeholder="输入要查找的内容" value={searchQuery} onChange={event => { setSearchQuery(event.target.value); setSearchResultLimit(100); setSearchMessage(''); setActiveSearchOffset(null); searchMatchRef.current = null; }} /></div>
          <span role="status">{searchMessage || (searchQuery.trim() ? `找到 ${searchMatches.length} 处` : '搜索这本书的全部内容')}</span>
          <button type="button" title="上一个结果" onClick={() => searchText(-1)} disabled={!searchMatches.length}><ChevronLeft size={16} /></button>
          <button type="submit" title="下一个结果" disabled={!searchMatches.length}><ChevronRight size={16} /></button>
        </form>
        <div className="reader-search-results">
          {searchMatches.slice(0, searchResultLimit).map((offset, index) => <button className={'reader-search-result' + (activeSearchOffset === offset ? ' active' : '')} key={offset} onClick={() => {
            searchMatchRef.current = { query: searchQuery.trim(), offset };
            setActiveSearchOffset(offset);
            setSearchMessage(`${index + 1} / ${searchMatches.length}`);
            jumpToOffset(offset);
          }}><small>{[...chapters].reverse().find(item => item.offset <= offset)?.title ?? '正文'}</small><p>{content.slice(Math.max(0, offset - 18), offset)}<mark>{content.slice(offset, offset + searchQuery.trim().length)}</mark>{content.slice(offset + searchQuery.trim().length, offset + searchQuery.trim().length + 42)}</p></button>)}
          {searchMatches.length > searchResultLimit && <button className="reader-search-more" onClick={() => setSearchResultLimit(limit => limit + 100)}>加载更多结果</button>}
          {searchQuery.trim() && !searchMatches.length && <div className="reader-search-empty">没有找到匹配内容</div>}
        </div>
      </aside>}

      {/* 目录抽屉 */}
      {showToc && (
        <div className="reader-toc-mask" onClick={() => setShowToc(false)}>
          <div className="reader-toc" onClick={(e) => e.stopPropagation()}>
            <div className="reader-toc-heading"><strong>{video.name}</strong><span>{overallPct}% 已读</span></div>
            <div className="reader-toc-tabs">
              <button className={tocSection === 'chapters' ? 'active' : ''} onClick={() => setTocSection('chapters')}>目录 <small>{chapters.length}</small></button>
              <button className={tocSection === 'bookmarks' ? 'active' : ''} onClick={() => setTocSection('bookmarks')}>书签 <small>{bookmarks.length}</small></button>
            </div>
            <div className="reader-toc-list">
              {tocSection === 'chapters' ? <>
                {chapters.length === 0 && <div className="reader-toc-empty">未识别到章节</div>}
                {chapters.map((ch, i) => (
                  <button key={i} className={'reader-toc-item' + (i === activeChapterIdx ? ' active' : '')} onClick={() => jumpToChapter(ch)}>
                    <span>{String(i + 1).padStart(2, '0')}</span>{ch.title}
                  </button>
                ))}
              </> : <>
                {bookmarks.length === 0 && <div className="reader-toc-empty">点击书签按钮，保存当前位置</div>}
                {bookmarks.map(item => <div className="reader-bookmark-row" key={item.offset}>
                  <button className="reader-toc-item" onClick={() => { setShowToc(false); jumpToOffset(item.offset); }}>
                    <span><BookmarkPlus size={14} /></span><span className="reader-bookmark-copy"><strong>{item.label}</strong><small>{item.title}</small></span>
                  </button>
                  <button className="reader-bookmark-remove" title="删除书签" aria-label={'删除书签 ' + item.label} onClick={() => {
                    const next = bookmarks.filter(bookmark => bookmark !== item);
                    setBookmarks(next);
                    void api.setSetting(bookmarksKey, JSON.stringify(next));
                  }}><Trash2 size={14} /></button>
                </div>)}
              </>}
            </div>
          </div>
        </div>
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
            <div
              key={pageFlip.id}
              ref={flipLayerRef}
              className={`reader-flip-layer is-${pageFlip.direction}${pageFlip.mode === 'drag' ? ' is-interactive' : ''}`}
              aria-hidden="true"
            >
              {pageFlip.mode === 'drag' && (
                <div className={`reader-flip-under-page ${pageFlip.direction === 'next' ? 'is-right-half' : 'is-left-half'}`}>
                  <div className={`reader-flip-sheet-inner ${pageFlip.direction === 'next' ? 'is-right-half' : 'is-left-half'}`}>
                    <div className="reader-clip reader-flip-clip" ref={flipUnderHostRef} />
                  </div>
                </div>
              )}
              <div className="reader-flip-under-shadow" />
              <div className={`reader-flip-static-cover ${pageFlip.direction === 'next' ? 'is-left-half' : 'is-right-half'}`}>
                <div className={`reader-flip-sheet-inner ${pageFlip.direction === 'next' ? 'is-left-half' : 'is-right-half'}`}>
                  <div className="reader-clip reader-flip-clip" ref={flipStaticHostRef} />
                </div>
                <div className="reader-flip-landing-shadow" />
              </div>
              <div
                className="reader-flip-leaf"
                onAnimationEnd={(event) => {
                  if (pageFlip.mode !== 'auto' || event.target !== event.currentTarget) return;
                  const doneId = pageFlip.id;
                  setPageFlip((current) => (current?.id === doneId ? null : current));
                }}
              >
                <div className={`reader-flip-face is-front ${pageFlip.direction === 'next' ? 'is-right-half' : 'is-left-half'}`}>
                  <div className={`reader-flip-sheet-inner ${pageFlip.direction === 'next' ? 'is-right-half' : 'is-left-half'}`}>
                    <div className="reader-clip reader-flip-clip" ref={flipFrontHostRef} />
                  </div>
                  <div className="reader-flip-face-shade" />
                </div>
                <div className={`reader-flip-face is-back ${pageFlip.direction === 'next' ? 'is-left-half' : 'is-right-half'}`}>
                  <div className={`reader-flip-sheet-inner ${pageFlip.direction === 'next' ? 'is-left-half' : 'is-right-half'}`}>
                    <div className="reader-clip reader-flip-clip" ref={flipBackHostRef} />
                  </div>
                  <div className="reader-flip-face-shade" />
                </div>
              </div>
            </div>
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
