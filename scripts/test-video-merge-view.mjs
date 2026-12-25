import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, basename } from 'node:path';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';
const root = resolve(tmpdir());
const directory = await mkdtemp(join(root, 'medianest-merge-view-'));
try {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  await build({ entryPoints: ['tests/videoMerge.fixture.tsx'], bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', define: { __APP_VERSION__: JSON.stringify(version) }, loader: { '.svg': 'dataurl', '.webp': 'file', '.png': 'file' }, outfile: join(directory, 'fixture.js') });
  await writeFile(join(directory, 'index.html'), '<!doctype html><html data-theme="day"><head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><style>html,body,#root{height:100%;margin:0;overflow:hidden}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  let diagnostics = '';
  const code = await new Promise((done, reject) => {
    const child = spawn(electronPath, [resolve('tests/videoMerge.electron.cjs'), directory], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Merge view test timed out')); }, 45000);
    child.stdout.on('data', (data) => { diagnostics += data; }); child.stderr.on('data', (data) => { diagnostics += data; });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', (code) => { clearTimeout(timer); done(code); });
  });
  const result = JSON.parse(await readFile(join(directory, 'results.json'), 'utf8'));
  if (code !== 0 || !result.success) throw new Error(result.error || diagnostics);
  for (const check of result.results) console.log('PASS ' + check);
} finally {
  const target = relative(root, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-merge-view-')) throw new Error('Unexpected test cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
