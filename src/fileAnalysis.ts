import type { Folder, MediaType } from './types';
import { isAudioFile, isComicExt, isTextFile } from './media';

export type AnalysisKind = Exclude<MediaType, 'all'>;
export interface StorageStat { bytes: number; count: number; markedBytes: number }
export type StorageBreakdown = Record<AnalysisKind, StorageStat>;
export interface FolderStorageRow { folderId: number | null; ext: string; bytes: number; count: number; markedBytes: number }
export interface StorageFile { id: number; name: string; path: string; folderId: number | null; ext: string; bytes: number; marked: number }
export interface FileAnalysisData { folders: Folder[]; rows: FolderStorageRow[]; files?: StorageFile[]; checkedAt: number; unavailableFiles?: number }
export interface AnalyzedFolder { folder: Folder; direct: StorageBreakdown; total: StorageBreakdown; children: number[] }
export const ANALYSIS_KINDS: AnalysisKind[] = ['video', 'audio', 'text', 'comic'];
export const ANALYSIS_LABELS: Record<AnalysisKind, string> = { video: '视频', audio: '音频', text: '小说', comic: '漫画' };
export function analysisKind(ext: string): AnalysisKind {
  return isComicExt(ext) ? 'comic' : isAudioFile(ext) ? 'audio' : isTextFile(ext) ? 'text' : 'video';
}
export function emptyBreakdown(): StorageBreakdown {
  return Object.fromEntries(ANALYSIS_KINDS.map(kind => [kind, { bytes: 0, count: 0, markedBytes: 0 }])) as StorageBreakdown;
}
function add(target: StorageBreakdown, source: StorageBreakdown) {
  for (const kind of ANALYSIS_KINDS) for (const key of ['bytes', 'count', 'markedBytes'] as const) target[kind][key] += source[kind][key];
}
export function storageTotal(value: StorageBreakdown, kind: MediaType = 'all'): StorageStat {
  return (kind === 'all' ? ANALYSIS_KINDS : [kind]).reduce((sum, key) => ({
    bytes: sum.bytes + value[key].bytes, count: sum.count + value[key].count, markedBytes: sum.markedBytes + value[key].markedBytes,
  }), { bytes: 0, count: 0, markedBytes: 0 });
}
export function analyzeStorage(data: FileAnalysisData) {
  const nodes = new Map<number, AnalyzedFolder>(data.folders.map(folder => [folder.id, { folder, direct: emptyBreakdown(), total: emptyBreakdown(), children: [] }]));
  const unassigned = emptyBreakdown();
  for (const row of data.rows) {
    const target = row.folderId == null ? unassigned : nodes.get(row.folderId)?.direct;
    if (!target) continue;
    const kind = analysisKind(row.ext);
    target[kind].bytes += Math.max(0, Number(row.bytes) || 0);
    target[kind].count += Math.max(0, Number(row.count) || 0);
    target[kind].markedBytes += Math.max(0, Number(row.markedBytes) || 0);
  }
  const roots: number[] = [];
  for (const [id, node] of nodes) {
    const parent = node.folder.parent_id == null ? undefined : nodes.get(node.folder.parent_id);
    if (parent) parent.children.push(id); else roots.push(id);
    // Each direct record is counted once at each ancestor, never by import_root_id.
    let current: AnalyzedFolder | undefined = node;
    const visited = new Set<number>();
    while (current && !visited.has(current.folder.id)) {
      visited.add(current.folder.id);
      add(current.total, node.direct);
      current = current.folder.parent_id == null ? undefined : nodes.get(current.folder.parent_id);
    }
  }
  const total = emptyBreakdown();
  add(total, unassigned);
  for (const id of roots) add(total, nodes.get(id)!.total);
  return { nodes, roots, unassigned, total };
}
export { formatBytes as formatStorage } from './formatBytes';
