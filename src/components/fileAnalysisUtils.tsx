import { BookOpen, Film, Images, Music2 } from 'lucide-react';
import type { DuplicateScanResult, Folder, MediaType } from '../types';
import {
  ANALYSIS_KINDS,
  analysisKind,
  emptyBreakdown,
  type AnalysisKind,
  type StorageBreakdown,
  type StorageFile,
} from '../fileAnalysis';
import type { CompareModalLabels } from './VideoCompareModal';

export interface Entry {
  key: string;
  name: string;
  path: string;
  bytes: number;
  count: number;
  folder?: Folder;
  file?: StorageFile;
  value: StorageBreakdown;
  dominant: AnalysisKind;
  childCount: number;
  previews: { key: string; bytes: number; name: string }[];
}

export type AnalysisViewMode = 'treemap' | 'top' | 'duplicates';

export const KIND_COLORS: Record<AnalysisKind, string> = {
  video: '#4b83f2',
  audio: '#2ba98a',
  text: '#d6953b',
  comic: '#8c6ce6',
};

export const DUP_COMPARE_LABELS: CompareModalLabels = {
  dialogAriaLabel: '重复视频双画面同步对比',
  titleTag: '重复视频同步对比',
  leftBadge: '待清理副本',
  rightBadge: '推荐保留',
  leftAudio: '听副本',
  rightAudio: '听推荐版',
  leftMpvTitle: '用内置 mpv 单独播放待清理副本',
  rightMpvTitle: '用内置 mpv 单独播放推荐保留版',
  leftFallbackBtn: '用 mpv 播放副本',
  rightFallbackBtn: '用 mpv 播放推荐版',
  keepAction: '保留两者',
  keepNextAction: '保留两者，下一个',
  trashAction: '副本标记删除',
  recycledTag: '副本已标记删除',
  hideDeltaRatio: true,
};

export function formatDupDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDupCodec(codec: string | null): string {
  if (!codec) return '';
  const c = codec.toLowerCase();
  if (c === 'hevc' || c === 'h265') return 'HEVC';
  if (c === 'h264' || c === 'avc') return 'H.264';
  if (c === 'av1') return 'AV1';
  if (c === 'vp9') return 'VP9';
  return codec.toUpperCase();
}

export function recomputeDuplicateResult(prev: DuplicateScanResult, toggledIds: Set<number>): DuplicateScanResult {
  let totalReclaimable = 0;
  const groups = prev.groups.map((group) => {
    const items = group.items.map((item) => (
      toggledIds.has(item.id)
        ? { ...item, markedForDeletion: !item.markedForDeletion }
        : item
    ));
    const reclaimableBytes = items
      .filter((item) => !item.recommendedKeep && !item.markedForDeletion)
      .reduce((sum, item) => sum + item.size, 0);
    totalReclaimable += reclaimableBytes;
    return { ...group, items, reclaimableBytes };
  });
  return { ...prev, groups, totalReclaimableBytes: totalReclaimable };
}

export function KindIcon({ kind, size = 14 }: { kind: AnalysisKind; size?: number }) {
  if (kind === 'video') return <Film size={size} />;
  if (kind === 'audio') return <Music2 size={size} />;
  if (kind === 'text') return <BookOpen size={size} />;
  return <Images size={size} />;
}

export function normalizeAnalysisPath(path: string) {
  let value = path.split(String.fromCharCode(92)).join('/').toLowerCase();
  while (value.endsWith('/')) value = value.slice(0, -1);
  return value;
}

export function fileBreakdown(file: StorageFile) {
  const value = emptyBreakdown();
  value[analysisKind(file.ext)] = { bytes: file.bytes, count: 1, markedBytes: file.marked ? file.bytes : 0 };
  return value;
}

export function dominantKind(breakdown: StorageBreakdown, filterKind: MediaType): AnalysisKind {
  if (filterKind !== 'all') return filterKind;
  let best: AnalysisKind = 'video';
  let bestBytes = -1;
  for (const k of ANALYSIS_KINDS) {
    if (breakdown[k].bytes > bestBytes) {
      bestBytes = breakdown[k].bytes;
      best = k;
    }
  }
  return best;
}

export const formatPercent = (bytes: number, total: number) => (
  total > 0 ? (bytes / total * 100 < 0.1 ? '< 0.1' : (bytes / total * 100).toFixed(1)) + '%' : '0%'
);
