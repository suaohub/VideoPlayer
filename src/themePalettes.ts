export type ThemeInteractivePreset = 'none' | 'poetic' | 'christmas';

export interface ThemePaletteDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Short pill label shown in the topbar when interactive !== 'none' */
  readonly fxLabel?: string;
  /** Interactive overlay & toolbar widget preset */
  readonly interactive: ThemeInteractivePreset;
  /** Whether this theme includes a full-canvas illustrated wallpaper backdrop that supports opacity/blur tuning */
  readonly hasBackdropArt?: boolean;
  /** Native Electron BrowserWindow backgroundColor before first paint */
  readonly bootBackground: { readonly night: string; readonly day: string };
  /** Native mpv OSC active control highlight color */
  readonly oscAccent: string;
}

/**
 * Single Source of Truth for all MediaNest themes.
 * Adding a new theme:
 *   1. Append a definition below (id, name, description, interactive, bootBackground)
 *   2. Create `src/styles/themes/<id>.css` & `@import` it in `src/themePalettes.css`
 *   3. (Optional) Add a boot splash palette block in `src/boot.css`
 */
export const THEME_PALETTES = [
  {
    id: 'classic',
    name: '深空石板',
    description: '炭黑温白 · 旗舰克制基准',
    interactive: 'none',
    bootBackground: { night: '#0b0c0f', day: '#fafafa' },
    oscAccent: '#4770cf',
  },
  {
    id: 'swiss',
    name: '瑞士白瓷',
    description: '包豪斯白瓷 · 极简工业红点',
    interactive: 'none',
    bootBackground: { night: '#0e0e0f', day: '#eeedea' },
    oscAccent: '#e84c38',
  },
  {
    id: 'starlight',
    name: '星穹星图',
    description: '晴穹星表 · 浑天仪与鎏金星轨',
    fxLabel: '星穹',
    interactive: 'poetic',
    hasBackdropArt: true,
    bootBackground: { night: '#080d18', day: '#eef2f7' },
    oscAccent: '#d8bc82',
  },
  {
    id: 'prayer',
    name: '晨曦祈愿',
    description: '曦光绢白 · 鎏金青绢与落英',
    fxLabel: '祈愿',
    interactive: 'poetic',
    hasBackdropArt: true,
    bootBackground: { night: '#141013', day: '#f7f2ea' },
    oscAccent: '#efc67a',
  },
  {
    id: 'ink',
    name: '东方水墨',
    description: '宋韵素墨 · 墨分五色留白',
    fxLabel: '水墨',
    interactive: 'poetic',
    bootBackground: { night: '#0b0c0c', day: '#f5f3ee' },
    oscAccent: '#dcd8ce',
  },
  {
    id: 'christmas',
    name: '圣诞夜语',
    description: '松林暖金 · 彩灯飞雪',
    fxLabel: '圣诞夜语',
    interactive: 'christmas',
    bootBackground: { night: '#081511', day: '#fdf9f2' },
    oscAccent: '#f5c76b',
  },
] as const satisfies readonly ThemePaletteDefinition[];

export type ThemePalette = (typeof THEME_PALETTES)[number]['id'];
export type ThemePaletteMeta = (typeof THEME_PALETTES)[number];
export type PoeticThemePalette = Extract<ThemePaletteMeta, { interactive: 'poetic' }>['id'];

export function readThemePalette(value: string | null | undefined): ThemePalette {
  return THEME_PALETTES.find((palette) => palette.id === value)?.id ?? 'classic';
}

export function getThemePaletteMeta(palette: ThemePalette): ThemePaletteMeta {
  return THEME_PALETTES.find((item) => item.id === palette) ?? THEME_PALETTES[0];
}

export function getThemeBootBackground(palette: ThemePalette, theme: 'day' | 'night'): string {
  return getThemePaletteMeta(palette).bootBackground[theme];
}

export function getThemeOscAccent(palette: ThemePalette): string {
  return getThemePaletteMeta(palette).oscAccent;
}

export function themeHasBackdropArt(palette: ThemePalette): boolean {
  const meta = getThemePaletteMeta(palette);
  return 'hasBackdropArt' in meta && Boolean(meta.hasBackdropArt);
}
