import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Film,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatBytes } from '../formatBytes';
import { useAppFeedback } from './AppFeedback';
import type {
  Folder,
  TrimBackgroundStatus,
  TrimBatchItemResult,
  TrimBatchJobItem,
  TrimBatchProgress,
  TrimCutMode,
  TrimPatternGroup,
  TrimScanProgress,
  TrimScanResult,
  TrimSideMode,
  TrimVideoItem,
} from '../types';
import './IntroOutroTrimView.css';

export interface IntroOutroTrimViewProps {
  folders: Folder[];
  hidden?: boolean;
  onBackgroundStatusChange?: (status: TrimBackgroundStatus | null) => void;
  onRefreshWorkspace: () => void;
}

interface GroupMarkState {
  enableIntro: boolean;
  enableOutro: boolean;
  introCutSec: number;
  outroCutSec: number;
  repVideoId: number;
  selectedIds: number[];
}

const WINDOW_OPTIONS = [15, 25, 45] as const;

function formatClockPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  const mm = String(mins).padStart(2, '0');
  const ss = secs.toFixed(1).padStart(4, '0');
  return `${mm}:${ss}`;
}

function formatClockShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function parentFolderLabel(filePath: string): string {
  const normalized = filePath.replace(/\//g, '\\');
  const lastSlash = normalized.lastIndexOf('\\');
  if (lastSlash <= 0) return '';
  const dir = normalized.slice(0, lastSlash);
  const parts = dir.split('\\').filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join(' / ') : dir;
}

function clampCutSec(value: number, maxSec: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Number(Math.min(maxSec, Math.max(0, value)).toFixed(1));
}

function createInitialMarks(groups: TrimPatternGroup[]): Record<string, GroupMarkState> {
  const map: Record<string, GroupMarkState> = {};
  for (const group of groups) {
    const first = group.items[0];
    if (!first) continue;
    map[group.id] = {
      enableIntro: group.kind === 'both' || group.kind === 'intro',
      enableOutro: group.kind === 'both' || group.kind === 'outro',
      introCutSec: group.suggestedIntroSec,
      outroCutSec: group.suggestedOutroSec,
      repVideoId: first.id,
      selectedIds: group.items.map((item) => item.id),
    };
  }
  return map;
}

export function IntroOutroTrimView({
  folders,
  hidden = false,
  onBackgroundStatusChange,
  onRefreshWorkspace,
}: IntroOutroTrimViewProps) {
  const { confirm: confirmDialog, notify } = useAppFeedback();

  // Scan configuration
  const [rootFolderPath, setRootFolderPath] = useState<string>('');
  const [scanSide, setScanSide] = useState<TrimSideMode>('both');
  const [windowSec, setWindowSec] = useState<number>(25);

  // Scan state
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<TrimScanProgress | null>(null);
  const [scanResult, setScanResult] = useState<TrimScanResult | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [groupMarks, setGroupMarks] = useState<Record<string, GroupMarkState>>({});

  // Preview video player state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [previewReadyPath, setPreviewReadyPath] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);

  // Batch trim options & state
  const [cutMode, setCutMode] = useState<TrimCutMode>('copy');
  const [applyOffsets, setApplyOffsets] = useState(true);
  const [trashOriginal, setTrashOriginal] = useState(true);
  const [trimming, setTrimming] = useState(false);
  const [trimProgress, setTrimProgress] = useState<TrimBatchProgress | null>(null);
  const [itemResults, setItemResults] = useState<Record<number, TrimBatchItemResult>>({});

  // Flatten root-level and nested folders sorted by path for easy scope selection
  const folderOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ path: string; label: string }> = [];
    const sorted = [...folders].sort((a, b) => a.path.localeCompare(b.path));
    for (const folder of sorted) {
      const key = folder.path.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ path: folder.path, label: `${folder.name} (${folder.path})` });
    }
    return list;
  }, [folders]);

  useEffect(() => {
    const offScan = api.onIntroOutroScanProgress((progress) => {
      setScanProgress(progress);
    });
    const offTrim = api.onIntroOutroTrimProgress((progress) => {
      setTrimProgress(progress);
    });
    return () => {
      offScan?.();
      offTrim?.();
    };
  }, []);

  const groups = scanResult?.groups ?? [];
  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null,
    [groups, activeGroupId],
  );
  const activeMark = activeGroup ? groupMarks[activeGroup.id] ?? null : null;

  const repVideo: TrimVideoItem | null = useMemo(() => {
    if (!activeGroup) return null;
    if (activeMark) {
      const matched = activeGroup.items.find((item) => item.id === activeMark.repVideoId);
      if (matched) return matched;
    }
    return activeGroup.items[0] ?? null;
  }, [activeGroup, activeMark]);

  // Authorize representative video path for in-app <video> playback
  useEffect(() => {
    let cancelled = false;
    setPreviewReadyPath(null);
    setPreviewError(false);
    setPlaying(false);
    setCurrentTime(0);
    setVideoDuration(repVideo?.duration ?? 0);

    if (!repVideo) return () => { cancelled = true; };

    void api.allowComparePaths([repVideo.path]).then((res) => {
      if (!cancelled && res.success) {
        setPreviewReadyPath(repVideo.path);
      } else if (!cancelled) {
        setPreviewError(true);
      }
    }).catch(() => {
      if (!cancelled) setPreviewError(true);
    });

    return () => { cancelled = true; };
  }, [repVideo?.path, repVideo?.duration]);

  // Pause preview playback automatically when user switches to another page
  useEffect(() => {
    if (!hidden) return;
    const el = videoRef.current;
    if (el && !el.paused) {
      el.pause();
    }
    setPlaying(false);
  }, [hidden]);

  // Report live background task status to sidebar nav badge
  useEffect(() => {
    if (!onBackgroundStatusChange) return;
    if (trimming) {
      onBackgroundStatusChange({
        kind: 'trimming',
        current: trimProgress?.current ?? 0,
        total: trimProgress?.total ?? 0,
        message: trimProgress ? `正在裁剪 (${trimProgress.current}/${trimProgress.total})…` : '正在准备批量裁剪…',
      });
      return;
    }
    if (scanning) {
      onBackgroundStatusChange({
        kind: 'scanning',
        current: scanProgress?.current ?? 0,
        total: scanProgress?.total ?? 0,
        message: scanProgress?.message || '正在后台识别片头/片尾…',
      });
      return;
    }
    onBackgroundStatusChange(null);
  }, [scanning, scanProgress, trimming, trimProgress, onBackgroundStatusChange]);

  useEffect(() => () => {
    onBackgroundStatusChange?.(null);
  }, [onBackgroundStatusChange]);

  const updateActiveMark = useCallback((updater: (prev: GroupMarkState) => GroupMarkState) => {
    if (!activeGroup) return;
    setGroupMarks((prev) => {
      const existing = prev[activeGroup.id];
      if (!existing) return prev;
      return { ...prev, [activeGroup.id]: updater(existing) };
    });
  }, [activeGroup]);

  const handleStartScan = useCallback(async () => {
    if (scanning || trimming) return;
    setScanning(true);
    setScanProgress({ phase: 'loading', current: 0, total: 1, message: '正在准备扫描…' });
    try {
      const result = await api.scanIntroOutroGroups({
        rootFolderPath: rootFolderPath || null,
        scanSide,
        introWindowSec: windowSec,
        outroWindowSec: windowSec,
      });
      if (result.canceled) {
        const savedCount = result.completedVideos ?? 0;
        notify(
          savedCount > 0
            ? `已暂停识别：已保留 ${savedCount}/${result.scannedVideos} 个视频的画面指纹，下次识别将自动续传。`
            : '已取消片头/片尾识别扫描。',
          'info',
        );
        return;
      }
      setScanResult(result);
      setItemResults({});
      const initialMarks = createInitialMarks(result.groups);
      setGroupMarks(initialMarks);
      setActiveGroupId(result.groups[0]?.id ?? null);
      const cachedCount = result.cachedVideos ?? 0;
      const cacheSummary = cachedCount > 0 ? `（复用缓存 ${cachedCount} 个）` : '';
      if (result.totalGroups === 0) {
        notify(`已扫描 ${result.scannedVideos} 个视频${cacheSummary}，未发现相同的公共片头或片尾分组。`, 'info');
      } else {
        notify(
          `识别完成：共扫描 ${result.scannedVideos} 个视频${cacheSummary}，发现 ${result.totalGroups} 个公共片头/片尾分组（涵盖 ${result.groupedVideos} 个视频）。`,
          'success',
        );
      }
    } catch (error) {
      notify(`识别扫描失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setScanning(false);
      setScanProgress(null);
    }
  }, [scanning, trimming, rootFolderPath, scanSide, windowSec, notify]);

  const handleCancelScan = useCallback(() => {
    void api.cancelIntroOutroScan();
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el || previewError) return;
    if (el.paused) {
      void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      el.pause();
      setPlaying(false);
    }
  }, [previewError]);

  const seekTo = useCallback((nextTime: number) => {
    const el = videoRef.current;
    const maxDur = videoDuration || repVideo?.duration || 0;
    const clamped = Math.max(0, Math.min(maxDur, nextTime));
    setCurrentTime(clamped);
    if (el && !previewError) {
      try { el.currentTime = clamped; } catch { /* ignore */ }
    }
  }, [videoDuration, repVideo?.duration, previewError]);

  const stepBy = useCallback((delta: number) => {
    const base = videoRef.current && !previewError ? videoRef.current.currentTime : currentTime;
    seekTo(base + delta);
  }, [currentTime, previewError, seekTo]);

  const computeItemCuts = useCallback((item: TrimVideoItem, mark: GroupMarkState, rep: TrimVideoItem) => {
    const relIntroOffset = applyOffsets ? (item.introOffsetSec - rep.introOffsetSec) : 0;
    const relOutroOffset = applyOffsets ? (item.outroOffsetSec - rep.outroOffsetSec) : 0;
    const introCut = mark.enableIntro ? Math.max(0, Number((mark.introCutSec + relIntroOffset).toFixed(2))) : 0;
    const outroCut = mark.enableOutro ? Math.max(0, Number((mark.outroCutSec + relOutroOffset).toFixed(2))) : 0;
    return { introCut, outroCut };
  }, [applyOffsets]);

  const selectedSet = useMemo(() => new Set(activeMark?.selectedIds ?? []), [activeMark?.selectedIds]);

  const handleToggleItemSelect = useCallback((videoId: number) => {
    updateActiveMark((prev) => {
      const exists = prev.selectedIds.includes(videoId);
      return {
        ...prev,
        selectedIds: exists
          ? prev.selectedIds.filter((id) => id !== videoId)
          : [...prev.selectedIds, videoId],
      };
    });
  }, [updateActiveMark]);

  const handleSelectAllInGroup = useCallback((selectAll: boolean) => {
    if (!activeGroup) return;
    updateActiveMark((prev) => ({
      ...prev,
      selectedIds: selectAll ? activeGroup.items.map((item) => item.id) : [],
    }));
  }, [activeGroup, updateActiveMark]);

  const handleExecuteGroupTrim = useCallback(async () => {
    if (!activeGroup || !activeMark || !repVideo || trimming || scanning) return;
    const targets = activeGroup.items.filter((item) => selectedSet.has(item.id));
    if (targets.length === 0) {
      notify('请先勾选至少 1 个需要裁剪的视频。', 'warning');
      return;
    }
    if ((!activeMark.enableIntro || activeMark.introCutSec <= 0.05) && (!activeMark.enableOutro || activeMark.outroCutSec <= 0.05)) {
      notify('请至少启用并设置片头或片尾的裁剪时长。', 'warning');
      return;
    }

    const modeDesc = cutMode === 'smart'
      ? '精准无损（Smart Cut，仅切点附近 1～3 秒局部重编码，其余正片无损直拷）'
      : '极速纯无损（-c copy，100% 原画质无重编码）';
    const trashDesc = trashOriginal
      ? '裁剪验证通过后，原视频将自动移入系统回收站，裁剪成品原地替换。'
      : '裁剪成品将另存为 *_trimmed 文件，原视频保持不动。';
    const sideSummary = [
      activeMark.enableIntro && activeMark.introCutSec > 0 ? `裁掉片头前 ${activeMark.introCutSec.toFixed(1)}s` : '',
      activeMark.enableOutro && activeMark.outroCutSec > 0 ? `裁掉片尾后 ${activeMark.outroCutSec.toFixed(1)}s` : '',
    ].filter(Boolean).join(' + ');

    const confirmed = await confirmDialog({
      title: `批量裁剪「${activeGroup.label}」的 ${targets.length} 个视频？`,
      message: `${sideSummary}\n裁剪方式：${modeDesc}\n文件处理：${trashDesc}`,
      tone: trashOriginal ? 'warning' : 'info',
      confirmLabel: `开始裁剪 (${targets.length} 个)`,
      cancelLabel: '取消',
    });
    if (!confirmed) return;

    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
      setPlaying(false);
    }

    const jobs: TrimBatchJobItem[] = targets.map((item) => {
      const { introCut, outroCut } = computeItemCuts(item, activeMark, repVideo);
      return {
        videoId: item.id,
        path: item.path,
        introCutSec: introCut,
        outroCutSec: outroCut,
      };
    });

    setTrimming(true);
    setTrimProgress({
      current: 0,
      total: jobs.length,
      videoId: jobs[0].videoId,
      name: targets[0].name,
      phase: 'probing',
    });

    try {
      const result = await api.executeIntroOutroTrimBatch({
        items: jobs,
        cutMode,
        trashOriginal,
      });

      const nextMap: Record<number, TrimBatchItemResult> = {};
      for (const r of result.results) {
        nextMap[r.videoId] = r;
      }
      setItemResults((prev) => ({ ...prev, ...nextMap }));

      if (result.succeeded > 0) {
        onRefreshWorkspace();
      }

      if (result.canceled) {
        notify(`批量裁剪已取消：已完成 ${result.succeeded} 个，失败 ${result.failed} 个。`, 'info');
      } else if (result.failed > 0) {
        notify(`裁剪结束：成功 ${result.succeeded} 个，失败 ${result.failed} 个，跳过 ${result.skipped} 个。`, 'warning');
      } else {
        notify(
          `批量裁剪完成：成功处理 ${result.succeeded} 个视频${trashOriginal ? '，原片已安全移入回收站' : ''}。`,
          'success',
        );
      }
    } catch (error) {
      notify(`批量裁剪异常：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setTrimming(false);
      setTrimProgress(null);
    }
  }, [
    activeGroup,
    activeMark,
    repVideo,
    trimming,
    scanning,
    selectedSet,
    cutMode,
    trashOriginal,
    confirmDialog,
    computeItemCuts,
    notify,
    onRefreshWorkspace,
  ]);

  const effectiveDuration = videoDuration || repVideo?.duration || 0;
  const introHighlightPct = activeMark?.enableIntro && effectiveDuration > 0
    ? Math.min(48, (activeMark.introCutSec / effectiveDuration) * 100)
    : 0;
  const outroHighlightPct = activeMark?.enableOutro && effectiveDuration > 0
    ? Math.min(48, (activeMark.outroCutSec / effectiveDuration) * 100)
    : 0;

  const canTrimActiveGroup = Boolean(
    activeGroup
    && activeMark
    && selectedSet.size > 0
    && ((activeMark.enableIntro && activeMark.introCutSec > 0.05) || (activeMark.enableOutro && activeMark.outroCutSec > 0.05)),
  );

  return (
    <div className="trim-view" hidden={hidden}>
      <header className="trim-header">
        <div className="trim-header-title">
          <div className="trim-eyebrow">
            <Scissors size={14} />
            <span>SMART INTRO / OUTRO TRIM</span>
          </div>
          <h1>片头片尾智能分组裁剪</h1>
          <p>跨子目录自动归类相同片头与片尾，每组只标 1 个视频即可全组无损快速裁剪。</p>
        </div>

        <div className="trim-scan-controls">
          <label className="trim-field">
            <span><FolderOpen size={13} />扫描范围（含全部子目录）</span>
            <select
              value={rootFolderPath}
              disabled={scanning || trimming}
              onChange={(e) => setRootFolderPath(e.target.value)}
            >
              <option value="">全局媒体库（所有未隐藏目录）</option>
              {folderOptions.map((opt) => (
                <option key={opt.path} value={opt.path}>{opt.label}</option>
              ))}
            </select>
          </label>

          <div className="trim-field">
            <span>识别方向</span>
            <div className="trim-seg" role="group" aria-label="识别方向">
              {([
                ['both', '片头+片尾'],
                ['intro', '仅片头'],
                ['outro', '仅片尾'],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={scanning || trimming}
                  className={scanSide === value ? 'is-active' : undefined}
                  onClick={() => setScanSide(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="trim-field">
            <span>探测窗口</span>
            <div className="trim-seg" role="group" aria-label="片头片尾探测窗口">
              {WINDOW_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={scanning || trimming}
                  className={windowSec === sec ? 'is-active' : undefined}
                  onClick={() => setWindowSec(sec)}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          <div className="trim-scan-btn-wrap">
            {scanning ? (
              <button type="button" className="trim-btn is-danger" onClick={handleCancelScan}>
                <X size={15} />
                <span>取消识别</span>
              </button>
            ) : (
              <button
                type="button"
                className="trim-btn is-primary"
                disabled={trimming}
                onClick={() => void handleStartScan()}
              >
                {scanResult ? <RefreshCw size={15} /> : <Sparkles size={15} />}
                <span>{scanResult ? '重新识别分组' : '开始智能识别'}</span>
              </button>
            )}
          </div>
        </div>

        {scanning && scanProgress && (
          <div className="trim-progress-banner">
            <Loader2 size={15} className="spin" />
            <span className="trim-progress-text">{scanProgress.message}</span>
            <div className="trim-progress-bar">
              <div
                className="trim-progress-fill"
                style={{
                  width: `${scanProgress.total > 0 ? Math.round((scanProgress.current / scanProgress.total) * 100) : 15}%`,
                }}
              />
            </div>
          </div>
        )}
      </header>

      {!scanResult ? (
        <section className="trim-empty-state">
          <div className="trim-empty-icon"><Scissors size={28} /></div>
          <h2>按片头/片尾样式自动分组，一次标记、整组秒裁</h2>
          <p>适合同一系列或同一来源的视频带有多种不同片头/片尾，且分散在不同子目录的场景。</p>
          <div className="trim-steps-grid">
            <div className="trim-step-card">
              <strong>1. 跨目录自动归类</strong>
              <span>不区分文件夹，自动抽取片头与片尾画面指纹，把片头或片尾相同的视频自动聚类分组。</span>
            </div>
            <div className="trim-step-card">
              <strong>2. 每组只需标记 1 个视频</strong>
              <span>支持同时裁片头和片尾，或只裁单边；系统还会自动预估切点并支持组内偏移微调。</span>
            </div>
            <div className="trim-step-card">
              <strong>3. 无损极速裁剪</strong>
              <span>纯无损 `-c copy` 1～3 秒切完不损画质；原片自动进回收站，被裁掉的部分直接清理。</span>
            </div>
          </div>
        </section>
      ) : groups.length === 0 ? (
        <section className="trim-empty-state">
          <div className="trim-empty-icon"><CheckCircle2 size={28} /></div>
          <h2>未发现重复的片头或片尾分组</h2>
          <p>
            已扫描 {scanResult.scannedVideos} 个时长 ≥ 12 秒的视频，未找到 2 个以上拥有相同片头/片尾的视频组。
            可以尝试扩大「探测窗口」（如 45s）或切换到「全库所有目录」后重新扫描。
          </p>
        </section>
      ) : (
        <div className="trim-workspace">
          <aside className="trim-group-list" aria-label="片头片尾分组列表">
            <div className="trim-list-header">
              <span>识别到 {groups.length} 个样式分组</span>
              <small>共 {scanResult.groupedVideos} / {scanResult.scannedVideos} 个视频</small>
            </div>
            <div className="trim-list-scroll">
              {groups.map((group) => {
                const isActive = activeGroup?.id === group.id;
                const doneCount = group.items.filter((item) => itemResults[item.id]?.success && !itemResults[item.id]?.skipped).length;
                return (
                  <button
                    key={group.id}
                    type="button"
                    className={`trim-group-card${isActive ? ' is-active' : ''}`}
                    onClick={() => setActiveGroupId(group.id)}
                  >
                    <div className="trim-group-card-top">
                      <strong>{group.label}</strong>
                      <span className={`trim-kind-badge is-${group.kind}`}>
                        {group.kind === 'both' ? '头+尾' : group.kind === 'intro' ? '片头' : '片尾'}
                      </span>
                    </div>
                    <div className="trim-group-card-meta">
                      <span><Film size={12} /> {group.items.length} 个视频</span>
                      <span>相似度 {group.confidence}%</span>
                    </div>
                    <div className="trim-group-card-hints">
                      {group.suggestedIntroSec > 0 && <span>预估片头 ~{group.suggestedIntroSec}s</span>}
                      {group.suggestedOutroSec > 0 && <span>预估片尾 ~{group.suggestedOutroSec}s</span>}
                      {doneCount > 0 && <span className="is-done">已裁 {doneCount}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {activeGroup && activeMark && repVideo && (
            <section className="trim-detail-pane">
              <div className="trim-marker-card">
                <div className="trim-marker-head">
                  <div className="trim-marker-title">
                    <span className="trim-rep-tag">代表视频标点</span>
                    <strong title={repVideo.path}>{repVideo.name}</strong>
                    <span className="trim-rep-meta">
                      {formatClockShort(effectiveDuration)} · {formatBytes(repVideo.size)}
                      {repVideo.width && repVideo.height ? ` · ${repVideo.width}×${repVideo.height}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="trim-ghost-btn"
                    onClick={() => void api.playVideo(repVideo.path)}
                    title="用内置 mpv 打开此视频"
                  >
                    <ExternalLink size={13} />
                    <span>mpv 播放</span>
                  </button>
                </div>

                <div className="trim-player-wrap">
                  {previewReadyPath === repVideo.path && !previewError ? (
                    <video
                      key={repVideo.path}
                      ref={videoRef}
                      src={api.mediaCompareUrl(repVideo.path)}
                      preload="auto"
                      playsInline
                      onClick={togglePlay}
                      onLoadedMetadata={(e) => {
                        const d = e.currentTarget.duration;
                        if (Number.isFinite(d) && d > 0) setVideoDuration(d);
                      }}
                      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                      onEnded={() => setPlaying(false)}
                      onError={() => setPreviewError(true)}
                    />
                  ) : previewError ? (
                    <div className="trim-player-fallback">
                      <AlertTriangle size={22} />
                      <strong>浏览器内核无法直接预览该编码格式</strong>
                      <span>可点击右上角用内置 mpv 查看片头/片尾秒数，直接在下方输入秒数即可批量裁剪（FFmpeg 不受影响）</span>
                    </div>
                  ) : (
                    <div className="trim-player-fallback">
                      <Loader2 size={20} className="spin" />
                      <span>正在载入代表视频预览…</span>
                    </div>
                  )}
                </div>

                <div className="trim-timeline-wrap">
                  <div className="trim-timeline-bar">
                    {introHighlightPct > 0 && (
                      <span className="trim-cut-zone is-intro" style={{ width: `${introHighlightPct}%` }} />
                    )}
                    {outroHighlightPct > 0 && (
                      <span className="trim-cut-zone is-outro" style={{ width: `${outroHighlightPct}%` }} />
                    )}
                    <input
                      type="range"
                      className="trim-scrubber"
                      min={0}
                      max={effectiveDuration || 100}
                      step={0.1}
                      value={Math.min(currentTime, effectiveDuration || 100)}
                      onChange={(e) => seekTo(Number(e.target.value))}
                      aria-label="代表视频预览进度"
                    />
                  </div>
                  <div className="trim-transport-row">
                    <div className="trim-transport-left">
                      <button type="button" className="trim-play-btn" onClick={togglePlay} disabled={previewError}>
                        {playing ? <Pause size={14} /> : <Play size={14} />}
                        <span>{playing ? '暂停' : '播放'}</span>
                      </button>
                      <button type="button" className="trim-step-btn" onClick={() => stepBy(-5)}>-5s</button>
                      <button type="button" className="trim-step-btn" onClick={() => stepBy(-1)}>-1s</button>
                      <button type="button" className="trim-step-btn" onClick={() => stepBy(-0.2)}>-0.2s</button>
                      <button type="button" className="trim-step-btn" onClick={() => stepBy(0.2)}>+0.2s</button>
                      <button type="button" className="trim-step-btn" onClick={() => stepBy(1)}>+1s</button>
                      <button type="button" className="trim-step-btn" onClick={() => stepBy(5)}>+5s</button>
                    </div>
                    <span className="trim-clock-readout">
                      <Clock3 size={13} />
                      <strong>{formatClockPrecise(currentTime)}</strong> / {formatClockPrecise(effectiveDuration)}
                    </span>
                  </div>
                </div>

                <div className="trim-cut-panels">
                  <div className={`trim-cut-box${activeMark.enableIntro ? ' is-enabled' : ''}`}>
                    <label className="trim-cut-toggle">
                      <input
                        type="checkbox"
                        checked={activeMark.enableIntro}
                        onChange={(e) => updateActiveMark((p) => ({ ...p, enableIntro: e.target.checked }))}
                      />
                      <strong>裁剪片头（裁掉开头部分）</strong>
                    </label>
                    <div className="trim-cut-controls">
                      <span className="trim-cut-label">裁掉前</span>
                      <input
                        type="number"
                        className="trim-sec-input"
                        min={0}
                        max={Math.max(0, Math.floor(effectiveDuration - 2))}
                        step={0.1}
                        disabled={!activeMark.enableIntro}
                        value={activeMark.introCutSec}
                        onChange={(e) => updateActiveMark((p) => ({
                          ...p,
                          introCutSec: clampCutSec(Number(e.target.value), Math.max(0, effectiveDuration - 2)),
                        }))}
                      />
                      <span className="trim-cut-unit">秒</span>
                      <button
                        type="button"
                        className="trim-mark-btn"
                        onClick={() => updateActiveMark((p) => ({
                          ...p,
                          enableIntro: true,
                          introCutSec: clampCutSec(currentTime, Math.max(0, effectiveDuration - 2)),
                        }))}
                      >
                        设为当前画面 ({formatClockPrecise(currentTime)})
                      </button>
                      <button
                        type="button"
                        className="trim-ghost-btn"
                        disabled={!activeMark.enableIntro}
                        onClick={() => seekTo(activeMark.introCutSec)}
                      >
                        跳到切点
                      </button>
                    </div>
                  </div>

                  <div className={`trim-cut-box${activeMark.enableOutro ? ' is-enabled' : ''}`}>
                    <label className="trim-cut-toggle">
                      <input
                        type="checkbox"
                        checked={activeMark.enableOutro}
                        onChange={(e) => updateActiveMark((p) => ({ ...p, enableOutro: e.target.checked }))}
                      />
                      <strong>裁剪片尾（裁掉结尾部分）</strong>
                    </label>
                    <div className="trim-cut-controls">
                      <span className="trim-cut-label">裁掉最后</span>
                      <input
                        type="number"
                        className="trim-sec-input"
                        min={0}
                        max={Math.max(0, Math.floor(effectiveDuration - 2))}
                        step={0.1}
                        disabled={!activeMark.enableOutro}
                        value={activeMark.outroCutSec}
                        onChange={(e) => updateActiveMark((p) => ({
                          ...p,
                          outroCutSec: clampCutSec(Number(e.target.value), Math.max(0, effectiveDuration - 2)),
                        }))}
                      />
                      <span className="trim-cut-unit">秒</span>
                      <button
                        type="button"
                        className="trim-mark-btn"
                        onClick={() => updateActiveMark((p) => ({
                          ...p,
                          enableOutro: true,
                          outroCutSec: clampCutSec(effectiveDuration - currentTime, Math.max(0, effectiveDuration - 2)),
                        }))}
                      >
                        从当前画面裁到结尾 (剩 {Math.max(0, effectiveDuration - currentTime).toFixed(1)}s)
                      </button>
                      <button
                        type="button"
                        className="trim-ghost-btn"
                        disabled={!activeMark.enableOutro}
                        onClick={() => seekTo(Math.max(0, effectiveDuration - activeMark.outroCutSec))}
                      >
                        跳到切点
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="trim-batch-bar">
                <div className="trim-batch-options">
                  <div className="trim-seg" role="group" aria-label="裁剪模式">
                    <button
                      type="button"
                      className={cutMode === 'copy' ? 'is-active' : undefined}
                      disabled={trimming}
                      onClick={() => setCutMode('copy')}
                      title="纯流拷贝 -c copy，1～3 秒完成，100% 原画质零损"
                    >
                      极速纯无损 (-c copy)
                    </button>
                    <button
                      type="button"
                      className={cutMode === 'smart' ? 'is-active' : undefined}
                      disabled={trimming}
                      onClick={() => setCutMode('smart')}
                      title="仅切点附近 1～3 秒局部重编码，其余整段正片无损拼接，帧级精准"
                    >
                      精准无损 (Smart Cut)
                    </button>
                  </div>

                  <label className="trim-check-opt" title="若同组个别视频片头/片尾存在 1～2 秒偏移，自动微调其切点">
                    <input
                      type="checkbox"
                      checked={applyOffsets}
                      disabled={trimming}
                      onChange={(e) => setApplyOffsets(e.target.checked)}
                    />
                    <span>自动偏移微调</span>
                  </label>

                  <label className="trim-check-opt" title="裁剪校验通过后，将原文件移入系统回收站并用成品原地替换">
                    <input
                      type="checkbox"
                      checked={trashOriginal}
                      disabled={trimming}
                      onChange={(e) => setTrashOriginal(e.target.checked)}
                    />
                    <span><Trash2 size={12} />原片移入回收站并原地替换</span>
                  </label>
                </div>

                <div className="trim-batch-actions">
                  {trimming ? (
                    <button
                      type="button"
                      className="trim-btn is-danger"
                      onClick={() => void api.cancelIntroOutroTrimBatch()}
                    >
                      <X size={15} />
                      <span>停止裁剪</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="trim-btn is-primary"
                      disabled={!canTrimActiveGroup}
                      onClick={() => void handleExecuteGroupTrim()}
                    >
                      <Scissors size={15} />
                      <span>批量裁剪已选 ({selectedSet.size} 个)</span>
                    </button>
                  )}
                </div>
              </div>

              {trimming && trimProgress && (
                <div className="trim-progress-banner is-trimming">
                  <Loader2 size={15} className="spin" />
                  <span className="trim-progress-text">
                    正在裁剪 ({trimProgress.current}/{trimProgress.total})：{trimProgress.name}
                    {trimProgress.phase === 'verifying' ? ' · 校验产物…' : trimProgress.phase === 'replacing' ? ' · 替换原文件…' : ''}
                  </span>
                  <div className="trim-progress-bar">
                    <div
                      className="trim-progress-fill"
                      style={{ width: `${trimProgress.total > 0 ? Math.round((trimProgress.current / trimProgress.total) * 100) : 0}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="trim-members-card">
                <div className="trim-members-head">
                  <strong>组内视频清单（{activeGroup.items.length} 个 · 已选 {selectedSet.size} 个）</strong>
                  <div className="trim-members-head-actions">
                    <button type="button" className="trim-ghost-btn" onClick={() => handleSelectAllInGroup(true)}>全选</button>
                    <button type="button" className="trim-ghost-btn" onClick={() => handleSelectAllInGroup(false)}>全不选</button>
                  </div>
                </div>

                <div className="trim-members-list">
                  {activeGroup.items.map((item) => {
                    const isChecked = selectedSet.has(item.id);
                    const isRep = item.id === repVideo.id;
                    const { introCut, outroCut } = computeItemCuts(item, activeMark, repVideo);
                    const res = itemResults[item.id];
                    const relIntro = item.introOffsetSec - repVideo.introOffsetSec;
                    const relOutro = item.outroOffsetSec - repVideo.outroOffsetSec;

                    return (
                      <div key={item.id} className={`trim-member-row${isRep ? ' is-rep' : ''}${res?.success ? ' is-done' : ''}`}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={trimming}
                          onChange={() => handleToggleItemSelect(item.id)}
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
                            <strong title={item.path}>{item.name}</strong>
                            {isRep && <span className="trim-mini-tag is-rep">当前标点</span>}
                            {relIntro !== 0 && applyOffsets && activeMark.enableIntro && (
                              <span className="trim-mini-tag">片头偏移 {relIntro > 0 ? `+${relIntro}` : relIntro}s</span>
                            )}
                            {relOutro !== 0 && applyOffsets && activeMark.enableOutro && (
                              <span className="trim-mini-tag">片尾偏移 {relOutro > 0 ? `+${relOutro}` : relOutro}s</span>
                            )}
                          </div>
                          <div className="trim-member-sub">
                            <span title={item.path}>{parentFolderLabel(item.path)}</span>
                            <span>{formatClockShort(item.duration)}</span>
                            <span>{formatBytes(item.size)}</span>
                            <span className="trim-member-plan">
                              {introCut > 0 ? `裁前 ${introCut.toFixed(1)}s` : ''}
                              {introCut > 0 && outroCut > 0 ? ' · ' : ''}
                              {outroCut > 0 ? `裁后 ${outroCut.toFixed(1)}s` : ''}
                              {introCut <= 0 && outroCut <= 0 ? '未设置裁剪' : ''}
                            </span>
                          </div>
                        </div>

                        <div className="trim-member-status">
                          {res ? (
                            res.success && !res.skipped ? (
                              <span className="trim-status-pill is-ok" title={`耗时 ${(res.elapsedMs / 1000).toFixed(1)}s`}>
                                <Check size={12} />
                                {res.modeUsed === 'smart' ? '精准裁剪' : '无损完成'} {(res.elapsedMs / 1000).toFixed(1)}s
                              </span>
                            ) : res.skipped ? (
                              <span className="trim-status-pill">已跳过</span>
                            ) : (
                              <span className="trim-status-pill is-err" title={res.error}>失败：{res.error?.slice(0, 24)}</span>
                            )
                          ) : !isRep ? (
                            <button
                              type="button"
                              className="trim-ghost-btn"
                              onClick={() => updateActiveMark((p) => ({ ...p, repVideoId: item.id }))}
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
            </section>
          )}
        </div>
      )}
    </div>
  );
}
