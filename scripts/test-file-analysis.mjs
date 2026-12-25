import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';

const root = fileURLToPath(new URL('..', import.meta.url));
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-analysis-'));
try {
  await build({ absWorkingDir: root, entryPoints: ['electron/queries.ts'], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(directory, 'queries.cjs'), plugins: [{
    name: 'isolated-analysis-db', setup(builder) {
      builder.onResolve({ filter: /^\.\/db$/ }, () => ({ path: 'db', namespace: 'analysis' }));
      builder.onResolve({ filter: /^\.\/thumbnail$/ }, () => ({ path: 'thumbnail', namespace: 'analysis' }));
      builder.onLoad({ filter: /.*/, namespace: 'analysis' }, ({ path }) => ({ contents: path === 'db' ? 'export const getDb = () => globalThis.analysisTestDb; export const isVideosFtsEnabled = () => false;' : 'export const normalizeThumbnailUrl = value => value;' }));
    },
  }] });
  await build({ absWorkingDir: root, entryPoints: ['src/fileAnalysis.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'analysis.cjs') });
  await build({ absWorkingDir: root, entryPoints: ['src/treemap.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'treemap.cjs') });
  await build({ absWorkingDir: root, entryPoints: ['electron/fileStorage.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'fileStorage.cjs') });
  await build({ absWorkingDir: root, entryPoints: ['electron/deleteDirectory.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'deleteDirectory.cjs') });
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((done, reject) => {
    const child = spawn(electronPath, [join(root, 'tests/fileAnalysis.electron.cjs'), directory], { env, windowsHide: true, stdio: 'pipe' });
    let diagnostics = '';
    child.stdout.on('data', data => { diagnostics += data; }); child.stderr.on('data', data => { diagnostics += data; });
    const timer = setTimeout(() => { child.kill(); reject(new Error('File analysis test timed out')); }, 30000);
    child.on('error', reject);
    child.on('exit', code => { clearTimeout(timer); if (code) reject(new Error(diagnostics)); else done(code); });
  });
  const result = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'));
  if (code || !result.success) throw new Error(result.error);
  console.log('PASS storage/history and directory deletion: actual bytes, comic images, history cleanup, complete disk deletion, residual/access errors and literal wildcard names');
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-analysis-')) throw new Error('Unexpected analysis cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
