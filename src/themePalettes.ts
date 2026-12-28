export const THEME_PALETTES = [
  { id: 'classic', name: '深空石板', description: '炭黑温白 · 旗舰克制基准' },
  { id: 'sakura', name: '樱吹雪', description: '和纸暖粉 · 落樱纷飞' },
  { id: 'snow', name: '霜雪初霁', description: '冰川雾蓝 · 细雪轻扬' },
  { id: 'maple', name: '秋枫晚照', description: '暖茶琥珀 · 晚枫旋落' },
  { id: 'rain', name: '青雨听檐', description: '烟雨青灰 · 细雨涟漪' },
  { id: 'firefly', name: '夏夜流萤', description: '深靛夏夜 · 萤火微光' },
  { id: 'aurora', name: '极光汐语', description: '冰海青紫 · 极光流纱' },
  { id: 'arina', name: '有菜星光', description: '珍珠柔粉 · 舞台星芒' },
  { id: 'christmas', name: '圣诞夜语', description: '松林暖金 · 彩灯飞雪' },
  { id: 'cinema', name: '胶片放映室', description: '暖钨琥珀 · 35mm 胶片质感' },
  { id: 'twilight', name: '云端黄昏', description: '盛夏云霞 · 紫金逢魔彗星' },
  { id: 'ink', name: '东方水墨', description: '宣纸朱砂 · 青绿千里江山' },
] as const;

export type ThemePalette = (typeof THEME_PALETTES)[number]['id'];

export function readThemePalette(value: string | null | undefined): ThemePalette {
  return THEME_PALETTES.find(palette => palette.id === value)?.id ?? 'classic';
}
