import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowUpRight, ChartPie, ChevronRight, File, FolderOpen, RefreshCw, Search, X } from 'lucide-react';
import { api } from '../api';
import type { Folder, MediaType } from '../types';
import { ANALYSIS_KINDS, ANALYSIS_LABELS, analysisKind, analyzeStorage, emptyBreakdown, formatStorage, storageTotal, type FileAnalysisData, type StorageBreakdown, type StorageFile } from '../fileAnalysis';
import { layoutTreemap } from '../treemap';
import { exactBytes } from '../formatBytes';
import './FileAnalysis.css';

interface Props {
  revision: string; unmountedDrives: string[];
  onOpenLibrary: (folder: Folder, kind: MediaType) => void;
  onOpenFolder: (folder: Folder) => void;
  onImport: () => void;
}
interface Entry { key: string; name: string; path: string; bytes: number; count: number; folder?: Folder; file?: StorageFile; value: StorageBreakdown; childCount: number; previews: { key: string; bytes: number; name: string }[] }
const COLORS = ['#488aeb', '#9170d8', '#36a99b', '#d39a42', '#c77591', '#5b9fb8', '#7ea554', '#b77e52'];
function normalize(path: string) { let value = path.split(String.fromCharCode(92)).join('/').toLowerCase(); while (value.endsWith('/')) value = value.slice(0, -1); return value; }
function fileBreakdown(file: StorageFile) {
  const value = emptyBreakdown(); value[analysisKind(file.ext)] = { bytes: file.bytes, count: 1, markedBytes: file.marked ? file.bytes : 0 }; return value;
}
const percent = (bytes: number, total: number) => total > 0 ? (bytes / total * 100 < .1 ? '< 0.1' : (bytes / total * 100).toFixed(1)) + '%' : '0%';

export function FileAnalysis({ revision, unmountedDrives, onOpenLibrary, onOpenFolder, onImport }: Props) {
  const [data, setData] = useState<FileAnalysisData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [scopeId, setScopeId] = useState<number | null>(null);
  const [kind, setKind] = useState<MediaType>('all');
  const [search, setSearch] = useState('');
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 500 });
  useEffect(() => {
    let cancelled = false; setLoading(true); setError('');
    api.getFileAnalysis().then(result => { if (!cancelled) setData(result); })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : '读取统计失败'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [revision, refresh]);
  useEffect(() => {
    const element = canvasRef.current; if (!element) return;
    const observer = new ResizeObserver(([entry]) => setCanvasSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element); return () => observer.disconnect();
  }, []);
  const available = useMemo(() => {
    if (!data) return null;
    const folders = data.folders.filter(folder => !unmountedDrives.some(drive => normalize(folder.path) === normalize(drive) || normalize(folder.path).startsWith(normalize(drive) + '/')));
    const ids = new Set(folders.map(folder => folder.id));
    return { ...data, folders, rows: data.rows.filter(row => row.folderId == null || ids.has(row.folderId)), files: (data.files ?? []).filter(file => file.folderId == null || ids.has(file.folderId)) };
  }, [data, unmountedDrives]);
  const analysis = useMemo(() => available ? analyzeStorage(available) : null, [available]);
  const filesByFolder = useMemo(() => {
    const map = new Map<number | null, StorageFile[]>();
    for (const file of available?.files ?? []) { const list = map.get(file.folderId) ?? []; list.push(file); map.set(file.folderId, list); }
    return map;
  }, [available]);
  const scope = scopeId == null ? undefined : analysis?.nodes.get(scopeId);
  useEffect(() => { if (analysis && scopeId != null && !analysis.nodes.has(scopeId)) setScopeId(null); }, [analysis, scopeId]);
  const enter = (id: number | null) => { setScopeId(id); setSearch(''); setSelected(null); setHovered(null); };
  const breakdown = scope?.total ?? analysis?.total;
  const total = breakdown ? storageTotal(breakdown, kind) : { bytes: 0, count: 0, markedBytes: 0 };
  const entries = useMemo(() => {
    const result: Entry[] = [];
    for (const id of scope?.children ?? analysis?.roots ?? []) {
      const node = analysis!.nodes.get(id)!; const stats = storageTotal(node.total, kind);
      if (kind !== 'all' && !stats.count) continue;
      const previews = node.children.map(childId => { const child = analysis!.nodes.get(childId)!; return { key: 'd' + childId, name: child.folder.name, bytes: storageTotal(child.total, kind).bytes }; });
      for (const file of filesByFolder.get(id) ?? []) if (kind === 'all' || analysisKind(file.ext) === kind) previews.push({ key: 'f' + file.id, name: file.name, bytes: file.bytes });
      result.push({ key: 'd' + id, name: node.folder.name, path: node.folder.path, ...stats, folder: node.folder, value: node.total, childCount: node.children.length, previews: previews.sort((a, b) => b.bytes - a.bytes).slice(0, 50) });
    }
    for (const file of filesByFolder.get(scope?.folder.id ?? null) ?? []) {
      if (kind !== 'all' && analysisKind(file.ext) !== kind) continue;
      result.push({ key: 'f' + file.id, name: file.name, path: file.path, bytes: file.bytes, count: 1, file, value: fileBreakdown(file), childCount: 0, previews: [] });
    }
    return result.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  }, [scope, analysis, filesByFolder, kind]);
  const matching = entries.filter(entry => !search.trim() || (entry.name + ' ' + entry.path).toLowerCase().includes(search.trim().toLowerCase()));
  const displayedBytes = matching.reduce((sum, entry) => sum + entry.bytes, 0);
  const tiles = layoutTreemap(matching, canvasSize.width, canvasSize.height);
  const byKey = new Map(matching.map(entry => [entry.key, entry]));
  const detail = entries.find(entry => entry.key === (hovered ?? selected));
  const breadcrumbs: Folder[] = [];
  let ancestor = scope; const visited = new Set<number>();
  while (ancestor && !visited.has(ancestor.folder.id)) { visited.add(ancestor.folder.id); breadcrumbs.unshift(ancestor.folder); ancestor = ancestor.folder.parent_id == null ? undefined : analysis?.nodes.get(ancestor.folder.parent_id); }
  const inspect = (entry: Entry) => { if (entry.folder) enter(entry.folder.id); else { setSelected(entry.key); setHovered(null); } };
  return <section className="analysis-page" aria-label="文件分析" aria-busy={loading}>
    <header className="analysis-header"><div><div className="analysis-eyebrow"><ChartPie size={14} /> 存储空间</div><h1>文件分析</h1></div><button className="analysis-refresh" onClick={() => setRefresh(value => value + 1)} disabled={loading}><RefreshCw size={14} />{loading ? '统计中…' : '刷新统计'}</button></header>
    {error && <div className="analysis-error" role="alert">{error}<button onClick={() => setRefresh(value => value + 1)}>重试</button></div>}
    <div className="analysis-summary"><div><span className="analysis-caption">{scope ? '当前目录' : '全部导入'}</span><strong className="analysis-total" title={exactBytes(total.bytes)}>{loading && !data ? '—' : formatStorage(total.bytes)}</strong><span className="analysis-summary-count">{total.count.toLocaleString()} 个媒体 · {scope?.children.length ?? analysis?.roots.length ?? 0} 个目录</span></div><div className="analysis-legend">{ANALYSIS_KINDS.map(key => <button key={key} onClick={() => setKind(kind === key ? 'all' : key)} aria-pressed={kind === key}><i style={{ background: COLORS[ANALYSIS_KINDS.indexOf(key)] }} /><span>{ANALYSIS_LABELS[key]}</span><b>{formatStorage(breakdown?.[key].bytes ?? 0)}</b></button>)}</div></div>
    <div className="analysis-controls"><div className="analysis-filters" role="group" aria-label="分析媒体类型">{(['all', ...ANALYSIS_KINDS] as MediaType[]).map(key => <button key={key} aria-pressed={kind === key} onClick={() => { setKind(key); setSelected(null); setHovered(null); }}>{key === 'all' ? '全部' : ANALYSIS_LABELS[key]}</button>)}</div><label className="analysis-search"><Search size={14} /><input aria-label="搜索分析文件夹" placeholder="搜索当前层级" value={search} onChange={event => setSearch(event.target.value)} /></label></div>
    <div className="analysis-map-toolbar"><nav className="analysis-breadcrumb" aria-label="分析目录"><button onClick={() => enter(null)} aria-current={!scope ? 'page' : undefined}>全部导入</button>{breadcrumbs.map((folder, index) => <span key={folder.id}><ChevronRight size={13} /><button title={folder.path} onClick={() => enter(folder.id)} aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}>{folder.name}</button></span>)}</nav><button className="analysis-up" disabled={!scope} onClick={() => enter(scope?.folder.parent_id ?? null)}><ArrowLeft size={13} />上一级</button></div>
    <div className="analysis-map-hint"><span>面积代表占用大小 · 点击文件夹逐层进入</span><span>{matching.length} 项{search.trim() ? ' · ' + formatStorage(displayedBytes) : ''}</span></div>
    <div className="analysis-treemap" ref={canvasRef} aria-label="文件占用矩形树图" onMouseLeave={() => setHovered(null)}>
      {tiles.map((tile, index) => {
        const entry = byKey.get(tile.key)!; const compact = tile.width < 125 || tile.height < 90; const tiny = tile.width < 55 || tile.height < 36;
        const previews = layoutTreemap(entry.previews, tile.width - 14, tile.height - 100);
        return <button key={tile.key} className={'analysis-tile' + (compact ? ' is-compact' : '') + (tiny ? ' is-tiny' : '') + (selected === tile.key ? ' is-selected' : '')} style={{ left: tile.x, top: tile.y, width: tile.width, height: tile.height, '--tile-color': COLORS[index % COLORS.length] } as CSSProperties} onClick={() => inspect(entry)} onFocus={() => setHovered(entry.key)} onBlur={() => setHovered(null)} onMouseEnter={() => setHovered(entry.key)} title={entry.name + String.fromCharCode(10) + formatStorage(entry.bytes) + '（' + exactBytes(entry.bytes) + '） · ' + percent(entry.bytes, total.bytes) + String.fromCharCode(10) + entry.path} aria-label={(entry.folder ? '分析文件夹 ' : '查看文件 ') + entry.name + '，' + formatStorage(entry.bytes)}>
          <span className="analysis-tile-heading">{entry.folder ? <FolderOpen size={15} /> : <File size={14} />}<strong>{entry.name}</strong>{entry.folder && <ChevronRight size={13} />}</span>
          <span className="analysis-tile-size">{formatStorage(entry.bytes)}<small>{percent(entry.bytes, total.bytes)}</small></span>
          {!compact && <span className="analysis-tile-meta">{entry.folder ? entry.count.toLocaleString() + ' 个媒体 · ' + entry.childCount + ' 个子目录' : entry.file?.ext.toUpperCase().slice(1)}{entry.file?.marked ? ' · 已标记删除' : ''}</span>}
          {!compact && previews.length > 0 && <span className="analysis-tile-preview" aria-hidden="true">{previews.map(preview => <span key={preview.key} style={{ left: preview.x, top: preview.y, width: preview.width, height: preview.height }}>{preview.width > 70 && preview.height > 32 ? entry.previews.find(item => item.key === preview.key)?.name : ''}</span>)}</span>}
        </button>;
      })}
      {!tiles.length && <div className="analysis-empty"><FolderOpen size={30} /><h3>{loading ? '正在读取媒体库…' : search.trim() ? '没有匹配的文件或目录' : '当前层级没有占用空间的媒体'}</h3>{search.trim() ? <button onClick={() => setSearch('')}>清除搜索</button> : !data?.rows.length && !loading && <button onClick={onImport}>导入文件夹</button>}</div>}
    </div>
    <div className="analysis-detail" aria-live="polite">{detail ? <><span className="analysis-detail-icon">{detail.folder ? <FolderOpen size={19} /> : <File size={19} />}</span><div><strong>{detail.name}</strong><span title={detail.path}>{detail.path}</span></div><b title={exactBytes(detail.bytes)}>{formatStorage(detail.bytes)}<small>{percent(detail.bytes, total.bytes)}</small></b>{detail.folder && <><button title="查看媒体" onClick={() => onOpenLibrary(detail.folder!, kind)}><ArrowUpRight size={15} /></button><button title="打开文件夹" onClick={() => onOpenFolder(detail.folder!)}><FolderOpen size={15} /></button></>}{selected && <button aria-label="关闭文件详情" onClick={() => { setSelected(null); setHovered(null); }}><X size={15} /></button>}</> : <span>将鼠标移到色块上查看完整路径与占用；点击文件夹进入，点击文件查看详情。</span>}</div>
    {entries.some(entry => entry.bytes === 0) && <details className="analysis-zero"><summary>{entries.filter(entry => entry.bytes === 0).length} 个零占用项目（不占图中面积）</summary>{entries.filter(entry => entry.bytes === 0).map(entry => <button key={entry.key} onClick={() => inspect(entry)}>{entry.name}<span>0 B</span></button>)}</details>}
    <p className="analysis-footnote">按 Windows 1024 进制显示文件“大小”，不含磁盘分配的“占用空间”。目录仅汇总已导入且未隐藏的媒体（含漫画图片），不含其他文件。{total.markedBytes > 0 && '含已标记删除的 ' + formatStorage(total.markedBytes) + '。'}{!!data?.unavailableFiles && '有 ' + data.unavailableFiles + ' 项暂不可访问，未计入。'}{data && <span>更新于 {new Date(data.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>}</p>
  </section>;
}
