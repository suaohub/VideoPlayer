import type { Folder, Video } from './types';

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

export function mergeFormatKey(video: Video): string {
  return JSON.stringify([video.ext.toLowerCase().replace(/^\./, ''), video.width ?? 0, video.height ?? 0,
    video.video_codec?.toLowerCase() ?? '', video.video_bit_depth ?? 0, video.audio_codec?.toLowerCase() ?? '',
    video.audio_channels ?? 0, video.audio_channel_layout?.toLowerCase() ?? '']);
}

export interface MergeVideoGroup { key: string; label: string; videos: Video[] }
export interface MergeRequest { videos: Video[]; outputName: string }

export function groupMergeVideos(videos: Video[]): MergeVideoGroup[] {
  const groups = new Map<string, MergeVideoGroup>();
  const seen = new Set<string>();
  for (const video of videos) {
    const path = video.path.replace(/\\/g, '/').toLowerCase();
    if (!isMergeVideo(video) || seen.has(path)) continue;
    seen.add(path);
    const key = mergeFormatKey(video);
    let group = groups.get(key);
    if (!group) {
      const label = [video.ext.replace(/^\./, '').toUpperCase(),
        video.width && video.height ? `${video.width} × ${video.height}` : '分辨率待获取',
        video.video_codec || '编码待获取', video.video_bit_depth ? `${video.video_bit_depth} bit` : '',
        video.audio_codec || '', video.audio_channels ? `${video.audio_channels} 声道` : ''].filter(Boolean).join(' · ');
      group = { key, label, videos: [] };
      groups.set(key, group);
    }
    group.videos.push(video);
  }
  const duration = (video: Video) => video.duration != null && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
  return [...groups.values()].map((group) => ({ ...group, videos: group.videos.sort((a, b) => duration(a) - duration(b) || a.id - b.id) }));
}
