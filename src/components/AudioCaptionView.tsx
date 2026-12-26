import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AudioCaptionDevicePreference,
  AudioCaptionOverwritePolicy,
  AudioCaptionSpeedMode,
  AudioCaptionTask,
  AudioCaptionTaskItem,
  AudioCaptionTrackInspection,
  AudioTranscriptionLanguage,
  AudioTranscriptionModel,
  Folder,
  Video,
} from '../types';
import { api } from '../api';
import {
  audioCaptionOverwriteLabels,
  audioCaptionPathKey,
  audioCaptionSpeedLabels,
  audioCaptionTaskCounts,
  audioCaptionTaskLabels,
  audioCaptionTaskPercent,
  isAudioCaptionTaskActive,
} from '../audioCaptionTasks';
import { AudioCaptionConfigSidebar } from './AudioCaptionConfigSidebar';
import { AudioCaptionTrackList } from './AudioCaptionTrackList';
import './AudioCaptionView.css';

type StatusFilter = 'all' | 'missing' | 'has_caption' | 'upgradeable' | 'in_queue';

interface AudioCaptionViewProps {
  folders: Folder[];
  hidden?: boolean;
  initialFolderId?: number | null;
  captionTask: AudioCaptionTask | null;
  onPlayAudio: (video: Video, playlist?: Video[]) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
  onRefreshWorkspace?: () => void;
}

function normalizePathPrefix(pathValue: string): string {
  return pathValue.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function AudioCaptionView({
  folders,
  hidden = false,
  initialFolderId = null,
  captionTask,
  onPlayAudio,
  onNotify,
  onRefreshWorkspace,
}: AudioCaptionViewProps) {
  const [tracks, setTracks] = useState<Video[]>([]);
  const [audioFolders, setAudioFolders] = useState<Folder[]>(folders);
  const [inspections, setInspections] = useState<Record<string, AudioCaptionTrackInspection>>({});
  const [loading, setLoading] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState<number | 'all'>(initialFolderId ?? 'all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const anchorPathRef = useRef<string | null>(null);

  // 识别配置
  const [model, setModel] = useState<AudioTranscriptionModel>('base');
  const [language, setLanguage] = useState<AudioTranscriptionLanguage>('zh');
  const [speedMode, setSpeedMode] = useState<AudioCaptionSpeedMode>('balanced');
  const [overwritePolicy, setOverwritePolicy] = useState<AudioCaptionOverwritePolicy>('skip');
  const [device, setDevice] = useState<AudioCaptionDevicePreference>('auto');
  const [submitting, setSubmitting] = useState(false);
  const [simplifying, setSimplifying] = useState(false);

  const settingsLoadedRef = useRef(false);
  const lastCompletedKeyRef = useRef('');

  // 响应外部传入的初始目录（含切回 null 时的全库视图）
  useEffect(() => {
    setSelectedFolderId(initialFolderId ?? 'all');
  }, [initialFolderId]);

  // 读取持久化配置
  useEffect(() => {
    if (settingsLoadedRef.current) return;
    settingsLoadedRef.current = true;
    void Promise.all([
      api.getSetting('audioTranscriptionModel'),
      api.getSetting('audioTranscriptionLanguage'),
      api.getSetting('audioCaptionSpeedMode'),
      api.getSetting('audioCaptionOverwritePolicy'),
      api.getSetting('audioCaptionDevice'),
    ]).then(([savedModel, savedLang, savedSpeed, savedPolicy, savedDevice]) => {
      if (savedModel === 'base' || savedModel === 'small') setModel(savedModel);
      if (savedLang === 'zh' || savedLang === 'auto' || savedLang === 'en') setLanguage(savedLang);
      if (savedSpeed === 'fast' || savedSpeed === 'balanced' || savedSpeed === 'accurate') setSpeedMode(savedSpeed);
      if (savedPolicy === 'skip' || savedPolicy === 'upgrade_base' || savedPolicy === 'overwrite') setOverwritePolicy(savedPolicy);
      if (savedDevice === 'auto' || savedDevice === 'cpu') setDevice(savedDevice);
    }).catch(() => {});
  }, []);

  const loadAudioLibrary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [list, folderTree] = await Promise.all([
        api.getVideos({
          mediaType: 'audio',
          markedForDeletion: false,
          sortBy: 'name',
          sortDir: 'asc',
        }),
        api.getFolderTree('audio'),
      ]);
      setTracks(list);
      if (folderTree.length > 0) setAudioFolders(folderTree);
      const rawStatuses = await api.inspectAudioCaptionStatuses(list.map((item) => item.path));
      const keyed: Record<string, AudioCaptionTrackInspection> = {};
      for (const [rawPath, info] of Object.entries(rawStatuses)) {
        keyed[audioCaptionPathKey(rawPath)] = info;
      }
      setInspections(keyed);
    } catch (error) {
      if (!silent) {
        onNotify(`加载音频列表失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onNotify]);

  // 首次显示时加载
  const hasLoadedOnceRef = useRef(false);
  useEffect(() => {
    if (!hidden && !hasLoadedOnceRef.current) {
      hasLoadedOnceRef.current = true;
      void loadAudioLibrary(false);
    }
  }, [hidden, loadAudioLibrary]);

  const refreshTrackInspections = useCallback(async (targetPaths: string[]) => {
    if (targetPaths.length === 0) return;
    try {
      const rawStatuses = await api.inspectAudioCaptionStatuses(targetPaths);
      setInspections((prev) => {
        const next = { ...prev };
        for (const [rawPath, info] of Object.entries(rawStatuses)) {
          next[audioCaptionPathKey(rawPath)] = info;
        }
        return next;
      });
    } catch { /* ignore transient inspection errors */ }
  }, []);

  // 任务每完成一首时仅局部刷新已完成条目的巡检状态，避免每首都全量重扫音频库
  const taskCounts = useMemo(() => (captionTask ? audioCaptionTaskCounts(captionTask) : null), [captionTask]);
  useEffect(() => {
    if (!captionTask || !taskCounts || taskCounts.completed <= 0) return;
    const key = `${captionTask.id}:${taskCounts.completed}`;
    if (key === lastCompletedKeyRef.current) return;
    lastCompletedKeyRef.current = key;
    const completedPaths = captionTask.items
      .filter((item) => item.status === 'generated' || item.status === 'migrated')
      .map((item) => item.path);
    void refreshTrackInspections(completedPaths);
  }, [captionTask, taskCounts, refreshTrackInspections]);

  const taskItemByPath = useMemo(() => {
    const map = new Map<string, AudioCaptionTaskItem>();
    if (!captionTask) return map;
    for (const item of captionTask.items) {
      map.set(audioCaptionPathKey(item.path), item);
    }
    return map;
  }, [captionTask]);

  const active = isAudioCaptionTaskActive(captionTask);
  const retryableCount = (taskCounts?.failed ?? 0) + (taskCounts?.canceled ?? 0);

  const effectiveFolders = audioFolders.length > 0 ? audioFolders : folders;

  // 计算包含音频的目录选项（含子目录聚合计数）
  const folderOptions = useMemo(() => {
    const trackPaths = tracks.map((t) => normalizePathPrefix(t.path));
    return effectiveFolders
      .map((folder) => {
        const prefix = normalizePathPrefix(folder.path);
        const count = trackPaths.filter((p) => p.startsWith(`${prefix}/`)).length;
        return { folder, count };
      })
      .filter((entry) => entry.count > 0)
      .sort((a, b) => a.folder.name.localeCompare(b.folder.name, 'zh-Hans-CN', { numeric: true }));
  }, [effectiveFolders, tracks]);

  // 按目录范围过滤
  const folderScopedTracks = useMemo(() => {
    if (selectedFolderId === 'all') return tracks;
    const folder = effectiveFolders.find((f) => f.id === selectedFolderId);
    if (!folder) return tracks;
    const prefix = normalizePathPrefix(folder.path);
    return tracks.filter((t) => normalizePathPrefix(t.path).startsWith(`${prefix}/`));
  }, [tracks, selectedFolderId, effectiveFolders]);

  // 各状态筛选统计
  const filterCounts = useMemo(() => {
    let missing = 0;
    let hasCaption = 0;
    let upgradeable = 0;
    let inQueue = 0;
    for (const track of folderScopedTracks) {
      const key = audioCaptionPathKey(track.path);
      const info = inspections[key];
      const has = info ? info.hasCaption : Boolean(track.has_captions);
      if (has) hasCaption += 1;
      else missing += 1;
      if (info?.model === 'base') upgradeable += 1;
      if (taskItemByPath.has(key)) inQueue += 1;
    }
    return {
      all: folderScopedTracks.length,
      missing,
      has_caption: hasCaption,
      upgradeable,
      in_queue: inQueue,
    };
  }, [folderScopedTracks, inspections, taskItemByPath]);

  // 若任务被清空且当前处于「本次队列」tab，切回「全部」
  useEffect(() => {
    if (!captionTask && statusFilter === 'in_queue') {
      setStatusFilter('all');
    }
  }, [captionTask, statusFilter]);

  // 最终展示列表
  const filteredTracks = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    return folderScopedTracks.filter((track) => {
      if (keyword && !track.name.toLowerCase().includes(keyword)) return false;
      const key = audioCaptionPathKey(track.path);
      const info = inspections[key];
      const has = info ? info.hasCaption : Boolean(track.has_captions);
      if (statusFilter === 'missing') return !has;
      if (statusFilter === 'has_caption') return has;
      if (statusFilter === 'upgradeable') return info?.model === 'base';
      if (statusFilter === 'in_queue') return taskItemByPath.has(key);
      return true;
    });
  }, [folderScopedTracks, searchQuery, statusFilter, inspections, taskItemByPath]);

  const selectedTrackObjects = useMemo(() => {
    if (selectedPaths.size === 0) return [];
    const byKey = new Map(tracks.map((t) => [audioCaptionPathKey(t.path), t]));
    const list: Video[] = [];
    for (const key of selectedPaths) {
      const track = byKey.get(key);
      if (track) list.push(track);
    }
    return list;
  }, [selectedPaths, tracks]);

  const appendableSelectedTracks = useMemo(() => {
    if (!active) return selectedTrackObjects;
    return selectedTrackObjects.filter((track) => {
      const item = taskItemByPath.get(audioCaptionPathKey(track.path));
      return !item || (item.status !== 'waiting' && item.status !== 'running');
    });
  }, [active, selectedTrackObjects, taskItemByPath]);

  const selectedCaptionedTracks = useMemo(() => (
    selectedTrackObjects.filter((track) => {
      const key = audioCaptionPathKey(track.path);
      if (taskItemByPath.get(key)?.status === 'running') return false;
      const info = inspections[key];
      return info ? info.hasCaption : Boolean(track.has_captions);
    })
  ), [selectedTrackObjects, inspections, taskItemByPath]);

  const folderCaptionedTracks = useMemo(() => (
    folderScopedTracks.filter((track) => {
      const key = audioCaptionPathKey(track.path);
      if (taskItemByPath.get(key)?.status === 'running') return false;
      const info = inspections[key];
      return info ? info.hasCaption : Boolean(track.has_captions);
    })
  ), [folderScopedTracks, inspections, taskItemByPath]);

  const simplifyTargetTracks = selectedCaptionedTracks.length > 0 ? selectedCaptionedTracks : folderCaptionedTracks;

  const toggleSelectTrack = (trackPath: string, shiftKey: boolean) => {
    const key = audioCaptionPathKey(trackPath);
    if (shiftKey && anchorPathRef.current) {
      const anchorIdx = filteredTracks.findIndex((t) => audioCaptionPathKey(t.path) === anchorPathRef.current);
      const currentIdx = filteredTracks.findIndex((t) => audioCaptionPathKey(t.path) === key);
      if (anchorIdx >= 0 && currentIdx >= 0) {
        const [start, end] = anchorIdx < currentIdx ? [anchorIdx, currentIdx] : [currentIdx, anchorIdx];
        const rangeKeys = filteredTracks.slice(start, end + 1).map((t) => audioCaptionPathKey(t.path));
        setSelectedPaths((prev) => new Set([...prev, ...rangeKeys]));
        return;
      }
    }
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    anchorPathRef.current = key;
  };

  const selectAllFiltered = () => {
    setSelectedPaths(new Set(filteredTracks.map((t) => audioCaptionPathKey(t.path))));
  };

  const selectMissingFiltered = () => {
    const keys = filteredTracks
      .filter((t) => {
        const info = inspections[audioCaptionPathKey(t.path)];
        return info ? !info.hasCaption : !t.has_captions;
      })
      .map((t) => audioCaptionPathKey(t.path));
    setSelectedPaths(new Set(keys));
  };

  const selectUpgradeableFiltered = () => {
    const keys = filteredTracks
      .filter((t) => inspections[audioCaptionPathKey(t.path)]?.model === 'base')
      .map((t) => audioCaptionPathKey(t.path));
    setSelectedPaths(new Set(keys));
  };

  const handleModelChange = (next: AudioTranscriptionModel) => {
    setModel(next);
    void api.setSetting('audioTranscriptionModel', next);
  };

  const handleLanguageChange = (next: AudioTranscriptionLanguage) => {
    setLanguage(next);
    void api.setSetting('audioTranscriptionLanguage', next);
  };

  const handleSpeedModeChange = (next: AudioCaptionSpeedMode) => {
    setSpeedMode(next);
    void api.setSetting('audioCaptionSpeedMode', next);
  };

  const handleOverwritePolicyChange = (next: AudioCaptionOverwritePolicy) => {
    setOverwritePolicy(next);
    void api.setSetting('audioCaptionOverwritePolicy', next);
    if (next === 'upgrade_base' && model !== 'small') {
      handleModelChange('small');
    }
  };

  const handleDeviceChange = (next: AudioCaptionDevicePreference) => {
    setDevice(next);
    void api.setSetting('audioCaptionDevice', next);
  };

  const handleStartOrAppend = async () => {
    if (submitting) return;
    if (active) {
      if (appendableSelectedTracks.length === 0) {
        onNotify('勾选的音频已全部在当前队列中。', 'info');
        return;
      }
      setSubmitting(true);
      try {
        const result = await api.appendAudioCaptionTracks(
          appendableSelectedTracks.map((t) => ({ path: t.path, name: t.name })),
        );
        if (!result.success) {
          onNotify(result.error ?? '追加到队列失败', 'danger');
        } else {
          onNotify(`已追加 ${result.added ?? appendableSelectedTracks.length} 首音频到识别队列。`, 'success');
          setSelectedPaths(new Set());
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (selectedTrackObjects.length === 0) {
      onNotify('请先勾选至少一首音频。', 'info');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.startAudioCaptionTask({
        mode: 'batch',
        tracks: selectedTrackObjects.map((t) => ({ path: t.path, name: t.name })),
        language,
        model,
        overwritePolicy,
        speedMode,
        device,
      });
      if (!result.success) {
        onNotify(result.error ?? '启动识别任务失败', 'danger');
      } else {
        onNotify(`已启动音频转文字任务（共 ${selectedTrackObjects.length} 首）。`, 'success');
        setSelectedPaths(new Set());
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryTask = async (trackPaths?: string[]) => {
    if (!captionTask) return;
    const result = await api.retryAudioCaptionTask(captionTask.id, trackPaths);
    if (!result.success) {
      onNotify(result.error ?? '无法重试失败条目', 'warning');
    } else {
      onNotify(trackPaths?.length ? '已重新加入队列。' : `已重新排队 ${retryableCount} 首失败/取消音频。`, 'info');
    }
  };

  const handleRemoveQueueItem = async (trackPath: string) => {
    if (!captionTask) return;
    const result = await api.removeAudioCaptionTaskItem(captionTask.id, trackPath);
    if (!result.success) {
      onNotify(result.error ?? '移除失败', 'warning');
    }
  };

  const handleCancelTask = async () => {
    if (!captionTask) return;
    await api.cancelAudioCaptionTask(captionTask.id);
  };

  const handleDismissTask = async () => {
    if (!captionTask) return;
    await api.dismissAudioCaptionTask(captionTask.id);
    onRefreshWorkspace?.();
  };

  const handleSimplifyExisting = async () => {
    if (simplifying || simplifyTargetTracks.length === 0) return;
    setSimplifying(true);
    try {
      const result = await api.simplifyAudioCaptions(simplifyTargetTracks.map((t) => t.path));
      if (!result.success && result.error) {
        onNotify(result.error, 'danger');
      } else if (result.convertedTracks > 0) {
        const extra = result.failed > 0 ? `，另有 ${result.failed} 首处理失败` : '';
        onNotify(
          `已将 ${result.convertedTracks} 首音频的 ${result.convertedFiles} 个歌词/字幕文件转为简体中文${extra}。`,
          result.failed > 0 ? 'warning' : 'success',
        );
        void loadAudioLibrary(true);
        onRefreshWorkspace?.();
      } else if (result.failed > 0) {
        onNotify(`转简体失败（${result.failed} 首）：${result.errors?.[0] ?? '请检查文件读写权限'}`, 'danger');
      } else if (result.unchangedTracks === 0) {
        onNotify('未找到可转换的歌词或字幕文件，请刷新状态后重试。', 'info');
      } else {
        onNotify(`已检查 ${result.unchangedTracks} 首已有歌词的音频，内容均已是简体中文，无需转换。`, 'info');
      }
    } catch (error) {
      onNotify(`批量转简体失败：${error instanceof Error ? error.message : String(error)}`, 'danger');
    } finally {
      setSimplifying(false);
    }
  };

  const currentRunningItem = captionTask && active ? captionTask.items[captionTask.currentIndex] : null;
  const overallPercent = captionTask ? audioCaptionTaskPercent(captionTask) : 0;

  return (
    <section
      className="caption-workbench"
      aria-label="音频转文字工作台"
      style={hidden ? { display: 'none' } : undefined}
    >
      <header className="caption-wb-header">
        <div className="caption-wb-header-left">
          <div className="caption-wb-icon">
            <AudioLines size={18} />
          </div>
          <div className="caption-wb-title-block">
            <div className="caption-wb-title-row">
              <h1>音频转文字</h1>
              {captionTask && taskCounts && (
                <span className={'caption-wb-status-pill is-' + captionTask.status}>
                  {active && <Loader2 size={12} className="caption-wb-spin" />}
                  {active
                    ? `识别中 ${taskCounts.settled}/${captionTask.items.length} · ${Math.round(overallPercent)}%`
                    : `${audioCaptionTaskLabels[captionTask.status]} · 成功 ${taskCounts.completed}`}
                </span>
              )}
            </div>
            <p className="caption-wb-subtitle">
              本机离线 Whisper 批量识别音频并生成同目录 LRC 歌词，支持随时追加队列、策略覆盖与失败重试
            </p>
          </div>
        </div>

        <div className="caption-wb-header-actions">
          <button
            type="button"
            className="caption-wb-btn"
            onClick={() => void loadAudioLibrary(false)}
            disabled={loading}
            title="重新扫描音频文件与本地歌词状态"
          >
            <RefreshCw size={14} className={loading ? 'caption-wb-spin' : undefined} />
            <span>刷新状态</span>
          </button>

          <button
            type="button"
            className="caption-wb-btn"
            onClick={() => void handleSimplifyExisting()}
            disabled={simplifying || loading || simplifyTargetTracks.length === 0}
            title={
              selectedCaptionedTracks.length > 0
                ? `将已勾选的 ${selectedCaptionedTracks.length} 首已有歌词/字幕批量转为简体中文（无需重新识别）`
                : `将当前范围内全部 ${folderCaptionedTracks.length} 首已有歌词/字幕批量转为简体中文（无需重新识别）`
            }
          >
            {simplifying ? <Loader2 size={14} className="caption-wb-spin" /> : <Languages size={14} />}
            <span>
              {simplifying
                ? '正在转简体…'
                : selectedCaptionedTracks.length > 0
                  ? `所选转简体 (${selectedCaptionedTracks.length})`
                  : '已有歌词转简体'}
            </span>
          </button>

          {!active && captionTask && retryableCount > 0 && (
            <button
              type="button"
              className="caption-wb-btn is-accent-outline"
              onClick={() => void handleRetryTask()}
            >
              <RotateCcw size={14} />
              <span>重试失败项 ({retryableCount})</span>
            </button>
          )}

          {active && (
            <button
              type="button"
              className="caption-wb-btn is-danger"
              onClick={() => void handleCancelTask()}
              disabled={captionTask?.status === 'canceling'}
            >
              <Square size={13} />
              <span>{captionTask?.status === 'canceling' ? '正在停止…' : '停止任务'}</span>
            </button>
          )}

          <button
            type="button"
            className="caption-wb-btn is-primary"
            disabled={submitting || (active ? appendableSelectedTracks.length === 0 : selectedTrackObjects.length === 0)}
            onClick={() => void handleStartOrAppend()}
          >
            {active ? <Plus size={15} /> : <Sparkles size={15} />}
            <span>
              {active
                ? `追加到队列${appendableSelectedTracks.length > 0 ? ` (+${appendableSelectedTracks.length})` : ''}`
                : `开始识别${selectedTrackObjects.length > 0 ? ` (${selectedTrackObjects.length} 首)` : ''}`}
            </span>
          </button>
        </div>
      </header>

      <div className="caption-wb-body">
        {/* 左侧配置栏 */}
        <AudioCaptionConfigSidebar
          totalTracksCount={tracks.length}
          folderScopedCount={folderScopedTracks.length}
          selectedFolderId={selectedFolderId}
          folderOptions={folderOptions}
          model={model}
          language={language}
          speedMode={speedMode}
          overwritePolicy={overwritePolicy}
          device={device}
          active={active}
          captionTask={captionTask}
          onChangeFolderId={setSelectedFolderId}
          onChangeModel={handleModelChange}
          onChangeLanguage={handleLanguageChange}
          onChangeSpeedMode={handleSpeedModeChange}
          onChangeOverwritePolicy={handleOverwritePolicyChange}
          onChangeDevice={handleDeviceChange}
        />

        {/* 右侧任务进度与音频列表 */}
        <div className="caption-wb-main">
          {captionTask && taskCounts && (
            <div className={'caption-wb-task-banner is-' + captionTask.status}>
              <div className="caption-wb-task-banner-top">
                <div className="caption-wb-task-banner-copy">
                  <strong>
                    {active && <Loader2 size={14} className="caption-wb-spin" />}
                    {audioCaptionTaskLabels[captionTask.status]}
                  </strong>
                  <span className="caption-wb-task-meta">
                    {captionTask.model === 'small' ? '高精度模型' : '标准模型'}
                    {' · '}{audioCaptionSpeedLabels[captionTask.speedMode ?? 'balanced']}
                    {' · '}{audioCaptionOverwriteLabels[captionTask.overwritePolicy ?? 'skip']}
                    {captionTask.runtimeDevice ? ` · ${captionTask.runtimeDevice.toUpperCase()}` : ''}
                  </span>
                </div>
                <div className="caption-wb-task-banner-actions">
                  <span className="caption-wb-task-counter">
                    {taskCounts.settled} / {captionTask.items.length} 首
                  </span>
                  {retryableCount > 0 && captionTask.status !== 'canceling' && (
                    <button
                      type="button"
                      className="caption-wb-chip-btn is-accent"
                      onClick={() => void handleRetryTask()}
                    >
                      <RotateCcw size={12} />
                      <span>重试 ({retryableCount})</span>
                    </button>
                  )}
                  {!active && (
                    <button
                      type="button"
                      className="caption-wb-chip-btn"
                      onClick={() => void handleDismissTask()}
                      title="清除任务记录"
                    >
                      <Trash2 size={12} />
                      <span>清除</span>
                    </button>
                  )}
                </div>
              </div>

              {active && (
                <div className="caption-wb-progress-bar">
                  <div className="caption-wb-progress-fill" style={{ width: `${overallPercent}%` }} />
                </div>
              )}

              <div className="caption-wb-task-banner-sub">
                <span>
                  成功 {taskCounts.completed} · 跳过 {taskCounts.skipped} · 失败 {taskCounts.failed}
                  {taskCounts.canceled > 0 ? ` · 取消 ${taskCounts.canceled}` : ''}
                  {taskCounts.waiting > 0 ? ` · 排队 ${taskCounts.waiting}` : ''}
                </span>
                {active && currentRunningItem && (
                  <span className="caption-wb-current-file" title={currentRunningItem.path}>
                    正在处理：{currentRunningItem.name} · {captionTask.progress?.message ?? '准备中'}
                    {captionTask.progress?.percent != null ? ` ${Math.round(captionTask.progress.percent)}%` : ''}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="caption-wb-toolbar">
            <div className="caption-wb-filter-tabs" role="tablist" aria-label="字幕状态筛选">
              {([
                ['all', '全部', filterCounts.all],
                ['missing', '未识别', filterCounts.missing],
                ['has_caption', '已有歌词', filterCounts.has_caption],
                ['upgradeable', '标准模型', filterCounts.upgradeable],
                ...(captionTask ? [['in_queue', '本次队列', filterCounts.in_queue] as const] : []),
              ] as const).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === value}
                  className={'caption-wb-filter-tab' + (statusFilter === value ? ' is-active' : '')}
                  onClick={() => setStatusFilter(value)}
                >
                  <span>{label}</span>
                  <em>{count}</em>
                </button>
              ))}
            </div>

            <div className="caption-wb-search">
              <Search size={14} />
              <input
                type="text"
                placeholder="搜索音频名称…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery('')} aria-label="清除搜索">
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="caption-wb-selection-bar">
            <span className="caption-wb-selection-info">
              已勾选 <strong>{selectedTrackObjects.length}</strong> 首 · 当前显示 {filteredTracks.length} 首
              {active && appendableSelectedTracks.length < selectedTrackObjects.length && (
                <small>（其中 {selectedTrackObjects.length - appendableSelectedTracks.length} 首已在队列中）</small>
              )}
            </span>
            <div className="caption-wb-selection-actions">
              <button type="button" className="caption-wb-chip-btn" onClick={selectMissingFiltered} disabled={filterCounts.missing === 0}>
                仅选未识别
              </button>
              {filterCounts.upgradeable > 0 && (
                <button type="button" className="caption-wb-chip-btn" onClick={selectUpgradeableFiltered}>
                  仅选标准模型
                </button>
              )}
              <button type="button" className="caption-wb-chip-btn" onClick={selectAllFiltered} disabled={filteredTracks.length === 0}>
                全选当前
              </button>
              <button type="button" className="caption-wb-chip-btn" onClick={() => setSelectedPaths(new Set())} disabled={selectedPaths.size === 0}>
                清空勾选
              </button>
            </div>
          </div>

          <AudioCaptionTrackList
            loading={loading}
            totalTracksCount={tracks.length}
            filteredTracks={filteredTracks}
            inspections={inspections}
            taskItemByPath={taskItemByPath}
            selectedPaths={selectedPaths}
            captionTask={captionTask}
            onToggleSelect={toggleSelectTrack}
            onRemoveQueueItem={(trackPath) => void handleRemoveQueueItem(trackPath)}
            onRetryTrack={(trackPath) => void handleRetryTask([trackPath])}
            onPlayAudio={onPlayAudio}
          />
        </div>
      </div>
    </section>
  );
}
