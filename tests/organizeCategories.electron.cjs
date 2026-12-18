const { app } = require('electron');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');

const directory = process.argv[2];
const profile = join(directory, 'profile');
mkdirSync(profile);
app.setPath('userData', profile);

app.whenReady().then(() => {
  const checks = [];
  try {
    const service = require(join(directory, 'organize.cjs'));
    let db = service.initDatabase();
    const insert = db.prepare('INSERT INTO videos (id, path, name, ext, favorited, marked_for_deletion) VALUES (?, ?, ?, ?, 1, 0)');
    const records = [[1, '.mp4'], [2, '.mkv'], [3, '.mp3'], [4, '.txt'], [5, '.comic'], [6, '.MP4']];
    for (const [id, ext] of records) insert.run(id, join(directory, `record-${id}${ext}`), `record-${id}`, ext);
    db.prepare('INSERT INTO organize_categories (id, name) VALUES (1, ?), (2, ?)').run('电影', '纪录');

    for (const [id] of records.slice(2, 5)) {
      assert.throws(() => service.setVideoOrganizeCategory(id, 1), /仅支持视频/);
    }
    service.setVideoOrganizeCategory(1, 1);
    assert.equal(service.batchSetVideoOrganizeCategory([2, 6, 6], 2), 2);
    assert.deepEqual(db.prepare('SELECT * FROM video_organize_categories ORDER BY video_id').all(), [
      { video_id: 1, category_id: 1 }, { video_id: 2, category_id: 2 }, { video_id: 6, category_id: 2 },
    ]);
    checks.push('Single and batch category writes accept videos and reject audio, text and comics');

    assert.throws(() => service.batchSetVideoOrganizeCategory([1, 3], 2), /仅支持视频/);
    assert.equal(db.prepare('SELECT category_id FROM video_organize_categories WHERE video_id = 1').get().category_id, 1);
    const insertMany = db.transaction(() => {
      for (let id = 10; id < 515; id++) insert.run(id, join(directory, `record-${id}.mp4`), `record-${id}`, '.mp4');
    });
    insertMany();
    assert.throws(() => service.batchSetVideoOrganizeCategory([
      ...Array.from({ length: 505 }, (_, index) => index + 10), 5,
    ], 1), /仅支持视频/);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM video_organize_categories WHERE video_id >= 10').get().count, 0);
    checks.push('Mixed batches reject atomically, including batches spanning multiple SQL chunks');

    const mark = db.prepare('INSERT INTO video_organize_categories (video_id, category_id) VALUES (?, 1)');
    for (const id of [3, 4, 5]) mark.run(id);
    assert.equal(service.getOrganizeCategories().find(category => category.id === 1).count, 1);
    service.setVideoOrganizeCategory(3, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM video_organize_categories WHERE video_id = 3').get().count, 0);
    mark.run(3);
    db.close();
    db = service.initDatabase();
    assert.deepEqual(db.prepare('SELECT video_id FROM video_organize_categories ORDER BY video_id').all().map(row => row.video_id), [1, 2, 6]);
    for (const [type, id] of [['audio', 3], ['text', 4], ['comic', 5]]) {
      const record = service.getVideos({ mediaType: type }).find(record => record.id === id);
      assert.ok(record);
      assert.equal(record.organize_category_id, null);
      assert.equal(record.favorited, 1);
    }
    assert.equal(service.getVideos().length, records.length + 505);
    checks.push('Startup repairs legacy non-video marks and restores records while preserving favorites and valid video categories');
    db.close();
    db = service.initDatabase();
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM video_organize_categories').get().count, 3);
    db.close();
    checks.push('Category repair is safe to repeat on subsequent starts');
    writeFileSync(join(directory, 'results.json'), JSON.stringify({ success: true, checks }));
    app.exit(0);
  } catch (error) {
    writeFileSync(join(directory, 'results.json'), JSON.stringify({ success: false, error: error.stack }));
    console.error(error);
    app.exit(1);
  }
});
