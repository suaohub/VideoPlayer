import { getDb } from '../db';
import { normalizeThumbnailUrl } from '../thumbnail';
import { escapeSqlLike, HIDDEN_FOLDERS_CTE, VISIBLE_VIDEO_CONDITION } from './shared';

export interface MediaCollectionRecord {
  id: number;
  name: string;
  description: string;
  sort_order: number;
  item_count: number;
  cover_path: string | null;
  created_at: number;
  updated_at: number;
}

function validateCollectionName(raw: string): string {
  const normalized = typeof raw === 'string' ? raw.trim() : '';
  if (!normalized) throw new Error('合集名称不能为空');
  if (normalized.length > 80) throw new Error('合集名称不能超过 80 个字符');
  return normalized;
}

function uniquePositiveIds(ids: number[]): number[] {
  return Array.from(new Set(
    (Array.isArray(ids) ? ids : []).filter((id): id is number => Number.isInteger(id) && id > 0),
  ));
}

export function listCollections(): MediaCollectionRecord[] {
  const db = getDb();
  const rows = db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT
      c.id,
      c.name,
      c.description,
      c.sort_order,
      c.created_at,
      c.updated_at,
      COUNT(v.id) AS item_count,
      (
        SELECT v2.thumbnail_path
        FROM collection_items ci2
        JOIN videos v2 ON v2.id = ci2.video_id
        WHERE ci2.collection_id = c.id
          AND v2.marked_for_deletion = 0
          AND (v2.folder_id IS NULL OR v2.folder_id NOT IN (SELECT id FROM hidden_folders))
          AND v2.thumbnail_path IS NOT NULL
        ORDER BY ci2.sort_order ASC, ci2.added_at ASC
        LIMIT 1
      ) AS cover_path
    FROM collections c
    LEFT JOIN collection_items ci ON ci.collection_id = c.id
    LEFT JOIN videos v ON v.id = ci.video_id AND v.marked_for_deletion = 0 AND ${VISIBLE_VIDEO_CONDITION}
    GROUP BY c.id
    ORDER BY c.sort_order ASC, c.created_at DESC, c.id DESC
  `).all() as MediaCollectionRecord[];

  return rows.map((row) => ({
    ...row,
    cover_path: normalizeThumbnailUrl(row.cover_path),
  }));
}

export function createCollection(name: string, description = ''): MediaCollectionRecord {
  const normalized = validateCollectionName(name);
  const desc = typeof description === 'string' ? description.trim().slice(0, 200) : '';
  const db = getDb();
  const existing = db.prepare('SELECT id FROM collections WHERE name = ? COLLATE NOCASE LIMIT 1').get(normalized) as { id: number } | undefined;
  if (existing) throw new Error(`合集「${normalized}」已存在`);

  const now = Date.now();
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS value FROM collections').get() as { value: number };
  const result = db.prepare(`
    INSERT INTO collections (name, description, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(normalized, desc, maxOrder.value + 1, now, now);

  return {
    id: Number(result.lastInsertRowid),
    name: normalized,
    description: desc,
    sort_order: maxOrder.value + 1,
    item_count: 0,
    cover_path: null,
    created_at: now,
    updated_at: now,
  };
}

export function renameCollection(collectionId: number, name: string, description?: string): MediaCollectionRecord {
  const normalized = validateCollectionName(name);
  const db = getDb();
  const current = db.prepare('SELECT id, description FROM collections WHERE id = ?').get(collectionId) as { id: number; description: string } | undefined;
  if (!current) throw new Error('合集不存在');

  const conflict = db.prepare('SELECT id FROM collections WHERE name = ? COLLATE NOCASE AND id != ? LIMIT 1').get(normalized, collectionId) as { id: number } | undefined;
  if (conflict) throw new Error(`合集「${normalized}」已存在`);

  const nextDesc = description !== undefined ? description.trim().slice(0, 200) : current.description;
  db.prepare('UPDATE collections SET name = ?, description = ?, updated_at = ? WHERE id = ?')
    .run(normalized, nextDesc, Date.now(), collectionId);

  const updated = listCollections().find((item) => item.id === collectionId);
  if (!updated) throw new Error('合集更新失败');
  return updated;
}

export function deleteCollection(collectionId: number): boolean {
  const db = getDb();
  const result = db.prepare('DELETE FROM collections WHERE id = ?').run(collectionId);
  return result.changes > 0;
}

export function addVideosToCollection(collectionId: number, videoIds: number[]): { addedCount: number; itemCount: number } {
  const ids = uniquePositiveIds(videoIds);
  const db = getDb();
  const exists = db.prepare('SELECT id FROM collections WHERE id = ?').get(collectionId);
  if (!exists) throw new Error('合集不存在');

  let addedCount = 0;
  const tx = db.transaction(() => {
    const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS value FROM collection_items WHERE collection_id = ?').get(collectionId) as { value: number };
    let nextOrder = maxRow.value + 1;
    const now = Date.now();
    const checkVideo = db.prepare('SELECT 1 FROM videos WHERE id = ?');
    const insert = db.prepare(`
      INSERT OR IGNORE INTO collection_items (collection_id, video_id, sort_order, added_at)
      VALUES (?, ?, ?, ?)
    `);
    for (const videoId of ids) {
      if (!checkVideo.get(videoId)) continue;
      const res = insert.run(collectionId, videoId, nextOrder, now);
      if (res.changes > 0) {
        addedCount += 1;
        nextOrder += 1;
      }
    }
    if (addedCount > 0) {
      db.prepare('UPDATE collections SET updated_at = ? WHERE id = ?').run(now, collectionId);
    }
  });
  tx();

  const itemCount = (db.prepare('SELECT COUNT(*) AS c FROM collection_items WHERE collection_id = ?').get(collectionId) as { c: number }).c;
  return { addedCount, itemCount };
}

export function removeVideosFromCollection(collectionId: number, videoIds: number[]): { removedCount: number; itemCount: number } {
  const ids = uniquePositiveIds(videoIds);
  const db = getDb();
  let removedCount = 0;
  if (ids.length > 0) {
    const tx = db.transaction(() => {
      const CHUNK = 500;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK);
        const placeholders = chunk.map(() => '?').join(', ');
        const res = db.prepare(`DELETE FROM collection_items WHERE collection_id = ? AND video_id IN (${placeholders})`).run(collectionId, ...chunk);
        removedCount += res.changes;
      }
      if (removedCount > 0) {
        db.prepare('UPDATE collections SET updated_at = ? WHERE id = ?').run(Date.now(), collectionId);
      }
    });
    tx();
  }
  const itemCount = (db.prepare('SELECT COUNT(*) AS c FROM collection_items WHERE collection_id = ?').get(collectionId) as { c: number }).c;
  return { removedCount, itemCount };
}

export function getCollectionVideos(collectionId: number, search?: string) {
  const db = getDb();
  const params: unknown[] = [collectionId];
  let searchSql = '';
  const trimmed = typeof search === 'string' ? search.trim() : '';
  if (trimmed) {
    searchSql = ` AND v.name LIKE ? ESCAPE '!'`;
    params.push(`%${escapeSqlLike(trimmed)}%`);
  }

  const rows = db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.*, voc.category_id AS organize_category_id, ci.sort_order AS collection_sort_order, ci.added_at AS collection_added_at
    FROM collection_items ci
    JOIN videos v ON v.id = ci.video_id
    LEFT JOIN video_organize_categories voc ON voc.video_id = v.id
    WHERE ci.collection_id = ?
      AND v.marked_for_deletion = 0
      AND ${VISIBLE_VIDEO_CONDITION}
      ${searchSql}
    ORDER BY ci.sort_order ASC, ci.added_at ASC, v.id ASC
  `).all(...params) as any[];

  return rows.map((row) => ({
    ...row,
    thumbnail_path: normalizeThumbnailUrl(row.thumbnail_path),
  }));
}

export function getVideoCollectionIds(videoId: number): number[] {
  const db = getDb();
  const rows = db.prepare('SELECT collection_id FROM collection_items WHERE video_id = ? ORDER BY added_at ASC').all(videoId) as Array<{ collection_id: number }>;
  return rows.map((row) => row.collection_id);
}

export function reorderCollectionItems(collectionId: number, orderedVideoIds: number[]): void {
  const db = getDb();
  const existing = (db.prepare('SELECT video_id FROM collection_items WHERE collection_id = ? ORDER BY sort_order ASC, added_at ASC').all(collectionId) as Array<{ video_id: number }>).map((row) => row.video_id);
  const existingSet = new Set(existing);
  const ordered = uniquePositiveIds(orderedVideoIds).filter((id) => existingSet.has(id));
  for (const id of existing) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  const update = db.prepare('UPDATE collection_items SET sort_order = ? WHERE collection_id = ? AND video_id = ?');
  db.transaction(() => {
    ordered.forEach((videoId, index) => update.run(index, collectionId, videoId));
    db.prepare('UPDATE collections SET updated_at = ? WHERE id = ?').run(Date.now(), collectionId);
  })();
}
