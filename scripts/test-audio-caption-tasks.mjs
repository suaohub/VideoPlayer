import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';

const generated = [];
const migrations = [];
let pending;
let cancelCalls = 0;
let readCaptions = async () => ({ success: true });
globalThis.captionTaskTestService = {
  getAudioCaptions: (...args) => readCaptions(...args),
  saveAudioCaption: async (...args) => {
    migrations.push(args);
    return { success: true, location: 'sidecar' };
  },
  generateAudioCaptions: (...args) => new Promise(resolve => {
    generated.push(args);
    pending = { resolve, progress: args[3] };
  }),
  cancelAudioTranscription: () => {
    cancelCalls += 1;
    pending?.resolve({ success: false, error: '识别任务已取消' });
    return true;
  },
};
const bundled = await build({
  entryPoints: ['electron/audioCaptionTasks.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{
    name: 'isolated-caption-engine',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/audioTranscription$/ }, () => ({ path: 'engine', namespace: 'caption-test' }));
      builder.onLoad({ filter: /.*/, namespace: 'caption-test' }, () => ({
        contents: ['getAudioCaptions', 'saveAudioCaption', 'generateAudioCaptions', 'cancelAudioTranscription']
          .map(name => `export const ${name} = (...args) => globalThis.captionTaskTestService.${name}(...args);`).join('\n'),
      }));
    },
  }],
});
const service = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const directory = join(tmpdir(), 'medianest-caption-task-fixtures');
const track = name => ({ path: join(directory, name + '.mp3'), name });
const request = (names, mode = 'batch') => ({ mode, tracks: names.map(track), language: 'zh', model: 'small' });
const waitFor = async predicate => {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Background caption task did not reach the expected state');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};
const waitForEnd = () => waitFor(() => !['running', 'canceling'].includes(service.getAudioCaptionTask()?.status));
const events = [];
let observing = true;
const observe = task => { if (observing) events.push(task); };

const first = request(['first'], 'single');
first.overwriteSidecar = true;
const started = service.startAudioCaptionTask(directory, first, observe);
assert.equal(started.success, true);
first.model = 'base';
assert.equal(service.startAudioCaptionTask(directory, request(['other']), observe).success, false);
assert.equal(service.dismissAudioCaptionTask(started.task.id), false);
assert.equal(service.cancelAudioCaptionTask('stale-task'), false);
await waitFor(() => generated.length === 1);
assert.equal(generated[0][5], 'small');
assert.equal(generated[0][4], true);
pending.progress({ phase: 'recognition', percent: 42, message: '正在识别' });
assert.equal(service.getAudioCaptionTask().progress.percent, 42);
const snapshot = service.getAudioCaptionTask();
snapshot.items[0].status = 'failed';
assert.equal(service.getAudioCaptionTask().items[0].status, 'running');
observing = false;
pending.progress({ phase: 'recognition', percent: 67, message: '正在识别' });
assert.equal(service.getAudioCaptionTask().progress.percent, 67);
pending.resolve({ success: true, lrc: '[00:01.00]后台字幕', lrcLocation: 'sidecar' });
await waitForEnd();
assert.equal(service.getAudioCaptionTask().status, 'completed');
assert.equal(service.getAudioCaptionTask().items[0].status, 'generated');
assert.equal(cancelCalls, 0);
assert.equal(service.dismissAudioCaptionTask(started.task.id), true);
assert.equal(service.getAudioCaptionTask(), null);
observing = true;
console.log('PASS Single tasks preserve model options and survive observer removal; progress reconnects and results can be dismissed');

readCaptions = async (_directory, path) => path.includes('existing')
  ? { success: true, sidecarLrcExists: true }
  : path.includes('cached') ? { success: true, lrc: '[00:01.00]缓存歌词', transcriptionModels: { lrc: 'base' } }
    : { success: true };
const batch = request(['existing', 'cached', 'new', 'tail']);
batch.tracks.push(track('new'));
const second = service.startAudioCaptionTask(directory, batch, observe);
await waitFor(() => generated.length === 2);
assert.equal(service.getAudioCaptionTask().items.length, 4);
assert.deepEqual(service.getAudioCaptionTask().items.slice(0, 2).map(item => item.status), ['skipped', 'migrated']);
assert.equal(migrations[0][4], 'base');
assert.equal(generated[1][4], false);
assert.equal(service.cancelAudioCaptionTask(second.task.id), true);
await waitForEnd();
assert.equal(service.getAudioCaptionTask().status, 'canceled');
assert.deepEqual(service.getAudioCaptionTask().items.map(item => item.status), ['skipped', 'migrated', 'canceled', 'canceled']);
assert.equal(generated.length, 2);
assert.equal(cancelCalls, 1);
assert.equal(service.cancelAudioCaptionTask(second.task.id), false);
service.dismissAudioCaptionTask(second.task.id);
console.log('PASS Batch tasks skip sidecar lyrics, migrate cached lyrics with provenance, deduplicate tracks and stop remaining work on cancel');

readCaptions = async () => ({ success: true });
const third = service.startAudioCaptionTask(directory, request(['good', 'bad', 'last']), observe);
await waitFor(() => generated.length === 3);
pending.resolve({ success: true, lrc: 'lyrics', lrcLocation: 'appdata', warning: '目录不可写' });
await waitFor(() => generated.length === 4);
pending.resolve({ success: false, error: 'fixture recognition failure' });
await waitFor(() => generated.length === 5);
pending.resolve({ success: true, lrc: 'lyrics', lrcLocation: 'sidecar' });
await waitForEnd();
assert.equal(service.getAudioCaptionTask().status, 'partial');
assert.deepEqual(service.getAudioCaptionTask().items.map(item => item.status), ['generated', 'failed', 'generated']);
assert.equal(service.getAudioCaptionTask().items[0].warning, '目录不可写');
service.dismissAudioCaptionTask(third.task.id);
console.log('PASS Individual failures preserve successful results and allow the rest of a batch to complete');

let finishRead;
readCaptions = () => new Promise(resolve => { finishRead = resolve; });
const fourth = service.startAudioCaptionTask(directory, request(['checking']), observe);
service.cancelAudioCaptionTask(fourth.task.id);
finishRead({ success: true });
await waitForEnd();
assert.equal(generated.length, 5);
assert.equal(cancelCalls, 1);
service.dismissAudioCaptionTask(fourth.task.id);
service.startAudioCaptionTask(directory, request(['shutdown'], 'single'), observe);
await waitFor(() => generated.length === 6);
await service.stopAudioCaptionTask();
assert.equal(service.getAudioCaptionTask().status, 'canceled');
assert.equal(cancelCalls, 2);
assert.equal(service.startAudioCaptionTask(directory, { ...request(['invalid']), tracks: [{ path: join(directory, 'video.mp4') }] }, observe).success, false);
assert.equal(service.startAudioCaptionTask(directory, { ...request(['invalid']), tracks: [{ path: 'relative.mp3' }] }, observe).success, false);
console.log('PASS Cancellation during preflight avoids starting recognition; app shutdown waits for the active worker to stop');
delete globalThis.captionTaskTestService;
