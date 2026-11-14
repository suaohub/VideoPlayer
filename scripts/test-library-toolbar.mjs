import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-toolbar-test-'));

try {
  await build({
    absWorkingDir: projectRoot, entryPoints: ['tests/libraryToolbar.fixture.tsx'],
    bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    outfile: join(directory, 'fixture.js'),
  });
  await writeFile(join(directory, 'index.html'), `<!doctype html>
    <html data-theme="day"><head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css">
    <style>html,body,#root{height:100%;margin:0;overflow:hidden}#root{opacity:1!important;visibility:visible!important}</style>
    </head><body><div id="root"></div><script src="fixture.js"></script></body></html>`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let diagnostics = '';
  const code = await new Promise((done, reject) => {
    const child = spawn(electronPath, [join(projectRoot, 'tests/libraryToolbar.electron.cjs'), directory], {
      env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Toolbar layout test timed out')); }, 45000);
    child.stdout.on('data', (data) => { diagnostics += data; });
    child.stderr.on('data', (data) => { diagnostics += data; });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', (exitCode) => { clearTimeout(timer); done(exitCode); });
  });
  const result = JSON.parse(await readFile(join(directory, 'results.json'), 'utf8'));
  if (code !== 0 || !result.success) throw new Error(result.error || diagnostics);
  for (const check of result.results) console.log('PASS ' + check);
  if (env.MEDIANEST_TOOLBAR_SCREENSHOTS) console.log('Screenshots: ' + env.MEDIANEST_TOOLBAR_SCREENSHOTS);
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..')
      || !basename(directory).startsWith('medianest-toolbar-test-')) {
    throw new Error('Unexpected toolbar test cleanup target');
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
