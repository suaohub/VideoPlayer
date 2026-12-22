import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, resolve } from 'node:path';
import { cancelAudioTranscription, generateAudioCaptions, getAudioCaptions, saveAudioCaption } from './audioTranscription';
import { isAudioFile } from './media';
import { audioCaptionPathKey, audioCaptionTaskCounts, isAudioCaptionTaskActive } from '../src/audioCaptionTasks';
import type {
  AudioCaptionDevicePreference,
  AudioCaptionOverwritePolicy,
  AudioCaptionSpeedMode,
  AudioCaptionTask,
  AudioCaptionTaskItem,
  AudioCaptionTaskRequest,
} from '../src/types';

let task: AudioCaptionTask | null = null;
let execution: Promise<void> | null = null;
let recognizing = false;
let publish: (task: AudioCaptionTask | null) => void = () => {};

export function getAudioCaptionTask(): AudioCaptionTask | null {
  return task ? structuredClone(task) : null;
}

function updateTask(update: Partial<AudioCaptionTask>) {
  if (!task) return;
  task = { ...task, ...update };
  publish(getAudioCaptionTask());
}

function updateItemByPath(trackPath: string, update: Partial<AudioCaptionTaskItem>) {
  if (!task) return;
  const key = audioCaptionPathKey(trackPath);
  const nextItems = task.items.map((item) => (
    audioCaptionPathKey(item.path) === key ? { ...item, ...update } : item
  ));
  updateTask({ items: nextItems });
}

function isCanceling() {
  return task?.status === 'canceling';
}

function normalizeTracks(tracks: { path: string; name: string }[]): { valid: AudioCaptionTaskItem[]; error?: string } {
  const deduped = new Map<string, AudioCaptionTaskItem>();
  for (const track of tracks) {
    if (!track || typeof track.path !== 'string' || !isAbsolute(track.path) || !isAudioFile(track.path)) {
      return { valid: [], error: '请选择音乐库中的音频文件' };
    }
    const resolvedPath = resolve(track.path);
    const key = audioCaptionPathKey(resolvedPath);
    if (!deduped.has(key)) {
      deduped.set(key, { path: resolvedPath, name: track.name?.trim() || basename(resolvedPath), status: 'waiting' });
    }
  }
  return { valid: [...deduped.values()] };
}

async function runTask(userDataPath: string) {
  if (!task) return;
  try {
    while (task && task.status === 'running') {
      const nextIndex = task.items.findIndex((item) => item.status === 'waiting');
      if (nextIndex < 0) break;
      const item = task.items[nextIndex];
      const itemPath = item.path;
      const startedAt = Date.now();
      updateTask({
        currentIndex: nextIndex,
        progress: { filePath: itemPath, phase: 'engine', percent: null, message: '正在准备本地识别' },
      });
      updateItemByPath(itemPath, {
        status: 'running',
        error: undefined,
        warning: undefined,
        skipReason: undefined,
        elapsedMs: undefined,
      });

      try {
        const policy = task.overwritePolicy;
        const model = task.model;
        let overwriteSidecar = policy === 'overwrite';

        if (task.mode === 'batch' && policy !== 'overwrite') {
          const existing = await getAudioCaptions(userDataPath, itemPath);
          if (isCanceling()) break;
          if (!existing.success) throw new Error(existing.error ?? '无法读取现有歌词');
          const existingModel = existing.transcriptionModels?.lrc ?? existing.transcriptionModels?.srt;

          if (policy === 'skip') {
            if (existing.sidecarLrcExists) {
              updateItemByPath(itemPath, {
                status: 'skipped',
                lrcLocation: 'sidecar',
                skipReason: '已有同目录 LRC',
                elapsedMs: Date.now() - startedAt,
              });
              continue;
            }
            if (existing.lrc?.trim()) {
              const saved = await saveAudioCaption(userDataPath, itemPath, 'lrc', existing.lrc, existing.transcriptionModels?.lrc ?? null);
              if (!saved.success) throw new Error(saved.error ?? '无法将已有歌词保存到音频文件夹');
              updateItemByPath(itemPath, {
                status: 'migrated',
                lrcLocation: saved.location,
                modelUsed: existing.transcriptionModels?.lrc,
                warning: saved.warning,
                elapsedMs: Date.now() - startedAt,
              });
              continue;
            }
          } else if (policy === 'upgrade_base') {
            const shouldUpgrade = existingModel === 'base' && model === 'small';
            if (existing.sidecarLrcExists) {
              if (shouldUpgrade) {
                overwriteSidecar = true;
              } else {
                const reason = existingModel === 'small'
                  ? '已是高精度模型'
                  : model === 'base'
                    ? '已有同目录 LRC'
                    : '已有本地/手动歌词';
                updateItemByPath(itemPath, {
                  status: 'skipped',
                  lrcLocation: 'sidecar',
                  skipReason: reason,
                  elapsedMs: Date.now() - startedAt,
                });
                continue;
              }
            } else if (existing.lrc?.trim()) {
              if (shouldUpgrade) {
                overwriteSidecar = true;
              } else {
                const saved = await saveAudioCaption(userDataPath, itemPath, 'lrc', existing.lrc, existing.transcriptionModels?.lrc ?? null);
                if (!saved.success) throw new Error(saved.error ?? '无法将已有歌词保存到音频文件夹');
                updateItemByPath(itemPath, {
                  status: 'migrated',
                  lrcLocation: saved.location,
                  modelUsed: existing.transcriptionModels?.lrc,
                  warning: saved.warning,
                  elapsedMs: Date.now() - startedAt,
                });
                continue;
              }
            }
          }
        }

        if (isCanceling()) break;
        recognizing = true;
        const result = await generateAudioCaptions(
          userDataPath,
          itemPath,
          task.language,
          (progress) => {
            const previous = task?.progress;
            if (
              previous?.filePath === itemPath
              && previous?.phase === progress.phase
              && previous.message === progress.message
              && Math.floor(previous.percent ?? -1) === Math.floor(progress.percent ?? -1)
            ) {
              return;
            }
            updateTask({ progress: { ...progress, filePath: itemPath } });
          },
          overwriteSidecar,
          task.model,
          { speedMode: task.speedMode, device: task.device },
        );
        recognizing = false;

        if (!result.success) {
          if (isCanceling() || result.error === '识别任务已取消') {
            updateTask({ status: 'canceling' });
            break;
          }
          throw new Error(result.error ?? '语音识别失败');
        }
        if (result.runtimeDevice && task && task.runtimeDevice !== result.runtimeDevice) {
          updateTask({ runtimeDevice: result.runtimeDevice });
        }
        const emptyNote = result.lrc?.trim() || result.srt?.trim() ? '' : '未识别到语音内容';
        updateItemByPath(itemPath, {
          status: 'generated',
          lrcLocation: result.lrcLocation,
          modelUsed: task?.model,
          elapsedMs: Date.now() - startedAt,
          warning: [emptyNote, result.warning].filter(Boolean).join(' ') || undefined,
        });
      } catch (error) {
        recognizing = false;
        if (isCanceling()) break;
        updateItemByPath(itemPath, {
          status: 'failed',
          elapsedMs: Date.now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } finally {
    recognizing = false;
    if (task) {
      const canceled = task.status === 'canceling';
      const finalItems: AudioCaptionTaskItem[] = task.items.map((item) => (
        item.status === 'running' || item.status === 'waiting'
          ? { ...item, status: canceled ? 'canceled' : 'failed' }
          : item
      ));
      const counts = audioCaptionTaskCounts({ ...task, items: finalItems });
      const status = canceled
        ? 'canceled'
        : counts.failed
          ? (counts.completed || counts.skipped ? 'partial' : 'failed')
          : 'completed';
      updateTask({ status, progress: null, items: finalItems });
    }
  }
}

export function startAudioCaptionTask(
  userDataPath: string,
  request: AudioCaptionTaskRequest,
  onChange: (task: AudioCaptionTask | null) => void,
): { success: boolean; task?: AudioCaptionTask; error?: string } {
  if (execution || isAudioCaptionTaskActive(task)) {
    return { success: false, error: '已有字幕后台任务正在运行，可在工作台直接追加到队列' };
  }
  if (
    !request
    || !['single', 'batch'].includes(request.mode)
    || !Array.isArray(request.tracks)
    || !request.tracks.length
    || !['zh', 'auto', 'en'].includes(request.language)
    || !['base', 'small'].includes(request.model)
  ) {
    return { success: false, error: '字幕任务参数无效' };
  }
  const normalized = normalizeTracks(request.tracks);
  if (normalized.error || !normalized.valid.length) {
    return { success: false, error: normalized.error ?? '请选择音乐库中的音频文件' };
  }
  if (request.mode === 'single' && normalized.valid.length !== 1) {
    return { success: false, error: '单首识别请选择一个音频文件' };
  }

  const overwritePolicy: AudioCaptionOverwritePolicy = request.overwritePolicy
    && ['skip', 'upgrade_base', 'overwrite'].includes(request.overwritePolicy)
    ? request.overwritePolicy
    : (request.mode === 'single' && request.overwriteSidecar ? 'overwrite' : 'skip');
  const speedMode: AudioCaptionSpeedMode = request.speedMode
    && ['fast', 'balanced', 'accurate'].includes(request.speedMode)
    ? request.speedMode
    : 'balanced';
  const device: AudioCaptionDevicePreference = request.device === 'cpu' ? 'cpu' : 'auto';

  publish = onChange;
  task = {
    id: randomUUID(),
    mode: request.mode,
    language: request.language,
    model: request.model,
    overwritePolicy,
    speedMode,
    device,
    status: 'running',
    items: normalized.valid,
    currentIndex: 0,
    progress: null,
  };
  publish(getAudioCaptionTask());
  execution = runTask(userDataPath).finally(() => { execution = null; });
  return { success: true, task: getAudioCaptionTask()! };
}

export function appendAudioCaptionTracks(
  tracks: { path: string; name: string }[],
): { success: boolean; added?: number; task?: AudioCaptionTask; error?: string } {
  if (!task || task.status !== 'running') {
    return { success: false, error: '当前没有正在运行的识别队列' };
  }
  if (!Array.isArray(tracks) || !tracks.length) {
    return { success: false, error: '请选择要追加的音频文件' };
  }
  const normalized = normalizeTracks(tracks);
  if (normalized.error) return { success: false, error: normalized.error };

  const existingMap = new Map(task.items.map((item, idx) => [audioCaptionPathKey(item.path), idx]));
  const nextItems = [...task.items];
  let added = 0;

  for (const candidate of normalized.valid) {
    const key = audioCaptionPathKey(candidate.path);
    const existingIdx = existingMap.get(key);
    if (existingIdx !== undefined) {
      const current = nextItems[existingIdx];
      if (current.status === 'waiting' || current.status === 'running') continue;
      nextItems[existingIdx] = { path: candidate.path, name: candidate.name, status: 'waiting' };
      added += 1;
    } else {
      existingMap.set(key, nextItems.length);
      nextItems.push(candidate);
      added += 1;
    }
  }

  if (added > 0) {
    updateTask({ mode: 'batch', items: nextItems });
  }
  return { success: true, added, task: getAudioCaptionTask()! };
}

export function removeAudioCaptionTaskItem(
  taskId: string,
  trackPath: string,
): { success: boolean; task?: AudioCaptionTask | null; error?: string } {
  if (!task || task.id !== taskId) {
    return { success: false, error: '未找到对应的识别任务' };
  }
  const key = audioCaptionPathKey(trackPath);
  const targetIndex = task.items.findIndex((item) => audioCaptionPathKey(item.path) === key);
  if (targetIndex < 0) return { success: false, error: '队列中不存在该音频' };
  if (task.items[targetIndex].status === 'running') {
    return { success: false, error: '正在识别中的音频无法直接移除，请点击停止任务' };
  }
  const nextItems = task.items.filter((_, index) => index !== targetIndex);
  if (nextItems.length === 0 && !isAudioCaptionTaskActive(task)) {
    task = null;
    publish(null);
    return { success: true, task: null };
  }
  const nextCurrentIndex = targetIndex < task.currentIndex
    ? Math.max(0, task.currentIndex - 1)
    : Math.min(task.currentIndex, Math.max(0, nextItems.length - 1));
  updateTask({ items: nextItems, currentIndex: nextCurrentIndex });
  return { success: true, task: getAudioCaptionTask() };
}

export function retryAudioCaptionTask(
  userDataPath: string,
  taskId: string,
  onChange: (task: AudioCaptionTask | null) => void,
  trackPaths?: string[],
): { success: boolean; task?: AudioCaptionTask; error?: string } {
  if (!task || task.id !== taskId) {
    return { success: false, error: '未找到对应的识别任务' };
  }
  if (task.status === 'canceling') {
    return { success: false, error: '任务正在停止，请稍候再试' };
  }
  const targetKeys = Array.isArray(trackPaths) && trackPaths.length > 0
    ? new Set(trackPaths.map(audioCaptionPathKey))
    : null;

  let retriedCount = 0;
  const nextItems = task.items.map((item) => {
    const retryable = item.status === 'failed' || item.status === 'canceled';
    if (!retryable) return item;
    if (targetKeys && !targetKeys.has(audioCaptionPathKey(item.path))) return item;
    retriedCount += 1;
    return { path: item.path, name: item.name, status: 'waiting' as const };
  });

  if (retriedCount === 0) {
    return { success: false, error: '没有可重试的失败或已取消音频' };
  }

  publish = onChange;
  if (task.status === 'running' && execution) {
    updateTask({ items: nextItems });
    return { success: true, task: getAudioCaptionTask()! };
  }

  updateTask({ status: 'running', items: nextItems, progress: null });
  execution = runTask(userDataPath).finally(() => { execution = null; });
  return { success: true, task: getAudioCaptionTask()! };
}

export function cancelAudioCaptionTask(taskId: string): boolean {
  if (!task || task.id !== taskId || !isAudioCaptionTaskActive(task)) return false;
  updateTask({ status: 'canceling' });
  if (recognizing) cancelAudioTranscription();
  return true;
}

export function dismissAudioCaptionTask(taskId: string): boolean {
  if (!task || task.id !== taskId || isAudioCaptionTaskActive(task)) return false;
  task = null;
  publish(null);
  return true;
}

export async function stopAudioCaptionTask(): Promise<void> {
  if (task) cancelAudioCaptionTask(task.id);
  await execution;
}
