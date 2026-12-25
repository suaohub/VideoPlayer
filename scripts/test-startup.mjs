import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-startup-'));
try {
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  await build({
    absWorkingDir: root, entryPoints: ['tests/startup.fixture.tsx'], bundle: true,
    platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.webp': 'file', '.png': 'file' },
    define: { __APP_VERSION__: JSON.stringify(version) }, outfile: join(directory, 'fixture.js'),
  });
  const logoUrl = pathToFileURL(join(root, 'assets/medianest-mark.svg')).href;
  const html = (await readFile(join(root, 'src/index.html'), 'utf8'))
    .replace('../assets/medianest-mark.svg', logoUrl)
    .replace('<script type="module" src="/main.tsx"></script>', '<script src="fixture.js"></script>')
    .replace('</head>', '<link rel="stylesheet" href="fixture.css"></head>');
  const bootCss = (await readFile(join(root, 'src/boot.css'), 'utf8')).replace('../assets/medianest-mark.svg', logoUrl);
  await writeFile(join(directory, 'index.html'), html);
  await writeFile(join(directory, 'boot.css'), bootCss);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let diagnostics = '';
  const code = await new Promise((done, reject) => {
    const child = spawn(electronPath, [join(root, 'tests/startup.electron.cjs'), directory], {
      env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Startup transition check timed out')); }, 90000);
    child.stdout.on('data', data => { diagnostics += data; });
    child.stderr.on('data', data => { diagnostics += data; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', exitCode => { clearTimeout(timer); done(exitCode); });
  });
  const result = JSON.parse(await readFile(join(directory, 'results.json'), 'utf8'));
  if (code !== 0 || !result.success) throw new Error([result.error, diagnostics].filter(Boolean).join('\n'));
  for (const check of result.results) console.log('PASS ' + check);
  if (env.MEDIANEST_STARTUP_SCREENSHOTS) console.log('Screenshots: ' + env.MEDIANEST_STARTUP_SCREENSHOTS);
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-startup-')) throw new Error('Unexpected startup cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
