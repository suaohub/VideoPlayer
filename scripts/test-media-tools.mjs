import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const workDir = mkdtempSync(join(tmpdir(), 'medianest-media-tools-test-'));

try {
  await build({
    absWorkingDir: root,
    entryPoints: ['electron/mediaTools.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: join(workDir, 'mediaTools.mjs'),
  });

  const mt = await import(pathToFileURL(join(workDir, 'mediaTools.mjs')));
  const fakeResources = join(workDir, 'resources');
  const mpvDir = join(fakeResources, 'media-tools', 'mpv');
  const ffmpegBinDir = join(fakeResources, 'media-tools', 'ffmpeg', 'bin');
  mkdirSync(mpvDir, { recursive: true });
  mkdirSync(ffmpegBinDir, { recursive: true });
  const fakeMpv = join(mpvDir, 'mpv.exe');
  const fakeFfmpeg = join(ffmpegBinDir, 'ffmpeg.exe');
  const fakeFfprobe = join(ffmpegBinDir, 'ffprobe.exe');
  const fakeEnvMpv = join(workDir, 'custom-mpv.exe');
  writeFileSync(fakeMpv, '');
  writeFileSync(fakeFfmpeg, '');
  writeFileSync(fakeFfprobe, '');
  writeFileSync(fakeEnvMpv, '');

  const origResources = process.resourcesPath;
  const origMpvEnv = process.env.MPV_BIN;
  const origFfmpegEnv = process.env.FFMPEG_BIN;
  const origFfprobeEnv = process.env.FFPROBE_BIN;

  try {
    Object.defineProperty(process, 'resourcesPath', { value: fakeResources, configurable: true, writable: true });
    delete process.env.MPV_BIN;
    delete process.env.FFMPEG_BIN;
    delete process.env.FFPROBE_BIN;
    mt.clearMediaToolsCache();

    // 1) Bundled resources take precedence over system installs when no env override is set
    const mpvInfo = mt.resolveToolInfo('mpv');
    const ffmpegInfo = mt.resolveToolInfo('ffmpeg');
    const ffprobeInfo = mt.resolveToolInfo('ffprobe');
    assert.equal(mpvInfo.source, 'bundled');
    assert.equal(mpvInfo.path, fakeMpv);
    assert.equal(ffmpegInfo.source, 'bundled');
    assert.equal(ffmpegInfo.path, fakeFfmpeg);
    assert.equal(ffprobeInfo.source, 'bundled');
    assert.equal(ffprobeInfo.path, fakeFfprobe);

    // 2) Explicit env override beats bundled binary
    process.env.MPV_BIN = fakeEnvMpv;
    mt.clearMediaToolsCache();
    const envMpvInfo = mt.resolveToolInfo('mpv');
    assert.equal(envMpvInfo.source, 'env');
    assert.equal(envMpvInfo.path, fakeEnvMpv);

    // 3) resolveHevcFfmpegCandidates finds unified media-tools/ffmpeg/bin/ffmpeg.exe
    const hevcCandidates = mt.resolveHevcFfmpegCandidates([fakeResources]);
    assert.deepEqual(hevcCandidates, [fakeFfmpeg]);

    console.log('PASS bundled-first mpv/ffmpeg/ffprobe resolution, env override, and HEVC candidate discovery');
  } finally {
    Object.defineProperty(process, 'resourcesPath', { value: origResources, configurable: true, writable: true });
    if (origMpvEnv === undefined) delete process.env.MPV_BIN; else process.env.MPV_BIN = origMpvEnv;
    if (origFfmpegEnv === undefined) delete process.env.FFMPEG_BIN; else process.env.FFMPEG_BIN = origFfmpegEnv;
    if (origFfprobeEnv === undefined) delete process.env.FFPROBE_BIN; else process.env.FFPROBE_BIN = origFfprobeEnv;
    mt.clearMediaToolsCache();
  }
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
