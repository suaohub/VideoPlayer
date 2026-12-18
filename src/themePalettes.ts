export const THEME_PALETTES = [
  { id: 'classic', name: '经典', description: '清爽蓝灰' },
  { id: 'sunset', name: '落日放映', description: '复古影院 · 胶片票根' },
  { id: 'forest', name: '雾境山林', description: '自然手帐 · 植物书页' },
  { id: 'lunar', name: '月面电台', description: '太空控制台 · 星轨信号' },
] as const;

export type ThemePalette = (typeof THEME_PALETTES)[number]['id'];

export function readThemePalette(value: string | null | undefined): ThemePalette {
  return THEME_PALETTES.find(palette => palette.id === value)?.id ?? 'classic';
}
