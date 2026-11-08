import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';

const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-merge-test-'));
let mode = 'success';
let commands = [];
const media = (duration, audio = true) => ({ streams: [
  { codec_type: 'video', width: 320, height: 240, duration: String(duration) },
  ...(audio ? [{ codec_type: 'audio' }] : []),
], format: { duration: String(duration) } });

// Exercise real filesystem publication and cleanup with controlled child process results.
globalThis.__mergeSpawn = (binary, args) => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => child.emit('close', 1);
  commands.push({ binary, args });
  setImmediate(async () => {
    try {
      if (binary === 'probe') {
        child.stdout.write(await readFile(args.at(-1)));
      } else if (args.includes('null')) {
        if (args.includes('lavfi') && globalThis.__mergeProbeFailures) {
          child.emit('close', 1); return;
        }
        // Validation decodes the file without creating another output.
        if (mode === 'copy-decode-fails' && !commands.some((command) => command.args.includes('-filter_complex'))) {
          child.stderr.write('simulated copied packet corruption'); child.emit('close', 1); return;
        }
      } else {
        const result = mode === 'bad-duration' ? media(50) : mode === 'no-output-audio' || args.includes('copy') ? media(3, false) : media(3);
        await writeFile(args.at(-1), JSON.stringify(result));
        child.stdout.write('out_time_m');
        child.stdout.write('s=1500000\nprogress=continue\n');
        if (mode === 'encoder-fails' || (mode === 'copy-fails' && args.includes('copy')) || (mode === 'hardware-fails' && args.includes('h264_nvenc'))) {
          child.stderr.write('simulated encoder failure');
          child.emit('close', 1);
          return;
        }
      }
      child.emit('close', 0);
    } catch (error) { child.stderr.write(String(error)); child.emit('close', 1); }
  });
  return child;
};

try {
  const bundle = await build({ entryPoints: [resolve('electron/merge.ts')], bundle: true, write: false,
    platform: 'node', format: 'esm', plugins: [{ name: 'controlled-process', setup(builder) {
      builder.onResolve({ filter: /^child_process$/ }, () => ({ path: 'process', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const spawn = (...args) => globalThis.__mergeSpawn(...args);' }));
      builder.onResolve({ filter: /^fs\/promises$/ }, () => ({ path: 'filesystem', namespace: 'test-filesystem' }));
      builder.onLoad({ filter: /.*/, namespace: 'test-filesystem' }, () => ({ contents: `
        export * from 'node:fs/promises';
        import { link as nativeLink } from 'node:fs/promises';
        export const link = (...args) => {
          if (globalThis.__mergeLinkError) return Promise.reject(Object.assign(new Error('simulated link error'), { code: globalThis.__mergeLinkError }));
          return nativeLink(...args);
        };` }));
    } }],
  });
  const modulePath = join(directory, 'merge-test.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const { mergeVideoFiles, validateMergePaths, createProgressParser, chooseMergeSpec, canCopyClips, concatManifest, chooseMergeOutput, publishMergeOutput, selectMergeEncoder } = await import(pathToFileURL(modulePath).href);
  const first = join(directory, '带声音.mp4');
  const second = join(directory, '无声音.mp4');
  const other = join(directory, '其他组.mp4');
  const output = join(directory, '输出.mp4');
  await writeFile(first, JSON.stringify(media(1)));
  await writeFile(second, JSON.stringify(media(2, false)));
  await writeFile(other, 'other group must survive');
  const options = { ffmpeg: 'encode', ffprobe: 'probe' };
  assert.equal((await selectMergeEncoder('probe-hardware', false)).name, 'h264_nvenc');
  const beforeCache = commands.length;
  await selectMergeEncoder('probe-hardware', false);
  assert.equal(commands.length, beforeCache, 'hardware probe result is cached');
  assert.equal((await selectMergeEncoder('ten-bit', true)).name, 'libx264');
  globalThis.__mergeProbeFailures = true;
  assert.equal((await selectMergeEncoder('probe-unavailable', false)).name, 'libx264');
  delete globalThis.__mergeProbeFailures;
  commands = [];
  const publicationSource = join(directory, 'publication-source.mp4');
  await writeFile(publicationSource, 'verified video');
  for (const code of ['EISDIR', 'ENOTSUP', 'EPERM', 'EXDEV']) {
    globalThis.__mergeLinkError = code;
    const target = join(directory, `fallback-${code}.mp4`);
    await publishMergeOutput(publicationSource, target);
    assert.equal(await readFile(target, 'utf8'), 'verified video', code + ' uses exclusive copy');
    await assert.rejects(publishMergeOutput(publicationSource, target), { code: 'EEXIST' });
    assert.equal(await readFile(target, 'utf8'), 'verified video', code + ' preserves an existing file');
  }
  globalThis.__mergeLinkError = 'EIO';
  await assert.rejects(publishMergeOutput(publicationSource, join(directory, 'io-error.mp4')), { code: 'EIO' });
  delete globalThis.__mergeLinkError;
  assert.equal(await chooseMergeOutput([first, second]), join(directory, '带声音_合并.mp4'));
  await writeFile(join(directory, '带声音_合并.mp4'), 'existing');
  assert.equal(await chooseMergeOutput([first, second]), join(directory, '带声音_合并 (1).mp4'));
  assert.equal(await chooseMergeOutput([first, second], '自定义名称'), join(directory, '自定义名称.mp4'));
  await assert.rejects(chooseMergeOutput([first, second], '../outside.mp4'), /文件名/);
  await assert.rejects(chooseMergeOutput([first, second], 'CON.mp4'), /保留/);
  assert.equal(await chooseMergeOutput([first, join(directory, 'other', 'clip.mp4')]), join(directory, '带声音_合并 (1).mp4'));
  if (process.platform === 'win32') await assert.rejects(chooseMergeOutput(['D:/one.mp4', 'F:/two.mp4']), /跨盘符/);
  await assert.rejects(validateMergePaths([first, second, join(directory, 'missing.mp4')]), /不存在或无法读取/);
  assert.equal(commands.length, 0, 'missing sources fail before encoding');
  await assert.rejects(mergeVideoFiles([first, second], first, options), /不能覆盖/);
  await assert.rejects(mergeVideoFiles([first, second], other, { ...options, protectedPaths: [other] }), /不能覆盖/);
  assert.equal(await readFile(other, 'utf8'), 'other group must survive');

  const progress = [];
  const parser = createProgressParser(3, (value) => progress.push(value));
  parser('out_time_m'); parser('s=1500000\n'); parser('out_time_us=1000000\n');
  parser('out_time_us=999999999\n');
  assert.deepEqual(progress, [0.5, 0.98], 'split progress is monotonic and capped before validation');
  for (const failure of ['encoder-fails', 'bad-duration', 'no-output-audio']) {
    mode = failure;
    await writeFile(output, 'existing output');
    await assert.rejects(mergeVideoFiles([first, second], output, options));
    assert.equal(await readFile(output, 'utf8'), 'existing output', failure + ' preserves output');
    assert.equal((await readdir(directory)).filter((name) => name.startsWith('.medianest-merge-')).length, 0, failure + ' removes partial file');
  }
  mode = 'success'; commands = [];
  const updates = [];
  await mergeVideoFiles([first, second], output, { ...options, onProgress: (value) => updates.push(value) });
  assert.equal(JSON.parse(await readFile(output, 'utf8')).format.duration, '3');
  assert.equal(updates.at(-1), 1);
  const filter = commands.find((command) => command.binary === 'encode').args;
  assert.match(filter[filter.indexOf('-filter_complex') + 1], /anullsrc=r=48000:cl=stereo/);
  assert.match(filter[filter.indexOf('-filter_complex') + 1], /apad,atrim=duration=1/);
  assert.notEqual(filter.at(-1), output, 'encoder only writes temporary output');
  const beforeExclusive = await readFile(output, 'utf8');
  await assert.rejects(mergeVideoFiles([first, second], output, { ...options, noOverwrite: true }), /EEXIST/);
  assert.equal(await readFile(output, 'utf8'), beforeExclusive);
  const exclusiveOutput = join(directory, 'exclusive.mp4');
  await mergeVideoFiles([first, second], exclusiveOutput, { ...options, noOverwrite: true });
  assert.ok((await readFile(exclusiveOutput)).length > 0);
  assert.equal((await readdir(directory)).filter((name) => name.startsWith('.medianest-merge-')).length, 0);
  const specClip = (width, height, rate, extra = {}) => ({ path: 'clip.mp4', duration: 1, hasAudio: false,
    video: { codec_type: 'video', width, height, avg_frame_rate: rate, ...extra }, streams: [] });
  assert.deepEqual(chooseMergeSpec([specClip(1920, 1080, '30000/1001'), specClip(3840, 2160, '60/1')]), { width: 3840, height: 2160, fps: 60, rate: '60/1' });
  assert.equal(chooseMergeSpec([specClip(1920, 1080, '60/1', { side_data_list: [{ rotation: 90 }] })]).width, 1080);
  const copiedMedia = media(1, false);
  Object.assign(copiedMedia.streams[0], { codec_name: 'h264', extradata_hash: 'SHA256:same', pix_fmt: 'yuv420p',
    time_base: '1/15360', avg_frame_rate: '30/1', r_frame_rate: '30/1', start_time: '0' });
  const copiedClip = { path: first, duration: 1, hasAudio: false, video: copiedMedia.streams[0], streams: copiedMedia.streams };
  assert.equal(canCopyClips([copiedClip, copiedClip]), true);
  const differentTags = { ...copiedClip.video, tags: { creation_time: 'different', handler_name: 'different' } };
  assert.equal(canCopyClips([copiedClip, { ...copiedClip, video: differentTags, streams: [differentTags] }]), true);
  const rotated = { ...copiedClip.video, tags: { rotate: '90' } };
  assert.equal(canCopyClips([copiedClip, { ...copiedClip, video: rotated, streams: [rotated] }]), false);
  assert.equal(canCopyClips([copiedClip, { ...copiedClip, streams: [{ ...copiedClip.video, extradata_hash: 'different' }], video: { ...copiedClip.video, extradata_hash: 'different' } }]), false);
  assert.equal(canCopyClips([copiedClip, { ...copiedClip, path: 'bad\npath' }]), false);
  assert.ok(concatManifest([{ ...copiedClip, path: "D:\\片段\\it's.mp4" }]).includes("file 'D:/片段/it'\\''s.mp4'"));
  await writeFile(first, JSON.stringify(copiedMedia));
  await writeFile(second, JSON.stringify({ ...copiedMedia, streams: copiedMedia.streams.map((stream) => ({ ...stream, duration: '2' })), format: { duration: '2' } }));
  // A copied all-silent result must remain silent.
  mode = 'success'; commands = [];
  await mergeVideoFiles([first, second], output, options);
  assert.ok(commands.some((command) => command.args.includes('copy')));
  assert.ok(!commands.some((command) => command.args.includes('-filter_complex')));
  assert.equal(JSON.parse(await readFile(output, 'utf8')).streams.length, 1);
  mode = 'copy-fails'; commands = [];
  const reports = [];
  await mergeVideoFiles([first, second], output, { ...options, onProgress: (_, info) => reports.push(info) });
  assert.ok(commands.some((command) => command.args.includes('copy')));
  assert.ok(commands.some((command) => command.args.includes('-filter_complex')));
  assert.ok(reports.some((info) => info?.note?.includes('自动改为重新编码')));
  mode = 'copy-decode-fails'; commands = [];
  await mergeVideoFiles([first, second], output, options);
  assert.ok(commands.some((command) => command.args.includes('-filter_complex')), 'damaged copied packets trigger re-encoding');
  assert.equal((await readdir(directory)).filter((name) => name.startsWith('.medianest-merge-')).length, 0);
  await writeFile(first, JSON.stringify(media(1)));
  await writeFile(second, JSON.stringify(media(2, false)));
  mode = 'hardware-fails'; commands = [];
  const hardwareReports = [];
  await mergeVideoFiles([first, second], output, { ...options, ffmpeg: 'encode-new-adapter', onProgress: (_, info) => hardwareReports.push(info) });
  assert.ok(commands.some((command) => command.args.includes('-filter_complex') && command.args.includes('h264_nvenc')));
  assert.ok(commands.some((command) => command.args.includes('-filter_complex') && command.args.includes('libx264')));
  assert.ok(hardwareReports.some((info) => info?.note?.includes('CPU')));
  assert.equal((await selectMergeEncoder('encode-new-adapter', false)).name, 'libx264');
  console.log('PASS missing source, protected inputs, split progress, encoder failure, invalid output, silent clip, atomic publication, cleanup');
} finally {
  delete globalThis.__mergeSpawn;
  delete globalThis.__mergeLinkError;
  delete globalThis.__mergeProbeFailures;
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !target.startsWith('medianest-merge-test-')) throw new Error('Unexpected test cleanup target');
  await rm(directory, { recursive: true, force: true });
}
