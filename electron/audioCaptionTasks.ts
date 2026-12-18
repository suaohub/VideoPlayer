import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, resolve } from 'node:path';
import { cancelAudioTranscription, generateAudioCaptions, getAudioCaptions, saveAudioCaption } from './audioTranscription';
import { isAudioFile } from './media';
import { audioCaptionPathKey, audioCaptionTaskCounts, isAudioCaptionTaskActive } from '../src/audioCaptionTasks';
import type { AudioCaptionTask, AudioCaptionTaskItem, AudioCaptionTaskRequest } from '../src/types';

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

function updateItem(index: number, update: Partial<AudioCaptionTaskItem>) {
  if (!task) return;
  updateTask({ items: task.items.map((item, itemIndex) => itemIndex === index ? { ...item, ...update } : item) });
}

function isCanceling() {
  return task?.status === 'canceling';
}

async function runTask(userDataPath: string, request: AudioCaptionTaskRequest) {
  if (!task) return;
  const items = task.items;
  try {
    for (let index = 0; index < items.length; index += 1) {
      if (task.status === 'canceling') break;
      const item = items[index];
      updateTask({ currentIndex: index, progress: { phase: 'engine', percent: null, message: '正在准备本地识别' } });
      updateItem(index, { status: 'running' });
      try {
        if (request.mode === 'batch') {
          const existing = await getAudioCaptions(userDataPath, item.path);
          if (isCanceling()) break;
          if (!existing.success) throw new Error(existing.error ?? '无法读取现有歌词');
          if (existing.sidecarLrcExists) {
            updateItem(index, { status: 'skipped' });
            continue;
          }
          if (existing.lrc?.trim()) {
            const saved = await saveAudioCaption(userDataPath, item.path, 'lrc', existing.lrc, existing.transcriptionModels?.lrc ?? null);
            if (!saved.success) throw new Error(saved.error ?? '无法将已有歌词保存到音频文件夹');
            updateItem(index, { status: 'migrated', lrcLocation: saved.location, warning: saved.warning });
            continue;
          }
        }
        if (isCanceling()) break;
        recognizing = true;
        const result = await generateAudioCaptions(userDataPath, item.path, request.language, progress => {
          const previous = task?.progress;
          if (previous?.phase === progress.phase && previous.message === progress.message
            && Math.floor(previous.percent ?? -1) === Math.floor(progress.percent ?? -1)) return;
          updateTask({ progress: { ...progress, filePath: item.path } });
        }, request.mode === 'single' && request.overwriteSidecar, request.model);
        recognizing = false;
        if (!result.success) {
          if (isCanceling() || result.error === '识别任务已取消') {
            updateTask({ status: 'canceling' });
            break;
          }
          throw new Error(result.error ?? '语音识别失败');
        }
        const emptyNote = result.lrc?.trim() || result.srt?.trim() ? '' : '未识别到语音内容';
        updateItem(index, { status: 'generated', lrcLocation: result.lrcLocation, warning: [emptyNote, result.warning].filter(Boolean).join(' ') || undefined });
      } catch (error) {
        recognizing = false;
        if (isCanceling()) break;
        updateItem(index, { status: 'failed', error: error instanceof Error ? error.message : String(error) });
      }
    }
  } finally {
    recognizing = false;
    const canceled = task.status === 'canceling';
    const finalItems: AudioCaptionTaskItem[] = task.items.map(item => item.status === 'running' || item.status === 'waiting'
      ? { ...item, status: canceled ? 'canceled' : 'failed' } : item);
    const counts = audioCaptionTaskCounts({ ...task, items: finalItems });
    const status = canceled ? 'canceled' : counts.failed
      ? counts.completed || counts.skipped ? 'partial' : 'failed'
      : 'completed';
    updateTask({
      status, progress: null, items: finalItems,
    });
  }
}

export function startAudioCaptionTask(
  userDataPath: string,
  request: AudioCaptionTaskRequest,
  onChange: (task: AudioCaptionTask | null) => void,
): { success: boolean; task?: AudioCaptionTask; error?: string } {
  if (execution || isAudioCaptionTaskActive(task)) return { success: false, error: '已有字幕后台任务，请在任务面板查看进度' };
  if (!request || !['single', 'batch'].includes(request.mode) || !Array.isArray(request.tracks) || !request.tracks.length
    || !['zh', 'auto', 'en'].includes(request.language) || !['base', 'small'].includes(request.model)) {
    return { success: false, error: '字幕任务参数无效' };
  }
  const items = new Map<string, AudioCaptionTaskItem>();
  for (const track of request.tracks) {
    if (!track || typeof track.path !== 'string' || !isAbsolute(track.path) || !isAudioFile(track.path)) {
      return { success: false, error: '请选择音乐库中的音频文件' };
    }
    const path = resolve(track.path);
    const key = audioCaptionPathKey(path);
    if (!items.has(key)) items.set(key, { path, name: basename(path), status: 'waiting' });
  }
  if (request.mode === 'single' && items.size !== 1) return { success: false, error: '单首识别请选择一个音频文件' };
  const options = structuredClone(request);
  publish = onChange;
  task = {
    id: randomUUID(), mode: options.mode, language: options.language, model: options.model,
    status: 'running', items: [...items.values()], currentIndex: 0, progress: null,
  };
  publish(getAudioCaptionTask());
  execution = runTask(userDataPath, options).finally(() => { execution = null; });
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
