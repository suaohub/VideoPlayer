import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';

const root = fileURLToPath(new URL('..', import.meta.url));
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-comics-'));
try {
  await build({ absWorkingDir: root, entryPoints: ['electron/db.ts'], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(directory, 'database.cjs'), plugins: [{
    name: 'test-sqlite-path', setup(builder) {
      builder.onResolve({ filter: /^better-sqlite3$/ }, () => ({ path: join(root, 'node_modules/better-sqlite3/lib/index.js'), external: true }));
    },
  }] });
  await build({ absWorkingDir: root, entryPoints: ['electron/scanner.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'scanner.cjs'), plugins: [{
    name: 'isolated-comic-scanner', setup(builder) {
      builder.onResolve({ filter: /^\.\/(db|thumbnail|thumbnailQueue)$/ }, args => ({ path: args.path.slice(2), namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({ contents: path === 'db'
        ? 'export const getDb = () => globalThis.comicTestDb;'
        : path === 'thumbnail' ? 'export const normalizeThumbnailUrl = value => value; export const thumbnailFilePathFromUrl = () => null;'
          : 'export const enqueueThumbnails = () => {}; export const enqueueMissingThumbnails = () => {};' }));
    },
  }] });
  await build({ absWorkingDir: root, entryPoints: ['electron/comics.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'comics.cjs') });
  const bundledFfmpeg = join(root, 'media-tools', 'ffmpeg', 'bin', 'ffmpeg.exe');
  const ffmpegBinary = existsSync(bundledFfmpeg) ? bundledFfmpeg : 'ffmpeg';
  await build({ absWorkingDir: root, entryPoints: ['electron/musicArtwork.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'artwork.cjs'), plugins: [{
    name: 'test-artwork-cache', setup(builder) {
      builder.onResolve({ filter: /^\.\/thumbnail$/ }, () => ({ path: 'thumbnail', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `export const getThumbnailDir = () => ${JSON.stringify(join(directory, 'thumbnails'))}; export const resolveBinary = () => ${JSON.stringify(ffmpegBinary)};` }));
    },
  }] });
  const env = { ...process.env, NODE_PATH: join(root, 'node_modules') }; delete env.ELECTRON_RUN_AS_NODE;
  await new Promise((done, reject) => {
    const child = spawn(electronPath, [join(root, 'tests/comics.electron.cjs'), directory], { env, windowsHide: true, stdio: 'pipe' });
    let diagnostics = '';
    child.stdout.on('data', data => { diagnostics += data; }); child.stderr.on('data', data => { diagnostics += data; });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Comic library test timed out')); }, 30000);
    child.on('error', reject);
    child.on('exit', code => { clearTimeout(timer); code ? reject(new Error(diagnostics)) : done(); });
  });
  const result = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'));
  if (!result.success) throw new Error(result.error);
  for (const check of result.checks) console.log('PASS ' + check);
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-comics-')) throw new Error('Unexpected comic test cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
