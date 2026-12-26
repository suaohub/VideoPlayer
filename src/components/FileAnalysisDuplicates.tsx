import { CheckCircle2, Columns2, Film, Loader2, Play, RotateCcw, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { DuplicateGroup, DuplicateScanProgress, DuplicateScanResult, DuplicateVideoItem } from '../types';
import { formatStorage } from '../fileAnalysis';
import { exactBytes } from '../formatBytes';
import { formatDupCodec, formatDupDuration } from './fileAnalysisUtils';

interface FileAnalysisDuplicatesProps {
  dupResult: DuplicateScanResult | null;
  filteredDupGroups: DuplicateGroup[];
  dupLoading: boolean;
  dupProgress: DuplicateScanProgress | null;
  dupError: string;
  dupFilter: 'all' | 'exact' | 'similar';
  dupBatchBusyGroupId: string | null;
  markingId: number | null;
  search: string;
  canMarkForDeletion: boolean;
  onChangeFilter: (filter: 'all' | 'exact' | 'similar') => void;
  onCancelScan: () => void;
  onRetryScan: () => void;
  onClearSearch: () => void;
  onMarkGroupDuplicates: (group: DuplicateGroup) => void;
  onOpenCompare: (group: DuplicateGroup, item: DuplicateVideoItem) => void;
  onPlayItem: (item: DuplicateVideoItem) => void;
  onToggleDupMark: (item: DuplicateVideoItem) => void;
}

export function FileAnalysisDuplicates({
  dupResult,
  filteredDupGroups,
  dupLoading,
  dupProgress,
  dupError,
  dupFilter,
  dupBatchBusyGroupId,
  markingId,
  search,
  canMarkForDeletion,
  onChangeFilter,
  onCancelScan,
  onRetryScan,
  onClearSearch,
  onMarkGroupDuplicates,
  onOpenCompare,
  onPlayItem,
  onToggleDupMark,
}: FileAnalysisDuplicatesProps) {
  return (
    <div className="analysis-dup-view" aria-label="重复视频查重">
      <div className="analysis-dup-bar">
        <div className="analysis-dup-filters" role="group" aria-label="重复类型筛选">
          <button
            type="button"
            aria-pressed={dupFilter === 'all'}
            onClick={() => onChangeFilter('all')}
          >
            全部 {dupResult ? `(${dupResult.totalGroups})` : ''}
          </button>
          <button
            type="button"
            aria-pressed={dupFilter === 'exact'}
            onClick={() => onChangeFilter('exact')}
          >
            完全重复 {dupResult ? `(${dupResult.exactGroups})` : ''}
          </button>
          <button
            type="button"
            aria-pressed={dupFilter === 'similar'}
            onClick={() => onChangeFilter('similar')}
          >
            疑似同内容 {dupResult ? `(${dupResult.similarGroups})` : ''}
          </button>
        </div>

        <div className="analysis-dup-bar-right">
          {dupResult && dupResult.totalReclaimableBytes > 0 && (
            <span className="analysis-dup-reclaim" title={exactBytes(dupResult.totalReclaimableBytes)}>
              <Sparkles size={13} />
              <span>可释放 <strong>{formatStorage(dupResult.totalReclaimableBytes)}</strong></span>
            </span>
          )}
          {dupLoading && (
            <button
              type="button"
              className="analysis-dup-cancel"
              onClick={onCancelScan}
            >
              取消扫描
            </button>
          )}
        </div>
      </div>

      {dupError && (
        <div className="analysis-error" role="alert">
          <span>{dupError}</span>
          <button type="button" onClick={onRetryScan}>重试</button>
        </div>
      )}

      {dupLoading && (
        <div className="analysis-dup-progress">
          <div className="analysis-dup-progress-head">
            <Loader2 size={15} className="spin" />
            <span>{dupProgress?.message || '正在扫描重复视频…'}</span>
            {dupProgress && dupProgress.total > 0 && (
              <b>{dupProgress.current} / {dupProgress.total}</b>
            )}
          </div>
          <div className="analysis-dup-progress-track">
            <span
              style={{
                width: dupProgress && dupProgress.total > 0
                  ? `${Math.max(4, Math.min(100, Math.round((dupProgress.current / dupProgress.total) * 100)))}%`
                  : '25%',
              }}
            />
          </div>
          <small style={{ color: 'var(--text-tertiary)', fontSize: 11, marginTop: 4, display: 'block' }}>
            支持后台运行：切回媒体库或其它页面时查重不会中断，进度会实时同步至顶部「后台任务中心」
          </small>
        </div>
      )}

      <div className="analysis-dup-list">
        {!dupLoading && filteredDupGroups.length === 0 ? (
          <div className="analysis-empty">
            <CheckCircle2 size={30} />
            <h3>
              {search.trim()
                ? '没有匹配的重复视频组'
                : dupResult
                  ? '媒体库很干净，未发现重复视频'
                  : '点击上方“重新查重”开始检测重复视频'}
            </h3>
            {search.trim() ? (
              <button type="button" onClick={onClearSearch}>清除搜索</button>
            ) : (
              dupResult && (
                <span className="analysis-dup-empty-sub">
                  已扫描 {dupResult.scannedVideos.toLocaleString()} 个视频（含完全一致校验与画面指纹比对）
                </span>
              )
            )}
          </div>
        ) : (
          filteredDupGroups.map((group) => {
            const unmarkedCopies = group.items.filter((item) => !item.recommendedKeep && !item.markedForDeletion);
            const batchBusy = dupBatchBusyGroupId === group.id;
            return (
              <article key={group.id} className="analysis-dup-group">
                <header className="analysis-dup-group-head">
                  <span className={`analysis-dup-type ${group.matchType === 'exact' ? 'is-exact' : 'is-similar'}`}>
                    {group.matchType === 'exact' ? '完全重复' : `疑似同内容 · ${Math.round(group.confidence)}%`}
                  </span>
                  <span className="analysis-dup-reason">{group.reason}</span>
                  <span className="analysis-dup-group-count">{group.items.length} 个文件</span>
                  {group.reclaimableBytes > 0 && (
                    <span className="analysis-dup-group-reclaim" title={exactBytes(group.reclaimableBytes)}>
                      可释放 {formatStorage(group.reclaimableBytes)}
                    </span>
                  )}
                  {canMarkForDeletion && (
                    <button
                      type="button"
                      className="analysis-dup-batch-btn"
                      disabled={unmarkedCopies.length === 0 || batchBusy}
                      onClick={() => onMarkGroupDuplicates(group)}
                    >
                      {batchBusy ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                      <span>
                        {unmarkedCopies.length === 0
                          ? '副本已全部标删'
                          : `保留推荐，标删其余 ${unmarkedCopies.length} 个`}
                      </span>
                    </button>
                  )}
                </header>

                <div className="analysis-dup-items">
                  {group.items.map((item) => {
                    const specs = [
                      item.width && item.height ? `${item.width}×${item.height}` : '',
                      formatDupCodec(item.videoCodec),
                      formatDupDuration(item.duration),
                      item.bitrateMbps ? `${item.bitrateMbps.toFixed(1)} Mbps` : '',
                    ].filter(Boolean);
                    return (
                      <div
                        key={item.id}
                        className={
                          'analysis-dup-item'
                          + (item.recommendedKeep ? ' is-recommended' : '')
                          + (item.markedForDeletion ? ' is-marked' : '')
                        }
                      >
                        <div className="analysis-dup-thumb">
                          {item.thumbnailPath && !item.thumbnailPath.startsWith('gradient:') ? (
                            <img src={item.thumbnailPath} alt={item.name} loading="lazy" decoding="async" />
                          ) : (
                            <Film size={18} />
                          )}
                        </div>

                        <div className="analysis-dup-info">
                          <div className="analysis-dup-name-row">
                            <strong title={item.name}>{item.name}</strong>
                            {item.recommendedKeep && (
                              <span className="analysis-dup-keep-pill" title={item.keepReason}>
                                <ShieldCheck size={12} />
                                <span>推荐保留{item.keepReason ? ` · ${item.keepReason}` : ''}</span>
                              </span>
                            )}
                            {item.markedForDeletion && (
                              <span className="analysis-marked-pill">已标记删除</span>
                            )}
                          </div>
                          <span className="analysis-dup-path" title={item.path}>{item.path}</span>
                          {specs.length > 0 && (
                            <div className="analysis-dup-specs">
                              {specs.map((spec, idx) => (
                                <span key={idx}>{spec}</span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="analysis-dup-size" title={exactBytes(item.size)}>
                          <strong>{formatStorage(item.size)}</strong>
                          <small>{item.ext.replace('.', '').toUpperCase()}</small>
                        </div>

                        <div className="analysis-top-actions">
                          {!item.recommendedKeep && (
                            <button
                              type="button"
                              className="is-compare"
                              onClick={() => onOpenCompare(group, item)}
                              title="与推荐保留版双画面同步对比"
                            >
                              <Columns2 size={13} />
                              <span>对比</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => onPlayItem(item)}
                            title="播放视频"
                          >
                            <Play size={13} fill="currentColor" />
                            <span>打开</span>
                          </button>
                          {canMarkForDeletion && (
                            <button
                              type="button"
                              className={item.markedForDeletion ? 'is-restore' : 'is-danger'}
                              disabled={markingId === item.id}
                              onClick={() => onToggleDupMark(item)}
                              title={item.markedForDeletion ? '取消删除标记' : '标记删除（移入回收站）'}
                            >
                              {item.markedForDeletion ? <RotateCcw size={13} /> : <Trash2 size={13} />}
                              <span>{item.markedForDeletion ? '恢复' : '标记删除'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
