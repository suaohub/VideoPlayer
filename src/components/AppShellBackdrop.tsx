import type { ComponentProps } from 'react';
import type { ThemePalette } from '../themePalettes';
import { ThemeScene } from './ThemeScene';
import { ChristmasOverlay } from './ChristmasInteractive';
import {
  ThemeInteractiveOverlay,
  isPoeticInteractivePalette,
} from './ThemeInteractive';

type XmasProps = ComponentProps<typeof ChristmasOverlay>;
type PoeticProps = ComponentProps<typeof ThemeInteractiveOverlay>;

interface AppShellBackdropProps {
  wallpaperUrl: string | null;
  wallpaperOpacity: number;
  themePalette: ThemePalette;
  xmasLightMode: XmasProps['lightMode'];
  xmasSleighRunId: number;
  xmasBurst: XmasProps['burstRequest'];
  poeticFxMode: PoeticProps['fxMode'];
  poeticSummonRunId: number;
  poeticBurst: PoeticProps['burstRequest'];
  onXmasSleighClick: (x: number, y: number) => void;
  onPoeticFlyerClick: (x: number, y: number, wish: string) => void;
}

export function AppShellBackdrop({
  wallpaperUrl,
  wallpaperOpacity,
  themePalette,
  xmasLightMode,
  xmasSleighRunId,
  xmasBurst,
  poeticFxMode,
  poeticSummonRunId,
  poeticBurst,
  onXmasSleighClick,
  onPoeticFlyerClick,
}: AppShellBackdropProps) {
  return (
    <>
      <div
        className="app-wallpaper"
        aria-hidden="true"
        style={{
          backgroundImage: wallpaperUrl ? `url("${wallpaperUrl}")` : undefined,
          opacity: wallpaperUrl ? Math.sqrt(wallpaperOpacity / 100) : 0,
        }}
      />
      <ThemeScene palette={themePalette} variant="ambient" />
      <ThemeScene palette={themePalette} variant="foreground" />
      {themePalette === 'christmas' && (
        <ChristmasOverlay
          lightMode={xmasLightMode}
          sleighRunId={xmasSleighRunId}
          burstRequest={xmasBurst}
          onSleighClick={onXmasSleighClick}
        />
      )}
      {isPoeticInteractivePalette(themePalette) && (
        <ThemeInteractiveOverlay
          palette={themePalette}
          fxMode={poeticFxMode}
          summonRunId={poeticSummonRunId}
          burstRequest={poeticBurst}
          onFlyerClick={onPoeticFlyerClick}
        />
      )}
    </>
  );
}
