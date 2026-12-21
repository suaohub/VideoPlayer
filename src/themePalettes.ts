export const THEME_PALETTES = [
  { id: 'classic', name: '曜石光影', description: '极简通透 · 柔光微尘' },
  { id: 'sunset', name: '落日放映', description: '复古影院 · 胶片余晖' },
  { id: 'forest', name: '雾境山林', description: '自然手帐 · 摇枝流萤' },
  { id: 'lunar', name: '月面电台', description: '星轨星云 · 流星信号' },
] as const;

export type ThemePalette = (typeof THEME_PALETTES)[number]['id'];

export function readThemePalette(value: string | null | undefined): ThemePalette {
  return THEME_PALETTES.find(palette => palette.id === value)?.id ?? 'classic';
}
