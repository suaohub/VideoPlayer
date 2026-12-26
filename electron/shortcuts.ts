import { globalShortcut } from 'electron';
import { getSetting } from './queries';
import {
  electronAccelerator,
  readShortcuts,
  SHORTCUT_ACTIONS,
  validateShortcuts,
  type ShortcutCheck,
} from '../src/shortcuts';

export const SHORTCUT_SETTING = 'playerShortcuts';

export function getPlayerShortcuts() {
  return readShortcuts(getSetting(SHORTCUT_SETTING));
}

/**
 * 校验播放器快捷键：
 * - 先执行格式、保留键、安全单键及内部重复检查；
 * - 仅对真正需要向操作系统注册全局热键的动作（scope === 'global'，目前为壁纸截帧）
 *   执行 globalShortcut 系统占用探测，避免对仅在 mpv 窗口内生效的本地快捷键产生误报。
 */
export function checkPlayerShortcuts(value: unknown): ShortcutCheck {
  const result = validateShortcuts(value);
  result.systemChecked = true;
  for (const action of SHORTCUT_ACTIONS) {
    if (action.scope !== 'global') continue;
    const key = result.bindings[action.id];
    if (!key || result.issues.some((issue) => issue.id === action.id)) continue;
    const accelerator = electronAccelerator(key);
    if (!accelerator) continue;
    // Never release a shortcut already registered by this process.
    if (globalShortcut.isRegistered(accelerator)) continue;
    let registered = false;
    try {
      registered = globalShortcut.register(accelerator, () => {});
    } catch {
      registered = false;
    } finally {
      if (registered) globalShortcut.unregister(accelerator);
    }
    if (!registered) {
      result.issues.push({
        id: action.id,
        message: '此全局组合键当前被系统或其他程序占用，请更换（或先禁用）。',
      });
    }
  }
  return result;
}
