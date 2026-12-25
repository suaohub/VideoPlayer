import * as path from 'path';
import { getDb } from '../db';
import { extClause, HIDDEN_FOLDERS_CTE, VISIBLE_VIDEO_CONDITION } from './shared';
import type { PlaybackProgress } from './playback';

// ---------- 整理分类、目标目录与路径迁移 ----------

export function getOrganizeCategories() {
  const db = getDb();
  const videoExt = extClause('video', 'LOWER(v.ext)');
  return db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT c.id, c.name, c.sort_order, c.enabled, c.created_at, c.enabled_at, COUNT(v.id) as count
    FROM organize_categories c
    LEFT JOIN video_organize_categories voc ON voc.category_id = c.id
    LEFT JOIN videos v ON v.id = voc.video_id AND ${VISIBLE_VIDEO_CONDITION} AND ${videoExt.clause}
    GROUP BY c.id
    ORDER BY c.enabled DESC, COALESCE(c.enabled_at, c.created_at) DESC, c.sort_order ASC, c.id DESC
  `).all(...videoExt.params);
}

export function createOrganizeCategory(name: string) {
  const normalized = name.trim();
  if (!normalized) throw new Error('分类名称不能为空');
  if (/[\\/:*?"<>|]/.test(normalized) || normalized === '.' || normalized === '..') {
    throw new Error('分类名称包含 Windows 不允许的字符');
  }
  const db = getDb();
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) as value FROM organize_categories').get() as { value: number };
  const result = db.prepare(
    'INSERT INTO organize_categories (name, sort_order, created_at) VALUES (?, ?, ?)'
  ).run(normalized, maxOrder.value + 1, Date.now());
  return db.prepare('SELECT id, name, sort_order FROM organize_categories WHERE id = ?').get(result.lastInsertRowid);
}

export function renameOrganizeCategory(categoryId: number, name: string) {
  const normalized = name.trim();
  if (!normalized) throw new Error('分类名称不能为空');
  if (/[\\/:*?"<>|]/.test(normalized) || normalized === '.' || normalized === '..') {
    throw new Error('分类名称包含 Windows 不允许的字符');
  }
  getDb().prepare('UPDATE organize_categories SET name = ? WHERE id = ?').run(normalized, categoryId);
}

export function deleteOrganizeCategory(categoryId: number) {
  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM video_organize_categories WHERE category_id = ?').run(categoryId);
    db.prepare('DELETE FROM organize_categories WHERE id = ?').run(categoryId);
  });
  tx();
}

export function batchDeleteOrganizeCategories(categoryIds: number[]): number {
  const uniqueIds = Array.from(
    new Set(categoryIds.filter((id): id is number => Number.isInteger(id) && id > 0))
  );
  if (uniqueIds.length === 0) return 0;

  const db = getDb();
  const CHUNK_SIZE = 500;
  let totalDeleted = 0;

  const tx = db.transaction(() => {
    for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      db.prepare(`DELETE FROM video_organize_categories WHERE category_id IN (${placeholders})`).run(...chunk);
      const result = db.prepare(`DELETE FROM organize_categories WHERE id IN (${placeholders})`).run(...chunk);
      totalDeleted += result.changes;
    }
  });

  tx();
  return totalDeleted;
}

export function reorderOrganizeCategories(categoryIds: number[]): void {
  const db = getDb();
  const existingIds = (db.prepare('SELECT id FROM organize_categories ORDER BY enabled DESC, sort_order ASC, id ASC').all() as Array<{ id: number }>).map((row) => row.id);
  const requested = Array.isArray(categoryIds) ? categoryIds.filter((id) => Number.isInteger(id)) : [];
  const orderedIds = [...new Set(requested)].filter((id) => existingIds.includes(id));
  for (const id of existingIds) if (!orderedIds.includes(id)) orderedIds.push(id);
  const update = db.prepare('UPDATE organize_categories SET sort_order = ? WHERE id = ?');
  db.transaction(() => orderedIds.forEach((id, index) => update.run(index, id)))();
}

export function setOrganizeCategoryEnabled(categoryId: number, enabled: boolean): void {
  if (enabled) {
    getDb().prepare('UPDATE organize_categories SET enabled = 1, enabled_at = ? WHERE id = ?').run(Date.now(), categoryId);
    return;
  }
  getDb().prepare('UPDATE organize_categories SET enabled = 0 WHERE id = ?').run(categoryId);
}

export function setVideoOrganizeCategory(videoId: number, categoryId: number | null) {
  batchSetVideoOrganizeCategory([videoId], categoryId);
}

export function batchSetVideoOrganizeCategory(videoIds: number[], categoryId: number | null) {
  const ids = Array.from(new Set(videoIds.filter((id) => Number.isInteger(id))));
  if (ids.length === 0) return 0;
  const db = getDb();
  const tx = db.transaction(() => {
    if (categoryId == null) {
      for (let offset = 0; offset < ids.length; offset += 500) {
        const batch = ids.slice(offset, offset + 500);
        const placeholders = batch.map(() => '?').join(',');
        db.prepare(`DELETE FROM video_organize_categories WHERE video_id IN (${placeholders})`).run(...batch);
      }
      return;
    }
    const videoExt = extClause('video', 'LOWER(ext)');
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500);
      const placeholders = batch.map(() => '?').join(',');
      const eligible = db.prepare(`SELECT COUNT(*) AS count FROM videos
        WHERE id IN (${placeholders}) AND ${videoExt.clause}`)
        .get(...batch, ...videoExt.params) as { count: number };
      if (eligible.count !== batch.length) throw new Error('整理分类仅支持视频，请重新选择视频文件');
    }
    const statement = db.prepare(`
      INSERT INTO video_organize_categories (video_id, category_id)
      VALUES (?, ?)
      ON CONFLICT(video_id) DO UPDATE SET category_id = excluded.category_id
    `);
    for (const videoId of ids) statement.run(videoId, categoryId);
  });
  tx();
  return ids.length;
}

export interface OrganizeCandidate {
  id: number;
  path: string;
  name: string;
  folder_id: number;
  folder_path: string;
  category_id: number | null;
  category_name: string | null;
}

export function getOrganizeCandidatesInFolder(folderId: number): OrganizeCandidate[] {
  return getOrganizeCandidatesInFolders([folderId]);
}

/**
 * 获取全库所有已标记分类的视频。
 * 整理全部时不依赖侧边栏当前目录，外接盘晚挂载或目录树尚未刷新也不会漏项。
 */
export function getAllOrganizeCandidates(): OrganizeCandidate[] {
  const db = getDb();
  const videoExt = extClause('video', 'v.ext');
  return db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.id, v.path, v.name, v.folder_id, f.path as folder_path,
           voc.category_id,
           c.name as category_name
    FROM videos v
    JOIN folders f ON f.id = v.folder_id
    LEFT JOIN video_organize_categories voc ON voc.video_id = v.id
    LEFT JOIN organize_categories c ON c.id = voc.category_id
    WHERE ${videoExt.clause}
      AND ${VISIBLE_VIDEO_CONDITION}
    ORDER BY v.path COLLATE NOCASE
  `).all(...videoExt.params) as OrganizeCandidate[];
}

export function getOrganizeCandidatesInFolders(folderIds: number[]): OrganizeCandidate[] {
  const db = getDb();
  const ids = Array.from(new Set(folderIds.filter((id) => Number.isInteger(id))));
  if (ids.length === 0) return [];
  const idPlaceholders = ids.map(() => '?').join(',');
  const folders = db.prepare(
    `SELECT id, path FROM folders WHERE id IN (${idPlaceholders})`
  ).all(...ids) as Array<{ id: number; path: string }>;
  if (folders.length === 0) return [];
  const videoExt = extClause('video', 'v.ext');
  const scope = folders.map(() => `(f.path = ? OR f.path LIKE ?)`).join(' OR ');
  const scopeParams = folders.flatMap((folder) => [folder.path, folder.path + path.sep + '%']);
  return db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.id, v.path, v.name, v.folder_id, f.path as folder_path,
           voc.category_id,
           c.name as category_name
    FROM videos v
    JOIN folders f ON f.id = v.folder_id
    LEFT JOIN video_organize_categories voc ON voc.video_id = v.id
    LEFT JOIN organize_categories c ON c.id = voc.category_id
    WHERE ${videoExt.clause}
      AND ${VISIBLE_VIDEO_CONDITION}
      AND (${scope})
    ORDER BY v.path COLLATE NOCASE
  `).all(...videoExt.params, ...scopeParams) as OrganizeCandidate[];
}

export function getOrCreateOrganizeFolder(
  folderId: number,
  categoryId: number,
  destinationRootPath?: string,
): { id: number; path: string } {
  const db = getDb();
  const parent = db.prepare(
    'SELECT path, import_root_id FROM folders WHERE id = ?'
  ).get(folderId) as { path: string; import_root_id: number | null } | undefined;
  const category = db.prepare(
    'SELECT name FROM organize_categories WHERE id = ?'
  ).get(categoryId) as { name: string } | undefined;
  if (!parent || !category) throw new Error('整理目录或分类不存在');

  let destinationFolderId = folderId;
  let importRootId = parent.import_root_id;
  let rootPath = parent.path;

  if (destinationRootPath?.trim()) {
    rootPath = path.resolve(destinationRootPath);
    const existingRoot = db.prepare(`
      SELECT id, path, import_root_id
      FROM folders
      WHERE path = ? COLLATE NOCASE
    `).get(rootPath) as {
      id: number;
      path: string;
      import_root_id: number | null;
    } | undefined;

    if (existingRoot) {
      destinationFolderId = existingRoot.id;
      importRootId = existingRoot.import_root_id ?? existingRoot.id;
      if (existingRoot.import_root_id == null) {
        db.prepare('UPDATE folders SET import_root_id = ? WHERE id = ?')
          .run(importRootId, existingRoot.id);
      }
      rootPath = existingRoot.path;
    } else {
      const rootName = path.basename(rootPath) || rootPath;
      const rootResult = db.prepare(`
        INSERT INTO folders (path, name, parent_id, import_root_id)
        VALUES (?, ?, NULL, NULL)
      `).run(rootPath, rootName);
      destinationFolderId = Number(rootResult.lastInsertRowid);
      importRootId = destinationFolderId;
      db.prepare('UPDATE folders SET import_root_id = ? WHERE id = ?')
        .run(importRootId, destinationFolderId);
    }
  }

  const folderPath = path.join(rootPath, category.name);
  const existing = db.prepare(`
    SELECT id, path
    FROM folders
    WHERE path = ? COLLATE NOCASE
  `).get(folderPath) as { id: number; path: string } | undefined;
  if (existing) return { id: existing.id, path: existing.path };

  const result = db.prepare(`
    INSERT INTO folders (path, name, parent_id, import_root_id)
    VALUES (?, ?, ?, ?)
  `).run(folderPath, category.name, destinationFolderId, importRootId);
  return { id: Number(result.lastInsertRowid), path: folderPath };
}

export function updateVideoPath(videoId: number, newPath: string, folderId: number): void {
  const db = getDb();
  const old = db.prepare('SELECT path FROM videos WHERE id = ?').get(videoId) as { path: string } | undefined;
  const tx = db.transaction(() => {
    if (old?.path && old.path.toLowerCase() !== newPath.toLowerCase()) {
      const oldPlayback = db.prepare(`
        SELECT path, position, duration, last_played_at, completed
        FROM playback_history WHERE path = ? COLLATE NOCASE
      `).get(old.path) as PlaybackProgress | undefined;
      const newPlayback = db.prepare(`
        SELECT path, position, duration, last_played_at, completed
        FROM playback_history WHERE path = ? COLLATE NOCASE
      `).get(newPath) as PlaybackProgress | undefined;
      if (oldPlayback) {
        // 目标路径可能残留旧记录，保留更新较近的一条，避免违反 path 主键唯一约束。
        if (!newPlayback || oldPlayback.last_played_at >= newPlayback.last_played_at) {
          db.prepare(`
            INSERT INTO playback_history (path, position, duration, last_played_at, completed)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET
              position = excluded.position,
              duration = COALESCE(excluded.duration, playback_history.duration),
              last_played_at = excluded.last_played_at,
              completed = excluded.completed
          `).run(newPath, oldPlayback.position, oldPlayback.duration, oldPlayback.last_played_at, oldPlayback.completed);
        }
        db.prepare('DELETE FROM playback_history WHERE path = ? COLLATE NOCASE').run(old.path);
      }
    }
    db.prepare(
      `UPDATE videos
       SET path = ?, source_path = COALESCE(source_path, ?), name = ?, folder_id = ?
       WHERE id = ?`
    ).run(newPath, old?.path ?? newPath, path.basename(newPath), folderId, videoId);
  });
  tx();
}
