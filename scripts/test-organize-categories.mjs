import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';

const root = fileURLToPath(new URL('..', import.meta.url));
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-organize-'));

try {
  await build({
    absWorkingDir: root,
    stdin: {
      contents: `export * from './electron/db'; export * from './electron/queries';`,
      resolveDir: root,
    },
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
    outfile: join(directory, 'organize.cjs'),
    plugins: [{
      name: 'test-sqlite-path',
      setup(builder) {
        builder.onResolve({ filter: /^better-sqlite3$/ }, () => ({
          path: join(root, 'node_modules/better-sqlite3/lib/index.js'), external: true,
        }));
      },
    }],
  });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const diagnostics = await new Promise((done, reject) => {
    const child = spawn(electronPath, [join(root, 'tests/organizeCategories.electron.cjs'), directory], {
      env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Organize category test timed out')); }, 30000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => {
      clearTimeout(timer);
      if (code) reject(new Error(output));
      else done(output);
    });
  });
  const result = JSON.parse(await readFile(join(directory, 'results.json'), 'utf8'));
  if (!result.success) throw new Error(result.error || diagnostics);
  for (const check of result.checks) console.log('PASS ' + check);
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-organize-')) {
    throw new Error('Unexpected organize test cleanup target');
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
