import { globalShortcut } from 'electron';
import { getSetting } from './queries';
import { readShortcuts, validateShortcuts, SHORTCUT_ACTIONS, type ShortcutCheck } from '../src/shortcuts';
export const SHORTCUT_SETTING = 'playerShortcuts';
export function getPlayerShortcuts() { return readShortcuts(getSetting(SHORTCUT_SETTING)); }
export function checkPlayerShortcuts(value: unknown): ShortcutCheck {
  const result = validateShortcuts(value);
  result.systemChecked = true;
  for (const action of SHORTCUT_ACTIONS) {
    const key = result.bindings[action.id];
    if (!key || !key.includes('+') || result.issues.some(issue => issue.id === action.id)) continue;
    // Never release a shortcut already registered by this process.
    if (globalShortcut.isRegistered(key)) continue;
    let registered = false;
    try { registered = globalShortcut.register(key, () => {}); } catch { /* unavailable accelerator */ }
    finally { if (registered) globalShortcut.unregister(key); }
    if (!registered) result.issues.push({ id: action.id, message: '此组合键被系统或其他程序占用，请更换。' });
  }
  return result;
}
