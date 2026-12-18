import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import electronPath from 'electron';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporaryRoot = resolve(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'medianest-comic-protocol-'));

try {
  await build({ absWorkingDir: root, entryPoints: ['electron/media.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: join(directory, 'media.cjs') });
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  let diagnostics = '';
  const exitCode = await new Promise((done, reject) => {
    const child = spawn(electronPath, [join(root, 'tests/comicProtocol.electron.cjs'), directory], {
      env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Comic protocol test timed out. ' + diagnostics)); }, 30000);
    child.stdout.on('data', data => { diagnostics += data; });
    child.stderr.on('data', data => { diagnostics += data; });
    child.on('error', reject);
    child.on('exit', code => { clearTimeout(timer); done(code); });
  });
  const result = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'));
  if (exitCode !== 0 || !result.success) throw new Error(JSON.stringify(result) || diagnostics);
  console.log('PASS comic:// streaming loads image files with Unicode, spaces and reserved filename characters');
} finally {
  const target = relative(temporaryRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-comic-protocol-')) {
    throw new Error('Unexpected comic protocol test cleanup target');
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
