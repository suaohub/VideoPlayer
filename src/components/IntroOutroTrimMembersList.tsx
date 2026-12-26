import { Check, Film, Play, SkipForward } from 'lucide-react';
import { api } from '../api';
import { formatBytes } from '../formatBytes';
import type { TrimBatchItemResult, TrimPatternGroup, TrimVideoItem, VideoSkipMarker } from '../types';
import {
  computeItemCuts,
  formatClockShort,
  parentFolderLabel,
  type GroupMarkState,
} from './introOutroTrimUtils';

interface IntroOutroTrimMembersListProps {
  activeGroup: TrimPatternGroup;
  activeMark: GroupMarkState;
  repVideo: TrimVideoItem;
  selectedSet: Set<number>;
  activeGroupLocked: boolean;
  applyOffsets: boolean;
  itemResults: Record<number, TrimBatchItemResult>;
  savedSkipMarkers: Record<string, VideoSkipMarker>;
  onSelectAll: (selectAll: boolean) => void;
  onToggleItemSelect: (videoId: number) => void;
  onSelectRepVideo: (videoId: number) => void;
}

export function IntroOutroTrimMembersList({
  activeGroup,
  activeMark,
  repVideo,
  selectedSet,
  activeGroupLocked,
  applyOffsets,
  itemResults,
  savedSkipMarkers,
  onSelectAll,
  onToggleItemSelect,
  onSelectRepVideo,
}: IntroOutroTrimMembersListProps) {
  return (
    <div className="trim-members-card">
      <div className="trim-members-head">
        <strong>组内视频清单（{activeGroup.items.length} 个 · 已选 {selectedSet.size} 个）</strong>
        <div className="trim-members-head-actions">
          <button type="button" className="trim-ghost-btn" disabled={activeGroupLocked} onClick={() => onSelectAll(true)}>全选</button>
          <button type="button" className="trim-ghost-btn" disabled={activeGroupLocked} onClick={() => onSelectAll(false)}>全不选</button>
        </div>
      </div>

      <div className="trim-members-list">
        {activeGroup.items.map((item) => {
          const isChecked = selectedSet.has(item.id);
          const isRep = item.id === repVideo.id;
          const { introCut, outroCut } = computeItemCuts(item, activeMark, repVideo, applyOffsets);
          const res = itemResults[item.id];
          const effectivePath = (res?.success && !res.skipped && res.outputPath) ? res.outputPath : item.path;
          const savedSkip = savedSkipMarkers[effectivePath.toLowerCase()];
          const relIntro = item.introOffsetSec - repVideo.introOffsetSec;
          const relOutro = item.outroOffsetSec - repVideo.outroOffsetSec;

          return (
            <div key={item.id} className={`trim-member-row${isRep ? ' is-rep' : ''}${res?.success || savedSkip ? ' is-done' : ''}`}>
              <input
                type="checkbox"
                checked={isChecked}
                disabled={activeGroupLocked}
                onChange={() => onToggleItemSelect(item.id)}
                aria-label={`选择 ${item.name}`}
              />

              <div className="trim-member-thumb">
                {item.thumbnailPath ? (
                  <img src={item.thumbnailPath} alt="" loading="lazy" />
                ) : (
                  <Film size={16} />
                )}
              </div>

              <div className="trim-member-info">
                <div className="trim-member-name-row">
                  <strong title={effectivePath}>{item.name}</strong>
                  {isRep && <span className="trim-mini-tag is-rep">当前标点</span>}
                  {relIntro !== 0 && applyOffsets && activeMark.enableIntro && (
                    <span className="trim-mini-tag">片头偏移 {relIntro > 0 ? `+${relIntro}` : relIntro}s</span>
                  )}
                  {relOutro !== 0 && applyOffsets && activeMark.enableOutro && (
                    <span className="trim-mini-tag">片尾偏移 {relOutro > 0 ? `+${relOutro}` : relOutro}s</span>
                  )}
                </div>
                <div className="trim-member-sub">
                  <span title={effectivePath}>{parentFolderLabel(effectivePath)}</span>
                  <span>{formatClockShort(item.duration)}</span>
                  <span>{formatBytes(item.size)}</span>
                  <span className="trim-member-plan">
                    {introCut > 0 ? `跳前 ${introCut.toFixed(1)}s` : ''}
                    {introCut > 0 && outroCut > 0 ? ' · ' : ''}
                    {outroCut > 0 ? `跳尾 ${outroCut.toFixed(1)}s` : ''}
                    {introCut <= 0 && outroCut <= 0 ? '未设置跳过' : ''}
                  </span>
                </div>
              </div>

              <div className="trim-member-status">
                {res ? (
                  res.success && !res.skipped ? (
                    <>
                      {(() => {
                        const savedBytes = typeof res.outputSize === 'number'
                          ? Math.max(0, res.originalSize - res.outputSize)
                          : 0;
                        const sizeDetail = typeof res.outputSize === 'number'
                          ? ` · ${formatBytes(res.originalSize)} → ${formatBytes(res.outputSize)}`
                          : '';
                        return (
                          <span className="trim-status-pill is-ok" title={`成品路径：${effectivePath}${sizeDetail} · 耗时 ${(res.elapsedMs / 1000).toFixed(1)}s`}>
                            <Check size={12} />
                            {res.modeUsed === 'smart' ? '精准裁剪' : '无损完成'} {(res.elapsedMs / 1000).toFixed(1)}s
                            {savedBytes > 0 ? ` · 省 ${formatBytes(savedBytes)}` : ''}
                          </span>
                        );
                      })()}
                      <button
                        type="button"
                        className="trim-trial-play-btn"
                        onClick={() => void api.playVideo(effectivePath)}
                        title={`试播裁剪后的成品：${effectivePath}`}
                      >
                        <Play size={12} />
                        <span>试播</span>
                      </button>
                    </>
                  ) : res.skipped ? (
                    <span className="trim-status-pill">已跳过</span>
                  ) : (
                    <span className="trim-status-pill is-err" title={res.error}>失败：{res.error?.slice(0, 24)}</span>
                  )
                ) : savedSkip ? (
                  <>
                    <span className="trim-status-pill is-ok" title="已保存无损播放跳过标记（原视频文件未修改）">
                      <SkipForward size={12} />
                      {savedSkip.intro_sec > 0 ? `跳头 ${savedSkip.intro_sec.toFixed(1)}s` : ''}
                      {savedSkip.intro_sec > 0 && savedSkip.outro_sec > 0 ? ' · ' : ''}
                      {savedSkip.outro_sec > 0 ? `跳尾 ${savedSkip.outro_sec.toFixed(1)}s` : ''}
                    </span>
                    <button
                      type="button"
                      className="trim-trial-play-btn"
                      onClick={() => void api.playVideo(effectivePath)}
                      title={`用 mpv 试播验证自动跳过：${effectivePath}`}
                    >
                      <Play size={12} />
                      <span>试播</span>
                    </button>
                  </>
                ) : !isRep ? (
                  <button
                    type="button"
                    className="trim-ghost-btn"
                    onClick={() => onSelectRepVideo(item.id)}
                  >
                    预览标点
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
