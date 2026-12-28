import Database from 'better-sqlite3';
import { app } from 'electron';
import { join } from 'path';
import { VIDEO_EXTS } from './media';

// 视频记录类型
export interface VideoRecord {
  id: number;
  path: string;
  source_path: string | null;
  name: string;
  ext: string;
  size: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  aspect_ratio: number | null;
  thumbnail_path: string | null;
  folder_id: number | null;
  added_at: number;
  mtime: number;
  favorited: number;
  marked_for_deletion: number;
  marked_for_deletion_at: number | null;
  video_codec: string | null;
  video_bit_depth: number | null;
  audio_codec: string | null;
  audio_channels: number | null;
  audio_channel_layout: string | null;
  metadata_scanned_at: number | null;
}

// 文件夹记录类型（原始目录树）
export interface FolderRecord {
  id: number;
  path: string;
  name: string;
  parent_id: number | null;
  import_root_id: number | null;
  hidden: number;
}

let db: Database.Database;
let dbFilePath = '';
let videosFtsReady = false;

export function getDatabasePath(): string {
  return dbFilePath || join(app.getPath('userData'), 'videoplayer.db');
}

export function isVideosFtsEnabled(): boolean {
  return videosFtsReady;
}

export function closeDatabase(): void {
  if (db && db.open) {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // best effort checkpoint before closing
    }
    db.close();
  }
}

// 初始化数据库
export function initDatabase(): Database.Database {
  dbFilePath = join(app.getPath('userData'), 'videoplayer.db');
  console.log('[db] Database path:', dbFilePath);

  db = new Database(dbFilePath);
  db.pragma('journal_mode = WAL'); // 提升并发写入性能
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');

  // 文件夹表：保存原始目录树结构
  db.exec(`
    CREATE TABLE IF NOT EXISTS folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      parent_id INTEGER,
      import_root_id INTEGER,
      hidden INTEGER DEFAULT 0,
      locked INTEGER DEFAULT 0,
      FOREIGN KEY (parent_id) REFERENCES folders(id)
    );
  `);

  // 视频表
  db.exec(`
    CREATE TABLE IF NOT EXISTS videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE NOT NULL,
      source_path TEXT,
      name TEXT NOT NULL,
      ext TEXT,
      size INTEGER,
      duration REAL,
      width INTEGER,
      height INTEGER,
      aspect_ratio REAL,
      thumbnail_path TEXT,
      folder_id INTEGER,
      added_at INTEGER,
      mtime INTEGER,
      favorited INTEGER DEFAULT 0,
      marked_for_deletion INTEGER DEFAULT 0,
      marked_for_deletion_at INTEGER,
      FOREIGN KEY (folder_id) REFERENCES folders(id)
    );
  `);

  // 标签表（扁平化子文件夹名）
  db.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL
    );
  `);

  // 视频-标签多对多关系
  db.exec(`
    CREATE TABLE IF NOT EXISTS video_tags (
      video_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (video_id, tag_id),
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
  `);

  // 独立保存隐藏目录路径，避免目录记录刷新或重建后丢失隐藏状态。
  db.exec(`
    CREATE TABLE IF NOT EXISTS hidden_folder_paths (
      path TEXT PRIMARY KEY COLLATE NOCASE NOT NULL,
      hidden_at INTEGER NOT NULL
    );
  `);

  // 整理分类：每个视频最多关联一个分类，和扫描得到的原始标签分开保存。
  db.exec(`
    CREATE TABLE IF NOT EXISTS organize_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      sort_order INTEGER DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
      enabled_at INTEGER
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS video_organize_categories (
      video_id INTEGER PRIMARY KEY,
      category_id INTEGER NOT NULL,
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES organize_categories(id) ON DELETE CASCADE
    );
  `);

  // 早期版本允许给音频、小说和漫画打上视频整理分类，恢复这些记录的正常显示。
  const videoExtensions = [...VIDEO_EXTS];
  const clearedCategories = db.prepare(`
    DELETE FROM video_organize_categories
    WHERE video_id IN (
      SELECT id FROM videos
      WHERE LOWER(COALESCE(ext, '')) NOT IN (${videoExtensions.map(() => '?').join(',')})
    )
  `).run(...videoExtensions).changes;
  if (clearedCategories > 0) console.log('[db] Cleared non-video organize categories:', clearedCategories);

  // 设置表（主题、全屏模式等偏好）
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  // 播放历史与断点：路径作为键，避免视频记录重建后丢失播放位置。
  // 该表故意不直接依赖 videos 外键：移动磁盘/重新扫描期间仍可保留最近播放路径，
  // 重新导入同一路径后即可继续使用断点。
  db.exec(`
    CREATE TABLE IF NOT EXISTS playback_history (
      path TEXT PRIMARY KEY COLLATE NOCASE,
      position REAL NOT NULL DEFAULT 0,
      duration REAL,
      last_played_at INTEGER NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0
    );
  `);

  // 片头片尾智能识别画面指纹缓存（支持断点续识别，按路径+方向+采样窗口+算法版本持久化）
  db.exec(`
    CREATE TABLE IF NOT EXISTS trim_fingerprint_cache (
      path TEXT NOT NULL COLLATE NOCASE,
      side TEXT NOT NULL,
      sample_sec INTEGER NOT NULL,
      algo_version INTEGER NOT NULL DEFAULT 1,
      mtime REAL NOT NULL,
      size INTEGER NOT NULL,
      frame_count INTEGER NOT NULL,
      frames BLOB NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (path, side, sample_sec, algo_version)
    );
  `);

  // 无损播放跳过片头片尾标记（按路径索引，不改动原视频文件以保留云盘秒传哈希）
  db.exec(`
    CREATE TABLE IF NOT EXISTS video_skip_markers (
      path TEXT PRIMARY KEY COLLATE NOCASE,
      intro_sec REAL NOT NULL DEFAULT 0,
      outro_sec REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `);

  // 重复视频查重：用户手动忽略的非重复视频组（按规范化路径集合哈希持久化，重扫与重启均保留）
  db.exec(`
    CREATE TABLE IF NOT EXISTS ignored_duplicate_groups (
      group_key TEXT PRIMARY KEY NOT NULL,
      paths_json TEXT NOT NULL,
      ignored_at INTEGER NOT NULL
    );
  `);

  // 跨目录自定义合集与歌单（支持视频、音频、小说、漫画自由混排）
  db.exec(`
    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS collection_items (
      collection_id INTEGER NOT NULL,
      video_id INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER NOT NULL,
      PRIMARY KEY (collection_id, video_id),
      FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
    );
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_collection_items_collection ON collection_items(collection_id, sort_order ASC, added_at ASC);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_collection_items_video ON collection_items(video_id);`);

  // 迁移：为旧数据库添加目录隐藏状态。
  const folderColumns = db.pragma('table_info(folders)') as Array<{ name: string }>;
  if (!folderColumns.some(c => c.name === 'hidden')) {
    db.exec(`ALTER TABLE folders ADD COLUMN hidden INTEGER DEFAULT 0;`);
    console.log('[db] Migration: added folder hidden column');
  }
  if (!folderColumns.some(c => c.name === 'locked')) {
    db.exec(`ALTER TABLE folders ADD COLUMN locked INTEGER DEFAULT 0;`);
    console.log('[db] Migration: added folder locked column');
  }
  // 迁移：为整理分类添加启用状态。停用只影响新的分类操作，历史标记仍然保留。
  const organizeCategoryColumns = db.pragma('table_info(organize_categories)') as Array<{ name: string }>;
  if (!organizeCategoryColumns.some(c => c.name === 'enabled')) {
    db.exec(`ALTER TABLE organize_categories ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;`);
    console.log('[db] Migration: added organize category enabled column');
  }
  if (!organizeCategoryColumns.some(c => c.name === 'created_at')) {
    db.exec(`ALTER TABLE organize_categories ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;`);
    db.exec(`UPDATE organize_categories SET created_at = id WHERE created_at = 0;`);
    console.log('[db] Migration: added organize category creation order');
  }
  if (!organizeCategoryColumns.some(c => c.name === 'enabled_at')) {
    db.exec(`ALTER TABLE organize_categories ADD COLUMN enabled_at INTEGER;`);
    console.log('[db] Migration: added organize category activation time');
  }
  db.exec(`
    INSERT OR IGNORE INTO hidden_folder_paths (path, hidden_at)
    SELECT path, strftime('%s', 'now') * 1000
    FROM folders
    WHERE hidden = 1;
  `);

  // 索引：加速常用查询
  db.exec(`CREATE INDEX IF NOT EXISTS idx_videos_folder ON videos(folder_id);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_video_tags_tag ON video_tags(tag_id);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_video_organize_category ON video_organize_categories(category_id);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_playback_history_last_played ON playback_history(last_played_at DESC);`);

  // 迁移：为旧数据库添加 favorited 字段
  const columns = db.pragma('table_info(videos)') as Array<{ name: string }>;
  if (!columns.some(c => c.name === 'source_path')) {
    db.exec(`ALTER TABLE videos ADD COLUMN source_path TEXT;`);
    db.exec(`UPDATE videos SET source_path = path WHERE source_path IS NULL;`);
    console.log('[db] Migration: added source_path column');
  }
  if (!columns.some(c => c.name === 'favorited')) {
    db.exec(`ALTER TABLE videos ADD COLUMN favorited INTEGER DEFAULT 0;`);
    console.log('[db] Migration: added favorited column');
  }

  // 迁移：为旧数据库添加 marked_for_deletion 字段
  if (!columns.some(c => c.name === 'marked_for_deletion')) {
    db.exec(`ALTER TABLE videos ADD COLUMN marked_for_deletion INTEGER DEFAULT 0;`);
    console.log('[db] Migration: added marked_for_deletion column');
  }
  if (!columns.some(c => c.name === 'marked_for_deletion_at')) {
    db.exec(`ALTER TABLE videos ADD COLUMN marked_for_deletion_at INTEGER;`);
    console.log('[db] Migration: added marked_for_deletion_at column');
  }

  // 深度媒体规格是低优先级后台信息，和缩略图分开缓存，避免导入时阻塞首屏。
  const metadataColumns = [
    ['video_codec', 'TEXT'],
    ['video_bit_depth', 'INTEGER'],
    ['audio_codec', 'TEXT'],
    ['audio_channels', 'INTEGER'],
    ['audio_channel_layout', 'TEXT'],
    ['metadata_scanned_at', 'INTEGER'],
  ] as const;
  for (const [name, type] of metadataColumns) {
    if (!columns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE videos ADD COLUMN ${name} ${type};`);
    }
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_videos_metadata_pending
    ON videos(metadata_scanned_at, added_at);`);
  // 旧版本只保存了删除标记，没有标记时间；用导入时间作为兼容排序依据，
  // 新的标记会在 toggleMarkedForDeletion 中写入精确时间戳。
  db.exec(`
    UPDATE videos
    SET marked_for_deletion_at = added_at
    WHERE marked_for_deletion = 1 AND marked_for_deletion_at IS NULL;
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_videos_marked_for_deletion_at
    ON videos(marked_for_deletion, marked_for_deletion_at DESC);`);

  // 开启外键约束前，先对历史库做一次幂等孤儿引用自愈，防止老用户库升级时触发外键异常。
  const sanitizeOrphans = db.transaction(() => {
    db.prepare(`DELETE FROM video_tags WHERE video_id NOT IN (SELECT id FROM videos) OR tag_id NOT IN (SELECT id FROM tags)`).run();
    db.prepare(`DELETE FROM video_organize_categories WHERE video_id NOT IN (SELECT id FROM videos) OR category_id NOT IN (SELECT id FROM organize_categories)`).run();
    db.prepare(`DELETE FROM collection_items WHERE collection_id NOT IN (SELECT id FROM collections) OR video_id NOT IN (SELECT id FROM videos)`).run();
    db.prepare(`UPDATE folders SET parent_id = NULL WHERE parent_id IS NOT NULL AND parent_id NOT IN (SELECT id FROM folders)`).run();
    db.prepare(`UPDATE videos SET folder_id = NULL WHERE folder_id IS NOT NULL AND folder_id NOT IN (SELECT id FROM folders)`).run();
  });
  sanitizeOrphans();
  db.pragma('foreign_keys = ON');

  // 建立 FTS5 trigram 全文检索索引（兼容中文子串模糊搜索），若当前 SQLite 构建不支持则静默降级为 LIKE。
  videosFtsReady = false;
  try {
    const existed = Boolean(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'videos_fts'`).get(),
    );
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS videos_fts USING fts5(
        name,
        content='videos',
        content_rowid='id',
        tokenize='trigram'
      );
      CREATE TRIGGER IF NOT EXISTS videos_fts_ai AFTER INSERT ON videos BEGIN
        INSERT INTO videos_fts(rowid, name) VALUES (new.id, new.name);
      END;
      CREATE TRIGGER IF NOT EXISTS videos_fts_ad AFTER DELETE ON videos BEGIN
        INSERT INTO videos_fts(videos_fts, rowid, name) VALUES ('delete', old.id, old.name);
      END;
      CREATE TRIGGER IF NOT EXISTS videos_fts_au AFTER UPDATE OF name ON videos BEGIN
        INSERT INTO videos_fts(videos_fts, rowid, name) VALUES ('delete', old.id, old.name);
        INSERT INTO videos_fts(rowid, name) VALUES (new.id, new.name);
      END;
    `);
    let needsRebuild = !existed;
    if (!needsRebuild) {
      const videoCount = (db.prepare(`SELECT COUNT(*) AS c FROM videos`).get() as { c: number }).c;
      const indexedCount = (db.prepare(`SELECT COUNT(*) AS c FROM videos_fts_docsize`).get() as { c: number }).c;
      if (videoCount !== indexedCount) {
        needsRebuild = true;
      }
    }
    if (needsRebuild) {
      db.exec(`INSERT INTO videos_fts(videos_fts) VALUES('rebuild');`);
      console.log('[db] Built videos_fts trigram search index');
    }
    videosFtsReady = true;
  } catch (error) {
    console.warn('[db] FTS5 trigram unavailable, falling back to LIKE search:', error);
    videosFtsReady = false;
  }

  console.log('[db] Initialized');
  return db;
}

export function getDb(): Database.Database {
  if (!db) throw new Error('Database not initialized');
  return db;
}
