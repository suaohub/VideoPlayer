import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-app-layout-'));
try {
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const captionTaskFixture = process.env.MEDIANEST_TEST_AUDIO_CAPTIONS === '1'
    ? await readFile(join(root, 'tests/audioCaptionTasks.fixture.js'), 'utf8') : '';
  await build({
    absWorkingDir: root, stdin: { contents: `import './src/main.tsx'; import { api } from './src/api';
      const metadata = new Set(), thumbnails = new Set();
      api.onMetadataGenerationProgress = cb => { metadata.add(cb); return () => metadata.delete(cb); };
      api.onThumbnailProgress = cb => { thumbnails.add(cb); return () => thumbnails.delete(cb); };
      window.emitTestMetadata = data => { for (const cb of metadata) cb(data); };
      window.emitTestThumbnails = data => { for (const cb of thumbnails) cb(data); };
      const ended = new Set();
      window.prepareThumbnailFailureTest = async () => {
        const video = (await api.getVideos({ mediaType: 'video', markedForDeletion: false }))[0];
        api.getThumbnailFailures = async () => [{ path: video.path, time: Date.now(), reason: '测试截图失败', detail: 'test' }];
        api.findVideoByPath = async () => video;
        return video;
      };
      api.onEnded = cb => { ended.add(cb); return () => ended.delete(cb); };
      window.emitTestAudioEnded = () => { for (const cb of [...ended]) cb(); };` + captionTaskFixture, resolveDir: root, loader: 'tsx' }, bundle: true,
    platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.webp': 'file', '.png': 'file' },
    define: { __APP_VERSION__: JSON.stringify(version) },
    outfile: join(directory, 'fixture.js'),
  });
  await build({
    absWorkingDir: root, entryPoints: ['src/layout.ts'], bundle: true,
    platform: 'node', format: 'cjs', outfile: join(directory, 'layout.cjs'),
  });
  // No preload/IPC: the real App uses its synthetic browser data and isolated localStorage.
  await writeFile(join(directory, 'index.html'), `<!doctype html><html data-theme="day">
    <head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css">
    <style>html,body,#root{height:100%;margin:0;overflow:hidden}#root{visibility:visible!important;opacity:1!important}</style></head>
    <body><div id="root"></div><script>
    localStorage.setItem('setting:sidebarWidth', '360');
    localStorage.setItem('setting:libraryViewMode', 'list');
    localStorage.setItem('setting:theme', 'day');
    </script><script src="fixture.js"></script></body></html>`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let diagnostics = '';
  const code = await new Promise((done, reject) => {
    const child = spawn(electronPath, [join(root, 'tests/appLayout.electron.cjs'), directory], {
      env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Application layout test timed out')); }, 180000);
    child.stdout.on('data', data => { diagnostics += data; });
    child.stderr.on('data', data => { diagnostics += data; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', exitCode => { clearTimeout(timer); done(exitCode); });
  });
  const result = JSON.parse(await readFile(join(directory, 'results.json'), 'utf8'));
  if (code !== 0 || !result.success) throw new Error(result.error || diagnostics);
  for (const check of result.results) console.log('PASS ' + check);
  if (env.MEDIANEST_APP_SCREENSHOTS) console.log('Screenshots: ' + env.MEDIANEST_APP_SCREENSHOTS);
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..')
      || !basename(directory).startsWith('medianest-app-layout-')) throw new Error('Unexpected layout cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
