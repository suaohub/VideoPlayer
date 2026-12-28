import type { DuplicateGroup, DuplicateScanProgress, DuplicateScanResult, DuplicateScanTaskState } from '../src/types';
import { scanDuplicateVideos, setDuplicateGroupIgnoredInDb } from './duplicates';
import { logError } from './logger';
import { registerBackgroundTaskCanceler, upsertBackgroundTask } from './taskManager';

type StateListener = (state: DuplicateScanTaskState) => void;

const TASK_ID = 'duplicate-scan';
const EMIT_THROTTLE_MS = 120;

let activeController: AbortController | null = null;
let activePromise: Promise<DuplicateScanResult> | null = null;
let stateListener: StateListener | null = null;
let emitTimer: ReturnType<typeof setTimeout> | null = null;

let state: DuplicateScanTaskState = {
  running: false,
  progress: null,
  result: null,
  error: '',
  startedAt: null,
};

export function setDuplicateScanStateListener(listener: StateListener | null): void {
  stateListener = listener;
}

export function getDuplicateScanState(): DuplicateScanTaskState {
  return {
    running: state.running,
    progress: state.progress ? { ...state.progress } : null,
    result: state.result,
    error: state.error,
    startedAt: state.startedAt,
  };
}

function flushEmit(): void {
  if (emitTimer) {
    clearTimeout(emitTimer);
    emitTimer = null;
  }
  stateListener?.(getDuplicateScanState());
}

function scheduleEmit(immediate = false): void {
  if (!stateListener) return;
  if (immediate) {
    flushEmit();
    return;
  }
  if (emitTimer) return;
  emitTimer = setTimeout(flushEmit, EMIT_THROTTLE_MS);
}

export function isDuplicateScanRunning(): boolean {
  return state.running;
}

export function cancelDuplicateScanTask(): void {
  activeController?.abort();
}

function summarizeDuplicateGroups(groups: DuplicateGroup[]) {
  let totalGroups = 0;
  let exactGroups = 0;
  let similarGroups = 0;
  let ignoredGroups = 0;
  let totalReclaimableBytes = 0;
  for (const group of groups) {
    if (group.ignored) {
      ignoredGroups += 1;
      continue;
    }
    totalGroups += 1;
    if (group.matchType === 'exact') exactGroups += 1;
    else similarGroups += 1;
    totalReclaimableBytes += group.reclaimableBytes;
  }
  return { totalGroups, exactGroups, similarGroups, ignoredGroups, totalReclaimableBytes };
}

export function syncDuplicateScanMarkedIds(toggledVideoIds: number[]): void {
  if (!state.result || toggledVideoIds.length === 0) return;
  const toggled = new Set(toggledVideoIds);
  const groups = state.result.groups.map((group) => {
    const items = group.items.map((item) => (
      toggled.has(item.id) ? { ...item, markedForDeletion: !item.markedForDeletion } : item
    ));
    const unmarkedCount = items.filter((item) => !item.markedForDeletion).length;
    const reclaimableBytes = unmarkedCount <= 1
      ? 0
      : items.reduce((sum, item) => (!item.recommendedKeep && !item.markedForDeletion ? sum + item.size : sum), 0);
    return { ...group, items, reclaimableBytes };
  });
  state = {
    ...state,
    result: { ...state.result, groups, ...summarizeDuplicateGroups(groups) },
  };
  scheduleEmit(true);
}

export function setDuplicateGroupIgnoredTask(groupKey: string, paths: string[], ignored: boolean): void {
  setDuplicateGroupIgnoredInDb(groupKey, paths, ignored);
  if (!state.result) return;
  const groups = state.result.groups.map((group) => (
    group.groupKey === groupKey ? { ...group, ignored } : group
  ));
  state = {
    ...state,
    result: { ...state.result, groups, ...summarizeDuplicateGroups(groups) },
  };
  scheduleEmit(true);
}

export function startDuplicateScanTask(forceRestart = false): Promise<DuplicateScanResult> {
  if (activePromise && state.running) {
    if (!forceRestart) return activePromise;
    activeController?.abort();
  }

  const controller = new AbortController();
  activeController = controller;
  const startedAt = Date.now();
  const initialProgress: DuplicateScanProgress = {
    phase: 'loading',
    current: 0,
    total: 0,
    message: '正在读取视频库…',
  };
  state = {
    running: true,
    progress: initialProgress,
    result: forceRestart ? null : state.result,
    error: '',
    startedAt,
  };

  registerBackgroundTaskCanceler(TASK_ID, () => {
    if (activeController === controller) controller.abort();
  });
  upsertBackgroundTask({
    id: TASK_ID,
    kind: 'duplicate',
    title: '重复视频查重',
    detail: initialProgress.message,
    status: 'running',
    progress: 0,
    current: 0,
    total: 0,
    canNavigate: true,
  }, true);
  scheduleEmit(true);

  const runPromise = (async (): Promise<DuplicateScanResult> => {
    try {
      const result = await scanDuplicateVideos({
        signal: controller.signal,
        onProgress: (progress) => {
          if (activeController !== controller) return;
          state = { ...state, progress };
          const ratio = progress.total > 0 ? Math.min(0.99, progress.current / progress.total) : null;
          upsertBackgroundTask({
            id: TASK_ID,
            kind: 'duplicate',
            title: '重复视频查重',
            detail: progress.message,
            status: 'running',
            progress: ratio,
            current: progress.current,
            total: progress.total,
            canNavigate: true,
          });
          scheduleEmit(false);
        },
      });

      if (activeController !== controller) {
        return result;
      }

      if (controller.signal.aborted || result.canceled) {
        state = { ...state, running: false, progress: null };
        upsertBackgroundTask({
          id: TASK_ID,
          kind: 'duplicate',
          title: '重复视频查重',
          detail: '已取消',
          status: 'canceled',
          progress: null,
          canNavigate: true,
        }, true);
        scheduleEmit(true);
        return { ...result, canceled: true };
      }

      state = {
        ...state,
        running: false,
        progress: null,
        result,
        error: '',
      };
      const summary = result.totalGroups > 0
        ? `发现 ${result.totalGroups} 组重复视频（已扫描 ${result.scannedVideos} 个）`
        : `未发现重复视频（已扫描 ${result.scannedVideos} 个）`;
      upsertBackgroundTask({
        id: TASK_ID,
        kind: 'duplicate',
        title: '重复视频查重',
        detail: summary,
        status: 'completed',
        progress: 1,
        current: result.scannedVideos,
        total: result.scannedVideos,
        canNavigate: true,
      }, true);
      scheduleEmit(true);
      return result;
    } catch (error) {
      if (activeController !== controller) {
        return {
          scannedVideos: 0,
          totalGroups: 0,
          exactGroups: 0,
          similarGroups: 0,
          totalReclaimableBytes: 0,
          scannedAt: Date.now(),
          groups: [],
          canceled: true,
        };
      }
      if (controller.signal.aborted) {
        state = { ...state, running: false, progress: null };
        upsertBackgroundTask({
          id: TASK_ID,
          kind: 'duplicate',
          title: '重复视频查重',
          detail: '已取消',
          status: 'canceled',
          progress: null,
          canNavigate: true,
        }, true);
        scheduleEmit(true);
        return {
          scannedVideos: 0,
          totalGroups: 0,
          exactGroups: 0,
          similarGroups: 0,
          totalReclaimableBytes: 0,
          scannedAt: Date.now(),
          groups: [],
          canceled: true,
        };
      }
      const message = error instanceof Error ? error.message : '查重扫描失败';
      logError('duplicates', 'Background duplicate scan failed', error);
      state = { ...state, running: false, progress: null, error: message };
      upsertBackgroundTask({
        id: TASK_ID,
        kind: 'duplicate',
        title: '重复视频查重',
        detail: message,
        status: 'failed',
        progress: null,
        canNavigate: true,
      }, true);
      scheduleEmit(true);
      throw error;
    } finally {
      if (activeController === controller) {
        activeController = null;
        activePromise = null;
        registerBackgroundTaskCanceler(TASK_ID, null);
      }
    }
  })();

  activePromise = runPromise;
  return runPromise;
}
