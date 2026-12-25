import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChristmasLightMode } from '../components/ChristmasInteractive';
import {
  getPoeticFxModeLabel,
  isPoeticInteractivePalette,
  type ThemeFxIntensity,
} from '../components/ThemeInteractive';
import type { ThemePalette } from '../themePalettes';

interface UseThemeInteractiveOptions {
  themePalette: ThemePalette;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

// 管理圣诞夜语和 7 套诗意主题的交互动效状态（彩灯/氛围档位、飞行彩蛋、粒子爆发）。
export function useThemeInteractiveState({ themePalette, notify }: UseThemeInteractiveOptions) {
  const [xmasLightMode, setXmasLightMode] = useState<ChristmasLightMode>('twinkle');
  const [xmasSleighRunId, setXmasSleighRunId] = useState(0);
  const [xmasBurst, setXmasBurst] = useState<{ id: number; x?: number; y?: number } | null>(null);
  const xmasBurstIdRef = useRef(0);

  useEffect(() => {
    if (themePalette === 'christmas') {
      document.documentElement.dataset.xmasMode = xmasLightMode;
    } else {
      delete document.documentElement.dataset.xmasMode;
    }
  }, [themePalette, xmasLightMode]);

  const triggerXmasBurst = useCallback((x?: number, y?: number, wish?: string) => {
    xmasBurstIdRef.current += 1;
    setXmasBurst({ id: xmasBurstIdRef.current, x, y });
    if (wish) notify(wish, 'success');
  }, [notify]);

  const cycleXmasLightMode = useCallback(() => {
    const next: ChristmasLightMode = xmasLightMode === 'twinkle' ? 'hearth' : xmasLightMode === 'hearth' ? 'blizzard' : 'twinkle';
    setXmasLightMode(next);
    const label = next === 'twinkle' ? '缤纷彩灯' : next === 'hearth' ? '壁炉暖金' : '圣诞飞雪';
    notify(`圣诞氛围已切换为「${label}」`, 'info');
  }, [xmasLightMode, notify]);

  const [poeticFxMode, setPoeticFxMode] = useState<ThemeFxIntensity>('normal');
  const [poeticSummonRunId, setPoeticSummonRunId] = useState(0);
  const [poeticBurst, setPoeticBurst] = useState<{ id: number; x?: number; y?: number } | null>(null);
  const poeticBurstIdRef = useRef(0);

  useEffect(() => {
    setPoeticBurst(null);
    setPoeticSummonRunId(0);
  }, [themePalette]);

  useEffect(() => {
    if (isPoeticInteractivePalette(themePalette)) {
      document.documentElement.dataset.themeFx = poeticFxMode;
    } else {
      delete document.documentElement.dataset.themeFx;
    }
  }, [themePalette, poeticFxMode]);

  const triggerPoeticBurst = useCallback((x?: number, y?: number, wish?: string) => {
    poeticBurstIdRef.current += 1;
    setPoeticBurst({ id: poeticBurstIdRef.current, x, y });
    if (wish) notify(wish, 'success');
  }, [notify]);

  const cyclePoeticFxMode = useCallback(() => {
    if (!isPoeticInteractivePalette(themePalette)) return;
    const next: ThemeFxIntensity = poeticFxMode === 'normal' ? 'vivid' : poeticFxMode === 'vivid' ? 'calm' : 'normal';
    setPoeticFxMode(next);
    notify(getPoeticFxModeLabel(themePalette, next), 'info');
  }, [themePalette, poeticFxMode, notify]);

  return {
    xmasLightMode,
    xmasSleighRunId,
    setXmasSleighRunId,
    xmasBurst,
    triggerXmasBurst,
    cycleXmasLightMode,
    poeticFxMode,
    poeticSummonRunId,
    setPoeticSummonRunId,
    poeticBurst,
    triggerPoeticBurst,
    cyclePoeticFxMode,
  };
}
