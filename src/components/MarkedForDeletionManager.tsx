import { useState, useEffect, useCallback, useMemo } from 'react';
import { Trash2, RotateCcw, Download, CheckSquare, Square, Grid2x2, List, Sparkles, X } from 'lucide-react';
import { LibraryViewMode, Video } from '../types';
import { api } from '../api';
import { formatBytes } from '../formatBytes';
import { VideoGrid } from './VideoGrid';
import { useAppFeedback } from './AppFeedback';
import './MarkedForDeletionManager.css';

interface MarkedForDeletionManagerProps {
  onRefresh: () => void;
}

export function MarkedForDeletionManager({ onRefresh }: MarkedForDeletionManagerProps) {
  const { confirm: confirmDialog, notify } = useAppFeedback();
  const [videos, setVideos] = useState<Video[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const loadVideos = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.getVideos({ markedForDeletion: true });
      setVideos(list);
    } catch (error) {
      console.error('Failed to load marked files:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVideos();
  }, [loadVideos]);

  const totalBytes = useMemo(
    () => videos.reduce((sum, item) => sum + (item.size ?? 0), 0),
    [videos],
  );

  const selectedBytes = useMemo(
    () => videos.reduce((sum, item) => (selectedIds.has(item.id) ? sum + (item.size ?? 0) : sum), 0),
    [videos, selectedIds],
  );

  const allSelected = videos.length > 0 && selectedIds.size === videos.length;

  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(videos.map((video) => video.id)));
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await api.exportMarkedForDeletionList();
      if (result.success) {
        notify(`已导出 ${result.count} 个文件名到：\n${result.path}`, 'success');
      } else {
        notify(`导出失败：${result.error}`, 'danger');
      }
    } catch (error) {
      notify(`导出失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setExporting(false);
    }
  };

  const handleRestore = async (ids: number[] = Array.from(selectedIds)) => {
    if (ids.length === 0) return;
    if (!await confirmDialog({
      title: '恢复文件？',
      message: `确认恢复 ${ids.length} 个文件到正常媒体库？`,
      tone: 'info',
      confirmLabel: '恢复',
    })) return;

    try {
      const result = await api.batchUnmarkForDeletion(ids);
      if (result.success) {
        setSelectedIds(new Set());
        await loadVideos();
        onRefresh();
      } else {
        notify(`恢复失败：${result.error}`, 'danger');
      }
    } catch (error) {
      notify(`恢复失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    }
  };

  const handleDelete = async (ids: number[] = Array.from(selectedIds), isEmptyAll = false) => {
    if (ids.length === 0) return;
    const reclaimBytes = isEmptyAll
      ? totalBytes
      : videos.reduce((sum, item) => (ids.includes(item.id) ? sum + (item.size ?? 0) : sum), 0);
    if (!await confirmDialog({
      title: isEmptyAll ? '清空回收站？' : '永久删除文件？',
      message: `确认彻底删除 ${ids.length} 个文件（可释放 ${formatBytes(reclaimBytes)}）？文件将从磁盘永久移除，无法恢复。`,
      tone: 'danger',
      confirmLabel: isEmptyAll ? '清空回收站' : '永久删除',
    })) return;

    try {
      const result = await api.batchDeleteVideos(ids);
      if (result.success) {
        const folderMsg = result.deletedFolderCount
          ? `，同时清理 ${result.deletedFolderCount} 个空文件夹`
          : '';
        const msg = `已删除 ${result.deletedCount}/${result.totalCount} 个文件${folderMsg}`;
        const cleanupErrors = [
          ...(result.errors ?? []),
          ...(result.folderCleanupErrors ?? []),
        ];
        if (cleanupErrors.length > 0) {
          notify(`${msg}\n\n部分清理未完成：\n${cleanupErrors.slice(0, 5).join('\n')}${cleanupErrors.length > 5 ? '\n...' : ''}`, 'warning');
        } else {
          notify(msg, 'success');
        }
        setSelectedIds(new Set());
        await loadVideos();
        onRefresh();
      } else {
        notify(`删除失败：${result.error}`, 'danger');
      }
    } catch (error) {
      notify(`删除失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    }
  };

  return (
    <div className="marked-deletion-page">
      <header className="marked-deletion-header">
        <div className="marked-deletion-heading">
          <div className="marked-deletion-heading-icon" aria-hidden="true">
            <Trash2 size={18} strokeWidth={1.9} />
          </div>
          <div className="marked-deletion-title-wrap">
            <div className="marked-deletion-title-row">
              <h1>回收站</h1>
              {!loading && videos.length > 0 && (
                <span className="marked-deletion-pill">
                  {videos.length.toLocaleString()} 项 · 可释放 {formatBytes(totalBytes)}
                </span>
              )}
            </div>
            <p>暂存已标记删除的媒体，确认无误后再永久释放磁盘空间。</p>
          </div>
        </div>

        <div className="marked-deletion-header-tools">
          <div className="marked-deletion-view-switch" role="group" aria-label="视图模式">
            <button
              type="button"
              className={viewMode === 'grid' ? 'is-active' : undefined}
              onClick={() => setViewMode('grid')}
              title="网格视图"
              aria-label="网格视图"
              aria-pressed={viewMode === 'grid'}
            >
              <Grid2x2 size={15} />
            </button>
            <button
              type="button"
              className={viewMode === 'list' ? 'is-active' : undefined}
              onClick={() => setViewMode('list')}
              title="列表视图"
              aria-label="列表视图"
              aria-pressed={viewMode === 'list'}
            >
              <List size={15} />
            </button>
          </div>

          <button
            type="button"
            className="marked-deletion-btn"
            onClick={toggleSelectAll}
            disabled={videos.length === 0}
          >
            {allSelected ? <CheckSquare size={14} /> : <Square size={14} />}
            <span>{allSelected ? '取消全选' : '全选'}</span>
          </button>

          <button
            type="button"
            className="marked-deletion-btn"
            onClick={handleExport}
            disabled={videos.length === 0 || exporting}
            title="导出当前回收站中的所有文件名"
          >
            <Download size={14} />
            <span>{exporting ? '导出中…' : '导出清单'}</span>
          </button>

          {videos.length > 0 && (
            <button
              type="button"
              className="marked-deletion-btn is-danger-ghost"
              onClick={() => void handleDelete(videos.map((v) => v.id), true)}
            >
              <Trash2 size={14} />
              <span>清空回收站</span>
            </button>
          )}
        </div>
      </header>

      <div className="marked-deletion-content">
        {loading ? (
          <div className="marked-deletion-state">正在读取回收站…</div>
        ) : videos.length === 0 ? (
          <div className="marked-deletion-state marked-deletion-empty">
            <div className="marked-deletion-empty-halo" aria-hidden="true">
              <Sparkles size={28} strokeWidth={1.6} />
            </div>
            <strong>回收站很干净</strong>
            <span>在媒体库中标记删除的文件会先暂存在这里，随时可以反悔恢复。</span>
          </div>
        ) : (
          <VideoGrid
            videos={videos}
            viewMode={viewMode}
            cardSize={220}
            onCardSizeChange={() => {}}
            cardSizeRange={[120, 420]}
            onPlay={() => {}}
            onToggleFavorite={() => {}}
            onBatchUnfavorite={() => {}}
            showFavorited={false}
            onRegenerateThumbnail={() => {}}
            regeneratingThumbnailIds={new Set()}
            selectionMode={true}
            selectedIds={selectedIds}
            onToggleSelect={(videoId) => {
              setSelectedIds((prev) => {
                const next = new Set(prev);
                if (next.has(videoId)) next.delete(videoId);
                else next.add(videoId);
                return next;
              });
            }}
          />
        )}
      </div>

      {selectedIds.size > 0 && (
        <div className="marked-deletion-dock" role="toolbar" aria-label="已选文件操作">
          <div className="marked-deletion-dock-info">
            <span className="marked-deletion-dock-count">已选 <strong>{selectedIds.size.toLocaleString()}</strong> 项</span>
            <span className="marked-deletion-dock-sep" aria-hidden="true">·</span>
            <span className="marked-deletion-dock-size">可释放 {formatBytes(selectedBytes)}</span>
          </div>
          <div className="marked-deletion-dock-actions">
            <button
              type="button"
              className="marked-deletion-btn is-restore"
              onClick={() => void handleRestore()}
            >
              <RotateCcw size={14} />
              <span>恢复到媒体库</span>
            </button>
            <button
              type="button"
              className="marked-deletion-btn is-delete-solid"
              onClick={() => void handleDelete()}
            >
              <Trash2 size={14} />
              <span>彻底删除</span>
            </button>
            <button
              type="button"
              className="marked-deletion-dock-clear"
              onClick={() => setSelectedIds(new Set())}
              aria-label="取消选择"
              title="取消选择"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
