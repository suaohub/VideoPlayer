import { build } from 'esbuild';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Exercise the real queue with cancellable disk workers and an in-memory DB.
async function scenario(kind) {
  const calls = [];
  const failures = [];
  let progress;
  let maxDone = 0;
  const rows = [1, 2, 3].map(id => ({ id, path: `${id}.mp4`, ext: '.mp4', size: 1, mtime: 1, duration: 10, width: 100, height: 100 }));
  const worker = (path, signal) => new Promise(resolve => {
    calls.push({ path, signal });
    const timer = setTimeout(() => resolve(kind === 'metadata' ? { video_codec: 'h264' } : 'thumb://ok.jpg'), 40);
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(null); }, { once: true });
  });
  const mocks = {
    './db': { getDb: () => ({ prepare: () => ({ all: () => rows, get: id => rows.find(row => row.id === id), run: () => ({ changes: 1 }) }) }) },
    './thumbnailFailures': { recordThumbnailFailure: (...args) => failures.push(args) },
    './thumbnail': { buildThumbnailAsync: async (p, m, o) => ({ ...m, thumbnail_path: await worker(p, o.signal) }), isValidThumbnailFile: () => false, thumbnailFilePathFromUrl: () => null },
    './mediaMetadata': { probeMediaMetadata: worker },
    './media': { isAudioFile: () => false, isTextFile: () => false, isComicExt: () => false, VIDEO_EXTS: ['.mp4'], AUDIO_EXTS: [] },
    fs: { existsSync: () => true },
    os: { cpus: () => Array(4).fill({}) },
  };
  const result = await build({ entryPoints: ['electron/thumbnailQueue.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'mock', setup(b) { b.onResolve({ filter: /.*/ }, args => args.importer ? { path: args.path, external: true } : undefined); } }] });
  const module = { exports: {} };
  vm.runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require: name => { assert.ok(mocks[name], name); return mocks[name]; }, AbortController, setTimeout, clearTimeout, console });
  const queue = module.exports;
  queue.setThumbnailListeners(() => {}, p => { progress = p; maxDone = Math.max(maxDone, p.done); });
  queue.setPlaybackIoActive(true);
  let batch;
  if (kind === 'metadata') batch = queue.generateMetadataFullSpeed();
  else queue.enqueueThumbnails([1, 2, 3]);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(calls.length, 0, 'no disk jobs start during playback');
  queue.setPlaybackIoActive(false);
  for (let attempt = 0; calls.length === 0 && attempt < 100; attempt++) await new Promise(r => setTimeout(r, 5));
  assert.ok(calls.length > 0);
  queue.setPlaybackIoActive(true);
  const count = calls.length;
  assert.ok(calls.every(c => c.signal.aborted), 'active disk jobs are cancelled');
  await new Promise(r => setTimeout(r, 80));
  assert.equal(calls.length, count, 'cancelled jobs stay queued');
  assert.equal(failures.length, 0, 'playback cancellation is not a failure');
  queue.setThumbnailGenerationPaused(false);
  assert.equal(calls.length, count, 'import completion cannot override playback protection');
  queue.setPlaybackIoActive(false);
  if (batch) {
    assert.deepEqual(JSON.parse(JSON.stringify(await batch.completion)), { total: 3, completed: 3, failed: 0 });
  } else {
    await new Promise(r => setTimeout(r, 150));
    assert.equal(maxDone, 3);
    assert.equal(progress.pending, 0);
  }
  assert.equal(failures.length, 0);
}
await scenario('thumbnail');
await scenario('metadata');
console.log('Playback I/O pause, cancellation and resume checks passed.');
