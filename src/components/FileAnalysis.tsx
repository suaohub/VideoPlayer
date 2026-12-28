import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  FolderOpen,
  LayoutGrid,
  ListOrdered,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  DuplicateGroup,
  DuplicateScanProgress,
  DuplicateScanResult,
  DuplicateVideoItem,
  Folder,
  MediaType,
} from '../types';
import {
  ANALYSIS_KINDS,
  ANALYSIS_LABELS,
  analysisKind,
  analyzeStorage,
  formatStorage,
  storageTotal,
  type FileAnalysisData,
  type StorageFile,
} from '../fileAnalysis';
import { layoutTreemap } from '../treemap';
import { exactBytes } from '../formatBytes';
import { VideoCompareModal, type CompareItem } from './VideoCompareModal';
import {
  applyDuplicateGroupIgnored,
  compareDuplicateGroups,
  dominantKind,
  DUP_COMPARE_LABELS,
  fileBreakdown,
  formatDupCodec,
  formatPercent,
  isDuplicateGroupResolved,
  KIND_COLORS,
  KindIcon,
  normalizeAnalysisPath,
  recomputeDuplicateResult,
  type AnalysisViewMode,
  type DuplicateFilterMode,
  type DuplicateSortMode,
  type Entry,
} from './fileAnalysisUtils';
import { FileAnalysisDetailBar, FileAnalysisTopList } from './FileAnalysisDetail';
import { FileAnalysisDuplicates } from './FileAnalysisDuplicates';
import './FileAnalysis.css';

interface Props {
  revision: string;
  unmountedDrives: string[];
  initialViewMode?: AnalysisViewMode;
  initialViewRequestKey?: number;
  onOpenLibrary: (folder: Folder, kind: MediaType) => void;
  onOpenFolder: (folder: Folder) => void;
  onPlayFile?: (file: StorageFile) => void;
  onCompressFile?: (file: StorageFile) => void;
  onToggleMarkForDeletion?: (fileId: number) => Promise<void> | void;
  onImport: () => void;
}

export function FileAnalysis({
  revision,
  unmountedDrives,
  initialViewMode,
  initialViewRequestKey = 0,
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
  const [viewMode, setViewMode] = useState<AnalysisViewMode>(initialViewMode ?? 'treemap');
  const [search, setSearch] = useState('');
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 500 });

  // 重复视频查重状态（持久化在主进程，切出页面后继续在后台运行并同步至任务中心）
  const [dupResult, setDupResult] = useState<DuplicateScanResult | null>(null);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupProgress, setDupProgress] = useState<DuplicateScanProgress | null>(null);
  const [dupError, setDupError] = useState('');
  const [dupFilter, setDupFilter] = useState<DuplicateFilterMode>('all');
  const [dupSort, setDupSort] = useState<DuplicateSortMode>('similarity');
  const [showResolvedDupGroups, setShowResolvedDupGroups] = useState(false);
  const [dupBatchBusyGroupId, setDupBatchBusyGroupId] = useState<string | null>(null);
  const [compareState, setCompareState] = useState<{
    group: DuplicateGroup;
    items: CompareItem[];
    initialIndex: number;
  } | null>(null);
  const [dupHydrated, setDupHydrated] = useState(false);
  const dupAutoStartedRef = useRef(false);

  useEffect(() => {
    if (initialViewMode && initialViewRequestKey > 0) {
      setViewMode(initialViewMode);
    }
  }, [initialViewMode, initialViewRequestKey]);

  useEffect(() => {
    let disposed = false;
    void api.getDuplicateScanState().then((snapshot) => {
      if (disposed) return;
      setDupLoading(snapshot.running);
      setDupProgress(snapshot.progress);
      if (snapshot.result) setDupResult(snapshot.result);
      setDupError(snapshot.error || '');
      if (snapshot.running || snapshot.result) {
        dupAutoStartedRef.current = true;
      }
      setDupHydrated(true);
    }).catch(() => {
      if (!disposed) setDupHydrated(true);
    });

    const offState = api.onDuplicateScanStateChanged((snapshot) => {
      if (disposed) return;
      setDupLoading(snapshot.running);
      setDupProgress(snapshot.progress);
      if (snapshot.result) setDupResult(snapshot.result);
      setDupError(snapshot.error || '');
    });
    const offProgress = api.onDuplicateScanProgress((progress) => {
      if (!disposed) setDupProgress(progress);
    });
    return () => {
      disposed = true;
      offState?.();
      offProgress?.();
    };
  }, []);

  const runDuplicateScan = useCallback(async (forceRestart = false) => {
    setDupLoading(true);
    setDupError('');
    setDupProgress({ phase: 'loading', current: 0, total: 0, message: '正在读取视频库…' });
    try {
      const result = await api.scanDuplicateVideos(forceRestart);
      if (!result.canceled) {
        setDupResult(result);
      }
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : '查重扫描失败';
      if (!/取消|cancel|abort/i.test(msg)) setDupError(msg);
    } finally {
      setDupLoading(false);
      setDupProgress(null);
    }
  }, []);

  useEffect(() => {
    if (dupHydrated && viewMode === 'duplicates' && !dupAutoStartedRef.current && !dupResult && !dupLoading) {
      dupAutoStartedRef.current = true;
      void runDuplicateScan(false);
    }
  }, [dupHydrated, viewMode, dupResult, dupLoading, runDuplicateScan]);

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
      normalizeAnalysisPath(folder.path) === normalizeAnalysisPath(drive)
      || normalizeAnalysisPath(folder.path).startsWith(normalizeAnalysisPath(drive) + '/')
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

  const dupCounts = useMemo(() => {
    if (!dupResult) {
      return { all: 0, exact: 0, similar: 0, ignored: 0, resolved: 0, pending: 0 };
    }
    let all = 0;
    let exact = 0;
    let similar = 0;
    let ignored = 0;
    let resolved = 0;
    let pending = 0;
    for (const group of dupResult.groups) {
      if (group.ignored) {
        ignored += 1;
        continue;
      }
      const isResolved = isDuplicateGroupResolved(group);
      if (isResolved) resolved += 1;
      else pending += 1;
      if (!showResolvedDupGroups && isResolved) continue;
      all += 1;
      if (group.matchType === 'exact') exact += 1;
      else similar += 1;
    }
    return { all, exact, similar, ignored, resolved, pending };
  }, [dupResult, showResolvedDupGroups]);

  useEffect(() => {
    if (dupFilter === 'ignored' && dupCounts.ignored === 0) {
      setDupFilter('all');
    }
  }, [dupFilter, dupCounts.ignored]);

  const filteredDupGroups = useMemo(() => {
    if (!dupResult) return [];
    const query = search.trim().toLowerCase();
    return dupResult.groups
      .filter((group) => {
        if (dupFilter === 'ignored') {
          if (!group.ignored) return false;
        } else {
          if (group.ignored) return false;
          if (!showResolvedDupGroups && isDuplicateGroupResolved(group)) return false;
          if (dupFilter !== 'all' && group.matchType !== dupFilter) return false;
        }
        if (!query) return true;
        return group.items.some((item) => (item.name + ' ' + item.path).toLowerCase().includes(query));
      })
      .sort((a, b) => compareDuplicateGroups(a, b, dupSort));
  }, [dupResult, dupFilter, dupSort, showResolvedDupGroups, search]);

  const matching = entries.filter((entry) => (
    !search.trim() || (entry.name + ' ' + entry.path).toLowerCase().includes(search.trim().toLowerCase())
  ));
  const displayedBytes = matching.reduce((sum, entry) => sum + entry.bytes, 0);
  const tiles = layoutTreemap(matching, canvasSize.width, canvasSize.height);
  const byKey = new Map(matching.map((entry) => [entry.key, entry]));
  const detail = entries.find((entry) => entry.key === (hovered ?? selected));
  const detailPinned = Boolean(detail && detail.key === selected);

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

  const handleToggleDupMark = async (item: DuplicateVideoItem) => {
    if (!onToggleMarkForDeletion || markingId === item.id) return;
    setMarkingId(item.id);
    try {
      await onToggleMarkForDeletion(item.id);
      setDupResult((prev) => (prev ? recomputeDuplicateResult(prev, new Set([item.id])) : prev));
      void api.syncDuplicateScanMarked([item.id]);
      setRefresh((v) => v + 1);
    } finally {
      setMarkingId(null);
    }
  };

  const handleMarkGroupDuplicates = async (group: DuplicateGroup) => {
    if (!onToggleMarkForDeletion || dupBatchBusyGroupId === group.id || isDuplicateGroupResolved(group)) return;
    const targets = group.items.filter((item) => !item.recommendedKeep && !item.markedForDeletion);
    if (targets.length === 0) return;
    setDupBatchBusyGroupId(group.id);
    const toggled = new Set<number>();
    try {
      for (const item of targets) {
        await onToggleMarkForDeletion(item.id);
        toggled.add(item.id);
      }
      if (toggled.size > 0) {
        setDupResult((prev) => (prev ? recomputeDuplicateResult(prev, toggled) : prev));
        void api.syncDuplicateScanMarked(Array.from(toggled));
        setRefresh((v) => v + 1);
      }
    } finally {
      setDupBatchBusyGroupId(null);
    }
  };

  const handleSetGroupIgnored = async (group: DuplicateGroup, ignored: boolean) => {
    const paths = group.items.map((item) => item.path);
    setDupResult((prev) => (prev ? applyDuplicateGroupIgnored(prev, group.groupKey, ignored) : prev));
    await api.setDuplicateGroupIgnored(group.groupKey, paths, ignored);
  };

  const handlePlayDupItem = (item: DuplicateVideoItem) => {
    if (onPlayFile) {
      onPlayFile({
        id: item.id,
        name: item.name,
        path: item.path,
        folderId: item.folderId,
        ext: item.ext,
        bytes: item.size,
        marked: item.markedForDeletion ? 1 : 0,
      });
    } else {
      void api.playVideo(item.path);
    }
  };

  const handleOpenDupCompare = async (group: DuplicateGroup, targetItem?: DuplicateVideoItem) => {
    const keepItem = group.items.find((item) => item.recommendedKeep) ?? group.items[0];
    if (!keepItem) return;
    const others = group.items.filter((item) => item.id !== keepItem.id);
    if (others.length === 0) return;
    const paths = Array.from(new Set([keepItem.path, ...others.map((o) => o.path)]));
    await api.allowComparePaths(paths);
    const compareItems: CompareItem[] = others.map((copy) => ({
      videoId: copy.id,
      outputVideoId: keepItem.id,
      name: copy.name,
      leftName: copy.name,
      rightName: keepItem.name,
      originalPath: copy.path,
      outputPath: keepItem.path,
      originalSize: copy.size,
      outputSize: keepItem.size,
      originalBitrateMbps: copy.bitrateMbps ?? undefined,
      outputBitrateMbps: keepItem.bitrateMbps ?? undefined,
      originalCodec: formatDupCodec(copy.videoCodec) || undefined,
      outputCodecLabel: formatDupCodec(keepItem.videoCodec) || undefined,
      originalWidth: copy.width ?? undefined,
      originalHeight: copy.height ?? undefined,
      outputWidth: keepItem.width ?? undefined,
      outputHeight: keepItem.height ?? undefined,
      encoder: group.matchType === 'exact' ? '完全重复' : `相似度 ${Math.round(group.confidence)}%`,
      originalRecycled: copy.markedForDeletion,
      outputRecycled: keepItem.markedForDeletion,
      reviewedKeep: false,
    }));
    const initialIndex = targetItem && targetItem.id !== keepItem.id
      ? Math.max(0, compareItems.findIndex((c) => c.videoId === targetItem.id))
      : 0;
    setCompareState({ group, items: compareItems, initialIndex });
  };

  const handleToggleCompareSideMark = async (side: 'left' | 'right', item: CompareItem): Promise<boolean> => {
    if (!onToggleMarkForDeletion) return false;
    const targetId = side === 'left' ? item.videoId : item.outputVideoId;
    if (targetId == null) return false;
    await onToggleMarkForDeletion(targetId);
    setDupResult((prev) => (prev ? recomputeDuplicateResult(prev, new Set([targetId])) : prev));
    void api.syncDuplicateScanMarked([targetId]);
    setCompareState((prev) => (prev ? {
      ...prev,
      items: prev.items.map((entry) => ({
        ...entry,
        originalRecycled: entry.videoId === targetId ? !entry.originalRecycled : entry.originalRecycled,
        outputRecycled: entry.outputVideoId === targetId ? !entry.outputRecycled : entry.outputRecycled,
      })),
    } : null));
    setRefresh((v) => v + 1);
    return true;
  };

  return (
    <section className="analysis-page" aria-label="文件分析" aria-busy={loading || dupLoading}>
      <header className="analysis-header">
        <div className="analysis-header-title">
          <h1>文件分析</h1>
          <span className="analysis-header-sub">按目录占比定位大文件、智能查重对比并一键标记清理</span>
        </div>
        <button
          type="button"
          className="analysis-refresh"
          onClick={() => {
            if (viewMode === 'duplicates') void runDuplicateScan(true);
            else setRefresh((value) => value + 1);
          }}
          disabled={viewMode === 'duplicates' ? dupLoading : loading}
        >
          <RefreshCw size={14} className={(viewMode === 'duplicates' ? dupLoading : loading) ? 'spin' : undefined} />
          <span>
            {viewMode === 'duplicates'
              ? (dupLoading ? '查重中…' : '重新查重')
              : (loading ? '统计中…' : '刷新统计')}
          </span>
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
        {viewMode !== 'duplicates' && (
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
        )}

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
          <button
            type="button"
            className={viewMode === 'duplicates' ? 'is-active' : undefined}
            aria-pressed={viewMode === 'duplicates'}
            onClick={() => setViewMode('duplicates')}
          >
            <Copy size={13} />
            <span>重复视频</span>
            {dupResult && dupCounts.pending > 0 && (
              <em className="analysis-tab-badge">{dupCounts.pending}</em>
            )}
          </button>
        </div>

        <label className="analysis-search">
          <Search size={14} />
          <input
            aria-label="搜索分析文件夹"
            placeholder={
              viewMode === 'duplicates'
                ? '搜索重复视频文件名或路径'
                : viewMode === 'top'
                  ? '搜索大文件名或路径'
                  : '搜索当前层级'
            }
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

      {viewMode !== 'duplicates' && (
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
      )}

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
                    + formatStorage(entry.bytes) + '（' + exactBytes(entry.bytes) + '） · ' + formatPercent(entry.bytes, total.bytes) + '\n'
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
                    <small>{formatPercent(entry.bytes, total.bytes)}</small>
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

          <FileAnalysisDetailBar
            detail={detail}
            detailPinned={detailPinned}
            selected={selected}
            totalBytes={total.bytes}
            kind={kind}
            markingId={markingId}
            onOpenLibrary={onOpenLibrary}
            onOpenFolder={onOpenFolder}
            onPlayFile={onPlayFile}
            onCompressFile={onCompressFile}
            onToggleMarkForDeletion={onToggleMarkForDeletion ? (file) => void handleToggleMark(file) : undefined}
            onClearSelection={() => { setSelected(null); setHovered(null); }}
          />
        </>
      ) : viewMode === 'top' ? (
        <FileAnalysisTopList
          topFiles={topFiles}
          totalBytes={total.bytes}
          loading={loading}
          search={search}
          markingId={markingId}
          onClearSearch={() => setSearch('')}
          onPlayFile={onPlayFile}
          onCompressFile={onCompressFile}
          onToggleMarkForDeletion={onToggleMarkForDeletion ? (file) => void handleToggleMark(file) : undefined}
        />
      ) : (
        <FileAnalysisDuplicates
          dupResult={dupResult}
          filteredDupGroups={filteredDupGroups}
          dupCounts={dupCounts}
          dupLoading={dupLoading}
          dupProgress={dupProgress}
          dupError={dupError}
          dupFilter={dupFilter}
          dupSort={dupSort}
          showResolved={showResolvedDupGroups}
          dupBatchBusyGroupId={dupBatchBusyGroupId}
          markingId={markingId}
          search={search}
          canMarkForDeletion={Boolean(onToggleMarkForDeletion)}
          onChangeFilter={setDupFilter}
          onChangeSort={setDupSort}
          onToggleShowResolved={() => setShowResolvedDupGroups((prev) => !prev)}
          onCancelScan={() => void api.cancelDuplicateScan()}
          onRetryScan={() => void runDuplicateScan(true)}
          onClearSearch={() => setSearch('')}
          onMarkGroupDuplicates={(group) => void handleMarkGroupDuplicates(group)}
          onToggleIgnoreGroup={(group, ignored) => void handleSetGroupIgnored(group, ignored)}
          onOpenCompare={(group, item) => void handleOpenDupCompare(group, item)}
          onPlayItem={handlePlayDupItem}
          onToggleDupMark={(item) => void handleToggleDupMark(item)}
        />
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
        {viewMode === 'duplicates' ? (
          <>
            重复检测分两阶段：同大小三点局部哈希（完全重复）+ 近时长画面指纹比对（疑似同内容不同画质）。标删后仍可在回收站复核或恢复。
            {dupResult && (
              <span>
                扫描 {dupResult.scannedVideos.toLocaleString()} 个视频 · {new Date(dupResult.scannedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </>
        ) : (
          <>
            按 1024 进制统计文件大小，仅汇总已导入且未隐藏的媒体。
            {total.markedBytes > 0 && ` 含已标记删除 ${formatStorage(total.markedBytes)}。`}
            {!!data?.unavailableFiles && ` 有 ${data.unavailableFiles} 项离线或暂不可访问，未计入。`}
            {data && <span>更新于 {new Date(data.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>}
          </>
        )}
      </p>

      {compareState && (
        <VideoCompareModal
          items={compareState.items}
          initialIndex={compareState.initialIndex}
          labels={DUP_COMPARE_LABELS}
          onClose={() => setCompareState(null)}
          onMarkKeep={(videoId) => {
            setCompareState((prev) => (prev ? {
              ...prev,
              items: prev.items.map((item) => (item.videoId === videoId ? { ...item, reviewedKeep: true } : item)),
            } : null));
          }}
          onMoveOriginalToTrash={(item) => handleToggleCompareSideMark('left', item)}
          onToggleSideMark={onToggleMarkForDeletion ? handleToggleCompareSideMark : undefined}
          onIgnoreGroup={!compareState.group.ignored ? async () => {
            const targetGroup = compareState.group;
            setCompareState(null);
            await handleSetGroupIgnored(targetGroup, true);
          } : undefined}
        />
      )}
    </section>
  );
}
