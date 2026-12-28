import { ArrowDownWideNarrow, CheckCircle2, Columns2, Eye, EyeOff, Film, Loader2, Play, RotateCcw, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { DuplicateGroup, DuplicateScanProgress, DuplicateScanResult, DuplicateVideoItem } from '../types';
import { formatStorage } from '../fileAnalysis';
import { exactBytes } from '../formatBytes';
import {
  formatDupCodec,
  formatDupDuration,
  isDuplicateGroupResolved,
  type DuplicateFilterMode,
  type DuplicateSortMode,
} from './fileAnalysisUtils';

interface DuplicateCounts {
  all: number;
  exact: number;
  similar: number;
  ignored: number;
  resolved: number;
  pending: number;
}

interface FileAnalysisDuplicatesProps {
  dupResult: DuplicateScanResult | null;
  filteredDupGroups: DuplicateGroup[];
  dupCounts: DuplicateCounts;
  dupLoading: boolean;
  dupProgress: DuplicateScanProgress | null;
  dupError: string;
  dupFilter: DuplicateFilterMode;
  dupSort: DuplicateSortMode;
  showResolved: boolean;
  dupBatchBusyGroupId: string | null;
  markingId: number | null;
  search: string;
  canMarkForDeletion: boolean;
  onChangeFilter: (filter: DuplicateFilterMode) => void;
  onChangeSort: (sort: DuplicateSortMode) => void;
  onToggleShowResolved: () => void;
  onCancelScan: () => void;
  onRetryScan: () => void;
  onClearSearch: () => void;
  onMarkGroupDuplicates: (group: DuplicateGroup) => void;
  onToggleIgnoreGroup: (group: DuplicateGroup, ignored: boolean) => void;
  onOpenCompare: (group: DuplicateGroup, item?: DuplicateVideoItem) => void;
  onPlayItem: (item: DuplicateVideoItem) => void;
  onToggleDupMark: (item: DuplicateVideoItem) => void;
}

export function FileAnalysisDuplicates({
  dupResult,
  filteredDupGroups,
  dupCounts,
  dupLoading,
  dupProgress,
  dupError,
  dupFilter,
  dupSort,
  showResolved,
  dupBatchBusyGroupId,
  markingId,
  search,
  canMarkForDeletion,
  onChangeFilter,
  onChangeSort,
  onToggleShowResolved,
  onCancelScan,
  onRetryScan,
  onClearSearch,
  onMarkGroupDuplicates,
  onToggleIgnoreGroup,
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
            全部 {dupResult ? `(${dupCounts.all})` : ''}
          </button>
          <button
            type="button"
            aria-pressed={dupFilter === 'exact'}
            onClick={() => onChangeFilter('exact')}
          >
            完全重复 {dupResult ? `(${dupCounts.exact})` : ''}
          </button>
          <button
            type="button"
            aria-pressed={dupFilter === 'similar'}
            onClick={() => onChangeFilter('similar')}
          >
            疑似同内容 {dupResult ? `(${dupCounts.similar})` : ''}
          </button>
          {(dupCounts.ignored > 0 || dupFilter === 'ignored') && (
            <button
              type="button"
              className="is-ignored-tab"
              aria-pressed={dupFilter === 'ignored'}
              onClick={() => onChangeFilter('ignored')}
              title="查看已手动忽略的非重复视频组，可随时恢复"
            >
              <EyeOff size={12} />
              <span>已忽略 ({dupCounts.ignored})</span>
            </button>
          )}
        </div>

        <div className="analysis-dup-bar-right">
          {dupFilter !== 'ignored' && (
            <button
              type="button"
              className="analysis-dup-resolved-toggle"
              aria-pressed={showResolved}
              onClick={onToggleShowResolved}
              title={showResolved
                ? '当前正在显示已标记删除完成的重复组，点击隐藏'
                : '默认隐藏已标记删除完成的重复组，点击开启查看或恢复'}
            >
              {showResolved ? <Eye size={12} /> : <EyeOff size={12} />}
              <span>显示已标删{dupCounts.resolved > 0 ? ` (${dupCounts.resolved})` : ''}</span>
            </button>
          )}
          <div className="analysis-dup-sort" role="group" aria-label="重复组排序方式">
            <ArrowDownWideNarrow size={12} className="analysis-dup-sort-icon" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={dupSort === 'similarity'}
              onClick={() => onChangeSort('similarity')}
              title="按重复度 / 相似度从高到低排序（完全重复 100% 优先）"
            >
              相似度优先
            </button>
            <button
              type="button"
              aria-pressed={dupSort === 'reclaimable'}
              onClick={() => onChangeSort('reclaimable')}
              title="按可释放磁盘空间从大到小排序"
            >
              可释放空间
            </button>
          </div>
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
                : dupFilter === 'ignored'
                  ? '暂无已忽略的重复组'
                  : !showResolved && dupCounts.resolved > 0
                    ? '当前待处理的重复视频已全部确认完成'
                    : dupCounts.ignored > 0
                      ? '当前没有待处理的重复视频'
                      : dupResult
                        ? '媒体库很干净，未发现重复视频'
                        : '点击上方“重新查重”开始检测重复视频'}
            </h3>
            {search.trim() ? (
              <button type="button" onClick={onClearSearch}>清除搜索</button>
            ) : dupFilter === 'ignored' ? (
              <button type="button" onClick={() => onChangeFilter('all')}>返回重复列表</button>
            ) : !showResolved && dupCounts.resolved > 0 ? (
              <>
                <span className="analysis-dup-empty-sub">
                  已隐藏 {dupCounts.resolved} 组已标记删除的重复组
                  {dupCounts.ignored > 0 ? ` · 另有 ${dupCounts.ignored} 组已忽略` : ''}
                </span>
                <button type="button" onClick={onToggleShowResolved}>
                  显示已标删 ({dupCounts.resolved})
                </button>
              </>
            ) : dupCounts.ignored > 0 ? (
              <>
                <span className="analysis-dup-empty-sub">
                  已忽略 {dupCounts.ignored} 组非重复视频，可随时在「已忽略」中恢复
                </span>
                <button type="button" onClick={() => onChangeFilter('ignored')}>
                  查看已忽略 ({dupCounts.ignored})
                </button>
              </>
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
            const isResolved = isDuplicateGroupResolved(group);
            const isIgnored = Boolean(group.ignored);
            const unmarkedCopies = isResolved
              ? []
              : group.items.filter((item) => !item.recommendedKeep && !item.markedForDeletion);
            const batchBusy = dupBatchBusyGroupId === group.id;
            return (
              <article
                key={group.id}
                className={
                  'analysis-dup-group'
                  + (isResolved && !isIgnored ? ' is-resolved' : '')
                  + (isIgnored ? ' is-ignored' : '')
                }
              >
                <header className="analysis-dup-group-head">
                  <span className={`analysis-dup-type ${group.matchType === 'exact' ? 'is-exact' : 'is-similar'}`}>
                    {group.matchType === 'exact' ? '完全重复' : `疑似同内容 · ${Math.round(group.confidence)}%`}
                  </span>
                  {isIgnored ? (
                    <span className="analysis-dup-status-pill is-ignored">
                      <EyeOff size={11} />
                      <span>已忽略 · 非重复</span>
                    </span>
                  ) : isResolved ? (
                    <span className="analysis-dup-status-pill is-resolved">
                      <CheckCircle2 size={11} />
                      <span>已标记处理</span>
                    </span>
                  ) : null}
                  <span className="analysis-dup-reason">{group.reason}</span>
                  <span className="analysis-dup-group-count">{group.items.length} 个文件</span>
                  {!isIgnored && group.reclaimableBytes > 0 && (
                    <span className="analysis-dup-group-reclaim" title={exactBytes(group.reclaimableBytes)}>
                      可释放 {formatStorage(group.reclaimableBytes)}
                    </span>
                  )}
                  <div className="analysis-dup-head-actions">
                    {group.items.length >= 2 && (
                      <button
                        type="button"
                        className="analysis-dup-compare-btn"
                        onClick={() => onOpenCompare(group)}
                        title="双画面同步对比，并直接在左右视频上标记删除"
                      >
                        <Columns2 size={13} />
                        <span>双画面对比</span>
                      </button>
                    )}
                    {isIgnored ? (
                      <button
                        type="button"
                        className="analysis-dup-ignore-btn is-restore"
                        onClick={() => onToggleIgnoreGroup(group, false)}
                        title="取消忽略，恢复到重复视频检测列表"
                      >
                        <RotateCcw size={13} />
                        <span>取消忽略</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="analysis-dup-ignore-btn"
                          onClick={() => onToggleIgnoreGroup(group, true)}
                          title="这两个视频并非重复，忽略此组并从列表移出（可在「已忽略」中恢复）"
                        >
                          <EyeOff size={13} />
                          <span>非重复·忽略</span>
                        </button>
                        {canMarkForDeletion && (
                          <button
                            type="button"
                            className="analysis-dup-batch-btn"
                            disabled={isResolved || unmarkedCopies.length === 0 || batchBusy}
                            onClick={() => onMarkGroupDuplicates(group)}
                          >
                            {batchBusy ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                            <span>
                              {isResolved
                                ? '该组已处理'
                                : unmarkedCopies.length === 0
                                  ? '副本已全部标删'
                                  : `保留推荐，标删其余 ${unmarkedCopies.length} 个`}
                            </span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </header>

                <div className="analysis-dup-items">
                  {(() => {
                    const pixelValues = group.items.map((it) => (it.width ?? 0) * (it.height ?? 0));
                    const maxPixels = Math.max(0, ...pixelValues);
                    const hasPixelDiff = maxPixels > 0 && pixelValues.some((v) => v > 0 && v < maxPixels);
                    const bitrateValues = group.items.map((it) => it.bitrateMbps ?? 0);
                    const maxBitrate = Math.max(0, ...bitrateValues);
                    const hasBitrateDiff = maxBitrate > 0 && bitrateValues.some((v) => v > 0 && maxBitrate - v >= 0.4);
                    const codecs = group.items.map((it) => formatDupCodec(it.videoCodec));
                    const hasModernCodecDiff = new Set(codecs.filter(Boolean)).size > 1;

                    return group.items.map((item) => {
                      const pixels = (item.width ?? 0) * (item.height ?? 0);
                      const codec = formatDupCodec(item.videoCodec);
                      const specs: Array<{ text: string; best?: boolean }> = [
                        item.width && item.height
                          ? { text: `${item.width}×${item.height}`, best: hasPixelDiff && pixels === maxPixels }
                          : null,
                        codec
                          ? { text: codec, best: hasModernCodecDiff && /^(HEVC|AV1)$/.test(codec) }
                          : null,
                        formatDupDuration(item.duration)
                          ? { text: formatDupDuration(item.duration) }
                          : null,
                        item.bitrateMbps
                          ? { text: `${item.bitrateMbps.toFixed(1)} Mbps`, best: hasBitrateDiff && item.bitrateMbps === maxBitrate }
                          : null,
                      ].filter((entry): entry is { text: string; best?: boolean } => entry !== null);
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
                                  <span key={idx} className={spec.best ? 'is-best' : undefined}>{spec.text}</span>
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
                    });
                  })()}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
