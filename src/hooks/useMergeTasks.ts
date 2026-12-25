import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { MergeTaskState } from '../components/MergeTaskStatus';
import type { MergeTaskGroup } from '../components/VideoMergeTaskPanel';
import type { MergeRequest } from '../mergeGroups';
import { normalizeMergeName } from '../mergeNaming';
import { mergePathKey } from '../mergeOutput';
import type { Video } from '../types';

interface UseMergeTasksOptions {
  mergeAvailable: boolean;
  mergeCandidates: Video[];
  confirmDialog: (options: {
    title: string;
    message: string;
    tone?: 'info' | 'warning' | 'danger';
    confirmLabel?: string;
    cancelLabel?: string;
    explicitChoice?: boolean;
  }) => Promise<boolean>;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
  refreshWorkspace: () => Promise<void>;
}

// 管理视频合并队列的执行、进度同步、取消、重试与合并后原片移入回收站流程。
export function useMergeTasks({
  mergeAvailable,
  mergeCandidates,
  confirmDialog,
  notify,
  refreshWorkspace,
}: UseMergeTasksOptions) {
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeProgress, setMergeProgress] = useState<number | null>(null);
  const [mergeTaskState, setMergeTaskState] = useState<MergeTaskState>('idle');
  const [mergeTaskStatusDismissed, setMergeTaskStatusDismissed] = useState(false);
  const [mergeTaskOpen, setMergeTaskOpen] = useState(false);
  const [mergeTaskGroups, setMergeTaskGroups] = useState<MergeTaskGroup[]>([]);
  const [mergeCancelling, setMergeCancelling] = useState(false);
  const [mergeCleanupId, setMergeCleanupId] = useState<number | null>(null);

  const mergeTasksRef = useRef<MergeTaskGroup[]>([]);
  const nextMergeTaskId = useRef(0);
  const mergeActiveGroupRef = useRef<number | null>(null);
  const mergeRunRef = useRef(false);
  const mergeCancelRef = useRef(false);
  const mergeCleanupRef = useRef(false);

  const updateMergeTasks = useCallback((update: (groups: MergeTaskGroup[]) => MergeTaskGroup[]) => {
    mergeTasksRef.current = update(mergeTasksRef.current);
    setMergeTaskGroups(mergeTasksRef.current);
  }, []);

  const closeMergeTask = useCallback(() => setMergeTaskOpen(false), []);

  useEffect(() => {
    const off = api.onMergeProgress((progress, info) => {
      const id = mergeActiveGroupRef.current;
      if (id == null || !Number.isFinite(progress)) return;
      const value = Math.max(0, Math.min(0.99, progress));
      updateMergeTasks((groups) => groups.map((group) => (
        group.id === id && group.status === 'running'
          ? {
            ...group,
            progress: (info?.attempt ?? 0) > (group.info?.attempt ?? 0) ? value : Math.max(group.progress, value),
            info: info ?? group.info,
          }
          : group
      )));
    });
    return () => { off?.(); };
  }, [updateMergeTasks]);

  useEffect(() => {
    setMergeProgress(
      mergeTaskGroups.length
        ? mergeTaskGroups.reduce((sum, group) => (
          sum + (group.status === 'error' || group.status === 'canceled' ? 1 : group.progress)
        ), 0) / mergeTaskGroups.length
        : 0,
    );
  }, [mergeTaskGroups]);

  const liveMergeTasks = useMemo(
    () => mergeTaskGroups.filter((group) => group.status === 'waiting' || group.status === 'running'),
    [mergeTaskGroups],
  );
  const queuedMergePaths = useMemo(
    () => new Set(liveMergeTasks.flatMap((group) => group.videos.map((video) => mergePathKey(video.path)))),
    [liveMergeTasks],
  );
  const activeMergeProgress = liveMergeTasks.find((group) => group.status === 'running')?.progress ?? 0;

  const runMergeTasks = useCallback(async () => {
    if (mergeRunRef.current || mergeCleanupRef.current || !mergeTasksRef.current.some((group) => group.status === 'waiting')) return;
    mergeRunRef.current = true;
    mergeCancelRef.current = false;
    const processed = new Set<number>();
    try {
      setMergeBusy(true);
      setMergeTaskStatusDismissed(false);
      setMergeTaskState('running');
      while (true) {
        const tasks = mergeTasksRef.current;
        const batch = tasks.find((group) => group.status === 'waiting');
        if (!batch) break;
        if (mergeCancelRef.current) {
          for (const group of tasks) if (group.status === 'waiting') processed.add(group.id);
          updateMergeTasks((groups) => groups.map((group) => (group.status === 'waiting' ? { ...group, status: 'canceled' } : group)));
          break;
        }
        const { id } = batch;
        processed.add(id);
        mergeActiveGroupRef.current = id;
        updateMergeTasks((groups) => groups.map((group) => (group.id === id ? { ...group, status: 'running' } : group)));
        try {
          const protectedPaths = tasks.flatMap((group) => [
            ...group.videos.map((video) => video.path),
            ...(group.outputPath ? [group.outputPath] : []),
          ]);
          const result = await api.mergeVideos(
            batch.videos.map((video) => video.path),
            undefined,
            protectedPaths,
            batch.outputName,
            batch.outputDirectory,
            batch.outputSettings,
          );
          if (result.canceled) {
            updateMergeTasks((groups) => groups.map((group) => (group.id === id ? { ...group, status: 'canceled' } : group)));
            continue;
          }
          if (!result.success || !result.path) throw new Error(result.error ?? '未收到输出文件位置');
          updateMergeTasks((groups) => groups.map((group) => (
            group.id === id
              ? { ...group, status: 'success', progress: 1, outputPath: result.path, warning: result.warning }
              : group
          )));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          updateMergeTasks((groups) => groups.map((group) => (group.id === id ? { ...group, status: 'error', error: message } : group)));
        } finally {
          mergeActiveGroupRef.current = null;
        }
      }
      const results = mergeTasksRef.current.filter((group) => processed.has(group.id));
      const completed = results.filter((group) => group.status === 'success').length;
      const failed = results.filter((group) => group.status === 'error').length;
      const canceled = results.filter((group) => group.status === 'canceled').length;
      setMergeTaskState(failed || canceled ? (completed ? 'partial' : failed ? 'error' : 'canceled') : 'success');
      notify(
        failed || canceled
          ? '合并结束：' + completed + ' 个成品' + (failed ? '，' + failed + ' 组失败' : '')
            + (canceled ? '，' + canceled + ' 组已取消' : '') + '。可在任务面板重试。'
          : '已生成 ' + completed + ' 个视频，原片已保留。',
        failed ? 'warning' : canceled ? 'info' : 'success',
      );
      if (completed) void refreshWorkspace().catch((error) => console.error('[merge] could not refresh library:', error));
    } finally {
      mergeActiveGroupRef.current = null;
      mergeRunRef.current = false;
      mergeCancelRef.current = false;
      setMergeCancelling(false);
      setMergeBusy(false);
    }
  }, [notify, refreshWorkspace, updateMergeTasks]);

  const handleMerge = useCallback((request: MergeRequest) => {
    if (!mergeAvailable || mergeCleanupRef.current || mergeCancelRef.current) return;
    const candidates = new Map(mergeCandidates.map((video) => [video.id, video]));
    const inputs = request.videos;
    if (
      inputs.length < 2
      || new Set(inputs.map((video) => video.id)).size !== inputs.length
      || inputs.some((video) => candidates.get(video.id)?.path !== video.path)
    ) {
      notify('请选择同一盘符下的有效视频，每组至少需要两个。', 'warning');
      return;
    }
    const busyPaths = new Set(
      mergeTasksRef.current
        .filter((group) => group.status === 'waiting' || group.status === 'running')
        .flatMap((group) => group.videos.map((video) => mergePathKey(video.path))),
    );
    if (inputs.some((video) => busyPaths.has(mergePathKey(video.path)))) return;
    let outputName: string;
    try {
      outputName = normalizeMergeName(request.outputName);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'warning');
      return;
    }
    const task: MergeTaskGroup = {
      ...request,
      id: nextMergeTaskId.current++,
      status: 'waiting',
      progress: 0,
      outputName,
      videos: inputs.map((video) => ({ ...video })),
      outputSettings: request.outputSettings && { ...request.outputSettings },
    };
    updateMergeTasks((groups) => [...groups, task]);
    void runMergeTasks();
  }, [mergeAvailable, mergeCandidates, notify, runMergeTasks, updateMergeTasks]);

  const cancelMergeTask = useCallback(() => {
    if (!mergeRunRef.current || mergeCancelRef.current) return;
    mergeCancelRef.current = true;
    setMergeCancelling(true);
    void api.cancelMerge().catch(() => notify('无法立即停止当前导出，后续分组将不再启动。', 'warning'));
  }, [notify]);

  const retryMergeTask = useCallback((groupId?: number) => {
    if (mergeRunRef.current || mergeCleanupRef.current) return;
    updateMergeTasks((groups) => groups.map((group): MergeTaskGroup => (
      (groupId == null || group.id === groupId) && (group.status === 'error' || group.status === 'canceled')
        ? { ...group, status: 'waiting', progress: 0, error: undefined, info: undefined, warning: undefined }
        : group
    )));
    void runMergeTasks();
  }, [runMergeTasks, updateMergeTasks]);

  const clearFinishedMergeTasks = useCallback(() => {
    if (mergeRunRef.current || mergeCleanupRef.current) return;
    updateMergeTasks((groups) => groups.filter((group) => group.status === 'waiting' || group.status === 'running'));
    if (mergeTasksRef.current.length === 0) {
      setMergeTaskState('idle');
      setMergeProgress(null);
      setMergeTaskStatusDismissed(false);
      setMergeTaskOpen(false);
    }
  }, [updateMergeTasks]);

  const markMergeSources = useCallback(async (group: MergeTaskGroup) => {
    if (group.status !== 'success' || !group.outputPath || group.sourcesMarked || mergeCleanupRef.current || mergeRunRef.current) return;
    mergeCleanupRef.current = true;
    setMergeCleanupId(group.id);
    try {
      const confirmed = await confirmDialog({
        title: '将原片移入回收站？',
        message: '此操作只隐藏本组的 ' + group.videos.length + ' 个原片，可在应用回收站恢复。',
        tone: 'warning',
        confirmLabel: '移入回收站',
        cancelLabel: '取消',
        explicitChoice: true,
      });
      if (!confirmed) return;
      const result = await api.markMergedSourcesForDeletion(
        group.videos.map(({ id, path }) => ({ id, path })),
        group.outputPath,
      );
      if (!result.success) throw new Error(result.error ?? '无法移入回收站');
      updateMergeTasks((groups) => groups.map((item) => (item.id === group.id ? { ...item, sourcesMarked: true } : item)));
      await refreshWorkspace();
      notify(result.count ? '已将 ' + result.count + ' 个原片移入回收站。' : '原片已在回收站，或原来的文件位置已变化。', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'warning');
    } finally {
      setMergeCleanupId(null);
      mergeCleanupRef.current = false;
    }
  }, [confirmDialog, notify, refreshWorkspace, updateMergeTasks]);

  return {
    mergeBusy,
    mergeProgress,
    mergeTaskState,
    mergeTaskStatusDismissed,
    setMergeTaskStatusDismissed,
    mergeTaskOpen,
    setMergeTaskOpen,
    closeMergeTask,
    mergeTaskGroups,
    liveMergeTasks,
    queuedMergePaths,
    activeMergeProgress,
    mergeCancelling,
    mergeCleanupId,
    handleMerge,
    cancelMergeTask,
    retryMergeTask,
    clearFinishedMergeTasks,
    markMergeSources,
  };
}
