import type { BackgroundTaskKind, BackgroundTaskStatus, BackgroundTaskSummary } from '../src/types';

type TaskListener = (tasks: BackgroundTaskSummary[]) => void;
type CancelHandler = () => void | Promise<void>;

const tasks = new Map<string, BackgroundTaskSummary>();
const cancelers = new Map<string, CancelHandler>();
let listener: TaskListener | null = null;
let emitTimer: ReturnType<typeof setTimeout> | null = null;
const EMIT_THROTTLE_MS = 120;

const ACTIVE_STATUSES = new Set<BackgroundTaskStatus>(['running', 'paused', 'canceling']);
const HEAVY_KINDS = new Set<BackgroundTaskKind>(['compress', 'merge', 'trim', 'caption']);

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
