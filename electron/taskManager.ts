import type { AutoShutdownState, BackgroundTaskKind, BackgroundTaskStatus, BackgroundTaskSummary } from '../src/types';

type TaskListener = (tasks: BackgroundTaskSummary[]) => void;
type AutoShutdownListener = (state: AutoShutdownState) => void;
type ShutdownExecutor = () => void | Promise<void>;
type CancelHandler = () => void | Promise<void>;

const tasks = new Map<string, BackgroundTaskSummary>();
const cancelers = new Map<string, CancelHandler>();
let listener: TaskListener | null = null;
let autoShutdownListener: AutoShutdownListener | null = null;
let shutdownExecutor: ShutdownExecutor | null = null;
let emitTimer: ReturnType<typeof setTimeout> | null = null;
const EMIT_THROTTLE_MS = 120;

const ACTIVE_STATUSES = new Set<BackgroundTaskStatus>(['running', 'paused', 'canceling']);
const HEAVY_KINDS = new Set<BackgroundTaskKind>(['compress', 'merge', 'trim', 'caption', 'duplicate']);
const DEFAULT_SHUTDOWN_COUNTDOWN_SEC = 60;
const DEFAULT_IDLE_SETTLE_MS = 2000;

let autoShutdownArmed = false;
let hadActiveSinceArmed = false;
let completedAnySinceArmed = false;
let shutdownCountdownSec: number | null = null;
let shutdownCountdownTimer: ReturnType<typeof setInterval> | null = null;
let shutdownSettleTimer: ReturnType<typeof setTimeout> | null = null;
let countdownDurationSec = DEFAULT_SHUTDOWN_COUNTDOWN_SEC;
let idleSettleMs = DEFAULT_IDLE_SETTLE_MS;

function countActiveTasks(): number {
  let count = 0;
  for (const task of tasks.values()) {
    if (ACTIVE_STATUSES.has(task.status)) count += 1;
  }
  return count;
}

export function getAutoShutdownState(): AutoShutdownState {
  const activeTaskCount = countActiveTasks();
  return {
    armed: autoShutdownArmed,
    waitingForTasks: autoShutdownArmed && !hadActiveSinceArmed && activeTaskCount === 0 && shutdownCountdownSec == null,
    countdownSec: shutdownCountdownSec,
    activeTaskCount,
  };
}

function emitAutoShutdownState(): void {
  autoShutdownListener?.(getAutoShutdownState());
}

function clearShutdownTimer(): void {
  if (shutdownSettleTimer) {
    clearTimeout(shutdownSettleTimer);
    shutdownSettleTimer = null;
  }
  if (shutdownCountdownTimer) {
    clearInterval(shutdownCountdownTimer);
    shutdownCountdownTimer = null;
  }
}

function scheduleShutdownCountdown(): void {
  clearShutdownTimer();
  if (idleSettleMs <= 0) {
    startShutdownCountdown();
    return;
  }
  shutdownSettleTimer = setTimeout(() => {
    shutdownSettleTimer = null;
    if (!autoShutdownArmed || countActiveTasks() > 0) return;
    startShutdownCountdown();
  }, idleSettleMs);
}

function startShutdownCountdown(): void {
  clearShutdownTimer();
  shutdownCountdownSec = Math.max(1, countdownDurationSec);
  emitAutoShutdownState();
  shutdownCountdownTimer = setInterval(() => {
    if (shutdownCountdownSec == null) {
      clearShutdownTimer();
      return;
    }
    if (countActiveTasks() > 0) {
      // 有新任务加入，暂停倒计时继续等待
      clearShutdownTimer();
      shutdownCountdownSec = null;
      hadActiveSinceArmed = true;
      emitAutoShutdownState();
      return;
    }
    shutdownCountdownSec -= 1;
    if (shutdownCountdownSec <= 0) {
      clearShutdownTimer();
      shutdownCountdownSec = 0;
      autoShutdownArmed = false;
      hadActiveSinceArmed = false;
      completedAnySinceArmed = false;
      emitAutoShutdownState();
      void shutdownExecutor?.();
      return;
    }
    emitAutoShutdownState();
  }, 1000);
}

export function setAutoShutdownListener(nextListener: AutoShutdownListener | null): void {
  autoShutdownListener = nextListener;
}

export function setShutdownExecutor(
  executor: ShutdownExecutor | null,
  countdownSec = DEFAULT_SHUTDOWN_COUNTDOWN_SEC,
  settleMs = DEFAULT_IDLE_SETTLE_MS,
): void {
  shutdownExecutor = executor;
  countdownDurationSec = Math.max(1, Math.floor(countdownSec));
  idleSettleMs = Math.max(0, Math.floor(settleMs));
}

export function setAutoShutdownEnabled(enabled: boolean): AutoShutdownState {
  const next = Boolean(enabled);
  clearShutdownTimer();
  shutdownCountdownSec = null;
  autoShutdownArmed = next;
  if (next) {
    hadActiveSinceArmed = countActiveTasks() > 0;
    completedAnySinceArmed = false;
  } else {
    hadActiveSinceArmed = false;
    completedAnySinceArmed = false;
  }
  emitAutoShutdownState();
  return getAutoShutdownState();
}

export function cancelAutoShutdown(): AutoShutdownState {
  return setAutoShutdownEnabled(false);
}

export async function executeAutoShutdownNow(): Promise<boolean> {
  clearShutdownTimer();
  autoShutdownArmed = false;
  hadActiveSinceArmed = false;
  completedAnySinceArmed = false;
  shutdownCountdownSec = null;
  emitAutoShutdownState();
  if (!shutdownExecutor) return false;
  await shutdownExecutor();
  return true;
}

function sortTasks(list: BackgroundTaskSummary[]): BackgroundTaskSummary[] {
  return list.sort((a, b) => {
    const aActive = ACTIVE_STATUSES.has(a.status) ? 0 : 1;
    const bActive = ACTIVE_STATUSES.has(b.status) ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return b.updatedAt - a.updatedAt;
  });
}

export function getBackgroundTasksSnapshot(): BackgroundTaskSummary[] {
  return sortTasks(Array.from(tasks.values()).map((item) => ({ ...item })));
}

function flushEmit(): void {
  if (emitTimer) {
    clearTimeout(emitTimer);
    emitTimer = null;
  }
  listener?.(getBackgroundTasksSnapshot());
}

function scheduleEmit(immediate = false): void {
  if (!listener) return;
  if (immediate) {
    flushEmit();
    return;
  }
  if (emitTimer) return;
  emitTimer = setTimeout(flushEmit, EMIT_THROTTLE_MS);
}

export function setBackgroundTaskListener(nextListener: TaskListener | null): void {
  listener = nextListener;
}

export function upsertBackgroundTask(
  patch: Partial<BackgroundTaskSummary> & Pick<BackgroundTaskSummary, 'id' | 'kind' | 'title' | 'status'>,
  immediate = false,
): void {
  const prevActiveCount = countActiveTasks();
  const existing = tasks.get(patch.id);
  const now = Date.now();
  const statusChanged = existing?.status !== patch.status;
  const next: BackgroundTaskSummary = {
    id: patch.id,
    kind: patch.kind,
    title: patch.title,
    detail: patch.detail ?? existing?.detail,
    status: patch.status,
    progress: patch.progress !== undefined ? patch.progress : (existing?.progress ?? null),
    current: patch.current !== undefined ? patch.current : existing?.current,
    total: patch.total !== undefined ? patch.total : existing?.total,
    canNavigate: patch.canNavigate ?? existing?.canNavigate ?? true,
    canCancel: patch.canCancel ?? existing?.canCancel ?? cancelers.has(patch.id),
    startedAt: existing?.startedAt ?? patch.startedAt ?? now,
    updatedAt: now,
  };
  tasks.set(patch.id, next);
  if (!ACTIVE_STATUSES.has(next.status)) {
    cancelers.delete(patch.id);
    next.canCancel = false;
  }

  const nextActiveCount = countActiveTasks();
  if (autoShutdownArmed) {
    if (nextActiveCount > 0) {
      hadActiveSinceArmed = true;
      if (shutdownCountdownSec != null || shutdownSettleTimer != null) {
        clearShutdownTimer();
        shutdownCountdownSec = null;
      }
      if (prevActiveCount !== nextActiveCount) emitAutoShutdownState();
    } else {
      if (statusChanged && (next.status === 'completed' || next.status === 'failed')) {
        completedAnySinceArmed = true;
      }
      if (prevActiveCount > 0 && hadActiveSinceArmed) {
        if (completedAnySinceArmed || next.status !== 'canceled') {
          scheduleShutdownCountdown();
        } else {
          // 用户手动取消了唯一运行中的任务，自动解除自动关机避免意外关机
          autoShutdownArmed = false;
          hadActiveSinceArmed = false;
          completedAnySinceArmed = false;
          emitAutoShutdownState();
        }
      } else if (prevActiveCount !== nextActiveCount) {
        emitAutoShutdownState();
      }
    }
  } else if (prevActiveCount !== nextActiveCount) {
    emitAutoShutdownState();
  }

  scheduleEmit(immediate || statusChanged || !ACTIVE_STATUSES.has(next.status));
}

export function registerBackgroundTaskCanceler(id: string, handler: CancelHandler | null): void {
  if (handler) {
    cancelers.set(id, handler);
    const existing = tasks.get(id);
    if (existing && ACTIVE_STATUSES.has(existing.status)) {
      existing.canCancel = true;
    }
  } else {
    cancelers.delete(id);
  }
}

export async function cancelBackgroundTask(id: string): Promise<boolean> {
  const handler = cancelers.get(id);
  if (!handler) return false;
  const existing = tasks.get(id);
  if (existing && existing.status === 'running') {
    existing.status = 'canceling';
    existing.updatedAt = Date.now();
    scheduleEmit(true);
  }
  await handler();
  return true;
}

export function dismissBackgroundTask(id: string): void {
  const existing = tasks.get(id);
  if (!existing || ACTIVE_STATUSES.has(existing.status)) return;
  tasks.delete(id);
  scheduleEmit(true);
}

export function dismissCompletedBackgroundTasks(): void {
  let changed = false;
  for (const [id, task] of tasks.entries()) {
    if (!ACTIVE_STATUSES.has(task.status)) {
      tasks.delete(id);
      changed = true;
    }
  }
  if (changed) scheduleEmit(true);
}

export function getActiveBackgroundTaskTitles(): string[] {
  const result: string[] = [];
  for (const task of tasks.values()) {
    if (ACTIVE_STATUSES.has(task.status) && HEAVY_KINDS.has(task.kind)) {
      result.push(task.title);
    }
  }
  return result;
}

export function hasActiveHeavyBackgroundTask(): boolean {
  for (const task of tasks.values()) {
    if (ACTIVE_STATUSES.has(task.status) && HEAVY_KINDS.has(task.kind)) {
      return true;
    }
  }
  return false;
}
