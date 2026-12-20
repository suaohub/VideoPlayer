const { app } = require('electron');
const Database = require('better-sqlite3');
const assert = require('node:assert/strict');
const { join, parse } = require('node:path');
const { writeFileSync, mkdirSync } = require('node:fs');
const directory = process.argv[2];
app.setPath('userData', join(directory, 'profile'));
app.whenReady().then(async () => {
  try {
    const db = new Database(':memory:');
    globalThis.analysisTestDb = db;
    db.exec('CREATE TABLE folders (id INTEGER PRIMARY KEY, path TEXT, name TEXT, parent_id INTEGER, import_root_id INTEGER, hidden INTEGER DEFAULT 0, locked INTEGER DEFAULT 0); CREATE TABLE hidden_folder_paths (path TEXT); CREATE TABLE videos (id INTEGER PRIMARY KEY, name TEXT DEFAULT "fixture", path TEXT DEFAULT "D:/fixture", folder_id INTEGER, ext TEXT, size INTEGER, marked_for_deletion INTEGER DEFAULT 0, added_at INTEGER DEFAULT 1);');
    const folder = db.prepare('INSERT INTO folders (id,path,name,parent_id,import_root_id,hidden) VALUES (?,?,?,?,?,?)');
    folder.run(1, 'D:/Media', 'Media', null, 1, 0);
    folder.run(2, 'D:/Media/Child', 'Child', 1, 2, 0); // Also imported separately; must count once.
    folder.run(3, 'D:/Media/Child/Deep', 'Deep', 2, 2, 0);
    folder.run(4, 'D:/Media/Hidden', 'Hidden', 1, 1, 1);
    folder.run(5, 'D:/Media/Hidden/Nested', 'Nested', 4, 1, 0);
    folder.run(6, 'D:/Media/Empty', 'Empty', 1, 1, 0);
    folder.run(7, 'D:/Elsewhere', 'Elsewhere', null, 7, 0);
    folder.run(8, 'D:/Media/PathHidden', 'PathHidden', 1, 1, 0);
    db.prepare('INSERT INTO hidden_folder_paths VALUES (?)').run('D:/Media/PathHidden');
    const video = db.prepare('INSERT INTO videos (folder_id, ext, size, marked_for_deletion) VALUES (?,?,?,?)');
    for (const row of [[1, '.mp4', 100, 0], [2, '.MP4', 200, 1], [3, '.flac', 300, 0], [3, '.txt', 40, 0], [7, '.comic', 50, 0], [4, '.mp4', 9000, 0], [5, '.mp4', 9000, 0], [8, '.mp4', 9000, 0], [null, '.mp3', 60, 0]]) video.run(...row);
    const snapshot = () => JSON.stringify(['folders', 'videos', 'hidden_folder_paths'].map(table => db.prepare('SELECT * FROM ' + table).all()));
    const before = snapshot();
    const { getFileAnalysis } = require(join(directory, 'queries.cjs'));
    const { analyzeStorage, storageTotal, formatStorage } = require(join(directory, 'analysis.cjs'));
    const data = getFileAnalysis();
    assert.equal(data.files.length, 6);
    const result = analyzeStorage(data);
    assert.deepEqual(result.roots, [7, 1]);
    assert.deepEqual(storageTotal(result.total), { bytes: 750, count: 6, markedBytes: 200 });
    assert.equal(storageTotal(result.nodes.get(1).total).bytes, 640);
    assert.equal(storageTotal(result.nodes.get(2).total).bytes, 540);
    assert.equal(storageTotal(result.nodes.get(1).direct).bytes, 100);
    assert.equal(storageTotal(result.nodes.get(6).total).bytes, 0);
    assert.equal(storageTotal(result.unassigned).bytes, 60);
    assert.equal(storageTotal(result.total, 'audio').bytes, 360);
    assert.equal(storageTotal(result.total, 'comic').count, 1);
    assert.equal(storageTotal(result.total, 'video').markedBytes, 200);
    assert.equal(result.nodes.has(4) || result.nodes.has(5) || result.nodes.has(8), false);
    assert.equal(formatStorage(0), '0 B'); assert.equal(formatStorage(1500000000), '1.4 GB');
    assert.equal(formatStorage(1024), '1 KB'); assert.equal(formatStorage(1024 ** 3), '1 GB');
    assert.equal(storageTotal(analyzeStorage({ folders: [], rows: [], checkedAt: 0 }).total).bytes, 0);
    assert.equal(snapshot(), before);
    const { layoutTreemap } = require(join(directory, 'treemap.cjs'));
    for (const weights of [[100], [50, 30, 20], [1000, 50, 1, .01], Array.from({ length: 2000 }, (_, i) => i + 1)]) {
      const tiles = layoutTreemap(weights.map((bytes, i) => ({ key: String(i), bytes })), 900, 430);
      const sum = weights.reduce((a, b) => a + b, 0);
      let area = 0;
      for (const tile of tiles) { area += tile.width * tile.height; assert.ok(Math.abs(tile.width * tile.height / (900 * 430) - tile.bytes / sum) < 1e-10); assert.ok(tile.x >= 0 && tile.y >= 0 && tile.x + tile.width <= 900.00001 && tile.y + tile.height <= 430.00001); }
      assert.ok(Math.abs(area - 900 * 430) < 1e-6);
    }
    assert.deepEqual(layoutTreemap([{ key: 'empty', bytes: 0 }], 900, 430), []);
    const { measureFileStorage } = require(join(directory, 'fileStorage.cjs'));
    const filePath = join(directory, 'actual.mp4'); writeFileSync(filePath, Buffer.alloc(2048));
    const comicPath = join(directory, 'comic'); mkdirSync(comicPath);
    writeFileSync(join(comicPath, '1.jpg'), Buffer.alloc(1024)); writeFileSync(join(comicPath, '2.png'), Buffer.alloc(4096));
    writeFileSync(join(comicPath, 'readme.txt'), 'not a comic image');
    mkdirSync(join(comicPath, '第二章'));
    writeFileSync(join(comicPath, '第二章', '1.jpg'), Buffer.alloc(2048));
    const actual = await measureFileStorage({ folders: data.folders, rows: [], files: [
      { id: 1, path: filePath, name: 'actual.mp4', folderId: 1, bytes: 50, ext: '.mp4', marked: 1 },
      { id: 2, path: comicPath, name: 'comic', folderId: 1, bytes: 2, ext: '.comic', marked: 0 },
      { id: 3, path: join(directory, 'missing.mp4'), name: 'missing', folderId: 1, bytes: 9000, ext: '.mp4', marked: 0 },
    ], checkedAt: 0 });
    assert.equal(actual.unavailableFiles, 1);
    assert.equal(actual.files[0].bytes, 2048); assert.equal(actual.files[1].bytes, 7168);
    assert.deepEqual(storageTotal(analyzeStorage(actual).total), { bytes: 9216, count: 2, markedBytes: 2048 });
    assert.equal(snapshot(), before, 'measuring storage must not replace comic page counts');
    db.exec('CREATE TABLE playback_history (path TEXT PRIMARY KEY COLLATE NOCASE, position REAL, duration REAL, last_played_at INTEGER, completed INTEGER);');
    db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('reader:pos:1','50'), ('comic:pos:2','10'), ('readerTheme','paper');");
    db.prepare('INSERT INTO playback_history VALUES (?, ?, ?, ?, ?)').run('D:/hidden.mp4', 20, 120, 1, 0);
    db.prepare('INSERT INTO playback_history VALUES (?, ?, ?, ?, ?)').run('D:/orphan.mp4', 60, 60, 1, 1);
    const { clearPlaybackHistory, savePlaybackProgress } = require(join(directory, 'queries.cjs'));
    assert.equal(clearPlaybackHistory().deletedCount, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM playback_history').get().n, 0);
    assert.deepEqual(db.prepare('SELECT key FROM settings').all(), [{ key: 'readerTheme' }]);
    assert.equal(snapshot(), before, 'history cleanup must preserve the library');
    assert.equal(clearPlaybackHistory().deletedCount, 0);
    savePlaybackProgress('D:/new.mp4', 30, 120);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM playback_history').get().n, 1, 'new playback must still be recorded');
    db.exec('ALTER TABLE videos ADD COLUMN thumbnail_path TEXT; CREATE TABLE tags (id INTEGER PRIMARY KEY); CREATE TABLE video_tags (video_id INTEGER, tag_id INTEGER); CREATE TABLE video_organize_categories (video_id INTEGER, category_id INTEGER);');
    const logDirectory = join(app.getPath('userData'), 'logs'); mkdirSync(logDirectory, { recursive: true });
    const logFile = join(logDirectory, 'thumbnail-failures.jsonl');
    const cleanupRoot = join(directory, 'log-cleanup'); mkdirSync(cleanupRoot);
    const deletedVideo = join(cleanupRoot, 'deleted.mp4');
    const folderVideo = join(cleanupRoot, 'folder.mp4');
    for (const file of [deletedVideo, folderVideo]) writeFileSync(file, 'synthetic video');
    folder.run(20, cleanupRoot, 'log cleanup', null, 20, 0);
    db.prepare('INSERT INTO videos (id,path,folder_id,ext) VALUES (1001,?,20,?), (1002,?,20,?)').run(deletedVideo, '.mp4', folderVideo, '.mp4');
    writeFileSync(logFile, [deletedVideo, folderVideo].map(path => JSON.stringify({ path, time: 1, detail: 'test', reason: 'test' })).join('\n') + '\n');
    const { deleteVideoRecords } = require(join(directory, 'queries.cjs'));
    assert.equal(deleteVideoRecords([1001]).deletedCount, 1);
    assert.ok(!require('node:fs').readFileSync(logFile, 'utf8').includes('deleted.mp4'));
    assert.ok(require('node:fs').existsSync(deletedVideo), 'record cleanup preserves source files');
    assert.equal(require(join(directory, 'queries.cjs')).deleteFolderCascade(20).videoCount, 1);
    assert.equal(require('node:fs').readFileSync(logFile, 'utf8'), '', 'folder deletion clears matching logs');
    // Destructive regression checks only use synthetic directories inside this test workspace.
    const { deleteDirectoryVerified } = require(join(directory, 'deleteDirectory.cjs'));
    const deleteRoot = join(directory, 'delete-fixture'); mkdirSync(deleteRoot);
    mkdirSync(join(deleteRoot, 'empty')); mkdirSync(join(deleteRoot, 'documents'));
    writeFileSync(join(deleteRoot, 'documents', 'notes.docx'), 'synthetic document');
    writeFileSync(join(deleteRoot, '.hidden-file'), 'synthetic hidden content');
    await deleteDirectoryVerified(deleteRoot);
    assert.equal(require('node:fs').existsSync(deleteRoot), false, 'Whole directory including documents must be removed');
    await deleteDirectoryVerified(deleteRoot);
    await assert.rejects(() => deleteDirectoryVerified(parse(directory).root), /根目录/);
    await assert.rejects(() => deleteDirectoryVerified('relative'), /绝对路径/);
    let deleteCalls = 0;
    await assert.rejects(() => deleteDirectoryVerified(deleteRoot, { rm: async () => { deleteCalls++; }, lstat: async () => ({}) }), /仍存在/);
    assert.equal(deleteCalls, 1, 'Do not retry deleting a recreated directory');
    await assert.rejects(() => deleteDirectoryVerified(deleteRoot, { rm: async () => {}, lstat: async () => { throw Object.assign(new Error('access denied'), { code: 'EACCES' }); } }), /access denied/);
    const literalRoot = join(directory, 'literal_%!'); const siblingRoot = join(directory, 'literal_AB!');
    folder.run(30, literalRoot, 'literal', null, 30, 0); folder.run(31, join(literalRoot, 'child'), 'child', 30, 30, 0);
    folder.run(32, siblingRoot, 'sibling', null, 32, 0); folder.run(33, join(siblingRoot, 'child'), 'child', 32, 32, 0);
    video.run(31, '.mp4', 10, 0); video.run(33, '.mp4', 20, 0);
    const { deleteFolderCascade } = require(join(directory, 'queries.cjs'));
    assert.equal(deleteFolderCascade(30, true).videoCount, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM folders WHERE id IN (30,31)').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM folders WHERE id IN (32,33)').get().n, 2, 'Literal percent/underscore must not match sibling directories');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM videos WHERE folder_id=33').get().n, 1);
    db.close();
    writeFileSync(join(directory, 'result.json'), JSON.stringify({ success: true })); app.exit(0);
  } catch (error) {
    writeFileSync(join(directory, 'result.json'), JSON.stringify({ success: false, error: error.stack }));
    console.error(error); app.exit(1);
  }
});
