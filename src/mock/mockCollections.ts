import type { MediaCollection, Video } from '../types';

interface MockCollectionRow {
  id: number;
  name: string;
  description: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
  videoIds: number[];
}

let nextCollectionId = 1;
const store: MockCollectionRow[] = [];

export function mockListCollections(videos: Video[]): MediaCollection[] {
  const byId = new Map(videos.map((v) => [v.id, v]));
  return store.map((row) => {
    const live = row.videoIds.map((id) => byId.get(id)).filter((v): v is Video => Boolean(v && v.marked_for_deletion !== 1));
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      sort_order: row.sort_order,
      item_count: live.length,
      cover_path: live.find((v) => v.thumbnail_path)?.thumbnail_path ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  });
}

export function mockCreateCollection(name: string, description = ''): { success: boolean; collection?: MediaCollection; error?: string } {
  const normalized = name.trim();
  if (!normalized) return { success: false, error: '合集名称不能为空' };
  if (store.some((row) => row.name.toLowerCase() === normalized.toLowerCase())) {
    return { success: false, error: `合集「${normalized}」已存在` };
  }
  const now = Date.now();
  const row: MockCollectionRow = {
    id: nextCollectionId++,
    name: normalized,
    description: description.trim(),
    sort_order: store.length,
    created_at: now,
    updated_at: now,
    videoIds: [],
  };
  store.push(row);
  return {
    success: true,
    collection: {
      id: row.id,
      name: row.name,
      description: row.description,
      sort_order: row.sort_order,
      item_count: 0,
      cover_path: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    },
  };
}

export function mockRenameCollection(id: number, name: string, description?: string) {
  const row = store.find((item) => item.id === id);
  const normalized = name.trim();
  if (!row || !normalized) return { success: false, error: '合集不存在或名称为空' };
  row.name = normalized;
  if (description !== undefined) row.description = description.trim();
  row.updated_at = Date.now();
  return {
    success: true,
    collection: {
      id: row.id,
      name: row.name,
      description: row.description,
      sort_order: row.sort_order,
      item_count: row.videoIds.length,
      cover_path: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    },
  };
}

export function mockDeleteCollection(id: number): { success: boolean; error?: string } {
  const index = store.findIndex((item) => item.id === id);
  if (index >= 0) store.splice(index, 1);
  return { success: index >= 0 };
}

export function mockAddVideosToCollection(collectionId: number, videoIds: number[]) {
  const row = store.find((item) => item.id === collectionId);
  if (!row) return { success: false, addedCount: 0, itemCount: 0, error: '合集不存在' };
  let addedCount = 0;
  for (const id of videoIds) {
    if (!row.videoIds.includes(id)) {
      row.videoIds.push(id);
      addedCount += 1;
    }
  }
  row.updated_at = Date.now();
  return { success: true, addedCount, itemCount: row.videoIds.length };
}

export function mockRemoveVideosFromCollection(collectionId: number, videoIds: number[]) {
  const row = store.find((item) => item.id === collectionId);
  if (!row) return { success: false, removedCount: 0, itemCount: 0, error: '合集不存在' };
  const removeSet = new Set(videoIds);
  const before = row.videoIds.length;
  row.videoIds = row.videoIds.filter((id) => !removeSet.has(id));
  row.updated_at = Date.now();
  return { success: true, removedCount: before - row.videoIds.length, itemCount: row.videoIds.length };
}

export function mockGetCollectionVideos(collectionId: number, videos: Video[], search?: string): Video[] {
  const row = store.find((item) => item.id === collectionId);
  if (!row) return [];
  const byId = new Map(videos.map((v) => [v.id, v]));
  const needle = search?.trim().toLowerCase() ?? '';
  return row.videoIds
    .map((id) => byId.get(id))
    .filter((v): v is Video => Boolean(v && v.marked_for_deletion !== 1 && (!needle || v.name.toLowerCase().includes(needle))));
}

export function mockGetVideoCollectionIds(videoId: number): number[] {
  return store.filter((row) => row.videoIds.includes(videoId)).map((row) => row.id);
}

export function mockReorderCollectionItems(collectionId: number, orderedVideoIds: number[]) {
  const row = store.find((item) => item.id === collectionId);
  if (!row) return { success: false, error: '合集不存在' };
  const existing = new Set(row.videoIds);
  const next = orderedVideoIds.filter((id) => existing.has(id));
  for (const id of row.videoIds) if (!next.includes(id)) next.push(id);
  row.videoIds = next;
  row.updated_at = Date.now();
  return { success: true };
}
