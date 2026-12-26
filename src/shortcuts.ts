export type ShortcutScope = 'player' | 'global';

export interface ShortcutActionDef {
  readonly id: ShortcutId;
  readonly label: string;
  readonly description: string;
  readonly scope: ShortcutScope;
  readonly key: string;
  readonly command: string;
}

export const SHORTCUT_ACTIONS = [
  { id: 'pause', label: '播放 / 暂停', description: '切换当前视频播放或暂停状态', scope: 'player', key: 'Space', command: 'cycle pause' },
  { id: 'backward', label: '后退 5 秒', description: '按关键帧向后快退 5 秒', scope: 'player', key: 'Left', command: 'seek -5 relative+keyframes' },
  { id: 'forward', label: '前进 5 秒', description: '按关键帧向前快进 5 秒', scope: 'player', key: 'Right', command: 'seek 5 relative+keyframes' },
  { id: 'exit', label: '退出播放', description: '关闭播放器并返回媒体库（Esc 始终可用）', scope: 'player', key: 'Enter', command: 'quit' },
  { id: 'rotate', label: '顺时针旋转 90°', description: '循环切换 0° / 90° / 180° / 270° 画面方向', scope: 'player', key: 'Ctrl+Shift+R', command: 'cycle-values video-rotate 0 90 180 270' },
  { id: 'mirror', label: '水平镜像翻转', description: '开启或关闭播放画面左右镜像', scope: 'player', key: 'Ctrl+Shift+M', command: 'script-message-to osc medianest-toggle-mirror' },
  { id: 'wallpaper', label: '截当前画面设为壁纸', description: '视频播放期间全局生效，截取当前帧并设为应用壁纸', scope: 'global', key: 'Ctrl+Alt+B', command: '' },
] as const;

export type ShortcutId = typeof SHORTCUT_ACTIONS[number]['id'];
export type ShortcutMap = Record<ShortcutId, string>;

export interface ShortcutIssue {
  id: ShortcutId;
  message: string;
  conflictWith?: ShortcutId;
}

export interface ShortcutCheck {
  bindings: ShortcutMap;
  issues: ShortcutIssue[];
  systemChecked: boolean;
}

export const DEFAULT_SHORTCUTS = Object.fromEntries(SHORTCUT_ACTIONS.map((a) => [a.id, a.key])) as ShortcutMap;

export const APP_SHORTCUT_REFERENCES = [
  { group: '全局与媒体库', keys: 'Ctrl+K', label: '打开全局命令与全库媒体秒搜面板' },
  { group: '全局与媒体库', keys: '方向键', label: '媒体库网格/列表键盘导航（支持斜向组合键）' },
  { group: '全局与媒体库', keys: 'Esc', label: '关闭弹窗、退出批量选择或印章分类模式' },
  { group: '播放器固定键', keys: 'Esc', label: '始终可立即退出播放器（不可覆盖）' },
  { group: '小说阅读器', keys: 'Left / Right', label: '上一页 / 下一页（支持鼠标滚轮与翻书拖页）' },
  { group: '小说阅读器', keys: 'H', label: '切换沉浸阅读模式' },
  { group: '漫画阅读器', keys: 'C', label: '展开或收起章节目录抽屉' },
  { group: '漫画阅读器', keys: 'H / F', label: '切换沉浸阅读 / 全屏显示' },
  { group: '漫画阅读器', keys: 'Ctrl+滚轮 / 0', label: '整部漫画缩放与重置 100%' },
] as const;

const MODIFIER_ALIASES: Record<string, 'Ctrl' | 'Alt' | 'Shift'> = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
};

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  space: 'Space',
  spacebar: 'Space',
  enter: 'Enter',
  return: 'Enter',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  pgdwn: 'PageDown',
  insert: 'Insert',
  ins: 'Insert',
  delete: 'Delete',
  del: 'Delete',
  backspace: 'Backspace',
  bs: 'Backspace',
  tab: 'Tab',
};

const CANONICAL_KEYS = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Tab)$/;
const SAFE_BARE_KEYS = new Set(['Space', 'Enter', 'Left', 'Right', 'Up', 'Down']);
const RESERVED_SHORTCUTS = new Set(['Alt+F4', 'Ctrl+Alt+Delete', 'Ctrl+K']);

function canonicalizeKeyToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  if (/^[a-z0-9]$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(trimmed)) return trimmed.toUpperCase();
  return CANONICAL_KEYS.test(trimmed) ? trimmed : null;
}

export function normalizeShortcut(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return '';
  const rawParts = trimmed.split('+');
  const rawKey = rawParts.pop()!;
  const key = canonicalizeKeyToken(rawKey);
  if (!key) return null;

  const mods: Array<'Ctrl' | 'Alt' | 'Shift'> = [];
  for (const part of rawParts) {
    const mod = MODIFIER_ALIASES[part.trim().toLowerCase()];
    if (!mod || mods.includes(mod)) return null;
    mods.push(mod);
  }
  const orderedMods = (['Ctrl', 'Alt', 'Shift'] as const).filter((m) => mods.includes(m));
  return [...orderedMods, key].join('+');
}

export function formatShortcutParts(shortcut: string): string[] {
  if (!shortcut) return [];
  return shortcut.split('+').filter(Boolean);
}

export type CapturedKeyResult =
  | { kind: 'cancel' }
  | { kind: 'modifier-only'; modifiers: string[] }
  | { kind: 'unsupported'; message: string }
  | { kind: 'shortcut'; shortcut: string };

export function keyboardEventToShortcut(event: {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
}): CapturedKeyResult {
  if (event.key === 'Escape') return { kind: 'cancel' };
  if (event.metaKey || event.isComposing) {
    return { kind: 'unsupported', message: '请使用 Ctrl、Alt、Shift 与字母、数字、方向键或功能键组合（不支持 Win 键或输入法候选）。' };
  }

  const modifiers = [
    event.ctrlKey ? 'Ctrl' : null,
    event.altKey ? 'Alt' : null,
    event.shiftKey ? 'Shift' : null,
  ].filter((m): m is string => Boolean(m));

  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) {
    return { kind: 'modifier-only', modifiers };
  }

  let rawKey = '';
  if (/^Key[A-Z]$/.test(event.code)) rawKey = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) rawKey = event.code.slice(5);
  else if (/^Numpad[0-9]$/.test(event.code)) rawKey = event.code.slice(6);
  else if (event.code === 'NumpadEnter') rawKey = 'Enter';
  else if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(event.code)) rawKey = event.code;
  else rawKey = event.key;

  const canonical = canonicalizeKeyToken(rawKey);
  if (!canonical) {
    return { kind: 'unsupported', message: `不支持按键「${event.key || event.code}」，请改用字母、数字、方向键、空格或 F1–F24。` };
  }
  const combined = [...modifiers, canonical].join('+');
  const normalized = normalizeShortcut(combined);
  if (!normalized) {
    return { kind: 'unsupported', message: '无效的组合键，请重新录入。' };
  }
  return { kind: 'shortcut', shortcut: normalized };
}

export function readShortcuts(json: string | null): ShortcutMap {
  const result = { ...DEFAULT_SHORTCUTS };
  try {
    const parsed = JSON.parse(json ?? '{}');
    for (const a of SHORTCUT_ACTIONS) {
      if (Object.prototype.hasOwnProperty.call(parsed, a.id)) {
        const key = normalizeShortcut(parsed[a.id]);
        if (key !== null) result[a.id] = key;
      }
    }
  } catch { /* fall back to defaults */ }
  return result;
}

export function validateShortcuts(value: unknown): ShortcutCheck {
  const bindings = { ...DEFAULT_SHORTCUTS };
  const issues: ShortcutIssue[] = [];
  const normalizedMap = new Map<ShortcutId, string | null>();

  for (const a of SHORTCUT_ACTIONS) {
    const raw = (value as Record<string, unknown> | null)?.[a.id];
    const key = normalizeShortcut(raw);
    normalizedMap.set(a.id, key);
    if (key !== null) bindings[a.id] = key;
  }

  for (const a of SHORTCUT_ACTIONS) {
    const key = normalizedMap.get(a.id) ?? null;
    if (key === null) {
      issues.push({ id: a.id, message: '无效的快捷键格式，请点击按钮重新录入（如 Ctrl+Shift+R）。' });
      continue;
    }
    if (a.scope === 'global' && key && !/^(?:Ctrl|Alt)\+/.test(key)) {
      issues.push({ id: a.id, message: '全局壁纸快捷键需包含 Ctrl 或 Alt 修饰键。' });
    }
    if (RESERVED_SHORTCUTS.has(key)) {
      issues.push({ id: a.id, message: '此组合键由系统或应用界面保留（如 Ctrl+K / Alt+F4）。' });
    }
    // Bare mpv keys have built-in behavior. Only expose safe bare keys here.
    if (key && !key.includes('+') && !SAFE_BARE_KEYS.has(key)) {
      issues.push({ id: a.id, message: '此单键有播放器内置功能，请搭配 Ctrl、Alt 或 Shift 使用。' });
    }
    for (const other of SHORTCUT_ACTIONS) {
      if (other.id !== a.id && key && normalizedMap.get(other.id) === key) {
        issues.push({ id: a.id, message: `与“${other.label}”重复。`, conflictWith: other.id });
        break;
      }
    }
  }
  return { bindings, issues, systemChecked: false };
}

export function mpvShortcut(key: string): string {
  const parts = key.split('+');
  let last = parts.pop()!;
  last = ({
    Space: 'SPACE',
    Enter: 'ENTER',
    Left: 'LEFT',
    Right: 'RIGHT',
    Up: 'UP',
    Down: 'DOWN',
    PageUp: 'PGUP',
    PageDown: 'PGDWN',
    Backspace: 'BS',
    Delete: 'DEL',
    Insert: 'INS',
    Home: 'HOME',
    End: 'END',
    Tab: 'TAB',
  } as Record<string, string>)[last] ?? (/^[A-Z]$/.test(last) ? last.toLowerCase() : last);
  return [...parts, last].join('+');
}

export function electronAccelerator(key: string): string {
  if (!key) return '';
  const parts = key.split('+');
  let last = parts.pop()!;
  if (last === 'Enter') last = 'Return';
  return [...parts, last].join('+');
}
