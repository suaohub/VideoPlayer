import type { TrimBatchItemResult, TrimBatchJobItem, TrimCutMode, TrimPatternGroup, TrimVideoItem } from '../types';

export interface GroupMarkState {
  enableIntro: boolean;
  enableOutro: boolean;
  introCutSec: number;
  outroCutSec: number;
  repVideoId: number;
  selectedIds: number[];
}

export interface QueuedTrimGroupTask {
  groupId: string;
  groupLabel: string;
  jobs: TrimBatchJobItem[];
  cutMode: TrimCutMode;
  trashOriginal: boolean;
  firstItemName: string;
}

export interface GroupSpaceStats {
  estimatedSavedBytes: number;
  estimatedOriginalBytes: number;
  estimatedSelectedCount: number;
  doneCount: number;
  trashedCount: number;
  keptCount: number;
  actualSavedBytes: number;
  actualOriginalBytes: number;
  actualOutputBytes: number;
}

export const WINDOW_OPTIONS = [15, 25, 45] as const;

export function fileNameFromPath(filePath: string): string {
  const normalized = filePath.replace(/\//g, '\\');
  const idx = normalized.lastIndexOf('\\');
  return idx >= 0 ? normalized.slice(idx + 1) : filePath;
}

export function formatClockPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  const mm = String(mins).padStart(2, '0');
  const ss = secs.toFixed(1).padStart(4, '0');
  return `${mm}:${ss}`;
}

export function formatClockShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function parentFolderLabel(filePath: string): string {
  const normalized = filePath.replace(/\//g, '\\');
  const lastSlash = normalized.lastIndexOf('\\');
  if (lastSlash <= 0) return '';
  const dir = normalized.slice(0, lastSlash);
  const parts = dir.split('\\').filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join(' / ') : dir;
}

export function clampCutSec(value: number, maxSec: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Number(Math.min(maxSec, Math.max(0, value)).toFixed(1));
}

export function createInitialMarks(groups: TrimPatternGroup[]): Record<string, GroupMarkState> {
  const map: Record<string, GroupMarkState> = {};
  for (const group of groups) {
    const first = group.items[0];
    if (!first) continue;
    map[group.id] = {
      enableIntro: group.kind === 'both' || group.kind === 'intro',
      enableOutro: group.kind === 'both' || group.kind === 'outro',
      introCutSec: group.suggestedIntroSec,
      outroCutSec: group.suggestedOutroSec,
      repVideoId: first.id,
      selectedIds: group.items.map((item) => item.id),
    };
  }
  return map;
}

export function computeItemCuts(
  item: TrimVideoItem,
  mark: GroupMarkState,
  rep: TrimVideoItem,
  applyOffsets: boolean,
) {
  const relIntroOffset = applyOffsets ? (item.introOffsetSec - rep.introOffsetSec) : 0;
  const relOutroOffset = applyOffsets ? (item.outroOffsetSec - rep.outroOffsetSec) : 0;
  const introCut = mark.enableIntro ? Math.max(0, Number((mark.introCutSec + relIntroOffset).toFixed(2))) : 0;
  const outroCut = mark.enableOutro ? Math.max(0, Number((mark.outroCutSec + relOutroOffset).toFixed(2))) : 0;
  return { introCut, outroCut };
}

export function computeGroupSpaceStats(
  groups: TrimPatternGroup[],
  groupMarks: Record<string, GroupMarkState>,
  itemResults: Record<number, TrimBatchItemResult>,
  applyOffsets: boolean,
): Record<string, GroupSpaceStats> {
  const map: Record<string, GroupSpaceStats> = {};
  for (const group of groups) {
    let estimatedSavedBytes = 0;
    let estimatedOriginalBytes = 0;
    let estimatedSelectedCount = 0;
    let doneCount = 0;
    let trashedCount = 0;
    let keptCount = 0;
    let actualOriginalBytes = 0;
    let actualOutputBytes = 0;

    const mark = groupMarks[group.id];
    const rep = (mark && group.items.find((i) => i.id === mark.repVideoId)) || group.items[0];
    const selSet = new Set(mark?.selectedIds ?? []);

    for (const item of group.items) {
      const res = itemResults[item.id];
      if (res?.success && !res.skipped) {
        doneCount += 1;
        if (res.originalTrashed) trashedCount += 1;
        else keptCount += 1;
        if (typeof res.outputSize === 'number') {
          actualOriginalBytes += res.originalSize;
          actualOutputBytes += res.outputSize;
        }
      }
      if (mark && rep && selSet.has(item.id)) {
        const { introCut, outroCut } = computeItemCuts(item, mark, rep, applyOffsets);
        const cutSec = introCut + outroCut;
        if (cutSec > 0.05 && item.duration > 0 && item.size > 0) {
          const ratio = Math.min(0.98, cutSec / item.duration);
          estimatedSavedBytes += Math.round(item.size * ratio);
          estimatedOriginalBytes += item.size;
          estimatedSelectedCount += 1;
        }
      }
    }

    map[group.id] = {
      estimatedSavedBytes,
      estimatedOriginalBytes,
      estimatedSelectedCount,
      doneCount,
      trashedCount,
      keptCount,
      actualSavedBytes: Math.max(0, actualOriginalBytes - actualOutputBytes),
      actualOriginalBytes,
      actualOutputBytes,
    };
  }
  return map;
}
