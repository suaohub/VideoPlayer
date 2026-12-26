import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { ThemePalette } from '../themePalettes';
import { ChristmasSidebarCard, type ChristmasLightMode } from './ChristmasInteractive';
import {
  isPoeticInteractivePalette,
  ThemeInteractiveSidebarCard,
  type ThemeFxIntensity,
} from './ThemeInteractive';
import './ThemeFxToolbarControl.css';

const PALETTE_SHORT_LABEL: Partial<Record<ThemePalette, string>> = {
  christmas: '圣诞夜语',
  sakura: '樱落',
  snow: '初雪',
  maple: '霜枫',
  rain: '听雨',
  firefly: '流萤',
  aurora: '极光',
  arina: '星愿',
  cinema: '胶片',
  twilight: '暮色',
  ink: '水墨',
};

export interface ThemeFxToolbarControlProps {
  themePalette: ThemePalette;
  xmasLightMode: ChristmasLightMode;
  poeticFxMode: ThemeFxIntensity;
  musicPlaying: boolean;
  onCycleXmasLightMode: () => void;
  onTriggerXmasBurst: (x?: number, y?: number, wish?: string) => void;
  onSummonXmasSleigh: () => void;
  onCyclePoeticFxMode: () => void;
  onTriggerPoeticBurst: (x?: number, y?: number, wish?: string) => void;
  onSummonPoeticFlyer: (notice?: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

export function ThemeFxToolbarControl({
  themePalette,
  xmasLightMode,
  poeticFxMode,
  musicPlaying,
  onCycleXmasLightMode,
  onTriggerXmasBurst,
  onSummonXmasSleigh,
  onCyclePoeticFxMode,
  onTriggerPoeticBurst,
  onSummonPoeticFlyer,
  onNotify,
}: ThemeFxToolbarControlProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const isChristmas = themePalette === 'christmas';
  const isPoetic = isPoeticInteractivePalette(themePalette);
  const enabled = isChristmas || isPoetic;

  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!enabled) return null;

  const label = PALETTE_SHORT_LABEL[themePalette] ?? '主题氛围';

  return (
    <div className="theme-fx-toolbar" ref={rootRef} style={{ WebkitAppRegion: 'no-drag' }}>
      <button
        type="button"
        className={`theme-fx-trigger${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-label={`${label} 主题氛围互动`}
        title={`${label} 主题氛围与彩蛋控制`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Sparkles size={12} />
        <span>{label}</span>
      </button>

      {/* 保持挂载避免关闭气泡时中断青雨白噪音状态 */}
      <div
        className={`theme-fx-popover${open ? ' is-open' : ''}`}
        role="dialog"
        aria-label={`${label} 氛围控制`}
        aria-hidden={!open}
      >
        {isChristmas && (
          <ChristmasSidebarCard
            lightMode={xmasLightMode}
            onCycleLightMode={onCycleXmasLightMode}
            onTriggerBurst={onTriggerXmasBurst}
            onSummonSleigh={onSummonXmasSleigh}
          />
        )}
        {isPoetic && (
          <ThemeInteractiveSidebarCard
            palette={themePalette}
            fxMode={poeticFxMode}
            musicPlaying={musicPlaying}
            onCycleFxMode={onCyclePoeticFxMode}
            onTriggerBurst={onTriggerPoeticBurst}
            onSummonFlyer={onSummonPoeticFlyer}
            onNotify={onNotify}
          />
        )}
      </div>
    </div>
  );
}
