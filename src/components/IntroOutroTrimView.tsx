import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  ExternalLink,
  Film,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  SkipForward,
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
  VideoSkipMarker,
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

interface QueuedTrimGroupTask {
  groupId: string;
  groupLabel: string;
  jobs: TrimBatchJobItem[];
  cutMode: TrimCutMode;
  trashOriginal: boolean;
  firstItemName: string;
}

function fileNameFromPath(filePath: string): string {
  const normalized = filePath.replace(/\//g, '\\');
  const idx = normalized.lastIndexOf('\\');
  return idx >= 0 ? normalized.slice(idx + 1) : filePath;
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
  const [previewVersion, setPreviewVersion] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);

  // Skip markers & playback auto-skip preferences (non-destructive, preserves original file hash)
  const [autoSkipIntro, setAutoSkipIntro] = useState(true);
  const [autoSkipOutro, setAutoSkipOutro] = useState(true);
  const [savedSkipMarkers, setSavedSkipMarkers] = useState<Record<string, VideoSkipMarker>>({});
  const [savingSkipMarkers, setSavingSkipMarkers] = useState(false);
  // 物理裁剪作为可选高级功能默认收纳折叠，不占主界面空间
  const [trimDrawerOpen, setTrimDrawerOpen] = useState(false);

  // Batch trim options & multi-group queue state
  const [cutMode, setCutMode] = useState<TrimCutMode>('copy');
  const [applyOffsets, setApplyOffsets] = useState(true);
  const [trashOriginal, setTrashOriginal] = useState(true);
  const [trimQueue, setTrimQueue] = useState<QueuedTrimGroupTask[]>([]);
  const trimQueueRef = useRef<QueuedTrimGroupTask[]>([]);
  const [runningTrimTask, setRunningTrimTask] = useState<QueuedTrimGroupTask | null>(null);
  const queueWorkerActiveRef = useRef(false);
  const [trimProgress, setTrimProgress] = useState<TrimBatchProgress | null>(null);
  const [itemResults, setItemResults] = useState<Record<number, TrimBatchItemResult>>({});
  const trimming = runningTrimTask !== null;
  const anyTrimBusy = trimming || trimQueue.length > 0;

  useEffect(() => {
    if (hidden) return;
    void Promise.all([
      api.getSetting('autoSkipIntro'),
      api.getSetting('autoSkipOutro'),
    ]).then(([introVal, outroVal]) => {
      setAutoSkipIntro(introVal !== '0');
      setAutoSkipOutro(outroVal !== '0');
    }).catch(() => {});
  }, [hidden]);

  const toggleAutoSkipIntro = useCallback((checked: boolean) => {
    setAutoSkipIntro(checked);
    void api.setSetting('autoSkipIntro', checked ? '1' : '0');
  }, []);

  const toggleAutoSkipOutro = useCallback((checked: boolean) => {
    setAutoSkipOutro(checked);
    void api.setSetting('autoSkipOutro', checked ? '1' : '0');
  }, []);

  const refreshSavedSkipMarkers = useCallback(async (paths: string[]) => {
    if (paths.length === 0) {
      setSavedSkipMarkers({});
      return;
    }
    try {
      const raw = await api.getVideoSkipMarkers(paths);
      const keyed: Record<string, VideoSkipMarker> = {};
      for (const [p, marker] of Object.entries(raw)) {
        keyed[p.toLowerCase()] = marker;
      }
      setSavedSkipMarkers(keyed);
    } catch { /* ignore */ }
  }, []);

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
  }, [repVideo?.path, repVideo?.duration, previewVersion]);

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
    if (runningTrimTask) {
      const queuedSuffix = trimQueue.length > 0 ? `（另有 ${trimQueue.length} 组排队中）` : '';
      onBackgroundStatusChange({
        kind: 'trimming',
        current: trimProgress?.current ?? 0,
        total: trimProgress?.total ?? runningTrimTask.jobs.length,
        message: trimProgress
          ? `正在裁剪「${runningTrimTask.groupLabel}」(${trimProgress.current}/${trimProgress.total})${queuedSuffix}`
          : `正在准备裁剪「${runningTrimTask.groupLabel}」${queuedSuffix}`,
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
  }, [scanning, scanProgress, runningTrimTask, trimQueue.length, trimProgress, onBackgroundStatusChange]);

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
    if (scanning || anyTrimBusy) return;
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
      const allPaths = result.groups.flatMap((g) => g.items.map((item) => item.path));
      void refreshSavedSkipMarkers(allPaths);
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
  }, [scanning, anyTrimBusy, rootFolderPath, scanSide, windowSec, notify, refreshSavedSkipMarkers]);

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

  const groupSpaceStats = useMemo(() => {
    const map: Record<string, {
      estimatedSavedBytes: number;
      estimatedOriginalBytes: number;
      estimatedSelectedCount: number;
      doneCount: number;
      trashedCount: number;
      keptCount: number;
      actualSavedBytes: number;
      actualOriginalBytes: number;
      actualOutputBytes: number;
    }> = {};
    for (const group of groups) {
      let estimatedSavedBytes = 0;
      let estimatedOriginalBytes = 0;
      let estimatedSelectedCount = 0;
      let doneCount = 0;
      let trashedCount = 0;
      let keptCount = 0;
      let actualSavedBytes = 0;
      let actualOriginalBytes = 0;
      let actualOutputBytes = 0;

      const mark = groupMarks[group.id];
      const rep = (mark && group.items.find((i) => i.id === mark.repVideoId)) || group.items[0];
      const selSet = new Set(mark?.selectedIds ?? []);

      for (const item of group.items) {
        const res = itemResults[item.id];
        if (res?.success && !res.skipped) {
          doneCount += 1;
          if (res.originalTrashed) trashedCount += 1;
          else keptCount += 1;
          if (typeof res.outputSize === 'number') {
            actualOriginalBytes += res.originalSize;
            actualOutputBytes += res.outputSize;
          }
        }
        if (mark && rep && selSet.has(item.id)) {
          const { introCut, outroCut } = computeItemCuts(item, mark, rep);
          const cutSec = introCut + outroCut;
          if (cutSec > 0.05 && item.duration > 0 && item.size > 0) {
            const ratio = Math.min(0.98, cutSec / item.duration);
            estimatedSavedBytes += Math.round(item.size * ratio);
            estimatedOriginalBytes += item.size;
            estimatedSelectedCount += 1;
          }
        }
      }

      actualSavedBytes = Math.max(0, actualOriginalBytes - actualOutputBytes);

      map[group.id] = {
        estimatedSavedBytes,
        estimatedOriginalBytes,
        estimatedSelectedCount,
        doneCount,
        trashedCount,
        keptCount,
        actualSavedBytes,
        actualOriginalBytes,
        actualOutputBytes,
      };
    }
    return map;
  }, [groups, groupMarks, itemResults, computeItemCuts]);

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

  const drainTrimQueue = useCallback(async () => {
    if (queueWorkerActiveRef.current) return;
    queueWorkerActiveRef.current = true;
    try {
      while (trimQueueRef.current.length > 0) {
        const nextTask = trimQueueRef.current[0];
        trimQueueRef.current = trimQueueRef.current.slice(1);
        setTrimQueue([...trimQueueRef.current]);
        setRunningTrimTask(nextTask);
        setTrimProgress({
          current: 0,
          total: nextTask.jobs.length,
          videoId: nextTask.jobs[0].videoId,
          name: nextTask.firstItemName,
          phase: 'probing',
        });

        try {
          const result = await api.executeIntroOutroTrimBatch({
            items: nextTask.jobs,
            cutMode: nextTask.cutMode,
            trashOriginal: nextTask.trashOriginal,
          });

          const nextMap: Record<number, TrimBatchItemResult> = {};
          const succeededById = new Map<number, TrimBatchItemResult>();
          for (const r of result.results) {
            nextMap[r.videoId] = r;
            if (r.success && !r.skipped) {
              succeededById.set(r.videoId, r);
            }
          }
          setItemResults((prev) => ({ ...prev, ...nextMap }));

          if (succeededById.size > 0) {
            // 将清单里已裁剪成功的视频路径/时长/体积更新为处理后的成品，方便直接试播验收（绝不自动切换分组）
            setScanResult((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                groups: prev.groups.map((group) => ({
                  ...group,
                  items: group.items.map((item) => {
                    const done = succeededById.get(item.id);
                    if (!done) return item;
                    const nextPath = done.outputPath ?? item.path;
                    return {
                      ...item,
                      path: nextPath,
                      name: fileNameFromPath(nextPath) || item.name,
                      duration: done.outputDuration ?? item.duration,
                      size: done.outputSize ?? item.size,
                    };
                  }),
                })),
              };
            });
            // 自动取消已成功视频的勾选，防止误重复裁剪
            setGroupMarks((prev) => {
              const target = prev[nextTask.groupId];
              if (!target) return prev;
              return {
                ...prev,
                [nextTask.groupId]: {
                  ...target,
                  selectedIds: target.selectedIds.filter((id) => !succeededById.has(id)),
                },
              };
            });
            // 强制刷新上方预览播放器缓存（原地替换时路径不变但文件内容已更新）
            setPreviewVersion((v) => v + 1);
            onRefreshWorkspace();
          }

          let batchOriginalBytes = 0;
          let batchOutputBytes = 0;
          let batchTrashedCount = 0;
          let batchKeptCount = 0;
          for (const r of result.results) {
            if (r.success && !r.skipped && typeof r.outputSize === 'number') {
              batchOriginalBytes += r.originalSize;
              batchOutputBytes += r.outputSize;
              if (r.originalTrashed) batchTrashedCount += 1;
              else batchKeptCount += 1;
            }
          }
          const batchSavedBytes = Math.max(0, batchOriginalBytes - batchOutputBytes);
          const savedNotice = batchSavedBytes > 0
            ? (batchKeptCount === 0
              ? `，已节省空间 ${formatBytes(batchSavedBytes)}`
              : batchTrashedCount === 0
                ? `，成品缩减 ${formatBytes(batchSavedBytes)}（保留原片，清理原片后可释放）`
                : `，成品缩减 ${formatBytes(batchSavedBytes)}（部分原片已保留）`)
            : '';

          if (result.canceled) {
            notify(`「${nextTask.groupLabel}」裁剪已停止：已完成 ${result.succeeded} 个，失败 ${result.failed} 个${savedNotice}。`, 'info');
          } else if (result.failed > 0) {
            notify(`「${nextTask.groupLabel}」裁剪结束：成功 ${result.succeeded} 个，失败 ${result.failed} 个，跳过 ${result.skipped} 个${savedNotice}。`, 'warning');
          } else {
            notify(
              `「${nextTask.groupLabel}」裁剪完成：成功 ${result.succeeded} 个${savedNotice}${nextTask.trashOriginal ? '，原片已移入回收站，清单已切换为成品路径可直接试播' : '，清单已切换为成品路径可直接试播'}。`,
              'success',
            );
          }
        } catch (error) {
          notify(`「${nextTask.groupLabel}」批量裁剪异常：${error instanceof Error ? error.message : String(error)}`, 'danger');
        }
      }
    } finally {
      setRunningTrimTask(null);
      setTrimProgress(null);
      queueWorkerActiveRef.current = false;
    }
  }, [notify, onRefreshWorkspace]);

  const handleRemoveQueuedGroup = useCallback((groupId: string) => {
    trimQueueRef.current = trimQueueRef.current.filter((task) => task.groupId !== groupId);
    setTrimQueue([...trimQueueRef.current]);
    notify('已将该分组移出裁剪队列。', 'info');
  }, [notify]);

  const handleSaveGroupSkipMarkers = useCallback(async () => {
    if (!activeGroup || !activeMark || !repVideo || savingSkipMarkers) return;
    const targets = activeGroup.items.filter((item) => selectedSet.has(item.id));
    if (targets.length === 0) {
      notify('请先勾选至少 1 个需要设置跳过的视频。', 'warning');
      return;
    }
    if ((!activeMark.enableIntro || activeMark.introCutSec <= 0.05) && (!activeMark.enableOutro || activeMark.outroCutSec <= 0.05)) {
      notify('请至少启用并设置片头或片尾的跳过时长。', 'warning');
      return;
    }
    setSavingSkipMarkers(true);
    try {
      const entries = targets.map((item) => {
        const { introCut, outroCut } = computeItemCuts(item, activeMark, repVideo);
        return { path: item.path, introSec: introCut, outroSec: outroCut };
      });
      const res = await api.saveVideoSkipMarkers(entries);
      if (!res.success) {
        notify(`保存跳过标记失败：${res.error ?? '未知错误'}`, 'danger');
        return;
      }
      const now = Date.now();
      setSavedSkipMarkers((prev) => {
        const next = { ...prev };
        for (const entry of entries) {
          const key = entry.path.toLowerCase();
          if (entry.introSec <= 0.05 && entry.outroSec <= 0.05) {
            delete next[key];
          } else {
            next[key] = {
              path: entry.path,
              intro_sec: entry.introSec,
              outro_sec: entry.outroSec,
              updated_at: now,
            };
          }
        }
        return next;
      });
      notify(`已为 ${res.savedCount} 个视频保存片头/片尾跳过标记（未修改原视频文件，播放时自动生效）。`, 'success');
    } finally {
      setSavingSkipMarkers(false);
    }
  }, [activeGroup, activeMark, repVideo, savingSkipMarkers, selectedSet, computeItemCuts, notify]);

  const handleClearGroupSkipMarkers = useCallback(async () => {
    if (!activeGroup || savingSkipMarkers) return;
    const targets = activeGroup.items.filter((item) => selectedSet.has(item.id));
    if (targets.length === 0) return;
    setSavingSkipMarkers(true);
    try {
      const paths = targets.map((item) => item.path);
      const res = await api.clearVideoSkipMarkers(paths);
      if (!res.success) {
        notify(`清除跳过标记失败：${res.error ?? '未知错误'}`, 'danger');
        return;
      }
      setSavedSkipMarkers((prev) => {
        const next = { ...prev };
        for (const p of paths) delete next[p.toLowerCase()];
        return next;
      });
      notify(`已清除 ${res.deletedCount} 个视频的片头/片尾跳过标记。`, 'info');
    } finally {
      setSavingSkipMarkers(false);
    }
  }, [activeGroup, savingSkipMarkers, selectedSet, notify]);

  const handleExecuteGroupTrim = useCallback(async () => {
    if (!activeGroup || !activeMark || !repVideo || scanning) return;
    if (runningTrimTask?.groupId === activeGroup.id || trimQueueRef.current.some((t) => t.groupId === activeGroup.id)) {
      return;
    }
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

    const estimatedSavedBytes = groupSpaceStats[activeGroup.id]?.estimatedSavedBytes ?? 0;
    const savingsLine = estimatedSavedBytes > 0
      ? `\n预估节省空间：约 ${formatBytes(estimatedSavedBytes)}${trashOriginal ? '' : '（保留原片模式下，清理原片后可释放）'}`
      : '';

    const isQueuedBehind = queueWorkerActiveRef.current || trimQueueRef.current.length > 0;
    const confirmed = await confirmDialog({
      title: isQueuedBehind
        ? `将「${activeGroup.label}」(${targets.length} 个视频) 加入裁剪队列？`
        : `批量裁剪「${activeGroup.label}」的 ${targets.length} 个视频？`,
      message: `${sideSummary}${savingsLine}\n裁剪方式：${modeDesc}\n文件处理：${trashDesc}`,
      tone: trashOriginal ? 'warning' : 'info',
      confirmLabel: isQueuedBehind ? `加入队列 (${targets.length} 个)` : `开始裁剪 (${targets.length} 个)`,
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

    const newTask: QueuedTrimGroupTask = {
      groupId: activeGroup.id,
      groupLabel: activeGroup.label,
      jobs,
      cutMode,
      trashOriginal,
      firstItemName: targets[0].name,
    };
    trimQueueRef.current = [...trimQueueRef.current, newTask];
    setTrimQueue([...trimQueueRef.current]);
    if (queueWorkerActiveRef.current) {
      notify(`「${activeGroup.label}」已加入裁剪队列（排队第 ${trimQueueRef.current.length} 顺位），可继续标点其他分组。`, 'info');
    } else {
      void drainTrimQueue();
    }
  }, [
    activeGroup,
    activeMark,
    repVideo,
    runningTrimTask,
    scanning,
    selectedSet,
    cutMode,
    trashOriginal,
    confirmDialog,
    computeItemCuts,
    groupSpaceStats,
    notify,
    drainTrimQueue,
  ]);

  const activeGroupRunning = Boolean(activeGroup && runningTrimTask?.groupId === activeGroup.id);
  const activeGroupQueueIndex = activeGroup ? trimQueue.findIndex((t) => t.groupId === activeGroup.id) : -1;
  const activeGroupLocked = activeGroupRunning || activeGroupQueueIndex >= 0;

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

  const selectedHasSkipMarker = useMemo(() => {
    if (!activeGroup) return false;
    return activeGroup.items.some((item) => selectedSet.has(item.id) && Boolean(savedSkipMarkers[item.path.toLowerCase()]));
  }, [activeGroup, selectedSet, savedSkipMarkers]);

  return (
    <div className="trim-view" hidden={hidden}>
      <header className="trim-header">
        <div className="trim-header-title">
          <div className="trim-eyebrow">
            <SkipForward size={14} />
            <span>SMART INTRO / OUTRO SKIP</span>
          </div>
          <h1>片头片尾智能跳过</h1>
          <p>自动识别相同片头与片尾并保存跳过标记，播放时自动跳过——不修改原视频文件，完整保留云盘秒传哈希。</p>
          <div className="trim-autoskip-bar">
            <label className="trim-check-opt">
              <input
                type="checkbox"
                checked={autoSkipIntro}
                onChange={(e) => toggleAutoSkipIntro(e.target.checked)}
              />
              <span>播放时自动跳过片头</span>
            </label>
            <label className="trim-check-opt">
              <input
                type="checkbox"
                checked={autoSkipOutro}
                onChange={(e) => toggleAutoSkipOutro(e.target.checked)}
              />
              <span>播放时自动跳过片尾（多集自动连播下一集）</span>
            </label>
          </div>
        </div>

        <div className="trim-scan-controls">
          <label className="trim-field">
            <span><FolderOpen size={13} />扫描范围（含全部子目录）</span>
            <select
              value={rootFolderPath}
              disabled={scanning || anyTrimBusy}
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
                  disabled={scanning || anyTrimBusy}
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
                  disabled={scanning || anyTrimBusy}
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
                disabled={anyTrimBusy}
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
                const isRunningGroup = runningTrimTask?.groupId === group.id;
                const queuePos = trimQueue.findIndex((t) => t.groupId === group.id);
                const stats = groupSpaceStats[group.id];
                const doneCount = stats?.doneCount ?? 0;
                const actualSavedBytes = stats?.actualSavedBytes ?? 0;
                const skipMarkedCount = group.items.filter((item) => Boolean(savedSkipMarkers[item.path.toLowerCase()])).length;
                return (
                  <button
                    key={group.id}
                    type="button"
                    className={`trim-group-card${isActive ? ' is-active' : ''}${isRunningGroup ? ' is-running' : ''}`}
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
                      {isRunningGroup && (
                        <span className="is-running">
                          <Loader2 size={11} className="spin" />
                          裁剪中 {trimProgress ? `${trimProgress.current}/${trimProgress.total}` : '…'}
                        </span>
                      )}
                      {!isRunningGroup && queuePos >= 0 && (
                        <span className="is-queued">排队 #{queuePos + 1}</span>
                      )}
                      {group.suggestedIntroSec > 0 && <span>预估片头 ~{group.suggestedIntroSec}s</span>}
                      {group.suggestedOutroSec > 0 && <span>预估片尾 ~{group.suggestedOutroSec}s</span>}
                      {skipMarkedCount > 0 && (
                        <span className="is-estimate" title="已保存播放跳过标记（不修改原视频文件）">
                          已设跳过 {skipMarkedCount}/{group.items.length}
                        </span>
                      )}
                      {doneCount > 0 && (
                        <span
                          className="is-done"
                          title={stats && stats.actualOriginalBytes > 0
                            ? `原体积 ${formatBytes(stats.actualOriginalBytes)} → 裁后 ${formatBytes(stats.actualOutputBytes)}`
                            : undefined}
                        >
                          已裁 {doneCount}{actualSavedBytes > 0 ? ` · 已省 ${formatBytes(actualSavedBytes)}` : ''}
                        </span>
                      )}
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
                  {previewReadyPath === repVideo.path && !previewError ? (() => {
                    const baseCompareUrl = api.mediaCompareUrl(repVideo.path);
                    const previewSrc = `${baseCompareUrl}${baseCompareUrl.includes('?') ? '&' : '?'}v=${previewVersion}`;
                    return (
                    <video
                      key={`${repVideo.path}::${previewVersion}`}
                      ref={videoRef}
                      src={previewSrc}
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
                    );
                  })() : previewError ? (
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
                      <strong>跳过片头（播放时自动跳过开头）</strong>
                    </label>
                    <div className="trim-cut-controls">
                      <span className="trim-cut-label">跳过前</span>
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
                        跳到此处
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
                      <strong>跳过片尾（到达片尾自动切下一集）</strong>
                    </label>
                    <div className="trim-cut-controls">
                      <span className="trim-cut-label">跳过最后</span>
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
                        从当前画面跳到结尾 (剩 {Math.max(0, effectiveDuration - currentTime).toFixed(1)}s)
                      </button>
                      <button
                        type="button"
                        className="trim-ghost-btn"
                        disabled={!activeMark.enableOutro}
                        onClick={() => seekTo(Math.max(0, effectiveDuration - activeMark.outroCutSec))}
                      >
                        跳到此处
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 主操作栏：默认无损保存跳过标记（不改原文件） */}
              <div className="trim-batch-bar">
                <div className="trim-batch-options">
                  <label className="trim-check-opt" title="若同组个别视频片头/片尾存在 1～2 秒偏移，自动微调其跳过时间点">
                    <input
                      type="checkbox"
                      checked={applyOffsets}
                      disabled={activeGroupLocked}
                      onChange={(e) => setApplyOffsets(e.target.checked)}
                    />
                    <span>自动偏移微调</span>
                  </label>
                  <span className="trim-safe-hint">仅写入播放跳过规则，原文件字节与哈希 100% 不变</span>
                </div>

                <div className="trim-batch-actions">
                  {selectedHasSkipMarker && (
                    <button
                      type="button"
                      className="trim-ghost-btn"
                      disabled={savingSkipMarkers}
                      onClick={() => void handleClearGroupSkipMarkers()}
                    >
                      清除已选标记
                    </button>
                  )}
                  <button
                    type="button"
                    className="trim-btn is-primary"
                    disabled={!canTrimActiveGroup || savingSkipMarkers}
                    onClick={() => void handleSaveGroupSkipMarkers()}
                  >
                    <BookmarkCheck size={15} />
                    <span>{savingSkipMarkers ? '保存中…' : `保存跳过标记 (${selectedSet.size} 个)`}</span>
                  </button>
                </div>
              </div>

              {/* 高级工具折叠收纳区：保留物理裁剪能力，默认折叠不占主界面 */}
              <div className={`trim-advanced-drawer${trimDrawerOpen || anyTrimBusy ? ' is-open' : ''}`}>
                <button
                  type="button"
                  className="trim-advanced-toggle"
                  aria-expanded={trimDrawerOpen || anyTrimBusy}
                  onClick={() => setTrimDrawerOpen((open) => !open)}
                >
                  <Scissors size={13} />
                  <span>物理裁剪视频（高级 · 会生成新文件，不再匹配原云盘秒传）</span>
                  {anyTrimBusy && <span className="trim-advanced-busy-dot">进行中</span>}
                  <ChevronDown size={14} className={`trim-advanced-chevron${trimDrawerOpen || anyTrimBusy ? ' is-open' : ''}`} />
                </button>

                {(trimDrawerOpen || anyTrimBusy) && (
                  <div className="trim-advanced-body">
                    <div className="trim-batch-options">
                      <div className="trim-seg" role="group" aria-label="裁剪模式">
                        <button
                          type="button"
                          className={cutMode === 'copy' ? 'is-active' : undefined}
                          disabled={activeGroupLocked}
                          onClick={() => setCutMode('copy')}
                          title="纯流拷贝 -c copy，1～3 秒完成，100% 原画质零损"
                        >
                          极速纯无损 (-c copy)
                        </button>
                        <button
                          type="button"
                          className={cutMode === 'smart' ? 'is-active' : undefined}
                          disabled={activeGroupLocked}
                          onClick={() => setCutMode('smart')}
                          title="仅切点附近 1～3 秒局部重编码，其余整段正片无损拼接，帧级精准"
                        >
                          精准无损 (Smart Cut)
                        </button>
                      </div>

                      <label className="trim-check-opt" title="裁剪校验通过后，将原文件移入系统回收站并用成品原地替换">
                        <input
                          type="checkbox"
                          checked={trashOriginal}
                          disabled={activeGroupLocked}
                          onChange={(e) => setTrashOriginal(e.target.checked)}
                        />
                        <span><Trash2 size={12} />原片移入回收站并原地替换</span>
                      </label>
                    </div>

                    <div className="trim-batch-actions">
                      {(() => {
                        const activeStats = groupSpaceStats[activeGroup.id];
                        if (!activeStats) return null;
                        return (
                          <>
                            {activeStats.estimatedSavedBytes > 0 && (
                              <span
                                className="trim-savings-pill is-estimate"
                                title={`按 ${activeStats.estimatedSelectedCount} 个已选视频的裁剪时长比例估算（原总计 ${formatBytes(activeStats.estimatedOriginalBytes)}）${trashOriginal ? '' : '；当前保留原片，清理原片后可释放'}`}
                              >
                                预计节省 ~{formatBytes(activeStats.estimatedSavedBytes)}
                              </span>
                            )}
                            {activeStats.doneCount > 0 && activeStats.actualSavedBytes > 0 && (
                              <span
                                className="trim-savings-pill is-saved"
                                title={activeStats.actualOriginalBytes > 0
                                  ? `本组已裁 ${activeStats.doneCount} 个视频：${formatBytes(activeStats.actualOriginalBytes)} → ${formatBytes(activeStats.actualOutputBytes)}${activeStats.keptCount === 0 ? '' : activeStats.trashedCount === 0 ? '（保留原片，清理原片后可释放）' : '（部分原片已保留，清理后可释放）'}`
                                  : `本组已裁 ${activeStats.doneCount} 个视频`}
                              >
                                {activeStats.keptCount === 0
                                  ? `已节省 ${formatBytes(activeStats.actualSavedBytes)}`
                                  : activeStats.trashedCount === 0
                                    ? `裁后缩减 ${formatBytes(activeStats.actualSavedBytes)}（保留原片）`
                                    : `裁后缩减 ${formatBytes(activeStats.actualSavedBytes)}（部分保留原片）`}
                              </span>
                            )}
                          </>
                        );
                      })()}
                      {activeGroupRunning ? (
                        <button
                          type="button"
                          className="trim-btn is-danger"
                          onClick={() => void api.cancelIntroOutroTrimBatch()}
                        >
                          <X size={15} />
                          <span>停止当前组</span>
                        </button>
                      ) : activeGroupQueueIndex >= 0 ? (
                        <button
                          type="button"
                          className="trim-btn is-danger"
                          onClick={() => handleRemoveQueuedGroup(activeGroup.id)}
                        >
                          <X size={15} />
                          <span>取消排队 (#{activeGroupQueueIndex + 1})</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="trim-btn"
                          disabled={!canTrimActiveGroup}
                          onClick={() => void handleExecuteGroupTrim()}
                        >
                          <Scissors size={15} />
                          <span>{anyTrimBusy ? `加入裁剪队列 (${selectedSet.size} 个)` : `物理裁剪已选 (${selectedSet.size} 个)`}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {runningTrimTask && trimProgress && (
                <div className="trim-progress-banner is-trimming">
                  <Loader2 size={15} className="spin" />
                  <span className="trim-progress-text">
                    正在裁剪「{runningTrimTask.groupLabel}」({trimProgress.current}/{trimProgress.total})：{trimProgress.name}
                    {trimProgress.phase === 'verifying' ? ' · 校验产物…' : trimProgress.phase === 'replacing' ? ' · 替换原文件…' : ''}
                    {trimQueue.length > 0 ? ` · 另有 ${trimQueue.length} 组排队中` : ''}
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
                    <button type="button" className="trim-ghost-btn" disabled={activeGroupLocked} onClick={() => handleSelectAllInGroup(true)}>全选</button>
                    <button type="button" className="trim-ghost-btn" disabled={activeGroupLocked} onClick={() => handleSelectAllInGroup(false)}>全不选</button>
                  </div>
                </div>

                <div className="trim-members-list">
                  {activeGroup.items.map((item) => {
                    const isChecked = selectedSet.has(item.id);
                    const isRep = item.id === repVideo.id;
                    const { introCut, outroCut } = computeItemCuts(item, activeMark, repVideo);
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
