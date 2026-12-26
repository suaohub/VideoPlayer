import { ArrowUpRight, File, FolderOpen, Minimize2, Play, RotateCcw, Trash2, X } from 'lucide-react';
import type { Folder, MediaType } from '../types';
import { ANALYSIS_KINDS, ANALYSIS_LABELS, analysisKind, formatStorage, type StorageFile } from '../fileAnalysis';
import { exactBytes } from '../formatBytes';
import { formatPercent, KIND_COLORS, KindIcon, type Entry } from './fileAnalysisUtils';

interface FileAnalysisDetailBarProps {
  detail: Entry | undefined;
  detailPinned: boolean;
  selected: string | null;
  totalBytes: number;
  kind: MediaType;
  markingId: number | null;
  onOpenLibrary: (folder: Folder, kind: MediaType) => void;
  onOpenFolder: (folder: Folder) => void;
  onPlayFile?: (file: StorageFile) => void;
  onCompressFile?: (file: StorageFile) => void;
  onToggleMarkForDeletion?: (file: StorageFile) => void;
  onClearSelection: () => void;
}

export function FileAnalysisDetailBar({
  detail,
  detailPinned,
  selected,
  totalBytes,
  kind,
  markingId,
  onOpenLibrary,
  onOpenFolder,
  onPlayFile,
  onCompressFile,
  onToggleMarkForDeletion,
  onClearSelection,
}: FileAnalysisDetailBarProps) {
  const detailSegments = detail?.folder
    ? ANALYSIS_KINDS.map((k) => ({
        kind: k,
        bytes: detail.value[k].bytes,
        ratio: detail.bytes > 0 ? (detail.value[k].bytes / detail.bytes) * 100 : 0,
      })).filter((seg) => seg.bytes > 0)
    : [];

  return (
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
            <small>{formatPercent(detail.bytes, totalBytes)}</small>
          </b>
          {(detail.folder || detailPinned) && (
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
                  onClick={() => onToggleMarkForDeletion(detail.file!)}
                >
                  {detail.file.marked ? <RotateCcw size={14} /> : <Trash2 size={14} />}
                  <span>{detail.file.marked ? '取消标记' : '标记删除'}</span>
                </button>
              )}
              {selected && (
                <button type="button" aria-label="关闭文件详情" onClick={onClearSelection}>
                  <X size={15} />
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <span className="analysis-detail-hint">
          悬停色块预览路径与媒体占比 · 左键点击文件夹下钻 · 右键空白处快速返回上一级
        </span>
      )}
    </div>
  );
}

interface FileAnalysisTopListProps {
  topFiles: StorageFile[];
  totalBytes: number;
  loading: boolean;
  search: string;
  markingId: number | null;
  onClearSearch: () => void;
  onPlayFile?: (file: StorageFile) => void;
  onCompressFile?: (file: StorageFile) => void;
  onToggleMarkForDeletion?: (file: StorageFile) => void;
}

export function FileAnalysisTopList({
  topFiles,
  totalBytes,
  loading,
  search,
  markingId,
  onClearSearch,
  onPlayFile,
  onCompressFile,
  onToggleMarkForDeletion,
}: FileAnalysisTopListProps) {
  return (
    <div className="analysis-top-list" aria-label="大文件排行榜">
      {topFiles.length === 0 ? (
        <div className="analysis-empty">
          <File size={28} />
          <h3>{loading ? '正在统计大文件…' : search.trim() ? '没有匹配的大文件' : '当前范围没有大文件'}</h3>
          {search.trim() && <button type="button" onClick={onClearSearch}>清除搜索</button>}
        </div>
      ) : (
        topFiles.map((file, index) => {
          const fileKind = analysisKind(file.ext);
          const barWidth = topFiles[0]?.bytes > 0 ? Math.max(4, (file.bytes / topFiles[0].bytes) * 100) : 0;
          const barTitle = topFiles[0]?.bytes > 0
            ? `体积占比条：约为榜首大文件的 ${formatPercent(file.bytes, topFiles[0].bytes)}（占当前范围 ${formatPercent(file.bytes, totalBytes)}）`
            : '体积占比条';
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
                <div className="analysis-top-bar" title={barTitle} aria-label={barTitle}>
                  <span style={{ width: `${barWidth}%`, background: KIND_COLORS[fileKind] }} />
                </div>
              </div>
              <div className="analysis-top-size" title={exactBytes(file.bytes)}>
                <strong>{formatStorage(file.bytes)}</strong>
                <small>{formatPercent(file.bytes, totalBytes)}</small>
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
                    onClick={() => onToggleMarkForDeletion(file)}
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
  );
}
