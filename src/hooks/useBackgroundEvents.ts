import { startTransition, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { api } from '../api';
import { audioCaptionTaskCounts } from '../audioCaptionTasks';
import type { AppPage } from '../components/AppSidebar';
import type {
  AudioCaptionTask,
  AutoShutdownState,
  BackgroundTaskSummary,
  ImportProgress,
  MediaType,
  OperationProgress,
  RecentPlayback,
  ThumbnailProgress,
  Video,
} from '../types';

interface UseBackgroundEventsOptions {
  activePage: AppPage;
  mediaType: MediaType;
  settingsOpen: boolean;
  setVideos: Dispatch<SetStateAction<Video[]>>;
  setOverviewRecentAdded: Dispatch<SetStateAction<Video[]>>;
  setOverviewFavorites: Dispatch<SetStateAction<Video[]>>;
  setOverviewRecentPlayback: Dispatch<SetStateAction<RecentPlayback[]>>;
  setFavoritedCount: Dispatch<SetStateAction<number>>;
  setMarkedForDeletionCount: Dispatch<SetStateAction<number>>;
  setImporting: Dispatch<SetStateAction<boolean>>;
  setImportProgress: Dispatch<SetStateAction<ImportProgress | null>>;
  setThumbProgress: Dispatch<SetStateAction<ThumbnailProgress | null>>;
  setOperationProgress: Dispatch<SetStateAction<OperationProgress | null>>;
  setHealthThumbProgress: Dispatch<SetStateAction<ThumbnailProgress | null>>;
  setGeneratingHealthThumbnails: Dispatch<SetStateAction<boolean>>;
  setAudioCaptionTask: Dispatch<SetStateAction<AudioCaptionTask | null>>;
  setCaptionTaskOpen: Dispatch<SetStateAction<boolean>>;
  loadVideos: () => Promise<void>;
  loadOverview: () => Promise<void>;
  loadLibraryHealth: (silent?: boolean) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

// 统一管理主进程推送事件（元数据补全、mpv 退出、导入/缩略图/批量操作进度、后台任务中心、目录自动监听、音频字幕任务）。
export function useBackgroundEvents({
  activePage,
  mediaType,
  settingsOpen,
  setVideos,
  setOverviewRecentAdded,
  setOverviewFavorites,
  setOverviewRecentPlayback,
  setFavoritedCount,
  setMarkedForDeletionCount,
  setImporting,
  setImportProgress,
  setThumbProgress,
  setOperationProgress,
  setHealthThumbProgress,
  setGeneratingHealthThumbnails,
  setAudioCaptionTask,
  setCaptionTaskOpen,
  loadVideos,
  loadOverview,
  loadLibraryHealth,
  refreshWorkspace,
  notify,
}: UseBackgroundEventsOptions) {
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTaskSummary[]>([]);
  const [autoShutdown, setAutoShutdown] = useState<AutoShutdownState>({
    armed: false,
    waitingForTasks: false,
    countdownSec: null,
    activeTaskCount: 0,
  });
  const settingsOpenRef = useRef(false);
  const pendingThumbnailRefreshRef = useRef(false);
  const thumbnailSummaryBatchRef = useRef(0);
  const captionRefreshKeyRef = useRef('');

  // 深度规格低优先级合批提交
  useEffect(() => {
    const pendingMetadata = new Map<number, Partial<Video> & { id: number }>();
    let flushTimer: number | null = null;
    const flushMetadata = () => {
      flushTimer = null;
      if (pendingMetadata.size === 0) return;
      const batch = new Map(pendingMetadata);
      pendingMetadata.clear();
      startTransition(() => {
        setVideos((prev) => {
          let changed = false;
          const next = prev.map((video) => {
            const patch = batch.get(video.id);
            if (!patch) return video;
            changed = true;
            return { ...video, ...patch };
          });
          return changed ? next : prev;
        });
      });
    };
    const offMetadata = api.onMediaMetadataReady((data) => {
      if (activePage === 'overview') return;
      pendingMetadata.set(data.id, data);
      if (flushTimer == null) {
        flushTimer = window.setTimeout(flushMetadata, 180);
      }
    });
    return () => {
      offMetadata?.();
      if (flushTimer != null) window.clearTimeout(flushTimer);
      pendingMetadata.clear();
    };
  }, [activePage, setVideos]);

  // 设置中心打开时不让后台缩略图事件反复重排整张媒体网格；关闭后只刷新一次。
  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
    if (!settingsOpen && pendingThumbnailRefreshRef.current) {
      pendingThumbnailRefreshRef.current = false;
      setThumbProgress(null);
      void loadVideos();
      void loadOverview();
    }
  }, [settingsOpen, loadVideos, loadOverview, setThumbProgress]);

  // 音频转文字后台任务同步
  useEffect(() => {
    let active = true;
    let receivedEvent = false;
    const receive = (task: AudioCaptionTask | null) => {
      if (!active) return;
      setAudioCaptionTask(task);
      if (!task) {
        setCaptionTaskOpen(false);
        return;
      }
      const completed = audioCaptionTaskCounts(task).completed;
      const refreshKey = `${task.id}:${completed}`;
      if (completed > 0 && captionRefreshKeyRef.current !== refreshKey) {
        captionRefreshKeyRef.current = refreshKey;
        void loadVideos();
        void loadOverview();
      }
    };
    const off = api.onAudioCaptionTaskChanged((task) => {
      receivedEvent = true;
      receive(task);
    });
    void api.getAudioCaptionTask().then((task) => {
      if (!receivedEvent) receive(task);
    }).catch((error) => console.error('[audio-captions] Failed to read background task:', error));
    return () => {
      active = false;
      off?.();
    };
  }, [loadVideos, loadOverview, setAudioCaptionTask, setCaptionTaskOpen]);

  // mpv 退出后刷新概览与媒体列表，让断点、播放器内收藏和标删状态立刻同步。
  useEffect(() => {
    const offStopped = api.onStopped(() => {
      void loadOverview();
      void loadVideos();
      void api.getFavoritedCount(mediaType).then(setFavoritedCount).catch(() => {});
      void api.getMarkedForDeletionCount().then(setMarkedForDeletionCount).catch(() => {});
    });
    return () => { offStopped?.(); };
  }, [loadOverview, loadVideos, mediaType, setFavoritedCount, setMarkedForDeletionCount]);

  // 导入进度监听
  useEffect(() => {
    const offProgress = api.onImportProgress((data) => {
      setImportProgress(data);
    });
    const offDone = api.onImportDone(() => {
      setImporting(false);
      setImportProgress(null);
    });
    return () => {
      offProgress?.();
      offDone?.();
    };
  }, [setImportProgress, setImporting]);

  // 缩略图后台生成：按 180ms 窗口合批就地替换
  useEffect(() => {
    const pendingThumbs = new Map<number, {
      id: number;
      thumbnail_path?: string | null;
      duration?: number | null;
      width?: number | null;
      height?: number | null;
      aspect_ratio?: number | null;
    }>();
    let flushThumbTimer: number | null = null;
    const flushThumbs = () => {
      flushThumbTimer = null;
      if (pendingThumbs.size === 0) return;
      const batch = new Map(pendingThumbs);
      pendingThumbs.clear();
      const patchVideoList = (prev: Video[]): Video[] => {
        let changed = false;
        const next = prev.map((video) => {
          const data = batch.get(video.id);
          if (!data) return video;
          changed = true;
          return {
            ...video,
            thumbnail_path: data.thumbnail_path ?? video.thumbnail_path,
            duration: data.duration ?? video.duration,
            width: data.width ?? video.width,
            height: data.height ?? video.height,
            aspect_ratio: data.aspect_ratio ?? video.aspect_ratio,
          };
        });
        return changed ? next : prev;
      };
      startTransition(() => {
        setVideos(patchVideoList);
        setOverviewRecentAdded(patchVideoList);
        setOverviewFavorites(patchVideoList);
        setOverviewRecentPlayback((prev) => {
          let changed = false;
          const next = prev.map((item) => {
            if (item.id == null) return item;
            const data = batch.get(item.id);
            if (!data) return item;
            changed = true;
            return {
              ...item,
              thumbnail_path: data.thumbnail_path ?? item.thumbnail_path,
              width: data.width ?? item.width,
              height: data.height ?? item.height,
              aspect_ratio: data.aspect_ratio ?? item.aspect_ratio,
            };
          });
          return changed ? next : prev;
        });
      });
    };
    const offReady = api.onThumbnailReady((data) => {
      if (settingsOpenRef.current) {
        pendingThumbnailRefreshRef.current = true;
        return;
      }
      pendingThumbs.set(data.id, data);
      if (flushThumbTimer == null) {
        flushThumbTimer = window.setTimeout(flushThumbs, 180);
      }
    });
    let receivedProgress = false;
    const offProgress = api.onThumbnailProgress((data) => {
      receivedProgress = true;
      setHealthThumbProgress(data);
      setGeneratingHealthThumbnails(data.active > 0 || data.pending > 0);
      if (data.finished && data.batchId !== thumbnailSummaryBatchRef.current) {
        thumbnailSummaryBatchRef.current = data.batchId;
        if (data.failed > 0) {
          notify(`缩略图生成结束：成功 ${data.completed} 个，部分生成失败（${data.failed} 个）。请到健康中心查看失败日志。`, 'warning');
        }
        void loadLibraryHealth(true);
        void loadOverview();
      }
      if (settingsOpenRef.current) return;
      setThumbProgress(data.total > 0 && data.done < data.total ? data : null);
    });
    let disposed = false;
    void api.getThumbnailProgress().then((data) => {
      if (disposed || receivedProgress) return;
      setHealthThumbProgress(data);
      setGeneratingHealthThumbnails(data.active > 0 || data.pending > 0);
      setThumbProgress(data.total > 0 && !data.finished ? data : null);
      if (data.finished) thumbnailSummaryBatchRef.current = data.batchId;
    }).catch((error) => console.warn('[thumbnail] could not restore progress:', error));
    return () => {
      disposed = true;
      if (flushThumbTimer != null) window.clearTimeout(flushThumbTimer);
      pendingThumbs.clear();
      offReady?.();
      offProgress?.();
    };
  }, [
    loadLibraryHealth,
    loadOverview,
    notify,
    setGeneratingHealthThumbnails,
    setHealthThumbProgress,
    setOverviewFavorites,
    setOverviewRecentAdded,
    setOverviewRecentPlayback,
    setThumbProgress,
    setVideos,
  ]);

  // 删除/整理文件进度条
  useEffect(() => {
    let clearTimer: number | undefined;
    const off = api.onOperationProgress((data) => {
      if (clearTimer !== undefined) window.clearTimeout(clearTimer);
      setOperationProgress(data);
      if (data.total > 0 && data.current >= data.total) {
        clearTimer = window.setTimeout(() => setOperationProgress(null), 350);
      }
    });
    return () => {
      off?.();
      if (clearTimer !== undefined) window.clearTimeout(clearTimer);
    };
  }, [setOperationProgress]);

  const refreshWorkspaceRef = useRef(refreshWorkspace);
  refreshWorkspaceRef.current = refreshWorkspace;

  // 后台任务中心与目录自动监听
  useEffect(() => {
    let disposed = false;
    void api.getBackgroundTasks().then((list) => {
      if (!disposed) {
        setBackgroundTasks((prev) => (prev.length === 0 && list.length === 0 ? prev : list));
      }
    }).catch(() => {});
    const offTasks = api.onBackgroundTasksChanged((list) => {
      setBackgroundTasks((prev) => (prev.length === 0 && list.length === 0 ? prev : list));
    });
    void api.getAutoShutdownState().then((state) => {
      if (!disposed) setAutoShutdown(state);
    }).catch(() => {});
    const offShutdown = api.onAutoShutdownChanged((state) => {
      setAutoShutdown(state);
    });
    const offWatch = api.onLibraryAutoSynced(() => {
      void refreshWorkspaceRef.current();
    });
    return () => {
      disposed = true;
      offTasks?.();
      offShutdown?.();
      offWatch?.();
    };
  }, []);

  return { backgroundTasks, autoShutdown, setAutoShutdown };
}
