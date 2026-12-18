export const SHORTCUT_ACTIONS = [
  { id: 'pause', label: '播放 / 暂停', key: 'Space', command: 'cycle pause' },
  { id: 'backward', label: '后退 5 秒', key: 'Left', command: 'seek -5 relative+keyframes' },
  { id: 'forward', label: '前进 5 秒', key: 'Right', command: 'seek 5 relative+keyframes' },
  { id: 'exit', label: '退出播放', key: 'Enter', command: 'quit' },
  { id: 'rotate', label: '旋转 90°', key: 'Ctrl+Shift+R', command: 'cycle-values video-rotate 0 90 180 270' },
  { id: 'mirror', label: '水平镜像', key: 'Ctrl+Shift+M', command: 'script-message-to osc medianest-toggle-mirror' },
  { id: 'wallpaper', label: '当前画面设为壁纸', key: 'Ctrl+Alt+B', command: '' },
] as const;
export type ShortcutId = typeof SHORTCUT_ACTIONS[number]['id'];
export type ShortcutMap = Record<ShortcutId, string>;
export interface ShortcutIssue { id: ShortcutId; message: string; }
export interface ShortcutCheck { bindings: ShortcutMap; issues: ShortcutIssue[]; systemChecked: boolean; }
export const DEFAULT_SHORTCUTS = Object.fromEntries(SHORTCUT_ACTIONS.map(a => [a.id, a.key])) as ShortcutMap;
const keys = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Tab)$/;
export function normalizeShortcut(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!value) return '';
  const parts = value.split('+');
  const key = parts.pop()!;
  if (!keys.test(key) || parts.some(p => !['Ctrl', 'Alt', 'Shift'].includes(p)) || new Set(parts).size !== parts.length) return null;
  return [...['Ctrl', 'Alt', 'Shift'].filter(p => parts.includes(p)), key].join('+');
}
export function readShortcuts(json: string | null): ShortcutMap {
  const result = { ...DEFAULT_SHORTCUTS };
  try {
    const parsed = JSON.parse(json ?? '{}');
    for (const a of SHORTCUT_ACTIONS) if (Object.prototype.hasOwnProperty.call(parsed, a.id)) {
      const key = normalizeShortcut(parsed[a.id]);
      if (key !== null) result[a.id] = key;
    }
  } catch { /* fall back to defaults */ }
  return result;
}
export function validateShortcuts(value: unknown): ShortcutCheck {
  const bindings = { ...DEFAULT_SHORTCUTS };
  const issues: ShortcutIssue[] = [];
  for (const a of SHORTCUT_ACTIONS) {
    const key = normalizeShortcut((value as ShortcutMap | null)?.[a.id]);
    if (key === null) { issues.push({ id: a.id, message: '无效的快捷键，请重新录入。' }); continue; }
    bindings[a.id] = key;
    if (a.id === 'wallpaper' && key && !/^(?:Ctrl|Alt)\+/.test(key)) issues.push({ id: a.id, message: '壁纸快捷键需包含 Ctrl 或 Alt。' });
    if (key === 'Alt+F4' || key === 'Ctrl+Alt+Delete' || key === 'Ctrl+K') issues.push({ id: a.id, message: '此组合键由系统或应用界面保留。' });
    // Bare mpv keys have built-in behavior. Only expose safe bare keys here.
    if (key && !key.includes('+') && !['Space', 'Enter', 'Left', 'Right', 'Up', 'Down'].includes(key)) issues.push({ id: a.id, message: '此单键有播放器内置功能，请加 Ctrl、Alt 或 Shift。' });
    for (const other of SHORTCUT_ACTIONS) if (other.id !== a.id && key && normalizeShortcut((value as ShortcutMap)?.[other.id]) === key) {
      issues.push({ id: a.id, message: `与“${other.label}”重复。` }); break;
    }
  }
  return { bindings, issues, systemChecked: false };
}
export function mpvShortcut(key: string): string {
  const parts = key.split('+');
  let last = parts.pop()!;
  last = ({ Space: 'SPACE', Enter: 'ENTER', Left: 'LEFT', Right: 'RIGHT', Up: 'UP', Down: 'DOWN', PageUp: 'PGUP', PageDown: 'PGDWN', Backspace: 'BS', Delete: 'DEL', Insert: 'INS', Home: 'HOME', End: 'END', Tab: 'TAB' } as Record<string, string>)[last] ?? (/^[A-Z]$/.test(last) ? last.toLowerCase() : last);
  return [...parts, last].join('+');
}
