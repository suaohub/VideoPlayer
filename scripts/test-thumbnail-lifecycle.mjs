import { build } from 'esbuild';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as url from 'node:url';
import * as realFs from 'node:fs';
import { tmpdir } from 'node:os';
import { readFile, mkdtemp, rm } from 'node:fs/promises';

const compiled = new Map();
for (const file of ['thumbnail', 'thumbnailQueue', 'mediaMetadata', 'thumbnailFailures', 'health']) {
  const result = await build({ entryPoints: [`electron/${file}.ts`], write: false, platform: 'node', format: 'cjs' });
  compiled.set(file, result.outputFiles[0].text);
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function clock() {
  let now = 0, next = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout: (fn, delay = 0) => { const id = ++next; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id),
    async advance(ms) {
      const end = now + ms;
      await flush();
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); now = due[1].at; due[1].fn(); await flush();
      }
      now = end; await flush();
    },
  };
}
function setup(rows, cpuCount = 1) {
  const time = clock(), files = new Map(rows.map(row => [row.path, 100]));
  const calls = [], failures = [], progress = [], ready = [];
  const config = { slow: false, slowPaths: null, basicDelay: 2, fullDelay: 2, reservedColor: false, stalledHardware: false };
  const fs = {
    mkdirSync() {}, existsSync: file => files.has(file),
    statSync: file => { if (!files.has(file)) throw new Error('ENOENT'); return { size: files.get(file), isFile: () => files.get(file) !== -1 }; },
    unlinkSync: file => { files.delete(file); },
    renameSync: (from, to) => {
      assert.ok(files.has(from));
      if (files.get(to) === -1) throw Object.assign(new Error('Target is a directory'), { code: 'EISDIR' });
      files.set(to, files.get(from)); files.delete(from);
    },
  };
  const spawn = (bin, args) => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stderr.resume = () => {};
    const call = { bin, args, start: time.now(), killed: false }; calls.push(call);
    let timer;
    child.kill = () => { call.killed = true; call.killedAt = time.now(); time.clearTimeout(timer); time.setTimeout(() => child.emit('close', null), 0); return true; };
    const hardware = args.includes('-hwaccels'), probe = bin === 'ffprobe';
    const full = probe && args.join(' ').includes('codec_name');
    const isSlow = config.slow && (!config.slowPaths || args.some(arg => config.slowPaths.has(arg)));
    const stalledHardware = config.stalledHardware && args.includes('-hwaccel');
    const badColor = config.reservedColor && !args.join(' ').includes('setparams=');
    const delay = hardware ? 1 : probe ? (full ? config.fullDelay : config.basicDelay) : isSlow || stalledHardware ? 10000 : 2;
    timer = time.setTimeout(() => {
      if (hardware) child.stdout.emit('data', 'cuda');
      else if (probe) child.stdout.emit('data', JSON.stringify({ format: { duration: '12' }, streams: [{ codec_type: 'video', width: 640, height: 360, ...(full ? { codec_name: 'h264', pix_fmt: 'yuv420p' } : {}) }] }));
      else if (badColor) child.stderr.emit('data', 'Unsupported input: fmt:nv12 csp:bt709 prim:reserved trc:reserved');
      else if (!isSlow && !stalledHardware) files.set(args.at(-1), 100);
      child.emit('close', !hardware && !probe && (isSlow || stalledHardware || badColor) ? 1 : 0);
    }, delay);
    return child;
  };
  const db = { prepare: sql => ({
    all: () => rows.filter(row => !sql.includes('video_codec IS NULL') || !row.video_codec || !row.metadata_scanned_at || row.duration == null || row.width == null || row.height == null).map(row => ({ ...row })),
    get: id => { const row = rows.find(row => row.id === id); return row ? { ...row } : undefined; },
    run: (...args) => {
      const codec = sql.includes('SET video_codec ='), index = codec ? 10 : 5;
      const row = rows.find(row => row.id === args[index]);
      if (!row || row.path !== args[index + 1] || row.size !== args[index + 2] || row.mtime !== args[index + 3]) return { changes: 0 };
      if (codec) Object.assign(row, { video_codec: args[0], video_bit_depth: args[1], audio_codec: args[2], audio_channels: args[3], audio_channel_layout: args[4], metadata_scanned_at: args[5], duration: args[6], width: args[7], height: args[8], aspect_ratio: args[9] });
      else Object.assign(row, { thumbnail_path: args[0], duration: args[1], width: args[2], height: args[3], aspect_ratio: args[4] });
      return { changes: 1 };
    },
  }) };
  const os = { cpus: () => Array.from({length:cpuCount},()=>({})), setPriority() {}, constants: { priority: { PRIORITY_BELOW_NORMAL: 0 } } };
  const load = (file, dependencies) => {
    const module = { exports: {} };
    vm.runInNewContext(compiled.get(file), { module, exports: module.exports, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; }, ...time, AbortController, Buffer, process,
      console: { log() {}, warn() {} } });
    return module.exports;
  };
  const metadata = load('mediaMetadata', { child_process: { spawn }, os, './mediaTools': { resolveBinary: name => name } });
  const thumbnail = load('thumbnail', { electron: { app: { getPath: () => 'C:/health-test' } }, child_process: { spawn }, os, fs, path, crypto, './mediaTools': { resolveBinary: name => name }, './mediaMetadata': metadata });
  const queue = load('thumbnailQueue', { './db': { getDb: () => db }, './thumbnail': thumbnail,
    './thumbnailFailures': { recordThumbnailFailure: (...args) => failures.push(args) }, './mediaMetadata': metadata,
    './media': { isAudioFile: () => false, isTextFile: () => false, isComicExt: () => false, VIDEO_EXTS: new Set(['.mp4']) }, fs, os });
  queue.setThumbnailListeners(row => ready.push(row), p => progress.push(p));
  queue.setThumbnailGenerationBoost(true);
  return { time, files, calls, failures, progress, ready, config, queue, thumbnail, metadata, fs };
}
const row = (id, overrides = {}) => ({ id, path: `C:/media/${id}.mp4`, ext: '.mp4', size: 100, mtime: 1, thumbnail_path: null, duration: null, width: null, height: null, aspect_ratio: null, video_codec: null, metadata_scanned_at: null, ...overrides });

// Live speed changes use the current queue, preserve progress and never cancel a running file.
{
  const rows = Array.from({length:20},(_,index)=>row(index+1)), state = setup(rows,8);
  state.config.basicDelay = 1000;
  state.queue.setThumbnailGenerationBoost(false);
  state.queue.enqueueThumbnails(rows.map(record=>record.id)); await state.time.advance(10);
  const initial = state.queue.getThumbnailProgress();
  assert.equal(initial.active,4); assert.equal(initial.pending,16); assert.equal(initial.boosted,false);
  state.queue.setThumbnailGenerationBoost(true);
  const faster = state.queue.getThumbnailProgress();
  assert.equal(faster.active,8,'promotion immediately fills the extra worker slots');
  assert.equal(faster.total,20); assert.equal(faster.done,initial.done); assert.equal(faster.batchId,initial.batchId);
  assert.equal(faster.boosted,true); assert.ok(state.calls.every(call=>!call.killed));
  state.queue.setThumbnailGenerationBoost(true);
  assert.equal(state.queue.getThumbnailProgress().active,8,'repeated promotion does not duplicate jobs');
  state.queue.setThumbnailGenerationBoost(false);
  assert.equal(state.queue.getThumbnailProgress().active,8,'demotion lets current files finish');
  assert.equal(state.queue.getThumbnailProgress().boosted,false);
  await state.time.advance(995);
  assert.equal(state.queue.getThumbnailProgress().completed,4);
  assert.equal(state.queue.getThumbnailProgress().active,4);
  assert.equal(state.calls.filter(call=>call.bin==='ffprobe').length,8,'no extra worker starts while above the normal limit');
  await state.time.advance(5000);
  const finished = state.queue.getThumbnailProgress();
  assert.equal(finished.finished,true); assert.equal(finished.completed,20); assert.equal(finished.failed,0);
  assert.equal(finished.batchId,initial.batchId); assert.equal(new Set(state.ready.map(record=>record.id)).size,20);
  assert.equal(state.calls.filter(call=>call.bin==='ffprobe').length,20);
  console.log('PASS live speed promotion/demotion keeps the batch, progress, active files, and exact-once work');
}
// Changing speed during playback cannot bypass playback protection.
{
  const rows = Array.from({length:10},(_,index)=>row(index+1)), state = setup(rows,8);
  state.queue.setPlaybackIoActive(true);
  state.queue.setThumbnailGenerationBoost(false);
  state.queue.enqueueThumbnails(rows.map(record=>record.id));
  state.queue.setThumbnailGenerationBoost(true); await state.time.advance(50);
  assert.equal(state.calls.length,0); assert.equal(state.queue.getThumbnailProgress().boosted,true);
  state.queue.setPlaybackIoActive(false);
  assert.equal(state.queue.getThumbnailProgress().active,8);
  await state.time.advance(50);
  assert.equal(state.queue.getThumbnailProgress().completed,10);
  console.log('PASS paused speed changes take effect on resume and preserve playback protection');
}

// One 30-second budget includes the initial probe and every decoder fallback.
{
  const rows = [row(1), row(2)], state = setup(rows);
  state.config.slow = true; state.config.slowPaths = new Set([rows[0].path]); state.config.basicDelay = 4000;
  state.queue.enqueueThumbnails([1, 2]);
  await state.time.advance(29999);
  assert.equal(state.queue.getThumbnailProgress().failed, 0);
  state.config.slow = false;
  await state.time.advance(5000);
  const final = state.queue.getThumbnailProgress();
  assert.equal(final.finished, true); assert.equal(final.completed, 1); assert.equal(final.failed, 1); assert.equal(final.done, 2);
  assert.equal(state.failures.length, 1); assert.match(state.failures[0][1], /超过 30 秒/);
  assert.equal(state.failures[0][0], rows[0].path, 'failure log identifies the source video');
  assert.ok(state.calls.some(call => call.killed), 'timed-out child is terminated');
  assert.ok(state.calls.some(call => call.killedAt === 30000), 'fallback attempts share one deadline');
  assert.ok(state.calls.some(call => call.bin === 'ffmpeg' && !call.args.includes('-hwaccel') && !call.args.includes('-hwaccels')),
    'CPU fallback is attempted before the total deadline');
  assert.match(state.failures[0][1], /当前尝试|正在读取/);
  assert.equal(state.ready.some(item => item.id === 1), false, 'timed-out result is not published');
  assert.equal([...state.files.keys()].some(file => file.endsWith('.tmp.jpg')), false);
  const previousCalls = state.calls.length;
  await state.time.advance(60000); assert.equal(state.calls.length, previousCalls, 'timeout does not retry automatically');
  assert.equal(state.queue.getThumbnailProgress().failed, 1, 'completed batch summary is retained');
  console.log('PASS 30-second total deadline, termination, log, next file, and retained failure summary');
}
// Reserved color tags and stalled GPU attempts still allow a valid CPU thumbnail.
for (const scenario of ['reservedColor', 'stalledHardware']) {
  const state = setup([row(1, { duration: 12, width: 640, height: 360 })]);
  state.config[scenario] = true;
  state.queue.enqueueThumbnails([1]); await state.time.advance(20000);
  assert.equal(state.queue.getThumbnailProgress().completed, 1);
  assert.equal(state.failures.length, 0);
  if (scenario === 'reservedColor') {
    assert.ok(state.calls.some(call => call.args.join(' ').includes('setparams=color_primaries=bt709')));
  }
}
console.log('PASS reserved color fallback and GPU timeouts leave time for CPU thumbnails');

// A deleted video cannot recreate its failure log when an in-flight task ends.
{
  const rows = [row(1)], state = setup(rows);
  state.config.slow = true;
  state.queue.enqueueThumbnails([1]); await state.time.advance(10);
  rows.length = 0; await state.time.advance(40000);
  assert.equal(state.failures.length, 0);
}

// A stalled initial probe also expires, and manual retry starts a fresh batch.
{
  const rows = [row(1)], state = setup(rows);
  state.config.basicDelay = 60000;
  state.queue.enqueueThumbnails([1]); await state.time.advance(30000);
  const failed = state.queue.getThumbnailProgress();
  assert.equal(failed.finished, true); assert.equal(failed.failed, 1);
  assert.equal(state.calls[0].killedAt, 30000);
  state.queue.enqueueThumbnails([1]); await state.time.advance(500);
  assert.equal(state.calls.length, 1, 'library refresh does not retry a failed video');
  state.config.basicDelay = 2;
  state.queue.enqueueMissingThumbnails([], true); await state.time.advance(50);
  const retried = state.queue.getThumbnailProgress();
  assert.equal(retried.batchId, failed.batchId + 1); assert.equal(retried.failed, 0); assert.equal(retried.completed, 1);
  assert.equal(state.failures.length, 1, 'manual success preserves the previous failure log');
  console.log('PASS probe deadline, blocked automatic retry, and fresh manual retry batch');
}
// Import thumbnails never fetch codecs; explicit health generation also supplies reusable basic fields.
{
  const rows = [row(1)], state = setup(rows);
  state.queue.enqueueThumbnails([1]); await state.time.advance(50);
  assert.equal(rows[0].video_codec, null);
  assert.equal(state.calls.filter(c => c.bin === 'ffprobe').length, 1);
  assert.ok(!state.calls.find(c => c.bin === 'ffprobe').args.join(' ').includes('codec_name'));
  await state.time.advance(20000); assert.equal(state.calls.filter(c => c.bin === 'ffprobe').length, 1);
  const batch = state.queue.generateMetadataFullSpeed(); await state.time.advance(50); await batch.completion;
  assert.equal(rows[0].video_codec, 'h264'); assert.equal(rows[0].duration, 12);
  const probes = state.calls.filter(c => c.bin === 'ffprobe').length;
  state.files.delete(path.join('C:/health-test', 'thumbnails', rows[0].thumbnail_path.slice('thumb://'.length)));
  rows[0].thumbnail_path = null;
  state.queue.enqueueThumbnails([1]); await state.time.advance(50);
  assert.equal(state.calls.filter(c => c.bin === 'ffprobe').length, probes, 'stored basic fields avoid another probe');
  console.log('PASS manual-only codecs, combined manual probe, and basic-field reuse');
}
// Pausing a live task for playback is cancellation, not a timeout/failure.
{
  const rows = [row(1)], state = setup(rows);
  state.config.basicDelay = 5000;
  state.queue.enqueueThumbnails([1]); await state.time.advance(10);
  state.queue.setPlaybackIoActive(true); await state.time.advance(40000);
  assert.equal(state.failures.length, 0); assert.equal(state.queue.getThumbnailProgress().done, 0);
  state.config.basicDelay = 2;
  state.queue.setPlaybackIoActive(false); await state.time.advance(50);
  assert.equal(state.queue.getThumbnailProgress().completed, 1); assert.equal(state.queue.getThumbnailProgress().failed, 0);
  console.log('PASS playback pause/resume does not count as a failure');
}
// Health diagnostics and manual repair agree on zero-byte, missing, and non-file caches.
{
  const rows = [1,2,3,4,5].map(id => row(id, {duration:12,width:640,height:360}));
  const state = setup(rows);
  for (const record of rows.slice(0,4)) {
    record.thumbnail_path = `thumb://${crypto.createHash('sha1').update(record.path).digest('hex')}.jpg`;
    const file = state.thumbnail.thumbnailFilePathFromUrl(record.thumbnail_path);
    if (record.id !== 4) state.files.set(file, record.id === 2 ? 0 : record.id === 3 ? -1 : 100);
  }
  const legacyPath = path.resolve('C:/health-test/thumbnails/历史 图片.jpg');
  rows[4].thumbnail_path = url.pathToFileURL(legacyPath).href;
  state.files.set(legacyPath, 100);
  const snapshot = {videos:rows,totalFiles:5,totalBytes:500,markedForDeletion:0,markedForDeletionBytes:0,organizePending:0,orphanVideoRecords:0,emptyFolders:0};
  const module = {exports:{}};
  const dependencies = {fs:state.fs,path,url,'./thumbnail':state.thumbnail,'./queries':{getLibraryHealthDatabaseSnapshot:()=>snapshot},'./media':{isComicExt:()=>false,isVideoFile:file=>file.endsWith('.mp4')}};
  vm.runInNewContext(compiled.get('health'), {module,exports:module.exports,require:name=>{assert.ok(name in dependencies,name);return dependencies[name];}});
  assert.equal(module.exports.getMediaLibraryHealth().missingThumbnails,3);
  assert.equal(module.exports.getMediaLibraryHealth().missingFiles,0);
  state.queue.enqueueMissingThumbnails([],true); await state.time.advance(100);
  const progress = state.queue.getThumbnailProgress();
  assert.equal(progress.total,3); assert.equal(progress.completed,2); assert.equal(progress.failed,1);
  assert.deepEqual(state.ready.map(record=>record.id),[2,4]);
  assert.equal(module.exports.getMediaLibraryHealth().missingThumbnails,1);
  assert.equal(state.failures[0][0],rows[2].path);
  console.log('PASS health counts, zero-byte repair, non-file rejection, and legacy file URLs');
}
// Failure paths and timeout reasons persist across module/app restarts.
{
  const directory = await mkdtemp(path.join(tmpdir(), 'medianest-thumbnail-log-test-'));
  try {
    const loadLogger = () => {
      const module = { exports: {} };
      const dependencies = { electron: { app: { getPath: () => directory } }, fs: realFs, path };
      vm.runInNewContext(compiled.get('thumbnailFailures'), {module, exports: module.exports, require: name => dependencies[name], console});
      return module.exports;
    };
    const offlineDrive = [...'ZYXWVUTSRQPONMLKJIHGFED'].find(letter => !realFs.existsSync(`${letter}:\\`)) ?? 'Z';
    const source = `${offlineDrive}:/测试视频/异常视频.mp4`;
    loadLogger().recordThumbnailFailure(source, '缩略图生成超时：单个视频处理超过 30 秒，已终止并移出本轮队列。');
    const restored = loadLogger().getThumbnailFailures();
    assert.equal(restored.length, 1); assert.equal(restored[0].path, source);
    assert.match(restored[0].reason, /超过 30 秒/); assert.match(restored[0].detail, /移出本轮队列/);
    const logger = loadLogger();
    assert.equal(logger.explainThumbnailFailure('timeout; prim:reserved trc:reserved'), '视频色彩参数含保留值，FFmpeg 截图转换失败。');
    const present = path.join(directory, 'existing.mp4');
    const deleted = path.join(directory, 'deleted.mp4');
    const removedRecord = path.join(directory, 'removed.mp4');
    realFs.writeFileSync(present, 'video'); realFs.writeFileSync(removedRecord, 'video');
    for (const file of [present, deleted, removedRecord, path.join(directory, '.medianest-merge-test.mp4')]) {
      logger.recordThumbnailFailure(file, 'test failure');
    }
    const pruned = logger.getThumbnailFailures(file => file !== removedRecord);
    assert.ok(pruned.some(item => item.path === present));
    assert.ok(!pruned.some(item => item.path === deleted || item.path === removedRecord || item.path.includes('.medianest-merge-')));
    assert.ok(pruned.some(item => item.path === source), 'offline drive diagnostics remain');
    logger.clearThumbnailFailures([present, source]);
    assert.equal(logger.getThumbnailFailures().length, 0, 'batch deletion removes persistent records');
    console.log('PASS persistent failure log includes source path and timeout reason');
  } finally {
    assert.ok(directory.startsWith(path.join(tmpdir(), 'medianest-thumbnail-log-test-')));
    await rm(directory, {recursive: true, force: true});
  }
}
// No idle timer, IPC signal, or startup hook can initiate codec scanning.
for (const file of ['electron/main.ts', 'electron/thumbnailQueue.ts', 'electron/preload.ts', 'src/App.tsx', 'src/api.ts']) {
  assert.doesNotMatch(await readFile(file, 'utf8'), /startBackgroundMetadataQueue|scheduleMetadataProbe|media-metadata-activity|setMediaMetadataForegroundActivity/);
}
console.log('PASS removed automatic metadata entry points');
