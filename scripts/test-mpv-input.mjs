import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { once } from 'node:events';
import { build } from 'esbuild';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporaryRoot = resolve(tmpdir());
const testDirectory = await mkdtemp(join(temporaryRoot, 'medianest-mpv-input-test-'));

function findExecutableOnPath(name) {
  const probe = process.platform === 'win32'
    ? spawnSync('where.exe', [name], { encoding: 'utf8', windowsHide: true })
    : spawnSync('which', [name], { encoding: 'utf8' });
  if (probe.status !== 0 || !probe.stdout) return null;
  return probe.stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => line && existsSync(line)) ?? null;
}

function resolveMpvBinary() {
  const envBin = process.env.MPV_BIN?.trim();
  if (envBin && existsSync(envBin)) return envBin;
  const bundled = join(projectRoot, 'media-tools', 'mpv', 'mpv.exe');
  if (existsSync(bundled)) return bundled;
  const defaultMpv = 'C:\\Program Files\\MPV Player\\mpv.exe';
  if (existsSync(defaultMpv)) return defaultMpv;
  return findExecutableOnPath(process.platform === 'win32' ? 'mpv.exe' : 'mpv');
}

function resolveFfmpegBinary() {
  const envBin = process.env.FFMPEG_BIN?.trim();
  if (envBin && existsSync(envBin)) return envBin;
  const bundled = join(projectRoot, 'media-tools', 'ffmpeg', 'bin', 'ffmpeg.exe');
  if (existsSync(bundled)) return bundled;
  return findExecutableOnPath(process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg') || 'ffmpeg';
}

const binary = resolveMpvBinary();
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
let buildMpvInputConfig;
const testGpu = process.env.MPV_TEST_GPU === '1';
const ffmpeg = resolveFfmpegBinary();

async function checkInput(key, inputPath, playlist) {
  const pipe = process.platform === 'win32'
    ? `\\\\.\\pipe\\medianest-input-test-${process.pid}-${key}`
    : join(testDirectory, `${key}.sock`);
  const child = spawn(binary, [
    '--no-config', '--load-scripts=no', '--no-terminal', '--idle=yes',
    ...(testGpu && key === 'ENTER'
      ? ['--vo=gpu', '--gpu-api=d3d11', '--gpu-context=d3d11', '--hwdec=d3d11va', '--window-minimized=yes']
      : ['--vo=null', '--force-window=no', '--hwdec=auto-safe']),
    '--ao=null', '--pause=yes', '--keep-open=always', '--osc=no',
    `--script=${join(projectRoot, 'electron', 'osc.lua')}`,
    `--input-conf=${inputPath}`, `--input-ipc-server=${pipe}`, ...playlist,
  ], { windowsHide: true, stdio: 'ignore' });
  const exited = once(child, 'exit');
  let socket;
  const pending = new Map();
  let requestId = 0;
  let buffer = '';
  const deadline = Date.now() + 15000;
  const command = (command) => new Promise((resolveCommand, reject) => {
    const id = ++requestId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${command[0]} timed out`)); }, 4000);
    pending.set(id, (response) => {
      clearTimeout(timer);
      if (response.error === 'success') resolveCommand(response.data);
      else reject(new Error(`${command[0]}: ${response.error}`));
    });
    socket.write(JSON.stringify({ command, request_id: id }) + '\n');
  });
  const tryGetProperty = async (name) => {
    try {
      return await command(['get_property', name]);
    } catch (error) {
      if (String(error?.message || '').includes('property unavailable')) return undefined;
      throw error;
    }
  };
  const watchdog = setTimeout(() => { child.kill(); }, 30000);
  try {
    while (!socket) {
      if (Date.now() > deadline || child.exitCode !== null) throw new Error(`${key}: mpv IPC did not start`);
      try {
        socket = await new Promise((resolveSocket, reject) => {
          const attempt = connect(pipe);
          attempt.once('connect', () => resolveSocket(attempt));
          attempt.once('error', (error) => { attempt.destroy(); reject(error); });
        });
      } catch { await delay(50); }
    }
    socket.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const response = JSON.parse(line);
        const callback = pending.get(response.request_id);
        if (callback) { pending.delete(response.request_id); callback(response); }
      }
    });
    const bindings = await command(['get_property', 'input-bindings']);
    for (const [name, expected] of [
      [key, 'quit'], ['LEFT', 'seek -5 relative+keyframes'], ['RIGHT', 'seek 5 relative+keyframes'],
    ]) {
      if (!bindings.some((binding) => binding.key === name && !binding.is_weak && binding.cmd === expected)) {
        throw new Error(`${name} does not have the required startup binding`);
      }
    }
    while (await tryGetProperty('playlist-count') !== 2
        || await tryGetProperty('playlist-pos') !== 0) {
      if (Date.now() > deadline) throw new Error('Synthetic playlist did not load its first item');
      await delay(50);
    }
    if (key === 'ENTER') {
      const waitFor = async (check, description) => {
        const until = Date.now() + 8000;
        while (!await check()) {
          if (Date.now() > until) throw new Error(`Timed out waiting for ${description}`);
          await delay(50);
        }
      };
      await waitFor(async () => (await tryGetProperty('video-out-params'))?.w > 0, 'video output');
      if (testGpu) {
        const decoder = await command(['get_property', 'hwdec-current']);
        if (decoder !== 'd3d11va') throw new Error(`Expected direct D3D11 hardware frames, got ${decoder}`);
      }
      for (const expected of [90, 180, 270, 0]) {
        await command(['keypress', 'Ctrl+Shift+r']);
        await waitFor(async () => await command(['get_property', 'video-rotate']) === expected, `rotation ${expected}`);
        const actual = await command(['get_property', 'video-rotate']);
        if (actual !== expected) throw new Error(`Expected rotation ${expected}, got ${actual}`);
      }
      // An enabled software vflip would itself fail with direct D3D11 frames.
      // Check active unrelated filters in the software run, disabled filters
      // in the hardware run, without altering the hardware reproduction.
      if (testGpu) await command(['set_property', 'vf', [{ name: 'vflip', label: 'test', enabled: false }]]);
      else await command(['vf', 'add', '@test:vflip']);
      await delay(300);
      const originalHwdec = await command(['get_property', 'hwdec']);
      const capture = async (name) => {
        const path = join(testDirectory, `${name}.png`);
        await command(['screenshot-to-file', path, 'video']);
        return execFileSync(ffmpeg, ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      };
      const originalPixels = testGpu ? await capture('original') : null;
      for (const expected of [true, false]) {
        await command(['keypress', 'Ctrl+Shift+m']);
        await waitFor(async () => (await command(['get_property', 'vf']))
          .some(filter => filter.label === 'medianest-mirror' && filter.enabled !== false) === expected,
        `mirror ${expected ? 'enabled' : 'disabled'}`);
        // A failed hardware filter can first appear enabled, then be disabled
        // asynchronously during video reconfiguration.
        await delay(300);
        const filters = await command(['get_property', 'vf']);
        if (filters.some(filter => filter.label === 'medianest-mirror' && filter.name === 'hflip' && filter.enabled !== false) !== expected
            || !filters.some(filter => filter.label === 'test' && filter.name === 'vflip' && (filter.enabled !== false) === !testGpu)) {
          throw new Error(`Unexpected filters after toggling mirror: ${JSON.stringify(filters)}`);
        }
        const hwdec = await command(['get_property', 'hwdec']);
        if (JSON.stringify(hwdec) !== JSON.stringify(expected ? ['auto-copy'] : originalHwdec)) {
          throw new Error(`Mirror did not switch/restore decoder: ${JSON.stringify(hwdec)}`);
        }
        if (testGpu) {
          const decoder = await command(['get_property', 'hwdec-current']);
          if (decoder !== (expected ? 'd3d11va-copy' : 'd3d11va')) {
            throw new Error(`Unexpected hardware decoder after mirror toggle: ${decoder}`);
          }
          const pixels = await capture(expected ? 'mirrored' : 'restored');
          if (pixels.length !== originalPixels.length) throw new Error('Mirror changed frame size');
          let difference = 0;
          for (let y = 0; y < 240; y++) for (let x = 0; x < 320; x++) for (let c = 0; c < 3; c++) {
            difference += Math.abs(pixels[(y * 320 + x) * 3 + c]
              - originalPixels[(y * 320 + (expected ? 319 - x : x)) * 3 + c]);
          }
          if (difference / pixels.length > 2) throw new Error(`Frame is not horizontally ${expected ? 'mirrored' : 'restored'} (mean pixel difference ${difference / pixels.length})`);
        }
      }
      console.log(`PASS rotation and horizontal mirroring through native mpv input${testGpu ? '; D3D11 copy-back, actual mirrored pixels, and decoder restoration verified' : ''}`);
      const custom = { pause: 'Space', backward: 'Left', forward: 'Right', exit: 'Enter', rotate: 'Ctrl+Shift+T', mirror: 'Ctrl+Shift+Y', wallpaper: 'Ctrl+Alt+B' };
      const original = { ...custom, rotate: 'Ctrl+Shift+R', mirror: 'Ctrl+Shift+M' };
      const clear = buildMpvInputConfig(original).split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split(' ')[0] + ' ignore');
      await command(['define-section', 'medianest-shortcuts', [...clear, buildMpvInputConfig(custom)].join('\n'), 'force']);
      await command(['enable-section', 'medianest-shortcuts', 'allow-hide-cursor+allow-vo-dragging']);
      await command(['keypress', 'Ctrl+Shift+r']);
      await delay(100);
      if (await command(['get_property', 'video-rotate']) !== 0) throw new Error('Old rotation key still active');
      await command(['keypress', 'Ctrl+Shift+t']);
      await waitFor(async () => await command(['get_property', 'video-rotate']) === 90, 'custom rotation');
      await command(['keypress', 'Ctrl+Shift+y']);
      await waitFor(async () => (await command(['get_property', 'vf'])).some(filter => filter.label === 'medianest-mirror' && filter.enabled !== false), 'custom mirror');
      await command(['keypress', 'Ctrl+Shift+y']);
      await waitFor(async () => !(await command(['get_property', 'vf'])).some(filter => filter.label === 'medianest-mirror'), 'custom mirror off');
      await command(['define-section', 'medianest-shortcuts', [...clear, 'Ctrl+Shift+t ignore', 'Ctrl+Shift+y ignore', buildMpvInputConfig({ ...original, rotate: '', mirror: '' })].join('\n'), 'force']);
      await command(['keypress', 'Ctrl+Shift+t']);
      await delay(100);
      if (await command(['get_property', 'video-rotate']) !== 90) throw new Error('Disabled custom shortcut is still active');
      console.log('PASS live custom rotation/mirror, old-key removal and disabling shortcuts');
    }
    // Use the real mpv input dispatcher without opening a video window.
    socket.write(JSON.stringify({ command: ['keypress', key] }) + '\n');
    const [code] = await Promise.race([
      exited,
      delay(2500).then(() => { throw new Error(`${key} did not exit mpv; it may have advanced the playlist`); }),
    ]);
    if (code !== 0) throw new Error(`${key}: unexpected mpv exit code ${code}`);
    console.log(`PASS ${key} exits mpv instead of advancing its two-item playlist; seek bindings load at startup`);
  } finally {
    clearTimeout(watchdog);
    socket?.destroy();
    if (child.exitCode === null) { child.kill(); await exited; }
  }
}

try {
  const playerSource = await readFile(join(projectRoot, 'electron/mpv.ts'), 'utf8');
  const oscSource = await readFile(join(projectRoot, 'electron/osc.lua'), 'utf8');
  if (!playerSource.includes("'--show-in-taskbar=yes'")
      || !oscSource.includes('minimize_mbtn_left_command = "cycle window-minimized"')) {
    throw new Error('The native player minimize control must keep a taskbar restore button');
  }
  console.log('PASS minimizing the native player retains a taskbar restore button');
  const modulePath = join(testDirectory, 'mpvInput.mjs');
  await build({ absWorkingDir: projectRoot, entryPoints: ['electron/mpvInput.ts'],
    bundle: true, platform: 'node', format: 'esm', outfile: modulePath });
  const { ensureMpvInputConfig, buildMpvInputConfig: buildConfig } = await import(pathToFileURL(modulePath).href);
  buildMpvInputConfig = buildConfig;
  const inputPath = ensureMpvInputConfig(testDirectory);
  if (!binary) {
    if (process.env.MEDIANEST_REQUIRE_MPV_TEST === '1') {
      throw new Error('mpv binary is required (MEDIANEST_REQUIRE_MPV_TEST=1) but was not found');
    }
    console.log('SKIP live mpv IPC checks (mpv binary not found; static config & taskbar checks passed)');
  } else {
    // One second of synthetic silence is sufficient because playback starts paused.
    const wav = Buffer.alloc(44 + 16000);
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40);
    const playlist = [join(testDirectory, 'synthetic-a.wav'), join(testDirectory, 'synthetic-b.wav')];
    await Promise.all(playlist.map((file) => writeFile(file, wav)));
    const video = Buffer.concat([
      Buffer.from('YUV4MPEG2 W32 H24 F1:1 Ip A1:1 C420jpeg\nFRAME\n'),
      Buffer.alloc(32 * 24 * 3 / 2, 128),
    ]);
    const videoPath = join(testDirectory, 'synthetic.y4m');
    await writeFile(videoPath, video);
    const encodedPath = join(testDirectory, 'synthetic.mp4');
    if (testGpu) execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i',
      'color=red:size=320x240:rate=30,drawbox=x=160:y=0:w=160:h=240:color=blue:t=fill',
      '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', encodedPath]);
    await checkInput('ENTER', inputPath, [testGpu ? encodedPath : videoPath, playlist[0]]);
    await checkInput('KP_ENTER', inputPath, playlist);
  }
} finally {
  const relativeTarget = relative(temporaryRoot, resolve(testDirectory));
  if (!relativeTarget || isAbsolute(relativeTarget) || relativeTarget.startsWith('..')
      || !basename(testDirectory).startsWith('medianest-mpv-input-test-')) {
    throw new Error('Refusing to clean an unexpected test directory');
  }
  await rm(testDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
