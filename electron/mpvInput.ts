import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, mpvShortcut, type ShortcutMap } from '../src/shortcuts';

export function buildMpvInputConfig(bindings: ShortcutMap = DEFAULT_SHORTCUTS): string {
  return [
  '# MediaNest runtime bindings; independent of the user mpv configuration.',
  // Explicitly clear old defaults when custom bindings replace them.
  ...SHORTCUT_ACTIONS.filter(a => a.command).map(a => `${mpvShortcut(a.key)} ignore`),
  'Ctrl+Alt+r ignore',
  'Ctrl+Alt+m ignore',
  'ESC quit',
  'KP_ENTER quit',
  ...SHORTCUT_ACTIONS.filter(a => a.command && bindings[a.id]).map(a => `${mpvShortcut(bindings[a.id])} ${a.command}`),
  '',
].join('\n');
}

export function ensureMpvInputConfig(userDataPath: string, bindings: ShortcutMap = DEFAULT_SHORTCUTS): string {
  const INPUT_CONFIG = buildMpvInputConfig(bindings);
  const inputPath = join(userDataPath, 'medianest-mpv-input.conf');
  if (!existsSync(inputPath) || readFileSync(inputPath, 'utf8') !== INPUT_CONFIG) {
    writeFileSync(inputPath, INPUT_CONFIG, 'utf8');
  }
  return inputPath;
}
