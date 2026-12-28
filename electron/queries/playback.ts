import { getDb } from '../db';
import { normalizeThumbnailUrl } from '../thumbnail';
import { extsForType } from '../media';
import { HIDDEN_FOLDERS_CTE, VISIBLE_VIDEO_CONDITION } from './shared';

// ---------- 播放历史、断点与片头片尾跳过标记 ----------

export interface PlaybackProgress {
  path: string;
  position: number;
  duration: number | null;
  last_played_at: number;
  completed: number;
}

export interface RecentPlayback extends PlaybackProgress {
  // 视频记录可能在移动磁盘未挂载/重新扫描期间暂时不存在，因此这些字段允许为空。
  id: number | null;
  video_id: number | null;
  name: string | null;
  ext: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number | null;
  thumbnail_path: string | null;
  folder_id: number | null;
  added_at: number | null;
  mtime: number | null;
  favorited: number | null;
  marked_for_deletion: number | null;
  marked_for_deletion_at: number | null;
  organize_category_id: number | null;
}

function normalizePlaybackPosition(position: number): number {
  if (!Number.isFinite(position) || position < 0) return 0;
  return position;
}

function normalizePlaybackDuration(duration: number | null | undefined): number | null {
  if (duration == null || !Number.isFinite(duration) || duration <= 0) return null;
  return duration;
}

/**
 * 保存一条按文件路径索引的播放断点。该函数供 mpv 播放器和应用内 video 播放器共用。
 * 位置/时长会被限制为有限的非负数，避免异常 IPC 数据污染数据库。
 */
export function savePlaybackProgress(
  filePath: string,
  position: number,
  duration?: number | null,
  completed?: boolean,
  playedAt = Date.now(),
): PlaybackProgress {
  const pathValue = typeof filePath === 'string' ? filePath.trim() : '';
  if (!pathValue) throw new Error('播放路径不能为空');

  const safePosition = normalizePlaybackPosition(position);
  const safeDuration = normalizePlaybackDuration(duration);
  const db = getDb();
  const existing = db.prepare('SELECT duration, completed FROM playback_history WHERE path = ? COLLATE NOCASE')
    .get(pathValue) as { duration: number | null; completed: number } | undefined;
  const effectiveDuration = safeDuration ?? normalizePlaybackDuration(existing?.duration);
  const safePlayedAt = Number.isFinite(playedAt) && playedAt > 0 ? Math.floor(playedAt) : Date.now();
  const isCompleted = completed === true
    || (completed !== false && existing?.completed === 1 && safePosition <= 1)
    || (completed !== false && effectiveDuration != null && effectiveDuration > 0 && safePosition >= Math.max(0, effectiveDuration - 1));
  db.prepare(`
    INSERT INTO playback_history (path, position, duration, last_played_at, completed)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      position = excluded.position,
      duration = COALESCE(excluded.duration, playback_history.duration),
      last_played_at = excluded.last_played_at,
      completed = excluded.completed
  `).run(pathValue, safePosition, safeDuration, safePlayedAt, isCompleted ? 1 : 0);

  return {
    path: pathValue,
    position: safePosition,
    duration: effectiveDuration,
    last_played_at: safePlayedAt,
    completed: isCompleted ? 1 : 0,
  };
}

/** 根据视频 id 保存断点，供渲染进程调用。 */
export function savePlaybackProgressForVideo(
  videoId: number,
  position: number,
  duration?: number | null,
  completed?: boolean,
): PlaybackProgress | null {
  if (!Number.isInteger(videoId) || videoId <= 0) return null;
  const row = getDb().prepare('SELECT path FROM videos WHERE id = ?').get(videoId) as { path: string } | undefined;
  if (!row?.path) return null;
  return savePlaybackProgress(row.path, position, duration, completed);
}

/** 根据路径读取视频 id 及收藏/标删状态，供 mpv 播放器内快捷操作使用。 */
export function getVideoStatusByPath(filePath: string): { id: number; favorited: boolean; marked: boolean } | null {
  const pathValue = typeof filePath === 'string' ? filePath.trim() : '';
  if (!pathValue) return null;
  const row = getDb().prepare(`
    SELECT id, favorited, marked_for_deletion
    FROM videos
    WHERE path = ? COLLATE NOCASE
  `).get(pathValue) as { id: number; favorited: number | null; marked_for_deletion: number | null } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    favorited: row.favorited === 1,
    marked: row.marked_for_deletion === 1,
  };
}

/** 根据路径读取断点；路径不存在时返回 null。 */
export function getPlaybackProgress(filePath: string): PlaybackProgress | null {
  const pathValue = typeof filePath === 'string' ? filePath.trim() : '';
  if (!pathValue) return null;
  const row = getDb().prepare(`
    SELECT path, position, duration, last_played_at, completed
    FROM playback_history
    WHERE path = ? COLLATE NOCASE
  `).get(pathValue) as PlaybackProgress | undefined;
  return row ?? null;
}

/** 根据视频 id 读取断点，方便概览/卡片直接使用。 */
export function getPlaybackProgressForVideo(videoId: number): PlaybackProgress | null {
  if (!Number.isInteger(videoId) || videoId <= 0) return null;
  const row = getDb().prepare(`
    SELECT p.path, p.position, p.duration, p.last_played_at, p.completed
    FROM playback_history p
    JOIN videos v ON v.path = p.path COLLATE NOCASE
    WHERE v.id = ?
  `).get(videoId) as PlaybackProgress | undefined;
  return row ?? null;
}

/** 获取最近播放记录，按最近更新时间倒序。 */
export function getRecentPlayback(limit = 20): RecentPlayback[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 20;
  const resumableExts = [...extsForType('video'), ...extsForType('audio'), ...extsForType('text'), ...extsForType('comic')];
  const timedMediaExts = [...extsForType('video'), ...extsForType('audio')];
  const rows = getDb().prepare(`
    ${HIDDEN_FOLDERS_CTE}
    SELECT
      p.path,
      p.position,
      COALESCE(p.duration, v.duration) AS duration,
      p.last_played_at,
      p.completed,
      v.id AS id,
      v.id AS video_id,
      v.name,
      v.ext,
      v.size,
      v.width,
      v.height,
      v.aspect_ratio,
      v.video_codec,
      v.video_bit_depth,
      v.audio_codec,
      v.audio_channels,
      v.audio_channel_layout,
      v.thumbnail_path,
      v.folder_id,
      v.added_at,
      v.mtime,
      v.favorited,
      v.marked_for_deletion,
      v.marked_for_deletion_at,
      voc.category_id AS organize_category_id
    FROM playback_history p
    JOIN videos v ON v.path = p.path COLLATE NOCASE
    LEFT JOIN video_organize_categories voc ON voc.video_id = v.id
    WHERE p.completed = 0
      AND ${VISIBLE_VIDEO_CONDITION}
      AND v.marked_for_deletion = 0
      AND LOWER(v.ext) IN (${resumableExts.map(() => '?').join(',')})
      AND (
        (LOWER(v.ext) IN (${timedMediaExts.map(() => '?').join(',')}) AND p.position > 5)
        OR (LOWER(v.ext) IN (${[...extsForType('text'), ...extsForType('comic')].map(() => '?').join(',')}) AND p.position > 0)
      )
    ORDER BY p.last_played_at DESC
    LIMIT ?
  `).all(...resumableExts, ...timedMediaExts, ...extsForType('text'), ...extsForType('comic'), safeLimit) as RecentPlayback[];
  return rows.map((row) => ({
    ...row,
    thumbnail_path: row.thumbnail_path ? normalizeThumbnailUrl(row.thumbnail_path) : null,
  }));
}

/** 返回所有已有播放/阅读记录的媒体路径，用于「未看过」筛选。 */
export function getPlayedMediaPaths(): string[] {
  const rows = getDb().prepare(`
    SELECT path FROM playback_history
    WHERE completed = 1 OR position > 0
  `).all() as Array<{ path: string }>;
  return rows.map((row) => row.path);
}

/** 清除全部播放记录及小说/漫画断点。 */
export function clearPlaybackHistory(): { deletedCount: number } {
  const db = getDb();
  return db.transaction(() => {
    const deletedCount = db.prepare('DELETE FROM playback_history').run().changes;
    db.prepare("DELETE FROM settings WHERE key GLOB 'reader:pos:*' OR key GLOB 'comic:pos:*'").run();
    return { deletedCount };
  })();
}

export function clearPlaybackProgress(filePath: string): void {
  const pathValue = typeof filePath === 'string' ? filePath.trim() : '';
  if (!pathValue) return;
  getDb().prepare('DELETE FROM playback_history WHERE path = ? COLLATE NOCASE').run(pathValue);
}

export function clearPlaybackProgressForVideo(videoId: number): void {
  if (!Number.isInteger(videoId) || videoId <= 0) return;
  getDb().prepare(`
    DELETE FROM playback_history
    WHERE path IN (SELECT path FROM videos WHERE id = ?)
  `).run(videoId);
}

export interface VideoSkipMarkerRow {
  path: string;
  intro_sec: number;
  outro_sec: number;
  updated_at: number;
}

export function getVideoSkipMarker(filePath: string): VideoSkipMarkerRow | null {
  const pathValue = typeof filePath === 'string' ? filePath.trim() : '';
  if (!pathValue) return null;
  const row = getDb().prepare(`
    SELECT path, intro_sec, outro_sec, updated_at
    FROM video_skip_markers
    WHERE path = ? COLLATE NOCASE
  `).get(pathValue) as VideoSkipMarkerRow | undefined;
  return row ?? null;
}

export function getVideoSkipMarkersByPaths(paths: string[]): Record<string, VideoSkipMarkerRow> {
  const result: Record<string, VideoSkipMarkerRow> = {};
  if (!Array.isArray(paths) || paths.length === 0) return result;
  const stmt = getDb().prepare(`
    SELECT path, intro_sec, outro_sec, updated_at
    FROM video_skip_markers
    WHERE path = ? COLLATE NOCASE
  `);
  for (const rawPath of paths) {
    const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!trimmed) continue;
    const row = stmt.get(trimmed) as VideoSkipMarkerRow | undefined;
    if (row) result[trimmed] = row;
  }
  return result;
}

export function saveVideoSkipMarkers(
  entries: Array<{ path: string; introSec: number; outroSec: number }>,
): { savedCount: number } {
  if (!Array.isArray(entries) || entries.length === 0) return { savedCount: 0 };
  const db = getDb();
  const now = Date.now();
  const upsert = db.prepare(`
    INSERT INTO video_skip_markers (path, intro_sec, outro_sec, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      intro_sec = excluded.intro_sec,
      outro_sec = excluded.outro_sec,
      updated_at = excluded.updated_at
  `);
  const remove = db.prepare('DELETE FROM video_skip_markers WHERE path = ? COLLATE NOCASE');
  let savedCount = 0;
  db.transaction(() => {
    for (const entry of entries) {
      const p = typeof entry?.path === 'string' ? entry.path.trim() : '';
      if (!p) continue;
      const intro = Number.isFinite(entry.introSec) && entry.introSec > 0.05 ? Number(entry.introSec.toFixed(2)) : 0;
      const outro = Number.isFinite(entry.outroSec) && entry.outroSec > 0.05 ? Number(entry.outroSec.toFixed(2)) : 0;
      if (intro <= 0 && outro <= 0) {
        remove.run(p);
      } else {
        upsert.run(p, intro, outro, now);
        savedCount += 1;
      }
    }
  })();
  return { savedCount };
}

export function clearVideoSkipMarkers(paths: string[]): { deletedCount: number } {
  if (!Array.isArray(paths) || paths.length === 0) return { deletedCount: 0 };
  const db = getDb();
  const remove = db.prepare('DELETE FROM video_skip_markers WHERE path = ? COLLATE NOCASE');
  let deletedCount = 0;
  db.transaction(() => {
    for (const rawPath of paths) {
      const p = typeof rawPath === 'string' ? rawPath.trim() : '';
      if (!p) continue;
      deletedCount += remove.run(p).changes;
    }
  })();
  return { deletedCount };
}
