import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const tempRoot = resolve(tmpdir());
const directory = await mkdtemp(join(tempRoot, 'medianest-shortcut-test-'));
try {
  await build({ absWorkingDir: root, entryPoints: ['src/shortcuts.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(directory, 'shortcuts.mjs') });
  await build({ absWorkingDir: root, entryPoints: ['electron/mpvInput.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(directory, 'mpvInput.mjs') });
  const {
    DEFAULT_SHORTCUTS,
    SHORTCUT_ACTIONS,
    readShortcuts,
    normalizeShortcut,
    keyboardEventToShortcut,
    electronAccelerator,
    validateShortcuts,
    mpvShortcut,
  } = await import(pathToFileURL(join(directory, 'shortcuts.mjs')));
  const { buildMpvInputConfig } = await import(pathToFileURL(join(directory, 'mpvInput.mjs')));
  assert.deepEqual(readShortcuts(JSON.stringify({ rotate: 'Ctrl+Shift+T', mirror: '' })), { ...DEFAULT_SHORTCUTS, rotate: 'Ctrl+Shift+T', mirror: '' });
  assert.deepEqual(readShortcuts('{invalid'), DEFAULT_SHORTCUTS);
  assert.equal(normalizeShortcut(' ctrl + shift + t '), 'Ctrl+Shift+T');
  assert.equal(normalizeShortcut('control+arrowleft'), 'Ctrl+Left');
  assert.equal(normalizeShortcut('alt + spacebar'), 'Alt+Space');
  assert.equal(normalizeShortcut('Ctrl+Ctrl+A'), null);
  assert.deepEqual(
    keyboardEventToShortcut({ key: 'r', code: 'KeyR', ctrlKey: true, altKey: false, shiftKey: true, metaKey: false }),
    { kind: 'shortcut', shortcut: 'Ctrl+Shift+R' },
  );
  assert.deepEqual(
    keyboardEventToShortcut({ key: 'Control', code: 'ControlLeft', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }),
    { kind: 'modifier-only', modifiers: ['Ctrl'] },
  );
  assert.deepEqual(
    keyboardEventToShortcut({ key: 'Escape', code: 'Escape', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }),
    { kind: 'cancel' },
  );
  assert.equal(electronAccelerator('Ctrl+Enter'), 'Ctrl+Return');
  assert.equal(SHORTCUT_ACTIONS.filter(a => a.scope === 'global').map(a => a.id).join(','), 'wallpaper');
  const dupCheck = validateShortcuts({ ...DEFAULT_SHORTCUTS, rotate: 'Ctrl+Shift+T', mirror: 'Ctrl+Shift+T' });
  assert.deepEqual(dupCheck.issues.map(issue => issue.id), ['rotate', 'mirror']);
  assert.equal(dupCheck.issues[0].conflictWith, 'mirror');
  assert.equal(validateShortcuts({ ...DEFAULT_SHORTCUTS, rotate: 'Ctrl+K' }).issues.some(issue => issue.id === 'rotate' && issue.message.includes('保留')), true);
  assert.equal(validateShortcuts({ ...DEFAULT_SHORTCUTS, rotate: 'Alt+F4' }).issues.some(issue => issue.id === 'rotate'), true);
  assert.equal(validateShortcuts({ ...DEFAULT_SHORTCUTS, rotate: 'F1' }).issues.some(issue => issue.id === 'rotate' && issue.message.includes('内置')), true);
  assert.equal(validateShortcuts({ ...DEFAULT_SHORTCUTS, wallpaper: 'B' }).issues.some(issue => issue.id === 'wallpaper'), true);
  assert.equal(validateShortcuts({ ...DEFAULT_SHORTCUTS, rotate: 'Ctrl+Shift+F2', wallpaper: '' }).issues.length, 0);
  assert.equal(mpvShortcut('Ctrl+Shift+R'), 'Ctrl+Shift+r');
  const config = buildMpvInputConfig({ ...DEFAULT_SHORTCUTS, rotate: 'Ctrl+Shift+T', mirror: '', wallpaper: '' });
  assert.match(config, /Ctrl\+Shift\+t cycle-values video-rotate/);
  assert.doesNotMatch(config, /Ctrl\+Shift\+m script-message/);
  assert.match(config, /Ctrl\+Shift\+r ignore/);
  console.log('PASS custom shortcut persistence, validation, conflict detection, normalization, and mpv bindings');
} finally {
  const target = relative(tempRoot, resolve(directory));
  if (!target || isAbsolute(target) || target.startsWith('..') || !basename(directory).startsWith('medianest-shortcut-test-')) throw new Error('Unexpected cleanup target');
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
