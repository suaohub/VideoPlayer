import type { ThemePalette } from '../themePalettes';

interface ThemeSceneProps {
  palette: ThemePalette;
  variant?: 'hero' | 'ambient' | 'foreground';
}

/**
 * Living animated theme illustrations.
 * - `hero`: sits behind the Overview hero poster card with theme-specific animated objects.
 * - `ambient`: sits behind the whole app shell (.app-content) with rich atmospheric illustrations.
 * - `foreground`: lightweight edge particles & accents above content (pointer-events: none) so
 *   every theme remains unmistakably alive across library grids and custom wallpapers.
 */
export function ThemeScene({ palette, variant = 'hero' }: ThemeSceneProps) {
  if (variant === 'foreground') {
    return (
      <div className={`theme-scene-foreground theme-scene-fg-${palette}`} aria-hidden="true">
        {palette === 'classic' && (
          <>
            <span className="fg-mote fg-mote-1" />
            <span className="fg-mote fg-mote-2" />
            <span className="fg-mote fg-mote-3" />
          </>
        )}
        {palette === 'sunset' && (
          <>
            <span className="fg-sunset-vignette" />
            <span className="fg-ember fg-ember-1" />
            <span className="fg-ember fg-ember-2" />
            <span className="fg-ember fg-ember-3" />
            <span className="fg-ember fg-ember-4" />
            <span className="fg-ember fg-ember-5" />
          </>
        )}
        {palette === 'forest' && (
          <>
            <span className="fg-firefly fg-firefly-1" />
            <span className="fg-firefly fg-firefly-2" />
            <span className="fg-firefly fg-firefly-3" />
            <span className="fg-firefly fg-firefly-4" />
            <span className="fg-firefly fg-firefly-5" />
            <span className="fg-firefly fg-firefly-6" />
          </>
        )}
        {palette === 'lunar' && (
          <>
            <span className="fg-shooting-star fg-shooting-star-1" />
            <span className="fg-shooting-star fg-shooting-star-2" />
            <span className="fg-star fg-star-1" />
            <span className="fg-star fg-star-2" />
            <span className="fg-star fg-star-3" />
            <span className="fg-star fg-star-4" />
          </>
        )}
        {palette === 'cyber' && (
          <>
            <span className="fg-cyber-scanline" />
            <span className="fg-cyber-corner fg-cyber-corner-tl" />
            <span className="fg-cyber-corner fg-cyber-corner-br" />
            <span className="fg-cyber-spark fg-cyber-spark-1" />
            <span className="fg-cyber-spark fg-cyber-spark-2" />
            <span className="fg-cyber-spark fg-cyber-spark-3" />
            <span className="fg-cyber-spark fg-cyber-spark-4" />
          </>
        )}
        {palette === 'sakura' && (
          <>
            <span className="fg-petal fg-petal-1" />
            <span className="fg-petal fg-petal-2" />
            <span className="fg-petal fg-petal-3" />
            <span className="fg-petal fg-petal-4" />
            <span className="fg-petal fg-petal-5" />
            <span className="fg-petal fg-petal-6" />
            <span className="fg-petal fg-petal-7" />
            <span className="fg-petal fg-petal-8" />
          </>
        )}
      </div>
    );
  }

  if (variant === 'ambient') {
    return (
      <div className={`theme-scene-ambient theme-scene-ambient-${palette}`} aria-hidden="true">
        {palette === 'classic' && (
          <>
            <span className="ambient-classic-beam" />
            <span className="ambient-classic-orb" />
            <span className="ambient-dust ambient-dust-1" />
            <span className="ambient-dust ambient-dust-2" />
            <span className="ambient-dust ambient-dust-3" />
            <span className="ambient-dust ambient-dust-4" />
            <span className="ambient-dust ambient-dust-5" />
          </>
        )}
        {palette === 'sunset' && (
          <>
            <span className="ambient-sunset-horizon" />
            <span className="ambient-sunset-sun" />
            <svg className="ambient-sunset-cloud ambient-sunset-cloud-1" viewBox="0 0 320 90" fill="none">
              <path d="M20 68 C45 40, 95 36, 130 50 C162 24, 224 26, 255 48 C280 44, 302 52, 310 68 Z" fill="currentColor" />
            </svg>
            <svg className="ambient-sunset-cloud ambient-sunset-cloud-2" viewBox="0 0 240 70" fill="none">
              <path d="M12 52 C40 28, 95 24, 132 38 C165 20, 208 26, 228 52 Z" fill="currentColor" />
            </svg>
            <svg className="ambient-sunset-hills" viewBox="0 0 1200 140" preserveAspectRatio="none">
              <path d="M0 140 L0 95 Q240 42 520 86 T1200 62 L1200 140 Z" fill="currentColor" opacity="0.34" />
              <path d="M0 140 L0 112 Q360 76 740 108 T1200 94 L1200 140 Z" fill="currentColor" opacity="0.22" />
            </svg>
            <span className="ambient-ember ambient-ember-1" />
            <span className="ambient-ember ambient-ember-2" />
            <span className="ambient-ember ambient-ember-3" />
          </>
        )}
        {palette === 'forest' && (
          <>
            <span className="ambient-forest-mist" />
            <svg className="ambient-forest-branch" viewBox="0 0 260 240" fill="none">
              <path d="M250 18 C190 48, 130 88, 62 152" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
              <path d="M196 48 C176 32, 152 28, 132 38 C152 46, 174 52, 196 48Z" fill="currentColor" />
              <path d="M158 76 C132 64, 108 66, 92 78 C114 84, 138 84, 158 76Z" fill="currentColor" />
              <path d="M120 106 C134 126, 136 148, 126 164 C112 146, 110 124, 120 106Z" fill="currentColor" />
              <path d="M166 72 C184 92, 188 114, 178 134 C162 114, 158 92, 166 72Z" fill="currentColor" />
            </svg>
            <svg className="ambient-forest-ridge" viewBox="0 0 1200 200" preserveAspectRatio="none">
              <path d="M0 200 L0 140 L78 106 L148 144 L242 84 L336 138 L432 92 L532 148 L652 78 L772 140 L888 90 L1012 142 L1122 98 L1200 134 L1200 200 Z" fill="currentColor" />
            </svg>
            <span className="ambient-firefly ambient-firefly-1" />
            <span className="ambient-firefly ambient-firefly-2" />
            <span className="ambient-firefly ambient-firefly-3" />
            <span className="ambient-firefly ambient-firefly-4" />
            <span className="ambient-firefly ambient-firefly-5" />
          </>
        )}
        {palette === 'lunar' && (
          <>
            <span className="ambient-lunar-nebula" />
            <svg className="ambient-lunar-moon" viewBox="0 0 140 140" fill="none">
              <circle cx="72" cy="68" r="46" fill="currentColor" opacity="0.28" />
              <path d="M84 26 C56 30, 36 55, 40 84 C44 108, 66 124, 92 120 C72 112, 60 92, 63 69 C65 50, 73 35, 84 26 Z" fill="currentColor" />
            </svg>
            <span className="ambient-shooting-star" />
            <span className="ambient-star ambient-star-1" />
            <span className="ambient-star ambient-star-2" />
            <span className="ambient-star ambient-star-3" />
            <span className="ambient-star ambient-star-4" />
            <span className="ambient-star ambient-star-5" />
            <span className="ambient-star ambient-star-6" />
          </>
        )}
        {palette === 'cyber' && (
          <>
            <span className="ambient-cyber-glow" />
            <span className="ambient-cyber-grid" />
            <span className="ambient-cyber-ring" />
            <span className="ambient-cyber-bar ambient-cyber-bar-1" />
            <span className="ambient-cyber-bar ambient-cyber-bar-2" />
          </>
        )}
        {palette === 'sakura' && (
          <>
            <span className="ambient-sakura-glow" />
            <span className="ambient-sakura-lantern" />
            <svg className="ambient-sakura-branch" viewBox="0 0 340 240" fill="none">
              <path d="M335 16 C265 48, 200 72, 128 118 C92 140, 56 164, 24 186" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" opacity="0.52" />
              <path d="M238 62 C216 96, 198 128, 174 156" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity="0.44" />
              <circle cx="242" cy="58" r="14" fill="currentColor" opacity="0.55" />
              <circle cx="218" cy="44" r="10" fill="currentColor" opacity="0.45" />
              <circle cx="176" cy="90" r="16" fill="currentColor" opacity="0.62" />
              <circle cx="148" cy="78" r="11" fill="currentColor" opacity="0.48" />
              <circle cx="122" cy="122" r="13" fill="currentColor" opacity="0.54" />
              <circle cx="184" cy="144" r="12" fill="currentColor" opacity="0.5" />
              <circle cx="72" cy="158" r="11" fill="currentColor" opacity="0.44" />
            </svg>
            <svg className="ambient-sakura-hills" viewBox="0 0 1200 140" preserveAspectRatio="none">
              <path d="M0 140 L0 100 Q320 46 640 94 T1200 72 L1200 140 Z" fill="currentColor" opacity="0.22" />
            </svg>
          </>
        )}
      </div>
    );
  }

  return (
    <div className={`theme-scene theme-scene-${palette}`} aria-hidden="true">
      {palette === 'classic' && (
        <>
          <span className="scene-classic-beam" />
          <span className="scene-classic-ring" />
          <span className="scene-classic-dust scene-classic-dust-1" />
          <span className="scene-classic-dust scene-classic-dust-2" />
          <span className="scene-classic-dust scene-classic-dust-3" />
        </>
      )}
      {palette === 'sunset' && (
        <>
          <span className="scene-projector-beam" />
          <span className="scene-reel"><i /><i /><i /><i /><b /></span>
          <span className="scene-film"><i /><i /><i /><i /><i /></span>
          <span className="scene-ticket"><i /><i /><i /></span>
        </>
      )}
      {palette === 'forest' && (
        <>
          <span className="scene-botanical scene-botanical-left"><i /><i /><i /><i /><i /><i /></span>
          <span className="scene-botanical scene-botanical-right"><i /><i /><i /><i /><i /><i /></span>
          <span className="scene-book scene-book-back" />
          <span className="scene-book scene-book-front" />
          <span className="scene-bookmark" />
          <span className="scene-hero-firefly scene-hero-firefly-1" />
          <span className="scene-hero-firefly scene-hero-firefly-2" />
          <span className="scene-hero-firefly scene-hero-firefly-3" />
        </>
      )}
      {palette === 'lunar' && (
        <>
          <span className="scene-orbit scene-orbit-outer" />
          <span className="scene-orbit scene-orbit-inner" />
          <span className="scene-moon" />
          <span className="scene-hero-shooting-star" />
          <span className="scene-signal"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></span>
          <span className="scene-coordinate scene-coordinate-top" />
          <span className="scene-coordinate scene-coordinate-bottom" />
        </>
      )}
      {palette === 'cyber' && (
        <>
          <span className="scene-cyber-grid" />
          <span className="scene-cyber-hud" />
          <span className="scene-cyber-laser" />
          <span className="scene-cyber-bars"><i /><i /><i /><i /><i /><i /><i /><i /></span>
        </>
      )}
      {palette === 'sakura' && (
        <>
          <span className="scene-sakura-sun" />
          <span className="scene-sakura-seal">桜</span>
          <span className="scene-sakura-petal scene-sakura-petal-1" />
          <span className="scene-sakura-petal scene-sakura-petal-2" />
          <span className="scene-sakura-petal scene-sakura-petal-3" />
          <span className="scene-sakura-petal scene-sakura-petal-4" />
        </>
      )}
    </div>
  );
}
