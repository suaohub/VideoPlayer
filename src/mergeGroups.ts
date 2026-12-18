import type { Folder, Video } from './types';
import type { MergeOutputSettings } from './mergeOutput';

export function mergeVolume(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const drive = /^([a-z]):(?:\/|$)/i.exec(normalized);
  if (drive) return drive[1].toUpperCase() + ':';
  const share = /^\/\/([^/]+)\/([^/]+)/.exec(normalized);
  if (share) return `//${share[1]}/${share[2]}`.toLowerCase();
  return normalized.startsWith('/') ? '/' : '';
}

export function selectedMergeVolume(ids: number[], folders: Pick<Folder, 'id' | 'path'>[]): string | null {
  if (!ids.length) return null;
  const paths = new Map(folders.map((folder) => [folder.id, folder.path]));
  const volumes = ids.map((id) => mergeVolume(paths.get(id) ?? ''));
  return volumes.every((volume) => volume && volume === volumes[0]) ? volumes[0] : null;
}

const videoExtensions = new Set(['mp4', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'ts', 'webm', 'm4v', 'mpg', 'mpeg', 'rmvb', '3gp', 'ogv']);
export function isMergeVideo(video: Video): boolean {
  return videoExtensions.has(video.ext.replace(/^\./, '').toLowerCase());
}

export interface MergeRequest { videos: Video[]; outputName: string; outputDirectory?: string; label?: string; outputSettings?: MergeOutputSettings }

export function uniqueMergeVideos(videos: Video[]): Video[] {
  const seen = new Set<string>();
  return videos.filter(video => {
    const path = video.path.replace(/\\/g, '/').toLowerCase();
    if (!isMergeVideo(video) || seen.has(path)) return false;
    seen.add(path);
    return true;
  });
}

export const clipDuration = (value: number | null): number | null =>
  value != null && Number.isFinite(value) && value > 0 ? value : null;

export function durationLabel(value: number | null): string {
  if (value == null) return '待获取';
  const seconds = Math.round(value);
  const minutes = Math.floor(seconds / 60);
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') : String(minutes).padStart(2, '0'))
    + ':' + String(seconds % 60).padStart(2, '0');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '待获取';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024))));
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: index ? 1 : 0 }).format(bytes / 1024 ** index) + ' ' + units[index];
}
