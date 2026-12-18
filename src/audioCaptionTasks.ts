import type { AudioCaptionTask } from './types';

export function audioCaptionPathKey(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase();
}

export function isAudioCaptionTaskActive(task: AudioCaptionTask | null): boolean {
  return task?.status === 'running' || task?.status === 'canceling';
}

export function audioCaptionTaskCounts(task: AudioCaptionTask) {
  const counts = { completed: 0, skipped: 0, failed: 0, canceled: 0, fallback: 0, settled: 0 };
  for (const item of task.items) {
    if (item.status === 'generated' || item.status === 'migrated') {
      counts.completed += 1;
      if (item.lrcLocation === 'appdata') counts.fallback += 1;
    }
    if (item.status === 'skipped') counts.skipped += 1;
    if (item.status === 'failed') counts.failed += 1;
    if (item.status === 'canceled') counts.canceled += 1;
    if (item.status !== 'waiting' && item.status !== 'running') counts.settled += 1;
  }
  return counts;
}

export function audioCaptionTaskPercent(task: AudioCaptionTask): number {
  if (!task.items.length) return 0;
  const counts = audioCaptionTaskCounts(task);
  const recognizing = task.items[task.currentIndex]?.status === 'running' && task.progress?.phase === 'recognition';
  const current = recognizing ? Math.max(0, Math.min(100, task.progress?.percent ?? 0)) / 100 : 0;
  return Math.min(100, (counts.settled + current) / task.items.length * 100);
}

export const audioCaptionTaskLabels: Record<AudioCaptionTask['status'], string> = {
  running: '正在生成字幕', canceling: '正在停止', completed: '字幕生成完成',
  partial: '字幕部分完成', failed: '字幕生成失败', canceled: '字幕任务已取消',
};

export function audioCaptionTaskSummary(task: AudioCaptionTask): string {
  const counts = audioCaptionTaskCounts(task);
  return `${audioCaptionTaskLabels[task.status]}，生成或迁移 ${counts.completed} 首，跳过 ${counts.skipped} 首，失败 ${counts.failed} 首。`
    + (counts.fallback ? `${counts.fallback} 首已保存到 MediaNest 数据目录。` : '');
}
