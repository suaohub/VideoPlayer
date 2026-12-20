import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  File,
  Film,
  FolderOpen,
  Images,
  LayoutGrid,
  ListOrdered,
  Minimize2,
  Music2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Folder, MediaType } from '../types';
import {
  ANALYSIS_KINDS,
  ANALYSIS_LABELS,
  analysisKind,
  analyzeStorage,
  emptyBreakdown,
  formatStorage,
  storageTotal,
  type AnalysisKind,
  type FileAnalysisData,
  type StorageBreakdown,
  type StorageFile,
} from '../fileAnalysis';
import { layoutTreemap } from '../treemap';
import { exactBytes } from '../formatBytes';
import './FileAnalysis.css';

interface Props {
  revision: string;
  unmountedDrives: string[];
  onOpenLibrary: (folder: Folder, kind: MediaType) => void;
  onOpenFolder: (folder: Folder) => void;
  onPlayFile?: (file: StorageFile) => void;
  onCompressFile?: (file: StorageFile) => void;
  onToggleMarkForDeletion?: (fileId: number) => Promise<void> | void;
  onImport: () => void;
}

interface Entry {
  key: string;
  name: string;
  path: string;
  bytes: number;
  count: number;
  folder?: Folder;
  file?: StorageFile;
  value: StorageBreakdown;
  dominant: AnalysisKind;
  childCount: number;
  previews: { key: string; bytes: number; name: string }[];
}

type AnalysisViewMode = 'treemap' | 'top';

const KIND_COLORS: Record<AnalysisKind, string> = {
  video: '#4b83f2',
  audio: '#2ba98a',
  text: '#d6953b',
  comic: '#8c6ce6',
};

function KindIcon({ kind, size = 14 }: { kind: AnalysisKind; size?: number }) {
  if (kind === 'video') return <Film size={size} />;
  if (kind === 'audio') return <Music2 size={size} />;
  if (kind === 'text') return <BookOpen size={size} />;
  return <Images size={size} />;
}

function normalize(path: string) {
  let value = path.split(String.fromCharCode(92)).join('/').toLowerCase();
  while (value.endsWith('/')) value = value.slice(0, -1);
  return value;
}

function fileBreakdown(file: StorageFile) {
  const value = emptyBreakdown();
  value[analysisKind(file.ext)] = { bytes: file.bytes, count: 1, markedBytes: file.marked ? file.bytes : 0 };
  return value;
}

function dominantKind(breakdown: StorageBreakdown, filterKind: MediaType): AnalysisKind {
  if (filterKind !== 'all') return filterKind;
  let best: AnalysisKind = 'video';
  let bestBytes = -1;
  for (const k of ANALYSIS_KINDS) {
    if (breakdown[k].bytes > bestBytes) {
      bestBytes = breakdown[k].bytes;
      best = k;
    }
  }
  return best;
}

const percent = (bytes: number, total: number) => (
  total > 0 ? (bytes / total * 100 < 0.1 ? '< 0.1' : (bytes / total * 100).toFixed(1)) + '%' : '0%'
);

export function FileAnalysis({
  revision,
  unmountedDrives,
  onOpenLibrary,
  onOpenFolder,
  onPlayFile,
  onCompressFile,
  onToggleMarkForDeletion,
  onImport,
}: Props) {
  const [data, setData] = useState<FileAnalysisData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [scopeId, setScopeId] = useState<number | null>(null);
  const [kind, setKind] = useState<MediaType>('all');
  const [viewMode, setViewMode] = useState<AnalysisViewMode>('treemap');
  const [search, setSearch] = useState('');
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 500 });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api.getFileAnalysis()
      .then((result) => { if (!cancelled) setData(result); })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : '读取统计失败'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [revision, refresh]);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setCanvasSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewMode]);

  const available = useMemo(() => {
    if (!data) return null;
    const folders = data.folders.filter((folder) => !unmountedDrives.some((drive) => (
      normalize(folder.path) === normalize(drive) || normalize(folder.path).startsWith(normalize(drive) + '/')
    )));
    const ids = new Set(folders.map((folder) => folder.id));
    return {
      ...data,
      folders,
      rows: data.rows.filter((row) => row.folderId == null || ids.has(row.folderId)),
      files: (data.files ?? []).filter((file) => file.folderId == null || ids.has(file.folderId)),
    };
  }, [data, unmountedDrives]);

  const analysis = useMemo(() => (available ? analyzeStorage(available) : null), [available]);

  const filesByFolder = useMemo(() => {
    const map = new Map<number | null, StorageFile[]>();
    for (const file of available?.files ?? []) {
      const list = map.get(file.folderId) ?? [];
      list.push(file);
      map.set(file.folderId, list);
    }
    return map;
  }, [available]);

  const scope = scopeId == null ? undefined : analysis?.nodes.get(scopeId);
  useEffect(() => {
    if (analysis && scopeId != null && !analysis.nodes.has(scopeId)) setScopeId(null);
  }, [analysis, scopeId]);

  const enter = (id: number | null) => {
    setScopeId(id);
    setSearch('');
    setSelected(null);
    setHovered(null);
  };

  const breakdown = scope?.total ?? analysis?.total;
  const total = breakdown ? storageTotal(breakdown, kind) : { bytes: 0, count: 0, markedBytes: 0 };

  const entries = useMemo(() => {
    const result: Entry[] = [];
    for (const id of scope?.children ?? analysis?.roots ?? []) {
      const node = analysis!.nodes.get(id)!;
      const stats = storageTotal(node.total, kind);
      if (kind !== 'all' && !stats.count) continue;
      const previews = node.children.map((childId) => {
        const child = analysis!.nodes.get(childId)!;
        return { key: 'd' + childId, name: child.folder.name, bytes: storageTotal(child.total, kind).bytes };
      });
      for (const file of filesByFolder.get(id) ?? []) {
        if (kind === 'all' || analysisKind(file.ext) === kind) {
          previews.push({ key: 'f' + file.id, name: file.name, bytes: file.bytes });
        }
      }
      result.push({
        key: 'd' + id,
        name: node.folder.name,
        path: node.folder.path,
        ...stats,
        folder: node.folder,
        value: node.total,
        dominant: dominantKind(node.total, kind),
        childCount: node.children.length,
        previews: previews.sort((a, b) => b.bytes - a.bytes).slice(0, 50),
      });
    }
    for (const file of filesByFolder.get(scope?.folder.id ?? null) ?? []) {
      if (kind !== 'all' && analysisKind(file.ext) !== kind) continue;
      const value = fileBreakdown(file);
      result.push({
        key: 'f' + file.id,
        name: file.name,
        path: file.path,
        bytes: file.bytes,
        count: 1,
        file,
        value,
        dominant: analysisKind(file.ext),
        childCount: 0,
        previews: [],
      });
    }
    return result.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  }, [scope, analysis, filesByFolder, kind]);

  // 递归收集当前作用域下的全部文件，用于「大文件排行」视图
  const topFiles = useMemo(() => {
    if (!available || !analysis) return [];
    let allowedFolders: Set<number> | null = null;
    if (scope) {
      allowedFolders = new Set<number>();
      const stack = [scope.folder.id];
      while (stack.length) {
        const currentId = stack.pop()!;
        if (allowedFolders.has(currentId)) continue;
        allowedFolders.add(currentId);
        const node = analysis.nodes.get(currentId);
        if (node) stack.push(...node.children);
      }
    }
    const query = search.trim().toLowerCase();
    return available.files
      .filter((file) => {
        if (allowedFolders && (file.folderId == null || !allowedFolders.has(file.folderId))) return false;
        if (kind !== 'all' && analysisKind(file.ext) !== kind) return false;
        if (query && !(file.name + ' ' + file.path).toLowerCase().includes(query)) return false;
        return file.bytes > 0;
      })
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 50);
  }, [available, analysis, scope, kind, search]);

  const matching = entries.filter((entry) => (
    !search.trim() || (entry.name + ' ' + entry.path).toLowerCase().includes(search.trim().toLowerCase())
  ));
  const displayedBytes = matching.reduce((sum, entry) => sum + entry.bytes, 0);
  const tiles = layoutTreemap(matching, canvasSize.width, canvasSize.height);
  const byKey = new Map(matching.map((entry) => [entry.key, entry]));
  const detail = entries.find((entry) => entry.key === (hovered ?? selected));

  const breadcrumbs: Folder[] = [];
  let ancestor = scope;
  const visited = new Set<number>();
  while (ancestor && !visited.has(ancestor.folder.id)) {
    visited.add(ancestor.folder.id);
    breadcrumbs.unshift(ancestor.folder);
    ancestor = ancestor.folder.parent_id == null ? undefined : analysis?.nodes.get(ancestor.folder.parent_id);
  }

  const inspect = (entry: Entry) => {
    if (entry.folder) enter(entry.folder.id);
    else {
      setSelected(entry.key);
      setHovered(null);
    }
  };

  const handleToggleMark = async (file: StorageFile) => {
    if (!onToggleMarkForDeletion || markingId === file.id) return;
    setMarkingId(file.id);
    try {
      await onToggleMarkForDeletion(file.id);
      setRefresh((v) => v + 1);
    } finally {
      setMarkingId(null);
    }
  };

  const detailSegments = detail?.folder
    ? ANALYSIS_KINDS.map((k) => ({
        kind: k,
        bytes: detail.value[k].bytes,
        ratio: detail.bytes > 0 ? (detail.value[k].bytes / detail.bytes) * 100 : 0,
      })).filter((seg) => seg.bytes > 0)
    : [];

  return (
    <section className="analysis-page" aria-label="文件分析" aria-busy={loading}>
      <header className="analysis-header">
        <div className="analysis-header-title">
          <h1>文件分析</h1>
          <span className="analysis-header-sub">按目录占比定位大文件，支持直接播放与标记清理</span>
        </div>
        <button type="button" className="analysis-refresh" onClick={() => setRefresh((value) => value + 1)} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'spin' : undefined} />
          <span>{loading ? '统计中…' : '刷新统计'}</span>
        </button>
      </header>

      {error && (
        <div className="analysis-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setRefresh((value) => value + 1)}>重试</button>
        </div>
      )}

      <div className="analysis-summary">
        <div className="analysis-summary-left">
          <span className="analysis-caption">{scope ? scope.folder.name : '全部导入'}</span>
          <strong className="analysis-total" title={exactBytes(total.bytes)}>
            {loading && !data ? '—' : formatStorage(total.bytes)}
          </strong>
          <span className="analysis-summary-count">
            {total.count.toLocaleString()} 个媒体 · {scope?.children.length ?? analysis?.roots.length ?? 0} 个目录
          </span>
        </div>
        <div className="analysis-legend">
          {ANALYSIS_KINDS.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setKind(kind === key ? 'all' : key)}
              aria-pressed={kind === key}
            >
              <i style={{ background: KIND_COLORS[key] }} />
              <span>{ANALYSIS_LABELS[key]}</span>
              <b>{formatStorage(breakdown?.[key].bytes ?? 0)}</b>
            </button>
          ))}
        </div>
      </div>

      <div className="analysis-controls">
        <div className="analysis-filters" role="group" aria-label="分析媒体类型">
          {(['all', ...ANALYSIS_KINDS] as MediaType[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={kind === key}
              onClick={() => { setKind(key); setSelected(null); setHovered(null); }}
            >
              {key === 'all' ? '全部' : ANALYSIS_LABELS[key]}
            </button>
          ))}
        </div>

        <div className="analysis-view-switch" role="group" aria-label="分析视图">
          <button
            type="button"
            className={viewMode === 'treemap' ? 'is-active' : undefined}
            aria-pressed={viewMode === 'treemap'}
            onClick={() => setViewMode('treemap')}
          >
            <LayoutGrid size={13} />
            <span>空间树图</span>
          </button>
          <button
            type="button"
            className={viewMode === 'top' ? 'is-active' : undefined}
            aria-pressed={viewMode === 'top'}
            onClick={() => setViewMode('top')}
          >
            <ListOrdered size={13} />
            <span>大文件排行</span>
          </button>
        </div>

        <label className="analysis-search">
          <Search size={14} />
          <input
            aria-label="搜索分析文件夹"
            placeholder={viewMode === 'top' ? '搜索大文件名或路径' : '搜索当前层级'}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button type="button" className="analysis-search-clear" onClick={() => setSearch('')} aria-label="清空搜索">
              <X size={13} />
            </button>
          )}
        </label>
      </div>

      <div className="analysis-map-toolbar">
        <nav className="analysis-breadcrumb" aria-label="分析目录">
          <button type="button" onClick={() => enter(null)} aria-current={!scope ? 'page' : undefined}>全部导入</button>
          {breadcrumbs.map((folder, index) => (
            <span key={folder.id}>
              <ChevronRight size={13} />
              <button
                type="button"
                title={folder.path}
                onClick={() => enter(folder.id)}
                aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}
              >
                {folder.name}
              </button>
            </span>
          ))}
        </nav>

        <div className="analysis-map-toolbar-right">
          <span className="analysis-map-meta">
            {viewMode === 'top'
              ? `前 ${topFiles.length} 个最大文件`
              : `${matching.length} 项${search.trim() ? ' · ' + formatStorage(displayedBytes) : ''}`}
          </span>
          <button
            type="button"
            className="analysis-up"
            disabled={!scope}
            onClick={() => enter(scope?.folder.parent_id ?? null)}
            title="返回上一级目录（在树图上右键也可快速返回）"
          >
            <ArrowLeft size={13} />
            <span>上一级</span>
          </button>
        </div>
      </div>

      {viewMode === 'treemap' ? (
        <>
          <div
            className="analysis-treemap"
            ref={canvasRef}
            aria-label="文件占用矩形树图"
            onMouseLeave={() => setHovered(null)}
            onContextMenu={(event) => {
              if (!scope) return;
              event.preventDefault();
              enter(scope.folder.parent_id ?? null);
            }}
          >
            {tiles.map((tile, index) => {
              const entry = byKey.get(tile.key)!;
              const compact = tile.width < 125 || tile.height < 90;
              const tiny = tile.width < 55 || tile.height < 36;
              const previews = layoutTreemap(entry.previews, tile.width - 14, tile.height - 98);
              const tileShade = index % 3 === 0 ? 22 : index % 3 === 1 ? 16 : 28;
              return (
                <button
                  key={tile.key}
                  type="button"
                  className={
                    'analysis-tile'
                    + (compact ? ' is-compact' : '')
                    + (tiny ? ' is-tiny' : '')
                    + (selected === tile.key ? ' is-selected' : '')
                  }
                  style={{
                    left: tile.x,
                    top: tile.y,
                    width: tile.width,
                    height: tile.height,
                    '--tile-color': KIND_COLORS[entry.dominant],
                    '--tile-tint': `${tileShade}%`,
                  } as CSSProperties}
                  onClick={() => inspect(entry)}
                  onFocus={() => setHovered(entry.key)}
                  onBlur={() => setHovered(null)}
                  onMouseEnter={() => setHovered(entry.key)}
                  title={
                    entry.name + '\n'
                    + formatStorage(entry.bytes) + '（' + exactBytes(entry.bytes) + '） · ' + percent(entry.bytes, total.bytes) + '\n'
                    + entry.path
                  }
                  aria-label={(entry.folder ? '分析文件夹 ' : '查看文件 ') + entry.name + '，' + formatStorage(entry.bytes)}
                >
                  <span className="analysis-tile-heading">
                    {entry.folder ? <FolderOpen size={14} /> : <KindIcon kind={entry.dominant} size={13} />}
                    <strong>{entry.name}</strong>
                    {entry.folder && <ChevronRight size={13} />}
                  </span>
                  <span className="analysis-tile-size">
                    {formatStorage(entry.bytes)}
                    <small>{percent(entry.bytes, total.bytes)}</small>
                  </span>
                  {!compact && (
                    <span className="analysis-tile-meta">
                      {entry.folder
                        ? `${entry.count.toLocaleString()} 个媒体 · ${entry.childCount} 个子目录`
                        : entry.file?.ext.toUpperCase().slice(1)}
                      {entry.file?.marked ? ' · 已标记删除' : ''}
                    </span>
                  )}
                  {!compact && previews.length > 0 && (
                    <span className="analysis-tile-preview" aria-hidden="true">
                      {previews.map((preview) => (
                        <span
                          key={preview.key}
                          style={{ left: preview.x, top: preview.y, width: preview.width, height: preview.height }}
                        >
                          {preview.width > 72 && preview.height > 30
                            ? entry.previews.find((item) => item.key === preview.key)?.name
                            : ''}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
            {!tiles.length && (
              <div className="analysis-empty">
                <FolderOpen size={30} />
                <h3>{loading ? '正在读取媒体库…' : search.trim() ? '没有匹配的文件或目录' : '当前层级没有占用空间的媒体'}</h3>
                {search.trim() ? (
                  <button type="button" onClick={() => setSearch('')}>清除搜索</button>
                ) : (
                  !data?.rows.length && !loading && <button type="button" onClick={onImport}>导入文件夹</button>
                )}
              </div>
            )}
          </div>

          <div className="analysis-detail" aria-live="polite">
            {detail ? (
              <>
                <span className="analysis-detail-icon" style={{ color: KIND_COLORS[detail.dominant] }}>
                  {detail.folder ? <FolderOpen size={18} /> : <KindIcon kind={detail.dominant} size={18} />}
                </span>
                <div className="analysis-detail-main">
                  <div className="analysis-detail-title-row">
                    <strong>{detail.name}</strong>
                    {detail.file?.marked && <span className="analysis-marked-pill">已标记删除</span>}
                  </div>
                  <span className="analysis-detail-path" title={detail.path}>{detail.path}</span>
                  {detailSegments.length > 0 && (
                    <div className="analysis-detail-bar" aria-hidden="true">
                      {detailSegments.map((seg) => (
                        <span
                          key={seg.kind}
                          style={{ width: `${Math.max(2, seg.ratio)}%`, background: KIND_COLORS[seg.kind] }}
                          title={`${ANALYSIS_LABELS[seg.kind]} ${formatStorage(seg.bytes)}`}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <b className="analysis-detail-size" title={exactBytes(detail.bytes)}>
                  {formatStorage(detail.bytes)}
                  <small>{percent(detail.bytes, total.bytes)}</small>
                </b>
                <div className="analysis-detail-actions">
                  {detail.folder && (
                    <>
                      <button type="button" title="查看媒体" onClick={() => onOpenLibrary(detail.folder!, kind)}>
                        <ArrowUpRight size={15} />
                        <span>查看媒体</span>
                      </button>
                      <button type="button" title="打开文件夹" onClick={() => onOpenFolder(detail.folder!)}>
                        <FolderOpen size={15} />
                      </button>
                    </>
                  )}
                  {detail.file && onPlayFile && (
                    <button type="button" className="is-primary" title="立即播放 / 打开" onClick={() => onPlayFile(detail.file!)}>
                      <Play size={14} fill="currentColor" />
                      <span>打开</span>
                    </button>
                  )}
                  {detail.file && onCompressFile && analysisKind(detail.file.ext) === 'video' && !detail.file.marked && (
                    <button type="button" title="高画质压缩该视频" onClick={() => onCompressFile(detail.file!)}>
                      <Minimize2 size={14} />
                      <span>压缩</span>
                    </button>
                  )}
                  {detail.file && onToggleMarkForDeletion && (
                    <button
                      type="button"
                      className={detail.file.marked ? 'is-restore' : 'is-danger'}
                      disabled={markingId === detail.file.id}
                      title={detail.file.marked ? '取消删除标记' : '标记删除（移入回收站）'}
                      onClick={() => void handleToggleMark(detail.file!)}
                    >
                      {detail.file.marked ? <RotateCcw size={14} /> : <Trash2 size={14} />}
                      <span>{detail.file.marked ? '取消标记' : '标记删除'}</span>
                    </button>
                  )}
                  {selected && (
                    <button type="button" aria-label="关闭文件详情" onClick={() => { setSelected(null); setHovered(null); }}>
                      <X size={15} />
                    </button>
                  )}
                </div>
              </>
            ) : (
              <span className="analysis-detail-hint">
                悬停色块预览路径与媒体占比 · 左键点击文件夹下钻 · 右键空白处快速返回上一级
              </span>
            )}
          </div>
        </>
      ) : (
        <div className="analysis-top-list" aria-label="大文件排行榜">
          {topFiles.length === 0 ? (
            <div className="analysis-empty">
              <File size={28} />
              <h3>{loading ? '正在统计大文件…' : search.trim() ? '没有匹配的大文件' : '当前范围没有大文件'}</h3>
              {search.trim() && <button type="button" onClick={() => setSearch('')}>清除搜索</button>}
            </div>
          ) : (
            topFiles.map((file, index) => {
              const fileKind = analysisKind(file.ext);
              const barWidth = topFiles[0]?.bytes > 0 ? Math.max(4, (file.bytes / topFiles[0].bytes) * 100) : 0;
              return (
                <div key={file.id} className={'analysis-top-row' + (file.marked ? ' is-marked' : '')}>
                  <span className={'analysis-top-rank' + (index < 3 ? ' is-podium' : '')}>
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="analysis-top-icon" style={{ color: KIND_COLORS[fileKind], background: `color-mix(in srgb, ${KIND_COLORS[fileKind]} 13%, transparent)` }}>
                    <KindIcon kind={fileKind} size={15} />
                  </span>
                  <div className="analysis-top-info">
                    <div className="analysis-top-name-row">
                      <strong title={file.name}>{file.name}</strong>
                      {file.marked && <span className="analysis-marked-pill">已标记删除</span>}
                    </div>
                    <span className="analysis-top-path" title={file.path}>{file.path}</span>
                    <div className="analysis-top-bar" aria-hidden="true">
                      <span style={{ width: `${barWidth}%`, background: KIND_COLORS[fileKind] }} />
                    </div>
                  </div>
                  <div className="analysis-top-size" title={exactBytes(file.bytes)}>
                    <strong>{formatStorage(file.bytes)}</strong>
                    <small>{percent(file.bytes, total.bytes)}</small>
                  </div>
                  <div className="analysis-top-actions">
                    {onPlayFile && (
                      <button type="button" className="is-primary" onClick={() => onPlayFile(file)} title="播放 / 打开">
                        <Play size={13} fill="currentColor" />
                        <span>打开</span>
                      </button>
                    )}
                    {onCompressFile && fileKind === 'video' && !file.marked && (
                      <button type="button" onClick={() => onCompressFile(file)} title="高画质压缩该视频">
                        <Minimize2 size={13} />
                        <span>压缩</span>
                      </button>
                    )}
                    {onToggleMarkForDeletion && (
                      <button
                        type="button"
                        className={file.marked ? 'is-restore' : 'is-danger'}
                        disabled={markingId === file.id}
                        onClick={() => void handleToggleMark(file)}
                        title={file.marked ? '取消删除标记' : '标记删除（移入回收站）'}
                      >
                        {file.marked ? <RotateCcw size={13} /> : <Trash2 size={13} />}
                        <span>{file.marked ? '恢复' : '标记删除'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {viewMode === 'treemap' && entries.some((entry) => entry.bytes === 0) && (
        <details className="analysis-zero">
          <summary>{entries.filter((entry) => entry.bytes === 0).length} 个零占用项目（不占图中面积）</summary>
          {entries.filter((entry) => entry.bytes === 0).map((entry) => (
            <button key={entry.key} type="button" onClick={() => inspect(entry)}>
              <span>{entry.name}</span>
              <span>0 B</span>
            </button>
          ))}
        </details>
      )}

      <p className="analysis-footnote">
        按 1024 进制统计文件大小，仅汇总已导入且未隐藏的媒体。
        {total.markedBytes > 0 && ` 含已标记删除 ${formatStorage(total.markedBytes)}。`}
        {!!data?.unavailableFiles && ` 有 ${data.unavailableFiles} 项离线或暂不可访问，未计入。`}
        {data && <span>更新于 {new Date(data.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>}
      </p>
    </section>
  );
}
