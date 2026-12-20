import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ffmpeg = process.env.FFMPEG_BIN || 'ffmpeg';
const ffprobe = process.env.FFPROBE_BIN || 'ffprobe';
const hevcFfmpegCandidates = process.env.MEDIANEST_TEST_HEVC_FFMPEG ? [process.env.MEDIANEST_TEST_HEVC_FFMPEG] : [];
const temp = resolve(tmpdir());
const directory = await mkdtemp(join(temp, 'medianest-real-merge-'));
const run = (program, args) => execFileSync(program, args, { windowsHide: true, timeout: 30_000 });
const makeClip = (path, color, geometry, fps, audio = false) => run(ffmpeg, [
  '-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=${geometry}:r=${fps}:d=2`,
  ...(audio ? ['-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=2', '-c:a', 'aac'] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path,
]);
const probe = path => JSON.parse(run(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path]));
const colorAt = (path, time) => run(ffmpeg, [
  '-hide_banner', '-nostdin', '-v', 'error', '-ss', String(time), '-i', path, '-frames:v', '1',
  '-vf', 'crop=2:2,scale=1:1,format=rgb24', '-an', '-f', 'rawvideo', '-',
]);
const audioLevel = (path, time) => {
  const data = run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-ss', String(time), '-i', path, '-t', '0.2',
    '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
  assert.ok(data.length > 0, 'sample contains audio timestamps');
  let energy = 0;
  for (let offset = 0; offset + 1 < data.length; offset += 2) energy += data.readInt16LE(offset) ** 2;
  return energy;
};

try {
  const bundle = join(directory, 'merge.mjs');
  await build({ entryPoints: [resolve('electron/merge.ts')], bundle: true, platform: 'node', format: 'esm', outfile: bundle });
  const { mergeVideoFiles, inspectMergeSources } = await import(pathToFileURL(bundle).href);
  const red = join(directory, "红色 one's.mp4");
  const blue = join(directory, '蓝色.mp4');
  const portrait = join(directory, '竖版带音轨.mkv');
  makeClip(red, 'red', '320x180', 30);
  makeClip(blue, 'blue', '320x180', 30);
  makeClip(portrait, 'lime', '240x320', 24, true);
  const inputs = await Promise.all([red, blue, portrait].map(path => readFile(path)));
  const direct = join(directory, '直接拼接.mp4');
  const copyProgress = [];
  await mergeVideoFiles([blue, red], direct, { ffmpeg, ffprobe, noOverwrite: true, onProgress: (_, info) => copyProgress.push(info) });
  assert.equal(copyProgress.at(-1).method, 'copy');
  assert.ok(Math.abs(Number(probe(direct).format.duration) - 4) < .15);
  assert.ok(colorAt(direct, .4)[2] > 170, 'first segment is blue');
  assert.ok(colorAt(direct, 2.4)[0] > 170, 'second segment is red');
  assert.equal(probe(direct).streams.filter(stream => stream.codec_type === 'audio').length, 0, 'silent inputs stay silent');
  const defaultSettings = { mode: 'auto', fit: 'contain', toneMapHdr: false };
  const inspected = await inspectMergeSources([red, blue, portrait], ffprobe);
  assert.equal(inspected.failures.length, 0);
  assert.equal(inspected.sources[2].fps, 24);
  const explicitCopy = join(directory, '显式自动拼接.mp4');
  const explicitProgress = [];
  await mergeVideoFiles([blue, red], explicitCopy, { ffmpeg, ffprobe, outputSettings: defaultSettings, noOverwrite: true,
    onProgress: (_, info) => explicitProgress.push(info) });
  assert.equal(explicitProgress.at(-1).method, 'copy', 'workbench settings preserve direct copy when compatible');

  const compressed = join(directory, '高画质压缩.mp4');
  const compressionProgress = [];
  await mergeVideoFiles([blue, red], compressed, { ffmpeg, ffprobe, hevcFfmpegCandidates, noOverwrite: true,
    outputSettings: { ...defaultSettings, compression: 'balanced' }, onProgress: (_, info) => compressionProgress.push(info) });
  const compressedVideo = probe(compressed).streams.find(stream => stream.codec_type === 'video');
  assert.equal(compressionProgress.at(-1).method, 'encode', 'opt-in compression re-encodes even copy-compatible clips');
  if (process.env.MEDIANEST_EXPECT_HEVC_NVENC) assert.match(compressionProgress.at(-1).encoder, /NVIDIA NVENC/, compressionProgress.at(-1).note);
  assert.deepEqual([compressedVideo.codec_name, compressedVideo.codec_tag_string, compressedVideo.width,
    compressedVideo.height, compressedVideo.avg_frame_rate], ['hevc', 'hvc1', 320, 180, '30/1']);
  assert.ok(colorAt(compressed, .4)[2] > 170 && colorAt(compressed, 2.4)[0] > 170, 'HEVC export preserves clip order');
  await assert.rejects(mergeVideoFiles([blue, red], join(directory, '无效压缩档位.mp4'), { ffmpeg, ffprobe,
    outputSettings: { ...defaultSettings, compression: 'invalid' } }), /压缩质量设置无效/);

  const manyClips = [blue];
  for (let index = 0; index < 21; index++) {
    const clip = join(directory, '片段 ' + index + '.mp4');
    await copyFile(red, clip);
    manyClips.push(clip);
  }
  manyClips.push(portrait);
  const longGraphOutput = join(directory, '23 段压缩.mp4');
  const longGraphProgress = [];
  // Mixed audio adds enough filters to exercise the file-based graph used by large merges.
  await mergeVideoFiles(manyClips, longGraphOutput, { ffmpeg, ffprobe, hevcFfmpegCandidates, noOverwrite: true,
    outputSettings: { ...defaultSettings, compression: 'balanced' }, onProgress: (_, info) => longGraphProgress.push(info) });
  if (process.env.MEDIANEST_EXPECT_HEVC_NVENC) assert.match(longGraphProgress.at(-1).encoder, /NVIDIA NVENC/, longGraphProgress.at(-1).note);
  const longGraphResult = probe(longGraphOutput);
  assert.equal(longGraphResult.streams[0].codec_name, 'hevc');
  assert.ok(Math.abs(Number(longGraphResult.format.duration) - 46) < .15);
  assert.ok(colorAt(longGraphOutput, .4)[2] > 170 && colorAt(longGraphOutput, 44.4)[1] > 170);
  assert.ok(audioLevel(longGraphOutput, .4) < 100_000 && audioLevel(longGraphOutput, 44.4) > 1_000_000);

  const converted = join(directory, '混合规格.mp4');
  const encodeProgress = [];
  await mergeVideoFiles([portrait, red], converted, { ffmpeg, ffprobe, noOverwrite: true, onProgress: (_, info) => encodeProgress.push(info) });
  const { streams, format } = probe(converted);
  assert.equal(encodeProgress.at(-1).method, 'encode');
  assert.ok(Math.abs(Number(format.duration) - 4) < .15);
  const video = streams.find(stream => stream.codec_type === 'video');
  assert.deepEqual([video.width, video.height, video.avg_frame_rate], [240, 320, '30/1']);
  assert.ok(colorAt(converted, .4)[1] > 170, 'first segment remains the portrait clip');
  assert.ok(colorAt(converted, 2.4)[0] > 170, 'second segment remains the landscape clip');
  assert.ok(audioLevel(converted, .4) > 1_000_000 && audioLevel(converted, 2.4) < 100_000, 'silent second segment preserves the first segment audio');

  const accelerated = join(directory, 'GPU混合规格.mp4');
  const gpuProgress = [];
  await mergeVideoFiles([portrait, red], accelerated, { ffmpeg, ffprobe, hevcFfmpegCandidates, noOverwrite: true,
    onProgress: (_, info) => gpuProgress.push(info) });
  if (process.env.MEDIANEST_EXPECT_GPU) {
    assert.match(gpuProgress.at(-1).encoder, /NVIDIA/);
    assert.match(gpuProgress.at(-1).decoder, /GPU 解码 2\/2/);
  }
  assert.ok(colorAt(accelerated, .4)[1] > 170 && colorAt(accelerated, 2.4)[0] > 170);
  assert.ok(audioLevel(accelerated, .4) > 1_000_000 && audioLevel(accelerated, 2.4) < 100_000);

  const legacyClips = [];
  for (const [index, color] of ['red', 'blue'].entries()) {
    const clip = join(directory, 'MPEG4片段' + index + '.avi');
    run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x240:r=2997/125:d=2`,
      '-c:v', 'mpeg4', '-q:v', '4', clip]);
    legacyClips.push(clip);
  }
  const legacyOutput = join(directory, 'GPU合并AVI.mp4');
  const legacyProgress = [];
  await mergeVideoFiles(legacyClips, legacyOutput, { ffmpeg, ffprobe, hevcFfmpegCandidates, noOverwrite: true,
    outputSettings: defaultSettings, onProgress: (_, info) => legacyProgress.push(info) });
  if (process.env.MEDIANEST_EXPECT_GPU) {
    assert.match(legacyProgress.at(-1).encoder, /NVIDIA/);
    assert.match(legacyProgress.at(-1).decoder, /GPU 解码 2\/2/);
  }
  assert.ok(Math.abs(Number(probe(legacyOutput).format.duration) - 4) < .2);
  assert.ok(colorAt(legacyOutput, .4)[0] > 170 && colorAt(legacyOutput, 2.4)[2] > 170);

  // Reproduce the invalid H.264 NAL length seen in affected source clips. Direct
  // stream copy must fail strict verification, then tolerant transcode should
  // discard the damaged packet, pass strict output verification and preserve input.
  const damagedNal = join(directory, 'NAL长度损坏.mp4');
  await copyFile(red, damagedNal);
  const packets = JSON.parse(run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_packets',
    '-show_entries', 'packet=pos,size', '-of', 'json', damagedNal])).packets;
  const damagedPacket = packets[1];
  assert.ok(damagedPacket && Number(damagedPacket.size) > 8, 'fixture has a non-keyframe H.264 packet');
  const damagedBytes = await readFile(damagedNal);
  damagedBytes.writeUInt32BE(0x7fffffff, Number(damagedPacket.pos));
  await writeFile(damagedNal, damagedBytes);
  const damagedOriginal = await readFile(damagedNal);
  const recovered = join(directory, '容错后仍可校验.mp4');
  const recoveredProgress = [];
  await mergeVideoFiles([red, damagedNal], recovered, { ffmpeg, ffprobe, noOverwrite: true,
    onProgress: (_, info) => recoveredProgress.push(info) });
  assert.equal(recoveredProgress.at(-1).method, 'encode');
  assert.ok(Math.abs(Number(probe(recovered).format.duration) - 4) < .15);
  assert.ok(colorAt(recovered, 2.4)[0] > 170, 'decoder continues after the corrupt packet');
  assert.deepEqual(await readFile(damagedNal), damagedOriginal, 'corrupt source is left unchanged');

  const majority = join(directory, '推荐规格.mp4');
  await mergeVideoFiles([portrait, red, blue], majority, { ffmpeg, ffprobe, noOverwrite: true, outputSettings: defaultSettings });
  const majorityVideo = probe(majority).streams.find(stream => stream.codec_type === 'video');
  assert.deepEqual([majorityVideo.width, majorityVideo.height, majorityVideo.avg_frame_rate], [320, 180, '30/1'],
    'auto follows the majority rather than largest input');
  const followed = join(directory, '跟随片段.mp4');
  await mergeVideoFiles([red, portrait], followed, { ffmpeg, ffprobe, noOverwrite: true,
    outputSettings: { ...defaultSettings, mode: 'follow', referencePath: portrait } });
  const followedVideo = probe(followed).streams.find(stream => stream.codec_type === 'video');
  assert.deepEqual([followedVideo.width, followedVideo.height, followedVideo.avg_frame_rate], [240, 320, '24/1']);
  const sampleEdge = path => run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-ss', '2.4', '-i', path,
    '-frames:v', '1', '-vf', 'crop=2:2:0:0,scale=1:1,format=rgb24', '-an', '-f', 'rawvideo', '-']);
  const boxed = join(directory, '自定义补黑边.mp4'), cropped = join(directory, '自定义裁切.mp4');
  const custom = { ...defaultSettings, mode: 'custom', width: 180, height: 320, fps: 25 };
  for (const [path, fit] of [[boxed, 'contain'], [cropped, 'cover']]) {
    await mergeVideoFiles([portrait, red], path, { ffmpeg, ffprobe, noOverwrite: true, outputSettings: { ...custom, fit } });
    const outputVideo = probe(path).streams.find(stream => stream.codec_type === 'video');
    assert.deepEqual([outputVideo.width, outputVideo.height, outputVideo.avg_frame_rate], [180, 320, '25/1']);
  }
  assert.ok(sampleEdge(boxed)[0] < 15 && sampleEdge(cropped)[0] > 170, 'contain adds black and cover fills the frame');
  const rotated = join(directory, '旋转标签.mp4');
  run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-display_rotation', '90', '-i', red, '-c', 'copy', rotated]);
  const rotationInfo = (await inspectMergeSources([rotated], ffprobe)).sources[0];
  assert.deepEqual([rotationInfo.width, rotationInfo.height], [180, 320]);
  const rotatedOutput = join(directory, '旋转标签合并.mp4');
  await mergeVideoFiles([rotated, blue], rotatedOutput, { ffmpeg, ffprobe, noOverwrite: true,
    outputSettings: { ...defaultSettings, mode: 'follow', referencePath: rotated } });
  const rotatedResult = (await inspectMergeSources([rotatedOutput], ffprobe)).sources[0];
  assert.deepEqual([rotatedResult.width, rotatedResult.height], [180, 320], 'rotation is baked exactly once');
  await assert.rejects(mergeVideoFiles([red, portrait], join(directory, 'invalid-follow.mp4'), { ffmpeg, ffprobe,
    outputSettings: { ...defaultSettings, mode: 'follow', referencePath: blue } }), /已移除/);

  const hdr = join(directory, 'HDR.mp4');
  run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p10le', '-x264-params', 'colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc', hdr]);
  const hdrInspection = await inspectMergeSources([hdr], ffprobe);
  assert.equal(hdrInspection.sources[0].hdr, true);
  await assert.rejects(mergeVideoFiles([red, hdr], join(directory, 'unconfirmed.mp4'), { ffmpeg, ffprobe,
    outputSettings: defaultSettings }), /HDR/);
  const sdr = join(directory, 'HDR转SDR.mp4');
  await mergeVideoFiles([red, hdr], sdr, { ffmpeg, ffprobe, noOverwrite: true, outputSettings: { ...defaultSettings, toneMapHdr: true } });
  const sdrVideo = probe(sdr).streams.find(stream => stream.codec_type === 'video');
  assert.equal(sdrVideo.color_transfer, 'bt709');
  assert.ok(!sdrVideo.pix_fmt.includes('10'), 'tone-mapped output is compatible SDR');

  const corrupt = join(directory, '损坏.mp4');
  const corruptOutput = join(directory, '不应生成.mp4');
  await writeFile(corrupt, 'broken input');
  await assert.rejects(mergeVideoFiles([red, corrupt], corruptOutput, { ffmpeg, ffprobe, noOverwrite: true }), /损坏\.mp4/);
  const files = await readdir(directory);
  assert.ok(!files.includes(basename(corruptOutput)) && !files.some(file => file.startsWith('.medianest-merge-')));
  for (const [index, path] of [red, blue, portrait].entries()) assert.deepEqual(await readFile(path), inputs[index]);
  console.log('PASS real FFmpeg: actual inspection, direct copy, GPU decode and encode for H.264 and MPEG4 inputs, HEVC compression (including 23 clips), majority/follow/custom resolution and fps, contain/crop pixels, HDR acknowledgement and SDR output, audio/silence, originals');
} finally {
  if (dirname(directory) !== temp || !basename(directory).startsWith('medianest-real-merge-')) throw new Error('Unexpected test cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
