export type ReaderTheme = 'paper' | 'day' | 'night';
// 翻页模式：横向翻页（多栏左右）/ 竖向翻页（整屏上下）/ 滚动（连续纵向滚动）
export type ReadMode = 'horizontal' | 'vertical' | 'scroll';

export interface Chapter {
  title: string;
  offset: number; // 在全文中的字符偏移
}

export interface ReaderBookmark extends Chapter {
  label: string;
}

// 纸张双页 3D 翻书动画快照：支持自动翻页（auto）与鼠标按住页缘跟手拖动翻页（drag）
export interface PageFlipState {
  id: number;
  mode: 'auto' | 'drag';
  direction: 'next' | 'prev';
  oldClone: HTMLElement;
  targetClone?: HTMLElement;
  targetChunk: number;
  commitPage?: number;
}

export const BOOK_FLIP_DURATION_MS = 580;

export function applyDragFlipVisuals(layer: HTMLElement | null, direction: 'next' | 'prev', rawProgress: number) {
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
export interface ChunkRange {
  start: number;       // 段落起始下标（含）
  end: number;         // 段落结束下标（不含）
  startOffset: number; // 该块首段字符偏移
}

// 单块字数：达到软阈值遇章节即断，超过硬上限强制断（应对超长章节/无章节长文）
export const CHUNK_SOFT = 12000;
export const CHUNK_HARD = 24000;

export const FONT_MIN = 14;
export const FONT_MAX = 32;

export const THEMES: { key: ReaderTheme; label: string }[] = [
  { key: 'paper', label: '纸张' },
  { key: 'day', label: '日间' },
  { key: 'night', label: '夜间' },
];

export const READ_MODES: { key: ReadMode; label: string }[] = [
  { key: 'horizontal', label: '横向' },
  { key: 'vertical', label: '竖向' },
  { key: 'scroll', label: '滚动' },
];

// 段落间距档位（对应段落下外边距，单位 em）
export type ParaGapKey = 'compact' | 'normal' | 'loose';
export const PARA_GAPS: { key: ParaGapKey; label: string; em: number }[] = [
  { key: 'compact', label: '紧凑', em: 0.15 },
  { key: 'normal', label: '标准', em: 0.7 },
  { key: 'loose', label: '宽松', em: 1.3 },
];

export type FontFamilyKey = 'serif' | 'kaiti' | 'fangsong' | 'sans';
export const FONT_FAMILIES: { key: FontFamilyKey; label: string; stack: string }[] = [
  { key: 'serif', label: '思源宋体', stack: "'Noto Serif SC','Source Han Serif SC','Songti SC','STSong','FZShuSong-Z01','PMingLiU','Microsoft YaHei UI',Georgia,serif" },
  { key: 'kaiti', label: '楷体', stack: "'KaiTi','STKaiti','Kaiti SC','Noto Serif SC',Georgia,serif" },
  { key: 'fangsong', label: '仿宋', stack: "'FangSong','STFangsong','FangSong SC','Noto Serif SC',Georgia,serif" },
  { key: 'sans', label: '雅黑', stack: "'Microsoft YaHei UI','Segoe UI','PingFang SC',sans-serif" },
];

export type LineHeightKey = 'compact' | 'normal' | 'loose';
export const LINE_HEIGHTS: { key: LineHeightKey; label: string; value: number }[] = [
  { key: 'compact', label: '紧凑', value: 1.75 },
  { key: 'normal', label: '适中', value: 2.02 },
  { key: 'loose', label: '舒展', value: 2.32 },
];

export type PaperTintKey = 'ivory' | 'aged' | 'celadon';
export const PAPER_TINTS: { key: PaperTintKey; label: string; swatch: string }[] = [
  { key: 'ivory', label: '象牙棉纸', swatch: '#f6eedc' },
  { key: 'aged', label: '古籍羊皮', swatch: '#edd9b4' },
  { key: 'celadon', label: '淡青宣纸', swatch: '#e2ecde' },
];

export type ZhModeKey = 'original' | 't2s' | 's2t';
export const ZH_MODES: { key: ZhModeKey; label: string }[] = [
  { key: 'original', label: '原文' },
  { key: 't2s', label: '转简体' },
  { key: 's2t', label: '转繁体' },
];

export type ZhConverterFn = (text: string) => string;
let t2sConverterPromise: Promise<ZhConverterFn> | null = null;
let s2tConverterPromise: Promise<ZhConverterFn> | null = null;

export function loadZhConverter(mode: Exclude<ZhModeKey, 'original'>): Promise<ZhConverterFn> {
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

export interface Para {
  text: string;
  offset: number;   // 该段首字符在全文中的偏移
  isChapter: boolean;
}

// 把全文切成段落：丢弃空行，每段记录其在原文中的起始偏移（用于进度/章节定位）
export function parseParagraphs(text: string, explicitChapterOffsets?: Set<number>): Para[] {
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

export function findSearchMatches(content: string, query: string): number[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const haystack = content.toLocaleLowerCase();
  const matches: number[] = [];
  let offset = haystack.indexOf(needle);
  while (offset >= 0) {
    matches.push(offset);
    offset = haystack.indexOf(needle, offset + needle.length);
  }
  return matches;
}

export function findNextSearchOffset(
  content: string,
  query: string,
  startOffset: number,
  direction: -1 | 1,
): { offset: number; index: number; total: number } | null {
  const haystack = content.toLocaleLowerCase();
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return null;
  const found = direction > 0
    ? (haystack.indexOf(needle, startOffset + 1) >= 0 ? haystack.indexOf(needle, startOffset + 1) : haystack.indexOf(needle))
    : (haystack.lastIndexOf(needle, Math.max(0, startOffset - 1)) >= 0
      ? haystack.lastIndexOf(needle, Math.max(0, startOffset - 1))
      : haystack.lastIndexOf(needle));
  if (found < 0) return null;
  const preceding = haystack.slice(0, found).split(needle).length - 1;
  const total = haystack.split(needle).length - 1;
  return { offset: found, index: preceding, total };
}

// 把段落序列切成块：遇章节且已积够软阈值 -> 自然断；累计超硬上限 -> 强制断
export function buildChunks(paras: Para[]): ChunkRange[] {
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
