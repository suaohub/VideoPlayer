import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

async function loadBetterSqlite3() {
  try {
    const mod = await import('better-sqlite3');
    const Database = mod.default;
    // better-sqlite3 loads the native .node addon lazily in the constructor.
    const probe = new Database(':memory:');
    probe.close();
    return Database;
  } catch (error) {
    // When better-sqlite3 is rebuilt against Electron's Node ABI, system Node
    // throws ERR_DLOPEN_FAILED. Re-run this script under Electron's Node runtime
    // so `npm test` works consistently in both CI and Electron dev workspaces.
    if (error && error.code === 'ERR_DLOPEN_FAILED' && !process.versions.electron) {
      const { default: electronPath } = await import('electron');
      const scriptPath = fileURLToPath(import.meta.url);
      const result = spawnSync(electronPath, [scriptPath], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: 'inherit',
        windowsHide: true,
      });
      if (result.error) throw result.error;
      process.exit(result.status ?? 1);
    }
    throw error;
  }
}

const Database = await loadBetterSqlite3();

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medianest-db-hardening-'));
const dbPath = path.join(tempDir, 'videoplayer.db');
const backupPath = path.join(tempDir, 'backup.db');

let db = null;
let verifyDb = null;

try {
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      parent_id INTEGER,
      import_root_id INTEGER,
      hidden INTEGER DEFAULT 0,
      locked INTEGER DEFAULT 0,
      FOREIGN KEY (parent_id) REFERENCES folders(id)
    );
    CREATE TABLE videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      ext TEXT,
      folder_id INTEGER,
      FOREIGN KEY (folder_id) REFERENCES folders(id)
    );
    CREATE TABLE tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL
    );
    CREATE TABLE video_tags (
      video_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (video_id, tag_id),
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
    CREATE TABLE collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE collection_items (
      collection_id INTEGER NOT NULL,
      video_id INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER NOT NULL,
      PRIMARY KEY (collection_id, video_id),
      FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  `);

  // 1) Simulate legacy orphan rows created before foreign_keys = ON
  db.pragma('foreign_keys = OFF');
  db.prepare(`INSERT INTO folders (id, path, name, parent_id) VALUES (1, 'D:\\Media', 'Media', NULL)`).run();
  db.prepare(`INSERT INTO folders (id, path, name, parent_id) VALUES (2, 'D:\\Media\\Orphan', 'Orphan', 999)`).run();
  db.prepare(`INSERT INTO videos (id, path, name, ext, folder_id) VALUES (10, 'D:\\Media\\剧集_01%测试.mp4', '剧集_01%测试.mp4', '.mp4', 1)`).run();
  db.prepare(`INSERT INTO videos (id, path, name, ext, folder_id) VALUES (11, 'D:\\Media\\圣诞夜电影.mkv', '圣诞夜电影.mkv', '.mkv', 888)`).run();
  db.prepare(`INSERT INTO tags (id, name) VALUES (1, '剧集')`).run();
  db.prepare(`INSERT INTO video_tags (video_id, tag_id) VALUES (10, 1), (9999, 1)`).run();

  // 2) Run orphan sanitization + enable foreign_keys
  db.transaction(() => {
    db.prepare(`DELETE FROM video_tags WHERE video_id NOT IN (SELECT id FROM videos) OR tag_id NOT IN (SELECT id FROM tags)`).run();
    db.prepare(`UPDATE folders SET parent_id = NULL WHERE parent_id IS NOT NULL AND parent_id NOT IN (SELECT id FROM folders)`).run();
    db.prepare(`UPDATE videos SET folder_id = NULL WHERE folder_id IS NOT NULL AND folder_id NOT IN (SELECT id FROM folders)`).run();
  })();
  db.pragma('foreign_keys = ON');
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'foreign_keys pragma should be ON');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM video_tags').get().c, 1, 'orphan video_tag should be cleaned');

  // Verify ON DELETE CASCADE works when a video is deleted
  db.prepare('DELETE FROM videos WHERE id = 10').run();
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM video_tags').get().c, 0, 'deleting video should cascade video_tags');

  // 3) Re-insert and verify FTS5 trigram search + triggers
  db.exec(`
    CREATE VIRTUAL TABLE videos_fts USING fts5(name, content='videos', content_rowid='id', tokenize='trigram');
    CREATE TRIGGER videos_fts_ai AFTER INSERT ON videos BEGIN
      INSERT INTO videos_fts(rowid, name) VALUES (new.id, new.name);
    END;
    CREATE TRIGGER videos_fts_ad AFTER DELETE ON videos BEGIN
      INSERT INTO videos_fts(videos_fts, rowid, name) VALUES ('delete', old.id, old.name);
    END;
    INSERT INTO videos_fts(videos_fts) VALUES('rebuild');
  `);
  db.prepare(`INSERT INTO videos (id, path, name, ext, folder_id) VALUES (12, 'D:\\Media\\星际穿越_4K.mkv', '星际穿越_4K.mkv', '.mkv', 1)`).run();
  const ftsHits = db.prepare(`SELECT id FROM videos WHERE id IN (SELECT rowid FROM videos_fts WHERE videos_fts MATCH ?)`).all('"星际穿"');
  assert.equal(ftsHits.length, 1);
  assert.equal(ftsHits[0].id, 12);

  // 3.5) Verify collections & collection_items ordering, uniqueness, and cascade delete
  const now = Date.now();
  const colRes = db.prepare(`INSERT INTO collections (name, description, sort_order, created_at, updated_at) VALUES (?, '', 0, ?, ?)`).run('科幻精选', now, now);
  const colId = Number(colRes.lastInsertRowid);
  db.prepare(`INSERT OR IGNORE INTO collection_items (collection_id, video_id, sort_order, added_at) VALUES (?, ?, ?, ?)`).run(colId, 11, 0, now);
  db.prepare(`INSERT OR IGNORE INTO collection_items (collection_id, video_id, sort_order, added_at) VALUES (?, ?, ?, ?)`).run(colId, 12, 1, now);
  // Duplicate insert should be ignored cleanly
  const dupRes = db.prepare(`INSERT OR IGNORE INTO collection_items (collection_id, video_id, sort_order, added_at) VALUES (?, ?, ?, ?)`).run(colId, 12, 2, now);
  assert.equal(dupRes.changes, 0, 'duplicate collection_item should be ignored');
  // Reorder: put video 12 ahead of video 11
  db.prepare(`UPDATE collection_items SET sort_order = 0 WHERE collection_id = ? AND video_id = 12`).run(colId);
  db.prepare(`UPDATE collection_items SET sort_order = 1 WHERE collection_id = ? AND video_id = 11`).run(colId);
  const orderedIds = db.prepare(`SELECT video_id FROM collection_items WHERE collection_id = ? ORDER BY sort_order ASC`).all(colId).map((r) => r.video_id);
  assert.deepEqual(orderedIds, [12, 11], 'collection items should respect custom sort_order');
  // Cascade delete when a collection is removed
  db.prepare(`DELETE FROM collections WHERE id = ?`).run(colId);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM collection_items').get().c, 0, 'deleting collection should cascade collection_items');
  // Cascade delete when a video is removed
  const col2Id = Number(db.prepare(`INSERT INTO collections (name, description, sort_order, created_at, updated_at) VALUES (?, '', 1, ?, ?)`).run('临时歌单', now, now).lastInsertRowid);
  db.prepare(`INSERT INTO collection_items (collection_id, video_id, sort_order, added_at) VALUES (?, ?, 0, ?)`).run(col2Id, 12, now);
  db.prepare(`DELETE FROM videos WHERE id = 12`).run();
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM collection_items').get().c, 0, 'deleting video should cascade collection_items');
  // Restore video 12 for backup count check below
  db.prepare(`INSERT INTO videos (id, path, name, ext, folder_id) VALUES (12, 'D:\\Media\\星际穿越_4K.mkv', '星际穿越_4K.mkv', '.mkv', 1)`).run();

  // 4) Verify online hot backup produces a valid SQLite copy
  await db.backup(backupPath);
  verifyDb = new Database(backupPath, { readonly: true });
  assert.equal(verifyDb.pragma('quick_check', { simple: true }), 'ok');
  assert.equal(verifyDb.prepare('SELECT COUNT(*) AS c FROM videos').get().c, 2);
  verifyDb.close();
  verifyDb = null;

  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // best effort checkpoint before closing
  }
  db.close();
  db = null;

  console.log('[test-db-hardening] OK: FK cascade, orphan cleanup, FTS5 trigram, and online backup passed.');
} finally {
  if (verifyDb) {
    try { verifyDb.close(); } catch { /* ignore */ }
  }
  if (db) {
    try { db.close(); } catch { /* ignore */ }
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  } catch {
    // Windows AV/indexer can briefly lock a freshly closed temp SQLite file.
  }
}
