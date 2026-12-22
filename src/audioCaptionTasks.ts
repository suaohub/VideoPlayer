import type {
  AudioCaptionOverwritePolicy,
  AudioCaptionSpeedMode,
  AudioCaptionTask,
} from './types';

export function audioCaptionPathKey(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase();
}

export function isAudioCaptionTaskActive(task: AudioCaptionTask | null): boolean {
  return task?.status === 'running' || task?.status === 'canceling';
}

export function audioCaptionTaskCounts(task: AudioCaptionTask) {
  const counts = {
    completed: 0,
    skipped: 0,
    failed: 0,
    canceled: 0,
    waiting: 0,
    running: 0,
    fallback: 0,
    settled: 0,
  };
  for (const item of task.items) {
    if (item.status === 'generated' || item.status === 'migrated') {
      counts.completed += 1;
      if (item.lrcLocation === 'appdata') counts.fallback += 1;
    } else if (item.status === 'skipped') {
      counts.skipped += 1;
    } else if (item.status === 'failed') {
      counts.failed += 1;
    } else if (item.status === 'canceled') {
      counts.canceled += 1;
    } else if (item.status === 'waiting') {
      counts.waiting += 1;
    } else if (item.status === 'running') {
      counts.running += 1;
    }
    if (item.status !== 'waiting' && item.status !== 'running') counts.settled += 1;
  }
  return counts;
}

export function audioCaptionTaskPercent(task: AudioCaptionTask): number {
  if (!task.items.length) return 0;
  const counts = audioCaptionTaskCounts(task);
  const runningItem = task.items[task.currentIndex];
  const recognizing = runningItem?.status === 'running' && task.progress?.phase === 'recognition';
  const current = recognizing ? Math.max(0, Math.min(100, task.progress?.percent ?? 0)) / 100 : 0;
  return Math.min(100, ((counts.settled + current) / task.items.length) * 100);
}

export const audioCaptionTaskLabels: Record<AudioCaptionTask['status'], string> = {
  running: '正在识别音频',
  canceling: '正在停止',
  completed: '音频识别完成',
  partial: '音频部分完成',
  failed: '音频识别失败',
  canceled: '识别任务已取消',
};

export const audioCaptionOverwriteLabels: Record<AudioCaptionOverwritePolicy, string> = {
  skip: '跳过已有歌词',
  upgrade_base: '补缺并升级标准模型',
  overwrite: '全部覆盖重跑',
};

export const audioCaptionSpeedLabels: Record<AudioCaptionSpeedMode, string> = {
  fast: '极速',
  balanced: '平衡推荐',
  accurate: '高精',
};

export function audioCaptionTaskSummary(task: AudioCaptionTask): string {
  const counts = audioCaptionTaskCounts(task);
  const parts = [
    `${audioCaptionTaskLabels[task.status]}：成功 ${counts.completed} 首`,
  ];
  if (counts.skipped) parts.push(`跳过 ${counts.skipped} 首`);
  if (counts.failed) parts.push(`失败 ${counts.failed} 首`);
  if (counts.canceled) parts.push(`取消 ${counts.canceled} 首`);
  const summary = parts.join('，') + '。';
  return summary + (counts.fallback ? `${counts.fallback} 首已保存到 MediaNest 数据目录。` : '');
}
