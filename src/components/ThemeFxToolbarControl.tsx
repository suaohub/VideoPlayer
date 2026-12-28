import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { getThemePaletteMeta, type ThemePalette } from '../themePalettes';
import { ChristmasSidebarCard, type ChristmasLightMode } from './ChristmasInteractive';
import {
  isPoeticInteractivePalette,
  ThemeInteractiveSidebarCard,
  type ThemeFxIntensity,
} from './ThemeInteractive';
import './ThemeFxToolbarControl.css';

export interface ThemeFxToolbarControlProps {
  themePalette: ThemePalette;
  xmasLightMode: ChristmasLightMode;
  poeticFxMode: ThemeFxIntensity;
  onCycleXmasLightMode: () => void;
  onTriggerXmasBurst: (x?: number, y?: number, wish?: string) => void;
  onSummonXmasSleigh: () => void;
  onCyclePoeticFxMode: () => void;
  onTriggerPoeticBurst: (x?: number, y?: number, wish?: string) => void;
  onSummonPoeticFlyer: (notice?: string) => void;
}

export function ThemeFxToolbarControl({
  themePalette,
  xmasLightMode,
  poeticFxMode,
  onCycleXmasLightMode,
  onTriggerXmasBurst,
  onSummonXmasSleigh,
  onCyclePoeticFxMode,
  onTriggerPoeticBurst,
  onSummonPoeticFlyer,
}: ThemeFxToolbarControlProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const paletteMeta = getThemePaletteMeta(themePalette);
  const isChristmas = paletteMeta.interactive === 'christmas';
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

  const label = ('fxLabel' in paletteMeta && paletteMeta.fxLabel) ? paletteMeta.fxLabel : paletteMeta.name;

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
            onCycleFxMode={onCyclePoeticFxMode}
            onTriggerBurst={onTriggerPoeticBurst}
            onSummonFlyer={onSummonPoeticFlyer}
          />
        )}
      </div>
    </div>
  );
}
