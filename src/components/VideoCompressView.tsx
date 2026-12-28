import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, CheckCircle2, Columns2, Film, FolderOpen, Loader2, Minimize2, Play, RotateCcw,
  SkipForward, Square, Trash2, XCircle,
} from 'lucide-react';
import type {
  CompressAudioMode,
  CompressEncoderPreference,
  CompressMaxResolution,
  CompressPreset,
  CompressProgressInfo,
  CompressSettings,
  Video,
} from '../types';
import { api } from '../api';
import { evaluateCompressibility, formatBitrateMbps, formatCodecDisplay } from '../compressAdvice';
import { VideoCompareModal, type CompareItem } from './VideoCompareModal';
import './VideoCompressView.css';

export interface CompressBackgroundStatus {
  running: boolean;
  current: number;
  total: number;
  percent: number;
  activeName?: string;
}

export interface VideoCompressViewProps {
  /** 候选视频列表（来自当前目录或用户手动传入的单个/多个视频） */
  videos: Video[];
  /** 初始勾选的视频 ID；不传时默认勾选全部传入视频 */
  initialSelectedIds?: number[];
  /** 切换到其他页面时仅隐藏不卸载，保留后台运行中的压缩进度与队列状态 */
  hidden?: boolean;
  onClose: () => void;
  onCompleted?: () => void;
  onBackgroundStatusChange?: (status: CompressBackgroundStatus | null) => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

type ItemStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error' | 'canceled';

interface QueueItemState {
  status: ItemStatus;
  progress: number;
  phase?: CompressProgressInfo['phase'];
  encoder?: string;
  decoder?: string;
  speed?: string;
  originalSize?: number;
  outputSize?: number;
  originalBitrateMbps?: number;
  outputBitrateMbps?: number;
  originalCodec?: string;
  originalWidth?: number;
  originalHeight?: number;
  outputWidth?: number;
  outputHeight?: number;
  outputPath?: string;
  advice?: string;
  note?: string;
  error?: string;
  originalRecycled?: boolean;
  reviewedKeep?: boolean;
}

const DEFAULT_SETTINGS: CompressSettings = {
  preset: 'balanced',
  encoder: 'auto',
  maxResolution: 'original',
  audioMode: 'copy',
  skipAlreadyCompressed: true,
  discardIfLarger: true,
  originalAction: 'keep',
  outputDirectory: '',
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${Math.round(bytes)} B`;
}

function phaseText(phase?: CompressProgressInfo['phase']): string {
  switch (phase) {
    case 'checking': return '读取规格…';
    case 'encoding': return '编码中';
    case 'verifying': return '校验成品…';
    case 'publishing': return '写入文件…';
    default: return '处理中…';
  }
}

export function VideoCompressView({
  videos,
  initialSelectedIds,
  hidden = false,
  onClose,
  onCompleted,
  onBackgroundStatusChange,
  onNotify,
}: VideoCompressViewProps) {
  const [queueVideos, setQueueVideos] = useState<Video[]>(videos);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => {
    if (initialSelectedIds && initialSelectedIds.length > 0) {
      return new Set(initialSelectedIds);
    }
    return new Set(videos.map((v) => v.id));
  });
  const [settings, setSettings] = useState<CompressSettings>(DEFAULT_SETTINGS);
  const [running, setRunning] = useState(false);
  const [activeVideoId, setActiveVideoId] = useState<number | null>(null);
  const [itemStates, setItemStates] = useState<Record<number, QueueItemState>>({});
  const [compareStartIndex, setCompareStartIndex] = useState<number | null>(null);
  const cancelRequestedRef = useRef(false);
  const activeVideoIdRef = useRef<number | null>(null);
  activeVideoIdRef.current = activeVideoId;

  // 当外部传入新的目标视频集合（例如右键另一个视频或重新从工具栏进入）时同步队列（非运行态）
  useEffect(() => {
    if (running) return;
    setQueueVideos(videos);
    setSelectedIds(
      initialSelectedIds && initialSelectedIds.length > 0
        ? new Set(initialSelectedIds)
        : new Set(videos.map((v) => v.id)),
    );
    setItemStates({});
    setCompareStartIndex(null);
  }, [videos, initialSelectedIds]);

  useEffect(() => {
    const off = api.onCompressProgress((ratio, info) => {
      const targetId = activeVideoIdRef.current;
      if (targetId == null) return;
      setItemStates((prev) => {
        const current = prev[targetId] ?? { status: 'running' as ItemStatus, progress: 0 };
        return {
          ...prev,
          [targetId]: {
            ...current,
            status: 'running',
            progress: Math.max(current.progress, ratio),
            phase: info?.phase ?? current.phase,
            encoder: info?.encoder ?? current.encoder,
            decoder: info?.decoder ?? current.decoder,
            speed: info?.speed ?? current.speed,
            originalSize: info?.originalSize ?? current.originalSize,
            outputSize: info?.outputSize ?? current.outputSize,
            outputPath: info?.outputPath ?? current.outputPath,
            advice: info?.advice ?? current.advice,
            note: info?.note ?? current.note,
          },
        };
      });
    });
    return () => { off?.(); };
  }, []);

  const selectedVideos = useMemo(
    () => queueVideos.filter((v) => selectedIds.has(v.id)),
    [queueVideos, selectedIds],
  );

  // 为队列中每个视频实时计算“能否压缩”的智能预评估
  const preAssessments = useMemo(() => {
    const map = new Map<number, ReturnType<typeof evaluateCompressibility>>();
    for (const v of queueVideos) {
      map.set(
        v.id,
        evaluateCompressibility(
          {
            codec: v.video_codec,
            width: v.width,
            height: v.height,
            sizeBytes: v.size,
            durationSec: v.duration,
          },
          settings,
        ),
      );
    }
    return map;
  }, [queueVideos, settings]);

  const preAssessmentSummary = useMemo(() => {
    let compressible = 0;
    let willSkip = 0;
    for (const v of selectedVideos) {
      const a = preAssessments.get(v.id);
      if (a && !a.shouldCompress) willSkip++;
      else compressible++;
    }
    return { compressible, willSkip };
  }, [selectedVideos, preAssessments]);

  const totalSelectedBytes = useMemo(
    () => selectedVideos.reduce((sum, v) => sum + (v.size || 0), 0),
    [selectedVideos],
  );

  const summary = useMemo(() => {
    let doneCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let savedBytes = 0;
    let originalCompletedBytes = 0;
    for (const video of queueVideos) {
      const state = itemStates[video.id];
      if (!state) continue;
      if (state.status === 'done') {
        doneCount++;
        const orig = state.originalSize ?? video.size ?? 0;
        const out = state.outputSize ?? orig;
        originalCompletedBytes += orig;
        if (orig > out) savedBytes += orig - out;
      } else if (state.status === 'skipped') {
        skippedCount++;
      } else if (state.status === 'error') {
        errorCount++;
      }
    }
    const savedPercent = originalCompletedBytes > 0 ? Math.round((savedBytes / originalCompletedBytes) * 100) : 0;
    return { doneCount, skippedCount, errorCount, savedBytes, savedPercent };
  }, [queueVideos, itemStates]);

  // 所有已完成且有成品路径的视频，按队列顺序组织为可双画面对比的验收列表
  const compareItems = useMemo<CompareItem[]>(() => {
    const list: CompareItem[] = [];
    for (const video of queueVideos) {
      const state = itemStates[video.id];
      if (!state || state.status !== 'done' || !state.outputPath) continue;
      list.push({
        videoId: video.id,
        name: video.name,
        originalPath: video.path,
        outputPath: state.outputPath,
        originalSize: state.originalSize ?? video.size,
        outputSize: state.outputSize ?? video.size,
        originalBitrateMbps: state.originalBitrateMbps,
        outputBitrateMbps: state.outputBitrateMbps,
        originalCodec: state.originalCodec ?? (video.video_codec ? formatCodecDisplay(video.video_codec) : undefined),
        originalWidth: state.originalWidth ?? video.width ?? undefined,
        originalHeight: state.originalHeight ?? video.height ?? undefined,
        outputWidth: state.outputWidth,
        outputHeight: state.outputHeight,
        encoder: state.encoder,
        originalRecycled: Boolean(state.originalRecycled),
        reviewedKeep: Boolean(state.reviewedKeep),
      });
    }
    return list;
  }, [queueVideos, itemStates]);

  const openCompareForVideo = useCallback((videoId?: number) => {
    if (compareItems.length === 0) return;
    if (videoId != null) {
      const idx = compareItems.findIndex((item) => item.videoId === videoId);
      setCompareStartIndex(idx >= 0 ? idx : 0);
      return;
    }
    // 批量入口默认定位到第一个尚未验收的视频
    const firstPending = compareItems.findIndex((item) => !item.originalRecycled && !item.reviewedKeep);
    setCompareStartIndex(firstPending >= 0 ? firstPending : 0);
  }, [compareItems]);

  const handleCompareMarkKeep = useCallback((videoId: number) => {
    setItemStates((prev) => {
      const current = prev[videoId];
      if (!current) return prev;
      return {
        ...prev,
        [videoId]: { ...current, reviewedKeep: true },
      };
    });
  }, []);

  const handleCompareMoveOriginalToTrash = useCallback(async (item: CompareItem): Promise<boolean> => {
    const res = await api.markMergedSourcesForDeletion(
      [{ id: item.videoId, path: item.originalPath }],
      item.outputPath,
    );
    if (!res.success) {
      onNotify?.(`原片移入回收站失败：${res.error ?? '未知错误'}`, 'danger');
      return false;
    }
    setItemStates((prev) => {
      const current = prev[item.videoId];
      if (!current) return prev;
      return {
        ...prev,
        [item.videoId]: { ...current, originalRecycled: true, reviewedKeep: false },
      };
    });
    onCompleted?.();
    onNotify?.(`已将「${item.name}」原片移入回收站`, 'success');
    return true;
  }, [onCompleted, onNotify]);

  const toggleSelect = useCallback((videoId: number) => {
    if (running) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  }, [running]);

  const removeFromQueue = useCallback((videoId: number) => {
    if (running) return;
    setQueueVideos((prev) => prev.filter((v) => v.id !== videoId));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(videoId);
      return next;
    });
  }, [running]);

  const sortBySizeDesc = useCallback(() => {
    if (running) return;
    setQueueVideos((prev) => [...prev].sort((a, b) => (b.size || 0) - (a.size || 0)));
  }, [running]);

  const chooseOutputDir = useCallback(async () => {
    if (running) return;
    const picked = await api.selectMergeOutputFolder(settings.outputDirectory || undefined);
    if (picked) {
      setSettings((prev) => ({ ...prev, outputDirectory: picked }));
    }
  }, [running, settings.outputDirectory]);

  const startBatchCompress = useCallback(async () => {
    if (running || selectedVideos.length === 0) return;
    cancelRequestedRef.current = false;
    setRunning(true);
    setCompareStartIndex(null);

    const initialStates: Record<number, QueueItemState> = {};
    for (const v of selectedVideos) {
      initialStates[v.id] = { status: 'pending', progress: 0, originalSize: v.size };
    }
    setItemStates(initialStates);

    let completed = 0;
    let skipped = 0;
    let failed = 0;
    let savedBytes = 0;

    for (const video of selectedVideos) {
      if (cancelRequestedRef.current) {
        setItemStates((prev) => ({
          ...prev,
          [video.id]: { ...(prev[video.id] ?? { progress: 0 }), status: 'canceled', note: '已取消' },
        }));
        continue;
      }

      setActiveVideoId(video.id);
      activeVideoIdRef.current = video.id;
      setItemStates((prev) => ({
        ...prev,
        [video.id]: { status: 'running', progress: 0.01, phase: 'checking', originalSize: video.size },
      }));

      const result = await api.compressVideo(video.id, video.path, settings);
      if (result.canceled || cancelRequestedRef.current) {
        setItemStates((prev) => ({
          ...prev,
          [video.id]: { ...(prev[video.id] ?? { progress: 0 }), status: 'canceled', note: '已取消，原视频已保留' },
        }));
        cancelRequestedRef.current = true;
        continue;
      }

      if (result.success && result.skipped) {
        skipped++;
        setItemStates((prev) => ({
          ...prev,
          [video.id]: {
            status: 'skipped',
            progress: 1,
            originalSize: result.originalSize ?? video.size,
            outputSize: result.outputSize ?? video.size,
            originalBitrateMbps: result.originalBitrateMbps,
            outputBitrateMbps: result.outputBitrateMbps,
            originalCodec: result.originalCodec,
            originalWidth: result.originalWidth,
            originalHeight: result.originalHeight,
            encoder: result.encoder,
            advice: result.advice,
            note: result.skipReason ?? '已自动跳过',
          },
        }));
      } else if (result.success) {
        completed++;
        const orig = result.originalSize ?? video.size;
        const out = result.outputSize ?? orig;
        if (orig > out) savedBytes += orig - out;
        setItemStates((prev) => ({
          ...prev,
          [video.id]: {
            status: 'done',
            progress: 1,
            originalSize: orig,
            outputSize: out,
            originalBitrateMbps: result.originalBitrateMbps,
            outputBitrateMbps: result.outputBitrateMbps,
            originalCodec: result.originalCodec,
            originalWidth: result.originalWidth,
            originalHeight: result.originalHeight,
            outputWidth: result.outputWidth,
            outputHeight: result.outputHeight,
            outputPath: result.path,
            encoder: result.encoder,
            advice: result.advice,
            note: result.warning ?? result.note,
            originalRecycled: settings.originalAction === 'mark_delete',
          },
        }));
      } else {
        failed++;
        setItemStates((prev) => ({
          ...prev,
          [video.id]: {
            status: 'error',
            progress: prev[video.id]?.progress ?? 0,
            originalSize: video.size,
            error: result.error ?? '压缩失败',
          },
        }));
      }
    }

    setActiveVideoId(null);
    activeVideoIdRef.current = null;
    setRunning(false);
    if (completed > 0) {
      onCompleted?.();
    }
    if (cancelRequestedRef.current) {
      onNotify?.(`压缩已停止：已完成 ${completed} 个${savedBytes > 0 ? `，节省 ${formatBytes(savedBytes)}` : ''}`, 'info');
    } else if (failed > 0) {
      onNotify?.(`压缩结束：成功 ${completed} 个，跳过 ${skipped} 个，失败 ${failed} 个`, 'warning');
    } else {
      onNotify?.(
        `压缩完成：成功 ${completed} 个${skipped ? `，跳过 ${skipped} 个` : ''}${savedBytes > 0 ? `，共节省 ${formatBytes(savedBytes)}` : ''}`,
        'success',
      );
    }
  }, [running, selectedVideos, settings, onCompleted, onNotify]);

  const handleCancel = useCallback(async () => {
    cancelRequestedRef.current = true;
    await api.cancelCompress();
  }, []);

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!onBackgroundStatusChange) return;
    if (!running) {
      onBackgroundStatusChange(null);
      return;
    }
    const total = selectedVideos.length;
    let settled = 0;
    for (const v of selectedVideos) {
      const status = itemStates[v.id]?.status;
      if (status === 'done' || status === 'skipped' || status === 'error' || status === 'canceled') {
        settled += 1;
      }
    }
    const activeVideo = activeVideoId != null ? queueVideos.find((v) => v.id === activeVideoId) : undefined;
    const activeProgress = activeVideoId != null ? (itemStates[activeVideoId]?.progress ?? 0) : 0;
    const current = total > 0 ? Math.min(total, settled + 1) : 0;
    const percent = total > 0 ? Math.min(100, Math.round(((settled + activeProgress) / total) * 100)) : 0;
    onBackgroundStatusChange({
      running: true,
      current,
      total,
      percent,
      activeName: activeVideo?.name,
    });
  }, [running, selectedVideos, itemStates, activeVideoId, queueVideos, onBackgroundStatusChange]);

  useEffect(() => () => {
    onBackgroundStatusChange?.(null);
  }, [onBackgroundStatusChange]);

  return (
    <section
      className="compress-view"
      aria-label="视频高画质压缩工作台"
      style={hidden ? { display: 'none' } : undefined}
    >
      <header className="compress-header">
        <div className="compress-header-left">
          <button type="button" className="compress-back-btn" onClick={handleClose} title="返回媒体库" aria-label="返回媒体库">
            <ArrowLeft size={16} />
          </button>
          <div className="compress-title-block">
            <div className="compress-title-row">
              <h1>视频高画质压缩</h1>
              {summary.savedBytes > 0 && (
                <span className="compress-saved-pill">
                  已节省 {formatBytes(summary.savedBytes)}（-{summary.savedPercent}%）
                </span>
              )}
            </div>
            <p className="compress-subtitle">
              独立 HEVC / H.265 硬件加速压缩 · 智能识别高/低码率并支持压缩后左右双画面同步验收
            </p>
          </div>
        </div>
        <div className="compress-header-actions">
          {!running && compareItems.length > 0 && (
            <button
              type="button"
              className="compress-btn is-compare"
              onClick={() => openCompareForVideo()}
            >
              <Columns2 size={14} />
              <span>{compareItems.length > 1 ? `批量对比验收（${compareItems.length}）` : '左右对比画质'}</span>
            </button>
          )}
          {running ? (
            <button type="button" className="compress-btn is-danger" onClick={() => void handleCancel()}>
              <Square size={14} /><span>停止压缩</span>
            </button>
          ) : (
            <>
              <button type="button" className="compress-btn" onClick={handleClose}>返回列表</button>
              <button
                type="button"
                className="compress-btn is-primary"
                disabled={selectedVideos.length === 0}
                onClick={() => void startBatchCompress()}
              >
                <Play size={14} /><span>开始压缩（{selectedVideos.length}）</span>
              </button>
            </>
          )}
        </div>
      </header>

      <div className="compress-body">
        <aside className="compress-config" aria-label="压缩参数设置">
          <div className="compress-field">
            <div className="compress-field-label">
              <span>压缩画质档位</span>
              <small>HEVC / H.265</small>
            </div>
            <div className="compress-preset-grid">
              {([
                ['quality', '高画质', 'CQ 20 · 近无损'],
                ['balanced', '平衡推荐', 'CQ 22 · 省空间'],
                ['smaller', '极限瘦身', 'CQ 24 · 更小'],
              ] as [CompressPreset, string, string][]).map(([value, title, desc]) => (
                <button
                  key={value}
                  type="button"
                  disabled={running}
                  className={`compress-preset-card${settings.preset === value ? ' is-active' : ''}`}
                  onClick={() => setSettings((prev) => ({ ...prev, preset: value }))}
                >
                  <strong>{title}</strong>
                  <span className="compress-preset-cq">{desc.split(' · ')[0]}</span>
                  <span className="compress-preset-tag">{desc.split(' · ')[1] ?? ''}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="compress-field">
            <div className="compress-field-label">
              <span>分辨率上限</span>
              <small>小图不放大</small>
            </div>
            <div className="compress-segmented">
              {([
                ['original', '保持原分辨率'],
                ['1080p', '≤ 1080p'],
                ['720p', '≤ 720p'],
              ] as [CompressMaxResolution, string][]).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={running}
                  className={settings.maxResolution === value ? 'is-active' : undefined}
                  onClick={() => setSettings((prev) => ({ ...prev, maxResolution: value }))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="compress-field">
            <div className="compress-field-label">
              <span>编码器</span>
              <small>GPU 不可用自动回退</small>
            </div>
            <div className="compress-segmented">
              {([
                ['auto', '自动优先 GPU'],
                ['cpu', 'CPU (libx265)'],
              ] as [CompressEncoderPreference, string][]).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={running}
                  className={settings.encoder === value ? 'is-active' : undefined}
                  onClick={() => setSettings((prev) => ({ ...prev, encoder: value }))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="compress-field">
            <div className="compress-field-label">
              <span>音频轨道</span>
              <small>默认无损直拷</small>
            </div>
            <div className="compress-segmented">
              {([
                ['copy', '原音轨直拷'],
                ['aac', '转 AAC 192k'],
              ] as [CompressAudioMode, string][]).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={running}
                  className={settings.audioMode === value ? 'is-active' : undefined}
                  onClick={() => setSettings((prev) => ({ ...prev, audioMode: value }))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="compress-field">
            <div className="compress-field-label">
              <span>输出位置</span>
            </div>
            <div className="compress-dir-row">
              <div className="compress-dir-path" title={settings.outputDirectory || '保存到每个原视频所在目录'}>
                {settings.outputDirectory || '保存到原视频同目录'}
              </div>
              <button type="button" className="compress-dir-btn" disabled={running} onClick={() => void chooseOutputDir()}>
                <FolderOpen size={13} />
              </button>
              {settings.outputDirectory && (
                <button
                  type="button"
                  className="compress-dir-btn"
                  disabled={running}
                  title="恢复保存到原目录"
                  onClick={() => setSettings((prev) => ({ ...prev, outputDirectory: '' }))}
                >
                  <RotateCcw size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="compress-toggles">
            <label className="compress-toggle">
              <input
                type="checkbox"
                disabled={running}
                checked={settings.skipAlreadyCompressed}
                onChange={(e) => setSettings((prev) => ({ ...prev, skipAlreadyCompressed: e.target.checked }))}
              />
              <span className="compress-toggle-copy">
                <span>智能判断 HEVC / AV1 是否值得重压</span>
                <small>高码率 HEVC 照常压缩，低码率已紧凑视频自动跳过并给出原因提示</small>
              </span>
            </label>

            <label className="compress-toggle">
              <input
                type="checkbox"
                disabled={running}
                checked={settings.discardIfLarger}
                onChange={(e) => setSettings((prev) => ({ ...prev, discardIfLarger: e.target.checked }))}
              />
              <span className="compress-toggle-copy">
                <span>防越压越大保护</span>
                <small>实测节省空间不足 5% 时自动舍弃成品、保留原片</small>
              </span>
            </label>

            <label className="compress-toggle">
              <input
                type="checkbox"
                disabled={running}
                checked={settings.originalAction === 'mark_delete'}
                onChange={(e) => setSettings((prev) => ({
                  ...prev,
                  originalAction: e.target.checked ? 'mark_delete' : 'keep',
                }))}
              />
              <span className="compress-toggle-copy">
                <span>压缩完成后将原片移入回收站</span>
                <small>也可保持不勾，先用「左右对比画质」验收满意后再一键移入回收站</small>
              </span>
            </label>
          </div>
        </aside>

        <div className="compress-queue-pane">
          <div className="compress-queue-toolbar">
            <div className="compress-queue-summary">
              已选 <strong>{selectedVideos.length}</strong> / {queueVideos.length} 个 · 共 <strong>{formatBytes(totalSelectedBytes)}</strong>
              {summary.doneCount === 0 && summary.skippedCount === 0 && summary.errorCount === 0 ? (
                <> · 预估可压 <strong>{preAssessmentSummary.compressible}</strong>{preAssessmentSummary.willSkip > 0 ? ` / 将跳过 ${preAssessmentSummary.willSkip}` : ''}</>
              ) : (
                <> · 完成 {summary.doneCount}{summary.skippedCount ? ` / 跳过 ${summary.skippedCount}` : ''}{summary.errorCount ? ` / 失败 ${summary.errorCount}` : ''}</>
              )}
            </div>
            <div className="compress-queue-actions">
              <button
                type="button"
                className="compress-chip-btn"
                disabled={running || queueVideos.length === 0}
                onClick={sortBySizeDesc}
              >
                按体积降序
              </button>
              <button
                type="button"
                className="compress-chip-btn"
                disabled={running || queueVideos.length === 0}
                onClick={() => setSelectedIds(new Set(queueVideos.map((v) => v.id)))}
              >
                全选
              </button>
              <button
                type="button"
                className="compress-chip-btn"
                disabled={running || selectedIds.size === 0}
                onClick={() => setSelectedIds(new Set())}
              >
                清空勾选
              </button>
            </div>
          </div>

          {queueVideos.length === 0 ? (
            <div className="compress-empty">
              <Minimize2 size={28} strokeWidth={1.6} />
              <strong>没有待压缩的视频</strong>
              <span>请在媒体库中选择包含视频的目录，或右键单个视频选择「高画质压缩」。</span>
            </div>
          ) : (
            <div className="compress-list">
              {queueVideos.map((video) => {
                const selected = selectedIds.has(video.id);
                const state = itemStates[video.id];
                const status = state?.status;
                const pre = preAssessments.get(video.id);
                const estBitrate = pre?.bitrateMbps != null ? formatBitrateMbps(pre.bitrateMbps) : '';

                const specs = [
                  video.width && video.height ? `${video.width}×${video.height}` : '',
                  video.video_codec ? formatCodecDisplay(video.video_codec) : '',
                  estBitrate,
                  formatBytes(video.size),
                ].filter(Boolean).join(' · ');

                const orig = state?.originalSize ?? video.size;
                const out = state?.outputSize;
                const savedRatio = orig > 0 && out != null && out < orig
                  ? Math.round(((orig - out) / orig) * 100)
                  : null;

                // 决定展示哪条提示文本：运行中/完成后优先显示实测判断或结果说明，未运行前始终显示智能预判理由
                const hintText = state?.error
                  ?? (status === 'skipped' ? state?.note : undefined)
                  ?? (state?.note && state?.advice ? `${state.advice} · ${state.note}` : state?.note ?? state?.advice)
                  ?? pre?.reason;

                const hintTone = state?.error
                  ? 'is-error'
                  : status === 'skipped' || (!status && pre?.level === 'skip')
                    ? 'is-warn'
                    : status === 'done'
                      ? 'is-ok'
                      : '';

                return (
                  <div
                    key={video.id}
                    className={`compress-item${selected ? ' is-selected' : ''}${status === 'running' ? ' is-running' : ''}${status === 'done' ? ' is-done' : ''}${status === 'skipped' ? ' is-skipped' : ''}${status === 'error' ? ' is-error' : ''}`}
                  >
                    <div className="compress-item-top">
                      <input
                        type="checkbox"
                        className="compress-item-check"
                        checked={selected}
                        disabled={running}
                        onChange={() => toggleSelect(video.id)}
                        aria-label={`选择 ${video.name}`}
                      />
                      <div className="compress-item-thumb">
                        {video.thumbnail_path && !video.thumbnail_path.startsWith('gradient:') ? (
                          <img src={video.thumbnail_path} alt="" loading="lazy" decoding="async" />
                        ) : (
                          <Film size={16} />
                        )}
                      </div>
                      <div className="compress-item-main">
                        <div className="compress-item-name" title={video.name}>{video.name}</div>
                        <div className="compress-item-meta" title={video.path}>
                          {specs}
                          {state?.encoder ? ` · ${state.encoder}` : ''}
                        </div>
                      </div>
                      <div className="compress-item-right">
                        {!status && pre && (
                          <span className={`compress-advice-pill is-${pre.level}`} title={pre.reason}>
                            {pre.badge}
                          </span>
                        )}
                        {status === 'running' && (
                          <span className="compress-status-badge is-running">
                            <Loader2 size={12} className="spin" />
                            {state.phase === 'encoding'
                              ? `${Math.round(state.progress * 100)}%${state.speed ? ` · ${state.speed}` : ''}`
                              : phaseText(state.phase)}
                          </span>
                        )}
                        {status === 'done' && (
                          <>
                            <span className="compress-status-badge is-done">
                              <CheckCircle2 size={12} />
                              {out != null ? `${formatBytes(out)}${savedRatio != null ? ` (-${savedRatio}%)` : ''}` : '已完成'}
                            </span>
                            {state.outputPath && (
                              <button
                                type="button"
                                className="compress-compare-btn"
                                onClick={() => openCompareForVideo(video.id)}
                                title="左右双画面同步对比原片与压缩成品"
                              >
                                <Columns2 size={12} />
                                <span>对比画质</span>
                              </button>
                            )}
                          </>
                        )}
                        {status === 'skipped' && (
                          <span className="compress-status-badge is-skipped">
                            <SkipForward size={12} />已跳过
                          </span>
                        )}
                        {status === 'error' && (
                          <span className="compress-status-badge is-error">
                            <XCircle size={12} />失败
                          </span>
                        )}
                        {status === 'pending' && (
                          <span className="compress-status-badge">队列中</span>
                        )}
                        {status === 'canceled' && (
                          <span className="compress-status-badge">已取消</span>
                        )}
                        {!running && (
                          <button
                            type="button"
                            className="compress-item-remove"
                            onClick={() => removeFromQueue(video.id)}
                            title="从队列移除"
                            aria-label={`从队列移除 ${video.name}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {status === 'running' && (
                      <div className="compress-progress-bar">
                        <div className="compress-progress-fill" style={{ width: `${Math.max(4, Math.round(state.progress * 100))}%` }} />
                      </div>
                    )}

                    {(hintText || (status === 'running' && state?.decoder) || state?.originalRecycled || state?.reviewedKeep) && (
                      <div className={`compress-item-note ${hintTone}`}>
                        <span>{hintText ?? ''}</span>
                        <span className="compress-item-note-right">
                          {state?.originalRecycled && <em className="compress-review-tag is-recycled">原片已入回收站</em>}
                          {!state?.originalRecycled && state?.reviewedKeep && <em className="compress-review-tag is-kept">已验收保留原片</em>}
                          {state?.decoder && status === 'running' && <span>{state.decoder}</span>}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {compareStartIndex != null && compareItems.length > 0 && (
        <VideoCompareModal
          items={compareItems}
          initialIndex={compareStartIndex}
          onClose={() => setCompareStartIndex(null)}
          onMarkKeep={handleCompareMarkKeep}
          onMoveOriginalToTrash={handleCompareMoveOriginalToTrash}
        />
      )}
    </section>
  );
}
