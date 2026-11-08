import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

const dbPath = 'C:/Users/sususu/AppData/Roaming/videoplayer/videoplayer.db';
const thumbnailDir = 'C:/Users/sususu/AppData/Roaming/videoplayer/thumbnails';
const targets = [
  '111 (35)_合并.mp4',
  '111 (36)_合并.mp4',
  '111 (77)_合并.mp4',
  '日常杂 (32)_合并.mp4',
  '日常杂 (2)_合并.mp4',
  '日常杂 (15)_合并.mp4',
  'V (90)_合并.mp4',
];
const allowedRoots = [
  'F:\\小屁大王资源合集\\露脸反差小仙女',
  'F:\\小屁大王资源合集\\抖音福利姬美女小屁大王屁小六裸舞合集',
];

const db = new DatabaseSync(dbPath);
const rows = db.prepare(`SELECT id, path, name, thumbnail FROM videos WHERE name IN (${targets.map(() => '?').join(',')})`).all(...targets);
const selected = rows.filter((r) => allowedRoots.some((root) => String(r.path).startsWith(root)));
if (selected.length !== targets.length) {
  console.error('Refusing deletion: expected 7 exact current-run outputs, found', selected.length);
  for (const row of rows) console.error(row.id, row.path);
  process.exit(2);
}

console.log('Will delete:');
for (const row of selected) console.log(row.id, row.path, fs.existsSync(row.path) ? 'file-present' : 'file-missing');

db.exec('BEGIN');
try {
  const delTags = db.prepare('DELETE FROM video_tags WHERE video_id = ?');
  const delCats = db.prepare('DELETE FROM video_organize_categories WHERE video_id = ?');
  const delHistory = db.prepare('DELETE FROM playback_history WHERE path = ? COLLATE NOCASE');
  const delVideo = db.prepare('DELETE FROM videos WHERE id = ?');
  for (const row of selected) {
    delTags.run(row.id);
    delCats.run(row.id);
    delHistory.run(row.path);
    if (row.thumbnail && String(row.thumbnail).startsWith('thumb://')) {
      const fileName = String(row.thumbnail).slice('thumb://'.length);
      const thumbPath = `${thumbnailDir}/${fileName}`;
      if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
    }
    if (fs.existsSync(row.path)) fs.unlinkSync(row.path);
    delVideo.run(row.id);
  }
  db.exec('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM video_tags)');
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

const remaining = db.prepare(`SELECT id, path FROM videos WHERE name IN (${targets.map(() => '?').join(',')})`).all(...targets)
  .filter((r) => allowedRoots.some((root) => String(r.path).startsWith(root)));
if (remaining.length) throw new Error(`Verification failed: ${remaining.length} target DB rows remain`);
for (const row of selected) if (fs.existsSync(row.path)) throw new Error(`Verification failed: file remains ${row.path}`);
console.log(`Deleted ${selected.length} current-run merged outputs; source videos were untouched.`);
