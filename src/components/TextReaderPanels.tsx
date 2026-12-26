import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  List,
  Maximize,
  Minimize,
  Minus,
  Plus,
  Search,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  FONT_FAMILIES,
  LINE_HEIGHTS,
  PAPER_TINTS,
  PARA_GAPS,
  READ_MODES,
  THEMES,
  ZH_MODES,
  type Chapter,
  type FontFamilyKey,
  type LineHeightKey,
  type PageFlipState,
  type PaperTintKey,
  type ParaGapKey,
  type ReaderBookmark,
  type ReaderTheme,
  type ReadMode,
  type ZhModeKey,
} from './textReaderUtils';

interface TextReaderTopbarProps {
  bookTitle: string;
  searchOpen: boolean;
  hasBookmarkHere: boolean;
  fontSize: number;
  typographyOpen: boolean;
  fontFamily: FontFamilyKey;
  lineHeightKey: LineHeightKey;
  theme: ReaderTheme;
  paperTint: PaperTintKey;
  zhMode: ZhModeKey;
  readMode: ReadMode;
  spread: 1 | 2;
  paraGap: ParaGapKey;
  isFullscreen: boolean;
  extraTools?: ReactNode;
  onToggleToc: () => void;
  onToggleSearch: () => void;
  onToggleBookmark: () => void;
  onChangeFont: (delta: number) => void;
  onSetTypographyOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  onChangeFontFamily: (key: FontFamilyKey) => void;
  onChangeLineHeight: (key: LineHeightKey) => void;
  onChangePaperTint: (key: PaperTintKey) => void;
  onChangeZhMode: (key: ZhModeKey) => void;
  onEnterImmersive: () => void;
  onChangeMode: (mode: ReadMode) => void;
  onToggleSpread: () => void;
  onChangeGap: (key: ParaGapKey) => void;
  onChangeTheme: (theme: ReaderTheme) => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
}

export function TextReaderTopbar({
  bookTitle,
  searchOpen,
  hasBookmarkHere,
  fontSize,
  typographyOpen,
  fontFamily,
  lineHeightKey,
  theme,
  paperTint,
  zhMode,
  readMode,
  spread,
  paraGap,
  isFullscreen,
  extraTools,
  onToggleToc,
  onToggleSearch,
  onToggleBookmark,
  onChangeFont,
  onSetTypographyOpen,
  onChangeFontFamily,
  onChangeLineHeight,
  onChangePaperTint,
  onChangeZhMode,
  onEnterImmersive,
  onChangeMode,
  onToggleSpread,
  onChangeGap,
  onChangeTheme,
  onToggleFullscreen,
  onClose,
}: TextReaderTopbarProps) {
  const typographyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!typographyOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!typographyRef.current?.contains(event.target as Node)) {
        onSetTypographyOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [typographyOpen, onSetTypographyOpen]);

  return (
    <div className="reader-topbar">
      <button className="reader-icon-btn" onClick={onToggleToc} title="目录">
        <List size={20} />
      </button>
      <div className="reader-book-identity"><span>正在阅读</span><div className="reader-title" title={bookTitle}>{bookTitle}</div></div>
      <div className="reader-tools">
        {extraTools}
        <button className={'reader-icon-btn' + (searchOpen ? ' active' : '')} onClick={onToggleSearch} title="查找正文"><Search size={17} /></button>
        <button className={'reader-icon-btn' + (hasBookmarkHere ? ' active' : '')} onClick={onToggleBookmark} title="添加或移除当前位置书签"><BookmarkPlus size={17} /></button>
        <button className="reader-icon-btn" onClick={() => onChangeFont(-2)} title="缩小字号"><Minus size={18} /></button>
        <span className="reader-font-size">{fontSize}</span>
        <button className="reader-icon-btn" onClick={() => onChangeFont(2)} title="放大字号"><Plus size={18} /></button>
        <div className="reader-typography-anchor" ref={typographyRef}>
          <button
            className={'reader-icon-btn' + (typographyOpen ? ' active' : '')}
            onClick={() => onSetTypographyOpen((open) => !open)}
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
                      onClick={() => onChangeFontFamily(f.key)}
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
                      onClick={() => onChangeLineHeight(l.key)}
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
                      onClick={() => onChangePaperTint(p.key)}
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
                      onClick={() => onChangeZhMode(z.key)}
                    >{z.label}</button>
                  ))}
                </div>
              </div>
              <div className="reader-typo-footer">
                <button
                  type="button"
                  className="reader-typo-immersive-btn"
                  onClick={onEnterImmersive}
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
              onClick={() => onChangeMode(m.key)}
            >{m.label}</button>
          ))}
        </div>
        {readMode === 'horizontal' && (
          <button
            className={'reader-theme-btn' + (spread === 2 ? ' active' : '')}
            onClick={onToggleSpread}
            title={spread === 1 ? '单页（点击切换双页）' : '双页（点击切换单页）'}
          >{spread === 1 ? '单页' : '双页'}</button>
        )}
        <div className="reader-theme-group" title="段落间距">
          {PARA_GAPS.map((g) => (
            <button
              key={g.key}
              className={'reader-theme-btn' + (paraGap === g.key ? ' active' : '')}
              onClick={() => onChangeGap(g.key)}
            >{g.label}</button>
          ))}
        </div>
        <div className="reader-theme-group">
          {THEMES.map((t) => (
            <button
              key={t.key}
              className={'reader-theme-btn' + (theme === t.key ? ' active' : '')}
              onClick={() => onChangeTheme(t.key)}
            >{t.label}</button>
          ))}
        </div>
        <button className="reader-icon-btn" onClick={onToggleFullscreen} title="全屏 (F)">
          {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
        <button className="reader-icon-btn" onClick={onClose} title="关闭 (Esc)"><X size={20} /></button>
      </div>
    </div>
  );
}

interface TextReaderSearchPanelProps {
  content: string;
  chapters: Chapter[];
  searchQuery: string;
  searchMessage: string;
  searchMatches: number[];
  searchResultLimit: number;
  activeSearchOffset: number | null;
  onChangeQuery: (query: string) => void;
  onSearchDirection: (direction: -1 | 1) => void;
  onSelectMatch: (offset: number, index: number) => void;
  onLoadMore: () => void;
  onClose: () => void;
}

export function TextReaderSearchPanel({
  content,
  chapters,
  searchQuery,
  searchMessage,
  searchMatches,
  searchResultLimit,
  activeSearchOffset,
  onChangeQuery,
  onSearchDirection,
  onSelectMatch,
  onLoadMore,
  onClose,
}: TextReaderSearchPanelProps) {
  return (
    <aside className="reader-search-panel" aria-label="正文搜索">
      <div className="reader-search-heading"><div><Search size={18} /><strong>搜索正文</strong></div><button className="reader-icon-btn" title="关闭正文搜索" onClick={onClose}><X size={17} /></button></div>
      <form className="reader-search" onSubmit={event => { event.preventDefault(); onSearchDirection(1); }}>
        <div className="reader-search-field"><Search size={16} /><input autoFocus aria-label="查找正文" placeholder="输入要查找的内容" value={searchQuery} onChange={event => onChangeQuery(event.target.value)} /></div>
        <span role="status">{searchMessage || (searchQuery.trim() ? `找到 ${searchMatches.length} 处` : '搜索这本书的全部内容')}</span>
        <button type="button" title="上一个结果" onClick={() => onSearchDirection(-1)} disabled={!searchMatches.length}><ChevronLeft size={16} /></button>
        <button type="submit" title="下一个结果" disabled={!searchMatches.length}><ChevronRight size={16} /></button>
      </form>
      <div className="reader-search-results">
        {searchMatches.slice(0, searchResultLimit).map((offset, index) => (
          <button
            className={'reader-search-result' + (activeSearchOffset === offset ? ' active' : '')}
            key={offset}
            onClick={() => onSelectMatch(offset, index)}
          >
            <small>{[...chapters].reverse().find(item => item.offset <= offset)?.title ?? '正文'}</small>
            <p>{content.slice(Math.max(0, offset - 18), offset)}<mark>{content.slice(offset, offset + searchQuery.trim().length)}</mark>{content.slice(offset + searchQuery.trim().length, offset + searchQuery.trim().length + 42)}</p>
          </button>
        ))}
        {searchMatches.length > searchResultLimit && <button className="reader-search-more" onClick={onLoadMore}>加载更多结果</button>}
        {searchQuery.trim() && !searchMatches.length && <div className="reader-search-empty">没有找到匹配内容</div>}
      </div>
    </aside>
  );
}

interface TextReaderTocDrawerProps {
  bookTitle: string;
  overallPct: number;
  tocSection: 'chapters' | 'bookmarks';
  chapters: Chapter[];
  activeChapterIdx: number;
  bookmarks: ReaderBookmark[];
  onChangeSection: (section: 'chapters' | 'bookmarks') => void;
  onJumpToChapter: (ch: Chapter) => void;
  onJumpToBookmark: (offset: number) => void;
  onDeleteBookmark: (bookmark: ReaderBookmark) => void;
  onClose: () => void;
}

export function TextReaderTocDrawer({
  bookTitle,
  overallPct,
  tocSection,
  chapters,
  activeChapterIdx,
  bookmarks,
  onChangeSection,
  onJumpToChapter,
  onJumpToBookmark,
  onDeleteBookmark,
  onClose,
}: TextReaderTocDrawerProps) {
  return (
    <div className="reader-toc-mask" onClick={onClose}>
      <div className="reader-toc" onClick={(e) => e.stopPropagation()}>
        <div className="reader-toc-heading"><strong>{bookTitle}</strong><span>{overallPct}% 已读</span></div>
        <div className="reader-toc-tabs">
          <button className={tocSection === 'chapters' ? 'active' : ''} onClick={() => onChangeSection('chapters')}>目录 <small>{chapters.length}</small></button>
          <button className={tocSection === 'bookmarks' ? 'active' : ''} onClick={() => onChangeSection('bookmarks')}>书签 <small>{bookmarks.length}</small></button>
        </div>
        <div className="reader-toc-list">
          {tocSection === 'chapters' ? <>
            {chapters.length === 0 && <div className="reader-toc-empty">未识别到章节</div>}
            {chapters.map((ch, i) => (
              <button key={i} className={'reader-toc-item' + (i === activeChapterIdx ? ' active' : '')} onClick={() => onJumpToChapter(ch)}>
                <span>{String(i + 1).padStart(2, '0')}</span>{ch.title}
              </button>
            ))}
          </> : <>
            {bookmarks.length === 0 && <div className="reader-toc-empty">点击书签按钮，保存当前位置</div>}
            {bookmarks.map(item => (
              <div className="reader-bookmark-row" key={item.offset}>
                <button className="reader-toc-item" onClick={() => onJumpToBookmark(item.offset)}>
                  <span><BookmarkPlus size={14} /></span><span className="reader-bookmark-copy"><strong>{item.label}</strong><small>{item.title}</small></span>
                </button>
                <button
                  className="reader-bookmark-remove"
                  title="删除书签"
                  aria-label={'删除书签 ' + item.label}
                  onClick={() => onDeleteBookmark(item)}
                ><Trash2 size={14} /></button>
              </div>
            ))}
          </>}
        </div>
      </div>
    </div>
  );
}

interface TextReaderFlipLayerProps {
  pageFlip: PageFlipState;
  flipLayerRef: RefObject<HTMLDivElement | null>;
  flipUnderHostRef: RefObject<HTMLDivElement | null>;
  flipStaticHostRef: RefObject<HTMLDivElement | null>;
  flipFrontHostRef: RefObject<HTMLDivElement | null>;
  flipBackHostRef: RefObject<HTMLDivElement | null>;
  onAutoFlipEnd: (doneId: number) => void;
}

export function TextReaderFlipLayer({
  pageFlip,
  flipLayerRef,
  flipUnderHostRef,
  flipStaticHostRef,
  flipFrontHostRef,
  flipBackHostRef,
  onAutoFlipEnd,
}: TextReaderFlipLayerProps) {
  return (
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
          onAutoFlipEnd(pageFlip.id);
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
  );
}
