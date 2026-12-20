import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { appendFile, mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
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
      } else if (args.includes('-version')) {
        child.stdout.write(`ffmpeg version ${binary === 'requires-new-driver' ? '9.0.2' : '8.0.1'} test build\n`);
      } else if (args.includes('null')) {
        if (args.includes('-hwaccel') && mode === 'decode-probe-fails') {
          child.stderr.write('simulated unsupported hardware decoder'); child.emit('close', 1); return;
        }
        if (args.includes('lavfi') && (mode === 'hevc-probe-fails' || binary === 'requires-new-driver' || binary === 'broken-compatible')) {
          if (args.includes('hevc_nvenc')) child.stderr.write(binary === 'broken-compatible'
            ? '[hevc_nvenc @ 0001] No capable devices found'
            : 'The minimum required Nvidia driver for nvenc is 610.00 or newer');
          child.emit('close', 1); return;
        }
        if (args.includes('lavfi') && globalThis.__mergeProbeFailures) {
          child.emit('close', 1); return;
        }
        // Validation decodes the file without creating another output.
        if (mode === 'copy-decode-fails' && !commands.some((command) => command.args.includes('-filter_complex'))) {
          child.stderr.write('simulated copied packet corruption'); child.emit('close', 1); return;
        }
      } else {
        if (mode === 'legacy-filter' && args.includes('-/filter_complex')) {
          child.stderr.write("Unrecognized option '/filter_complex'.\nError splitting the argument list: Option not found");
          child.emit('close', 1);
          return;
        }
        const duration = mode === 'legacy-filter' ? 23 : mode === 'bad-duration' ? 50 : 3;
        const result = media(duration, mode !== 'no-output-audio' && (args.includes('[outa]') || args.includes('0:a:0?') && !args.includes('copy')));
        if (args.some(arg => arg === 'libx265' || arg === 'hevc_nvenc')) result.streams[0].codec_name = 'hevc';
        if (mode === 'legacy-filter') {
          const option = args.indexOf('-filter_complex_script');
          assert.ok(option >= 0);
          assert.match(await readFile(args[option + 1], 'utf8'), /concat=n=23:v=1:a=1/);
        }
        await writeFile(args.at(-1), JSON.stringify(result));
        child.stdout.write('out_time_m');
        child.stdout.write('s=1500000\nprogress=continue\n');
        if (mode === 'stall') {
          const ticker = setInterval(() => child.stdout.write('out_time_us=1500000\nprogress=continue\n'), 5);
          child.once('close', () => clearInterval(ticker));
          return;
        }
        if (mode === 'source-changed') await appendFile(args[args.indexOf('-i') + 1], '\n');
        if (mode === 'disk-full') {
          child.stderr.write('Error writing trailer: No space left on device\n');
          child.emit('close', 1);
          return;
        }
        if (mode === 'encoder-fails' || (mode === 'copy-fails' && args.includes('copy')) || (mode === 'hardware-fails' && args.includes('h264_nvenc'))
          || ((mode === 'hevc-encode-fails' || binary === 'fails-on-real-input') && args.includes('hevc_nvenc'))
          || (binary === 'fails-on-h264-input' && args.includes('h264_nvenc'))
          || (mode === 'hardware-decode-fails' && args.includes('-hwaccel'))) {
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
  const separateDirectory = join(directory, '导出到这里');
  await mkdir(separateDirectory);
  await writeFile(join(separateDirectory, '成品.mp4'), 'existing');
  assert.equal(await chooseMergeOutput([first, second], '成品', separateDirectory), join(separateDirectory, '成品 (1).mp4'));
  await assert.rejects(chooseMergeOutput([first, second], '成品', first), /输出目录/);
  await assert.rejects(chooseMergeOutput([first, second], '成品', join(directory, 'missing')), /输出目录/);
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
  const filter = commands.find((command) => command.args.includes('[outv]')).args;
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
  const manyClips = await Promise.all(Array.from({ length: 23 }, async (_, index) => {
    const clip = join(directory, '旧版本滤镜素材 ' + index + '.mp4');
    await writeFile(clip, JSON.stringify(media(1)));
    return clip;
  }));
  commands = [];
  mode = 'legacy-filter';
  await mergeVideoFiles(manyClips, join(directory, '旧版本滤镜.mp4'), {
    ...options, outputSettings: { mode: 'auto', fit: 'contain', toneMapHdr: false, compression: 'balanced', compressionEncoder: 'cpu' },
  });
  assert.deepEqual(commands.filter(command => command.args.includes('libx265'))
    .map(command => command.args.find(arg => arg === '-/filter_complex' || arg === '-filter_complex_script')),
  ['-/filter_complex', '-filter_complex_script'], 'old FFmpeg falls back to the legacy file option with the same encoder');
  assert.equal((await readdir(directory)).filter((name) => name.startsWith('.medianest-merge-')).length, 0);
  const outputSettings = { mode: 'auto', fit: 'contain', toneMapHdr: false, compression: 'balanced' };
  for (const [scenario, expectedEncoders, expectedNote] of [
    ['success', ['hevc_nvenc'], undefined],
    ['hevc-encode-fails', ['hevc_nvenc', 'libx265'], /显卡编码未通过/],
    ['hevc-probe-fails', ['libx265'], /显卡编码初始化失败/],
  ]) {
    commands = [];
    mode = scenario;
    const progress = [];
    await mergeVideoFiles([first, second], join(directory, scenario + '-hevc.mp4'), {
      ...options, ffmpeg: scenario, outputSettings, onProgress: (_, info) => progress.push(info),
    });
    const encodes = commands.filter(({ args }) => args.includes('[outv]')).map(({ args }) => args);
    assert.deepEqual(encodes.map(args => args[args.indexOf('-c:v') + 1]), expectedEncoders);
    assert.ok(encodes.every(args => args.includes('hvc1')), 'hardware and software produce tagged HEVC');
    if (expectedNote) assert.match(progress.at(-1).note, expectedNote);
    else assert.match(progress.at(-1).encoder, /NVENC/);
  }
  mode = 'success';
  commands = [];
  await mergeVideoFiles([first, second], join(directory, 'hevc-probe-recovered.mp4'), {
    ...options, ffmpeg: 'hevc-probe-fails', outputSettings,
  });
  assert.ok(commands.some(({ args }) => args.includes('[outv]') && args.includes('hevc_nvenc')),
    'a failed probe does not force subsequent jobs to use software');
  commands = [];
  const hardwareProgress = [];
  await mergeVideoFiles([first, second], join(directory, 'hevc-compatible-build.mp4'), {
    ...options, ffmpeg: 'requires-new-driver', hevcFfmpegCandidates: ['broken-compatible', 'compatible'], outputSettings,
    onProgress: (_, info) => hardwareProgress.push(info),
  });
  assert.equal(commands.find(({ args }) => args.includes('[outv]'))?.binary, 'compatible',
    'a failing profile build does not block the default compatibility build');
  assert.ok(!commands.some(({ args, binary }) => args.includes('lavfi') && binary === 'requires-new-driver'));
  assert.equal(hardwareProgress.at(-1).note, undefined);
  const fallbackProgress = [];
  await mergeVideoFiles([first, second], join(directory, 'hevc-probe-diagnostics.mp4'), {
    ...options, ffmpeg: 'requires-new-driver', hevcFfmpegCandidates: ['broken-compatible'], outputSettings,
    onProgress: (_, info) => fallbackProgress.push(info),
  });
  assert.match(fallbackProgress.at(-1).note, /已改用 CPU/);
  assert.deepEqual(fallbackProgress.at(-1).encoderDetails, [
    'FFmpeg 8.0.1 · broken-compatible：NVENC 初始化失败（No capable devices found）',
    'FFmpeg 9.0.2 · requires-new-driver：NVENC 需要 NVIDIA 驱动 610.00 或更新版本',
    'FFmpeg 9.0.2 · requires-new-driver：libx265',
  ]);
  commands = [];
  const retryProgress = [];
  await mergeVideoFiles([first, second], join(directory, 'hevc-retry-another-build.mp4'), {
    ...options, hevcFfmpegCandidates: ['fails-on-real-input', 'compatible'], outputSettings,
    onProgress: (_, info) => retryProgress.push(info),
  });
  assert.deepEqual(commands.filter(({ args }) => args.includes('[outv]')).map(({ binary }) => binary),
    ['fails-on-real-input', 'compatible']);
  assert.match(retryProgress.at(-1).encoder, /NVENC/);
  assert.match(retryProgress.at(-1).encoderDetails[0], /fails-on-real-input：hevc_nvenc 编码失败.*simulated encoder failure/);
  assert.equal(retryProgress.at(-1).attempt, 1);
  mode = 'disk-full';
  commands = [];
  const diskFullOutput = join(directory, 'disk-full-hevc.mp4');
  await assert.rejects(mergeVideoFiles([first, second], diskFullOutput, {
    ...options, hevcFfmpegCandidates: ['compatible'], outputSettings,
  }), /磁盘空间不足.*更换保存位置/);
  assert.deepEqual(commands.filter(({ args }) => args.includes('[outv]')).map(({ binary }) => binary), ['compatible'],
    'running out of disk space does not trigger a second encode');
  assert.ok(!(await readdir(directory)).some(name => name.startsWith('.medianest-merge-') || name === 'disk-full-hevc.mp4'));
  mode = 'success';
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
  mode = 'disk-full'; commands = [];
  await assert.rejects(mergeVideoFiles([first, second], join(directory, 'disk-full-copy.mp4'), options), /磁盘空间不足/);
  assert.equal(commands.filter(({ args }) => args.includes('copy')).length, 1);
  assert.ok(!commands.some(({ args }) => args.includes('[outv]')), 'running out of disk space during direct copy does not start a re-encode');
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
  assert.equal((await selectMergeEncoder('encode-new-adapter', false)).name, 'h264_nvenc',
    'a failed real encode allows the next job to probe hardware again');

  mode = 'success'; commands = [];
  const h264Reports = [];
  await mergeVideoFiles([first, second], join(directory, 'h264-compatible-build.mp4'), {
    ...options, ffmpeg: 'requires-new-driver', hevcFfmpegCandidates: ['broken-compatible', 'compatible'],
    onProgress: (_, info) => h264Reports.push(info),
  });
  assert.equal(commands.find(({ args }) => args.includes('[outv]')).binary, 'compatible');
  assert.match(h264Reports.at(-1).encoder, /NVIDIA/);
  assert.ok(h264Reports.at(-1).encoderDetails.some(detail => detail.includes('compatible：h264_nvenc')));

  commands = [];
  await mergeVideoFiles([first, second], join(directory, 'h264-retry-build.mp4'), {
    ...options, hevcFfmpegCandidates: ['fails-on-h264-input', 'compatible'],
  });
  assert.deepEqual(commands.filter(({ args }) => args.includes('[outv]')).map(({ binary }) => binary),
    ['fails-on-h264-input', 'compatible'], 'H.264 retries the next compatibility build before CPU encoding');

  const decodeFirst = join(directory, '硬件解码1.avi');
  const decodeSecond = join(directory, '硬件解码2.avi');
  for (const [path, duration] of [[decodeFirst, 1], [decodeSecond, 2]]) {
    const info = media(duration);
    Object.assign(info.streams[0], { codec_name: 'mpeg4', pix_fmt: 'yuv420p' });
    await writeFile(path, JSON.stringify(info));
  }
  for (const scenario of ['success', 'decode-probe-fails', 'hardware-decode-fails']) {
    mode = scenario; commands = [];
    const decodeReports = [];
    await mergeVideoFiles([decodeFirst, decodeSecond], join(directory, scenario + '-decode.mp4'), {
      ...options, ffmpeg: 'decoder-' + scenario, onProgress: (_, info) => decodeReports.push(info),
    });
    const encodes = commands.filter(({ args }) => args.includes('[outv]'));
    assert.ok(encodes.every(({ args }) => args.includes('h264_nvenc')), 'decode fallback preserves GPU encoding');
    assert.equal(encodes[0].args.filter(arg => arg === '-hwaccel').length, scenario === 'decode-probe-fails' ? 0 : 2,
      'hardware decode is enabled independently for each supported input');
    assert.equal(encodes.length, scenario === 'hardware-decode-fails' ? 2 : 1);
    if (scenario === 'hardware-decode-fails') {
      assert.ok(!encodes[1].args.includes('-hwaccel'));
      assert.match(decodeReports.at(-1).note, /已改用 CPU 解码/);
    }
    assert.match(decodeReports.at(-1).decoder, scenario === 'success' ? /GPU 解码 2\/2/ : /CPU 解码/);
  }

  mode = 'stall'; commands = [];
  const timedOut = join(directory, 'timeout.mp4');
  await assert.rejects(mergeVideoFiles([first, second], timedOut, { ...options, idleTimeoutMs: 45 }), /长时间没有进度/,
    'repeated FFmpeg messages with no timestamp progress must not keep the worker alive');
  const cancellation = new AbortController();
  const canceledOutput = join(directory, 'canceled.mp4');
  await assert.rejects(mergeVideoFiles([first, second], canceledOutput, { ...options, signal: cancellation.signal,
    onProgress: ratio => { if (ratio > .1) setImmediate(() => cancellation.abort()); } }), /已取消/);
  assert.ok(!commands.some(command => command.args.includes('-ss')), 'stalled attempts must never reach output verification');
  mode = 'source-changed';
  await assert.rejects(mergeVideoFiles([first, second], join(directory, 'changed.mp4'), options), /源视频发生变化/);
  mode = 'success'; commands = [];
  const occupiedOutput = join(directory, 'occupied.mp4');
  const suffixOutput = join(directory, 'occupied (1).mp4');
  await writeFile(occupiedOutput, 'occupied while encoding');
  assert.equal(await mergeVideoFiles([first, second], occupiedOutput, { ...options, noOverwrite: true,
    nextOutput: async () => suffixOutput }), suffixOutput);
  assert.equal(await readFile(occupiedOutput, 'utf8'), 'occupied while encoding');
  assert.equal(commands.filter(command => command.args.includes('-filter_complex')).length, 1, 'name collision should not trigger another encode');
  assert.ok(commands.some(command => command.args.includes('-ss') && command.args.includes('0.600')), 'short sampled validation includes the join');
  const files = await readdir(directory);
  assert.ok(!files.includes('timeout.mp4') && !files.includes('canceled.mp4') && !files.includes('changed.mp4'));
  assert.equal(files.filter(name => name.startsWith('.medianest-merge-')).length, 0);
  console.log('PASS source validation, progress stalls, cancellation, source changes, encoder fallback, join checks, collision-safe publication, cleanup');
} finally {
  delete globalThis.__mergeSpawn;
  delete globalThis.__mergeLinkError;
  delete globalThis.__mergeProbeFailures;
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !target.startsWith('medianest-merge-test-')) throw new Error('Unexpected test cleanup target');
  await rm(directory, { recursive: true, force: true });
}
