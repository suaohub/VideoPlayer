import { getDb, isVideosFtsEnabled } from './db';
import * as path from 'path';
import { normalizeThumbnailUrl } from './thumbnail';
import { MediaType } from './media';
import { clearThumbnailFailures } from './thumbnailFailures';
import { escapeSqlLike, extClause, HIDDEN_FOLDERS_CTE, VISIBLE_VIDEO_CONDITION } from './queries/shared';

export * from './queries/playback';
export * from './queries/organize';
export * from './queries/collections';

function buildFtsTrigramQuery(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

// 获取所有标签（含每个标签的视频数量）。可按媒体类型过滤：只统计/返回含该类型文件的标签。
export function getAllTags(mediaType?: MediaType) {
  const db = getDb();
  const { clause, params } = extClause(mediaType);
  if (!clause) {
    return db.prepare(`
      ${HIDDEN_FOLDERS_CTE}
      SELECT t.id, t.name, COUNT(v.id) as count
      FROM tags t
      LEFT JOIN video_tags vt ON t.id = vt.tag_id
      LEFT JOIN videos v ON v.id = vt.video_id AND ${VISIBLE_VIDEO_CONDITION}
      GROUP BY t.id
      ORDER BY count DESC, t.name ASC
    `).all();
  }
  // 按类型过滤：join videos 限定扩展名，只保留 count>0 的标签
  return db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT t.id, t.name, COUNT(v.id) as count
    FROM tags t
    JOIN video_tags vt ON t.id = vt.tag_id
    JOIN videos v ON v.id = vt.video_id AND ${clause} AND ${VISIBLE_VIDEO_CONDITION}
    GROUP BY t.id
    HAVING count > 0
    ORDER BY count DESC, t.name ASC
  `).all(...params);
}

// 获取目录树（所有文件夹，前端自行组装成树）。
// 按类型过滤时：只返回含该类型文件的文件夹 + 其所有祖先（保证树可展开）。
export function getFolderTree(mediaType?: MediaType) {
  const db = getDb();
  const all = db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT id, path, name, parent_id, import_root_id, hidden, locked
    FROM folders
    WHERE id NOT IN (SELECT id FROM hidden_folders)
    ORDER BY path ASC
  `).all() as Array<{ id: number; path: string; name: string; parent_id: number | null; import_root_id: number | null; hidden: number; locked: number; imported_at?: number | null; total_size?: number }>;

  const { clause, params } = extClause(mediaType);
  // 目录排序需要两个聚合字段：目录及子目录媒体的最早导入时间、总大小。
  // 先按直接归属目录聚合，再沿 parent_id 向上累加，避免为每个目录重复扫描视频表。
  const directStats = db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.folder_id as id,
      MIN(v.added_at) as imported_at,
      COALESCE(SUM(v.size), 0) as total_size
    FROM videos v
    WHERE v.folder_id IS NOT NULL
      AND v.folder_id NOT IN (SELECT id FROM hidden_folders)
      AND v.marked_for_deletion = 0
      ${clause ? `AND ${clause}` : ''}
    GROUP BY v.folder_id
  `).all(...params) as Array<{ id: number; imported_at: number | null; total_size: number | null }>;
  const byId = new Map(all.map((f) => [f.id, f]));
  for (const folder of all) {
    folder.imported_at = null;
    folder.total_size = 0;
  }
  for (const stat of directStats) {
    let current: number | null = stat.id;
    while (current != null) {
      const folder = byId.get(current);
      if (!folder) break;
      folder.total_size = (folder.total_size ?? 0) + (stat.total_size ?? 0);
      if (stat.imported_at != null && (folder.imported_at == null || stat.imported_at < folder.imported_at)) {
        folder.imported_at = stat.imported_at;
      }
      current = folder.parent_id;
    }
  }

  if (!clause) return all;

  // 找出直接含该类型文件的文件夹 id
  const withType = db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT DISTINCT v.folder_id as id FROM videos v
    WHERE v.folder_id IS NOT NULL
      AND v.folder_id NOT IN (SELECT id FROM hidden_folders)
      AND v.marked_for_deletion = 0
      AND ${clause}
  `).all(...params) as Array<{ id: number }>;

  const keep = new Set<number>();
  // 沿 parent_id 向上把祖先也纳入
  for (const { id } of withType) {
    let cur: number | null = id;
    while (cur != null && !keep.has(cur)) {
      keep.add(cur);
      cur = byId.get(cur)?.parent_id ?? null;
    }
  }
  return all.filter((f) => keep.has(f.id));
}

// Marked files still occupy disk until physically deleted.
export function getFileAnalysis() {
  const rows = getDb().prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.folder_id AS folderId, LOWER(v.ext) AS ext,
      COALESCE(SUM(MAX(0, COALESCE(v.size, 0))), 0) AS bytes, COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN v.marked_for_deletion = 1 THEN MAX(0, COALESCE(v.size, 0)) ELSE 0 END), 0) AS markedBytes
    FROM videos v WHERE ${VISIBLE_VIDEO_CONDITION}
    GROUP BY v.folder_id, LOWER(v.ext)
  `).all();
  const files = getDb().prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.id, v.name, v.path, v.folder_id AS folderId, LOWER(v.ext) AS ext,
      MAX(0, COALESCE(v.size, 0)) AS bytes, v.marked_for_deletion AS marked
    FROM videos v WHERE ${VISIBLE_VIDEO_CONDITION}
  `).all();
  return { folders: getFolderTree(), rows, files, checkedAt: Date.now() };
}

export type SortBy = 'added' | 'name' | 'size' | 'duration' | 'mtime' | 'random';
export type SortDir = 'asc' | 'desc';

export interface VideoFilter {
  tagIds?: number[];       // 选中的标签
  tagMode?: 'or' | 'and';  // 标签过滤逻辑
  folderId?: number | null; // 单选目录（含子目录，兼容旧调用）
  folderIds?: number[];     // 多选目录（含各自子目录）
  search?: string;          // 文件名搜索
  favorited?: boolean;      // 只显示收藏
  hideFavorited?: boolean;  // 隐藏收藏
  markedForDeletion?: boolean; // 只显示标记删除
  mediaType?: MediaType;    // 媒体类型分类（all/video/audio/text）
  sortBy?: SortBy;          // 排序字段
  sortDir?: SortDir;        // 排序方向
  limit?: number;           // 最多返回的记录数
  offset?: number;          // 分页偏移量
}

// 排序字段 -> SQL 列（白名单，避免注入）
const SORT_COLUMNS: Record<Exclude<SortBy, 'random'>, string> = {
  added: 'v.added_at',
  name: 'v.name COLLATE NOCASE',
  size: 'v.size',
  duration: 'v.duration',
  mtime: 'v.mtime',
};

// 根据过滤条件查询视频列表
export function getVideos(filter: VideoFilter = {}) {
  const db = getDb();
  const { tagIds, tagMode = 'or', folderId, folderIds, search, favorited, hideFavorited, markedForDeletion, mediaType, sortBy: requestedSortBy, sortDir = 'desc', limit, offset } = filter;
  const sortBy = requestedSortBy ?? 'added';
  // 待处理列表未指定排序时，按最近一次标记删除的时间倒序；旧记录没有时间戳时回退到 added_at。
  const sortMarkedForDeletionByMarkedAt = markedForDeletion === true && requestedSortBy == null;
  // 合并单选/多选目录
  const folderIdList = folderIds && folderIds.length > 0
    ? folderIds
    : (folderId != null ? [folderId] : []);

  let sql = `
    ${HIDDEN_FOLDERS_CTE}
    SELECT DISTINCT v.*, voc.category_id as organize_category_id
    FROM videos v
    LEFT JOIN video_organize_categories voc ON voc.video_id = v.id
  `;
  const conditions: string[] = [];
  const params: any[] = [];

  // 隐藏目录及其子目录中的文件不参与任何列表查询。
  conditions.push(VISIBLE_VIDEO_CONDITION);

  // 媒体类型过滤（按扩展名）
  const ext = extClause(mediaType);
  if (ext.clause) {
    conditions.push(ext.clause);
    params.push(...ext.params);
  }

  // 收藏过滤
  if (favorited === true) {
    conditions.push(`v.favorited = 1`);
  } else if (hideFavorited === true) {
    conditions.push(`v.favorited = 0`);
  }

  // 删除标记过滤
  if (markedForDeletion === true) {
    conditions.push(`v.marked_for_deletion = 1`);
  } else if (markedForDeletion === false) {
    // 默认不显示已标记删除的视频
    conditions.push(`v.marked_for_deletion = 0`);
  }

  // 标签过滤
  if (tagIds && tagIds.length > 0) {
    if (tagMode === 'and') {
      // AND：视频必须包含所有选中标签
      sql += ` JOIN video_tags vt ON v.id = vt.video_id`;
      conditions.push(`vt.tag_id IN (${tagIds.map(() => '?').join(',')})`);
      params.push(...tagIds);
    } else {
      // OR：视频包含任一选中标签
      sql += ` JOIN video_tags vt ON v.id = vt.video_id`;
      conditions.push(`vt.tag_id IN (${tagIds.map(() => '?').join(',')})`);
      params.push(...tagIds);
    }
  }

  // 目录过滤（含子目录：用路径前缀匹配）。多选时任一目录命中即可（OR）。
  if (folderIdList.length > 0) {
    const placeholders = folderIdList.map(() => '?').join(',');
    const rows = db.prepare(`SELECT path FROM folders WHERE id IN (${placeholders})`).all(...folderIdList) as Array<{ path: string }>;
    if (rows.length > 0) {
      // 用子查询按路径前缀匹配所有选中目录及其子目录，避免与标签 join 冲突（Windows 盘符大小写兼容）
      const ors = rows.map(() => `(path = ? COLLATE NOCASE OR path LIKE ? ESCAPE '!')`).join(' OR ');
      conditions.push(`v.folder_id IN (SELECT id FROM folders WHERE ${ors})`);
      for (const r of rows) params.push(r.path, escapeSqlLike(r.path + path.sep) + '%');
    }
  }

  // 文件名搜索：3 个及以上 Unicode 码点优先走 FTS5 trigram 索引，短词（含 2 个 emoji 等代理对）回退安全转义 LIKE。
  const trimmedSearch = search?.trim() ?? '';
  if (trimmedSearch) {
    if (Array.from(trimmedSearch).length >= 3 && isVideosFtsEnabled()) {
      conditions.push(`v.id IN (SELECT rowid FROM videos_fts WHERE videos_fts MATCH ?)`);
      params.push(buildFtsTrigramQuery(trimmedSearch));
    } else {
      conditions.push(`v.name LIKE ? ESCAPE '!'`);
      params.push(`%${escapeSqlLike(trimmedSearch)}%`);
    }
  }

  if (conditions.length > 0) {
    sql += ` WHERE ` + conditions.join(' AND ');
  }

  // AND 模式需要 group by + having 保证包含全部标签
  if (tagIds && tagIds.length > 0 && tagMode === 'and') {
    sql += ` GROUP BY v.id HAVING COUNT(DISTINCT vt.tag_id) = ?`;
    params.push(tagIds.length);
  }

  // 排序
  if (sortMarkedForDeletionByMarkedAt) {
    sql += ` ORDER BY COALESCE(v.marked_for_deletion_at, v.added_at) DESC, v.id DESC`;
  } else if (sortBy === 'random') {
    sql += ` ORDER BY RANDOM()`;
  } else {
    const col = SORT_COLUMNS[sortBy];
    const dir = sortDir === 'asc' ? 'ASC' : 'DESC';
    sql += ` ORDER BY ${col} ${dir}`;
  }

  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100000, Math.floor(limit as number))) : null;
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset as number)) : null;
  if (safeLimit != null) {
    sql += ` LIMIT ?`;
    params.push(safeLimit);
    if (safeOffset != null && safeOffset > 0) {
      sql += ` OFFSET ?`;
      params.push(safeOffset);
    }
  }

  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map((row) => ({
    ...row,
    thumbnail_path: normalizeThumbnailUrl(row.thumbnail_path),
  }));
}

// 获取视频总数（可按媒体类型过滤）
export function getVideoCount(mediaType?: MediaType): number {
  const db = getDb();
  const { clause, params } = extClause(mediaType);
  const sql = `
    ${HIDDEN_FOLDERS_CTE}
    SELECT COUNT(*) as c
    FROM videos v
    WHERE ${VISIBLE_VIDEO_CONDITION}
      AND v.marked_for_deletion = 0${clause ? ` AND ${clause}` : ''}
  `;
  return (db.prepare(sql).get(...params) as { c: number }).c;
}

// 获取用户主动隐藏的目录。这里只返回显式隐藏的目录，子目录由查询时递归隐藏。
export function getHiddenFolders() {
  const db = getDb();
  return db.prepare(`
    SELECT f.id, f.path, f.name, f.parent_id, f.import_root_id, 1 as hidden
    FROM folders f
    LEFT JOIN hidden_folder_paths h ON h.path = f.path
    WHERE f.hidden = 1 OR h.path IS NOT NULL
    ORDER BY f.path COLLATE NOCASE
  `).all();
}

export function setFolderHidden(folderId: number, hidden: boolean) {
  const db = getDb();
  const folder = db.prepare('SELECT path FROM folders WHERE id = ?')
    .get(folderId) as { path: string } | undefined;
  if (!folder) throw new Error('目录不存在');

  const tx = db.transaction(() => {
    db.prepare('UPDATE folders SET hidden = ? WHERE id = ?')
      .run(hidden ? 1 : 0, folderId);
    if (hidden) {
      db.prepare(`
        INSERT OR REPLACE INTO hidden_folder_paths (path, hidden_at)
        VALUES (?, ?)
      `).run(folder.path, Date.now());
    } else {
      db.prepare('DELETE FROM hidden_folder_paths WHERE path = ?').run(folder.path);
    }
  });
  tx();
}

export function setFolderLocked(folderId: number, locked: boolean) {
  const result = getDb().prepare('UPDATE folders SET locked = ? WHERE id = ?').run(locked ? 1 : 0, folderId);
  if (result.changes === 0) throw new Error('目录不存在');
}

export function isFolderLocked(folderId: number): boolean {
  const folder = getDb().prepare('SELECT path FROM folders WHERE id = ?').get(folderId) as { path: string } | undefined;
  if (!folder) return false;
  const target = folder.path.replace(/[\\/]+$/, '').toLowerCase();
  const locked = getDb().prepare('SELECT path FROM folders WHERE locked = 1').all() as Array<{ path: string }>;
  return locked.some((item) => {
    const root = item.path.replace(/[\\/]+$/, '').toLowerCase();
    return target === root || target.startsWith(`${root}\\`) || target.startsWith(`${root}/`);
  });
}

// 级联删除目录：删除该目录 + 所有子目录 + 其中的视频记录 + video_tags 关联，
// 并清理因此变空的标签。返回被删视频的缩略图 URL（供调用方删除文件）。
// 用子查询而非 IN (id列表)，避免视频过多时超过 SQLite 变量上限（999）。
export function deleteFolderCascade(folderId: number, clearPlaybackHistory = false): { thumbnailUrls: string[]; videoCount: number } {
  const db = getDb();
  const folder = db.prepare('SELECT path FROM folders WHERE id = ?').get(folderId) as { path: string } | undefined;
  if (!folder) return { thumbnailUrls: [], videoCount: 0 };

  const like = (folder.path + path.sep).replace(/[!%_]/g, value => '!' + value) + '%';
  const subtreeFilter = `folder_id IN (SELECT id FROM folders WHERE path = ? OR path LIKE ? ESCAPE '!')`;

  // 删除前先收集缩略图 URL
  const rows = db.prepare(
    `SELECT path, thumbnail_path FROM videos WHERE ${subtreeFilter}`
  ).all(folder.path, like) as { path: string; thumbnail_path: string | null }[];
  const thumbnailUrls = rows.map((r) => r.thumbnail_path).filter(Boolean) as string[];

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM video_tags WHERE video_id IN (SELECT id FROM videos WHERE ${subtreeFilter})`)
      .run(folder.path, like);
    db.prepare(`DELETE FROM video_organize_categories WHERE video_id IN (SELECT id FROM videos WHERE ${subtreeFilter})`)
      .run(folder.path, like);
    if (clearPlaybackHistory) {
      db.prepare(`DELETE FROM playback_history WHERE path IN (SELECT path FROM videos WHERE ${subtreeFilter})`)
        .run(folder.path, like);
    }
    db.prepare(`DELETE FROM videos WHERE ${subtreeFilter}`).run(folder.path, like);
    db.prepare("DELETE FROM hidden_folder_paths WHERE path = ? OR path LIKE ? ESCAPE '!'").run(folder.path, like);
    // 先解除自引用 parent_id，确保开启 PRAGMA foreign_keys = ON 后批量删子树不会触发外键冲突。
    db.prepare(`
      UPDATE folders
      SET parent_id = NULL
      WHERE path = ? OR path LIKE ? ESCAPE '!'
         OR parent_id IN (SELECT id FROM folders WHERE path = ? OR path LIKE ? ESCAPE '!')
    `).run(folder.path, like, folder.path, like);
    db.prepare(`DELETE FROM folders WHERE path = ? OR path LIKE ? ESCAPE '!'`).run(folder.path, like);
    // 清理孤儿标签（不再被任何视频引用）
    db.prepare(`DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM video_tags)`).run();
  });
  tx();

  clearThumbnailFailures(rows.map(row => row.path));

  return { thumbnailUrls, videoCount: rows.length };
}

export interface FolderDeleteTarget {
  id: number;
  path: string;
  name: string;
  parent_id: number | null;
}

// 获取批量删除目录所需的路径信息。实际磁盘删除由主进程执行。
export function getFolderDeleteTargets(folderIds: number[]): FolderDeleteTarget[] {
  const ids = folderIds.filter((id) => Number.isInteger(id));
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  return getDb().prepare(`
    SELECT id, path, name, parent_id
    FROM folders
    WHERE id IN (${placeholders})
  `).all(...ids) as FolderDeleteTarget[];
}

// 删除标签：仅移除标签本身及其与视频的关联，视频与缩略图保留。
export function deleteTag(tagId: number): void {
  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM video_tags WHERE tag_id = ?').run(tagId);
    db.prepare('DELETE FROM tags WHERE id = ?').run(tagId);
  });
  tx();
}

// 设置读写
export function getSetting(key: string): string | null {
  const db = getDb();
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string) {
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}

// 切换视频收藏状态
export function toggleFavorite(videoId: number): { favorited: boolean } {
  const db = getDb();
  const row = db.prepare('SELECT favorited FROM videos WHERE id = ?').get(videoId) as { favorited: number } | undefined;
  if (!row) throw new Error('Video not found');
  const newState = row.favorited === 1 ? 0 : 1;
  db.prepare('UPDATE videos SET favorited = ? WHERE id = ?').run(newState, videoId);
  return { favorited: newState === 1 };
}

// 获取收藏视频总数
export function getFavoritedCount(mediaType?: MediaType): number {
  const db = getDb();
  const { clause, params } = extClause(mediaType);
  return (db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT COUNT(*) as c
    FROM videos v
    WHERE v.favorited = 1
      AND v.marked_for_deletion = 0
      AND ${VISIBLE_VIDEO_CONDITION}
      ${clause ? ` AND ${clause}` : ''}
  `).get(...params) as { c: number }).c;
}

// 批量取消收藏
export function batchUnfavorite(videoIds: number[]): void {
  if (videoIds.length === 0) return;
  const db = getDb();
  const placeholders = videoIds.map(() => '?').join(',');
  db.prepare(`UPDATE videos SET favorited = 0 WHERE id IN (${placeholders})`).run(...videoIds);
}

// 切换视频删除标记状态
export function toggleMarkedForDeletion(videoId: number): { marked: boolean } {
  const db = getDb();
  const row = db.prepare('SELECT marked_for_deletion FROM videos WHERE id = ?').get(videoId) as { marked_for_deletion: number } | undefined;
  if (!row) throw new Error('Video not found');
  const newState = row.marked_for_deletion === 1 ? 0 : 1;
  db.prepare('UPDATE videos SET marked_for_deletion = ?, marked_for_deletion_at = ? WHERE id = ?')
    .run(newState, newState === 1 ? Date.now() : null, videoId);
  return { marked: newState === 1 };
}

// 获取标记删除视频总数
export function getMarkedForDeletionCount(): number {
  const db = getDb();
  return (db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT COUNT(*) as c
    FROM videos v
    WHERE v.marked_for_deletion = 1 AND ${VISIBLE_VIDEO_CONDITION}
  `).get() as { c: number }).c;
}

// 健康中心所需的轻量数据库快照。路径和缩略图实际是否可用由主进程检查，
// 这样查询层不直接触碰文件系统，也不会在健康检查时修改任何记录。
export interface LibraryHealthVideoRecord {
  path: string;
  size: number | null;
  ext: string | null;
  thumbnail_path: string | null;
}

export interface LibraryHealthDatabaseSnapshot {
  totalFiles: number;
  totalBytes: number;
  missingThumbnails: number;
  markedForDeletion: number;
  markedForDeletionBytes: number;
  organizePending: number;
  orphanVideoRecords: number;
  emptyFolders: number;
  videos: LibraryHealthVideoRecord[];
}

/**
 * 返回媒体库健康检查的数据库侧统计。该函数是只读的；主进程会在此基础上
 * 逐条检查路径存在性，并区分未挂载盘和单个文件丢失。
 */
export function getLibraryHealthDatabaseSnapshot(): LibraryHealthDatabaseSnapshot {
  const db = getDb();
  const videoExt = extClause('video', 'v.ext');
  const summary = db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT
      COUNT(v.id) AS totalFiles,
      COALESCE(SUM(CASE WHEN v.size > 0 AND LOWER(COALESCE(v.ext, '')) <> '.comic' THEN v.size ELSE 0 END), 0) AS totalBytes,
      COALESCE(SUM(CASE WHEN v.marked_for_deletion = 1 THEN 1 ELSE 0 END), 0) AS markedForDeletion,
      COALESCE(SUM(CASE WHEN v.marked_for_deletion = 1 AND v.size > 0 AND LOWER(COALESCE(v.ext, '')) <> '.comic' THEN v.size ELSE 0 END), 0) AS markedForDeletionBytes,
      COALESCE(SUM(CASE WHEN voc.category_id IS NOT NULL AND v.marked_for_deletion = 0 AND v.folder_id IS NOT NULL AND ${videoExt.clause} THEN 1 ELSE 0 END), 0) AS organizePending,
      COALESCE(SUM(CASE WHEN v.folder_id IS NOT NULL AND f.id IS NULL THEN 1 ELSE 0 END), 0) AS orphanVideoRecords
    FROM videos v
    LEFT JOIN folders f ON f.id = v.folder_id
    LEFT JOIN video_organize_categories voc ON voc.video_id = v.id
    WHERE ${VISIBLE_VIDEO_CONDITION}
  `).get(...videoExt.params) as {
    totalFiles: number;
    totalBytes: number;
    markedForDeletion: number;
    markedForDeletionBytes: number;
    organizePending: number;
    orphanVideoRecords: number;
  };

  // 仅统计叶子目录中的空目录，避免把正常的目录树父节点误报为问题。
  const emptyFolders = (db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT COUNT(*) AS c
    FROM folders f
    WHERE f.id NOT IN (SELECT id FROM hidden_folders)
      AND NOT EXISTS (SELECT 1 FROM folders child WHERE child.parent_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.folder_id = f.id)
  `).get() as { c: number }).c;

  const missingThumbnails = (db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT COUNT(*) AS c
    FROM videos v
    WHERE ${VISIBLE_VIDEO_CONDITION}
      AND ${videoExt.clause}
      AND (v.thumbnail_path IS NULL OR v.thumbnail_path = '')
  `).get(...videoExt.params) as { c: number }).c;

  const videos = db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.path, v.size, v.ext, v.thumbnail_path
    FROM videos v
    WHERE ${VISIBLE_VIDEO_CONDITION}
    ORDER BY v.id ASC
  `).all() as LibraryHealthVideoRecord[];

  return {
    totalFiles: Number(summary.totalFiles) || 0,
    totalBytes: Number(summary.totalBytes) || 0,
    missingThumbnails: Number(missingThumbnails) || 0,
    markedForDeletion: Number(summary.markedForDeletion) || 0,
    markedForDeletionBytes: Number(summary.markedForDeletionBytes) || 0,
    organizePending: Number(summary.organizePending) || 0,
    orphanVideoRecords: Number(summary.orphanVideoRecords) || 0,
    emptyFolders: Number(emptyFolders) || 0,
    videos,
  };
}

// Merge results carry a snapshot; never mark a different file after a library move or reindex.
export function markMergedSourcesForDeletion(sources: { id: number; path: string }[]): number {
  const db = getDb();
  const mark = db.prepare(`UPDATE videos SET marked_for_deletion = 1, marked_for_deletion_at = ?
    WHERE id = ? AND path = ? AND marked_for_deletion = 0`);
  const now = Date.now();
  return db.transaction(() => sources.reduce((count, source) => count + mark.run(now, source.id, source.path).changes, 0))();
}

// 批量恢复（取消删除标记）
export function batchUnmarkForDeletion(videoIds: number[]): void {
  if (videoIds.length === 0) return;
  const db = getDb();
  const placeholders = videoIds.map(() => '?').join(',');
  db.prepare(`UPDATE videos SET marked_for_deletion = 0, marked_for_deletion_at = NULL WHERE id IN (${placeholders})`).run(...videoIds);
}

// 获取批量永久删除所需的文件目标。实际文件删除由主进程完成，
// 只有物理删除成功后才应调用 deleteVideoRecords 清理库内记录。
export interface VideoDeleteTarget {
  id: number;
  path: string;
  thumbnail_path: string | null;
  folder_id: number | null;
  folder_path: string | null;
  /** 导入根目录不应因删除最后一个文件而被移除，避免丢失已配置的媒体库入口。 */
  folder_is_import_root: number;
}

export function getVideoDeleteTargets(videoIds: number[]): VideoDeleteTarget[] {
  if (videoIds.length === 0) return [];
  const db = getDb();
  const placeholders = videoIds.map(() => '?').join(',');
  return db.prepare(
    `SELECT
       v.id,
       v.path,
       v.thumbnail_path,
       v.folder_id,
       f.path AS folder_path,
       CASE WHEN f.id = f.import_root_id THEN 1 ELSE 0 END AS folder_is_import_root
     FROM videos v
     LEFT JOIN folders f ON f.id = v.folder_id
     WHERE v.id IN (${placeholders})`
  ).all(...videoIds) as VideoDeleteTarget[];
}

export interface UnfavoritedFileCandidate {
  id: number;
  path: string;
  thumbnail_path: string | null;
}

// 获取目录及其子目录内未收藏的文件，包含音频、小说和漫画目录记录。
export function getUnfavoritedFileCandidatesInFolder(folderId: number): UnfavoritedFileCandidate[] {
  const db = getDb();
  const folder = db.prepare('SELECT path FROM folders WHERE id = ?').get(folderId) as { path: string } | undefined;
  if (!folder) return [];

  const like = escapeSqlLike(folder.path + path.sep) + '%';
  return db.prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT v.id, v.path, v.thumbnail_path
    FROM videos v
    WHERE v.favorited = 0
      AND ${VISIBLE_VIDEO_CONDITION}
      AND v.folder_id IN (
        SELECT id FROM folders WHERE path = ? OR path LIKE ? ESCAPE '!'
      )
    ORDER BY v.path COLLATE NOCASE
  `).all(folder.path, like) as UnfavoritedFileCandidate[];
}

// 仅移除数据库记录，磁盘文件由主进程在确认实际删除成功后再清理。
export function deleteVideoRecords(videoIds: number[]): { thumbnailUrls: string[]; deletedCount: number } {
  if (videoIds.length === 0) return { thumbnailUrls: [], deletedCount: 0 };
  const db = getDb();
  const thumbnailUrls: string[] = [];
  const deletedPaths: string[] = [];
  let deletedCount = 0;

  const tx = db.transaction(() => {
    for (let offset = 0; offset < videoIds.length; offset += 500) {
      const batch = videoIds.slice(offset, offset + 500);
      const placeholders = batch.map(() => '?').join(',');
      const rows = db.prepare(
        `SELECT path, thumbnail_path FROM videos WHERE id IN (${placeholders})`
      ).all(...batch) as { path: string; thumbnail_path: string | null }[];
      deletedPaths.push(...rows.map(row => row.path));
      thumbnailUrls.push(...rows.map((row) => row.thumbnail_path).filter(Boolean) as string[]);

      db.prepare(`DELETE FROM video_tags WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM video_organize_categories WHERE video_id IN (${placeholders})`).run(...batch);
      db.prepare(`DELETE FROM playback_history WHERE path IN (SELECT path FROM videos WHERE id IN (${placeholders}))`).run(...batch);
      const result = db.prepare(`DELETE FROM videos WHERE id IN (${placeholders})`).run(...batch);
      deletedCount += result.changes;
    }
    db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM video_tags)').run();
  });
  tx();

  clearThumbnailFailures(deletedPaths);
  return { thumbnailUrls, deletedCount };
}

// 导出标记删除的视频文件名列表
export function exportMarkedForDeletionList(): string[] {
  const db = getDb();
  const rows = db.prepare(
    `
      ${HIDDEN_FOLDERS_CTE}
      SELECT v.name
      FROM videos v
      WHERE v.marked_for_deletion = 1
        AND ${VISIBLE_VIDEO_CONDITION}
      ORDER BY COALESCE(v.marked_for_deletion_at, v.added_at) DESC, v.id DESC
    `
  ).all() as { name: string }[];
  return rows.map((r) => r.name);
}
