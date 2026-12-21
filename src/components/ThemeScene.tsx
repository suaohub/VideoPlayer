import type { ThemePalette } from '../themePalettes';

interface ThemeSceneProps {
  palette: ThemePalette;
  variant?: 'hero' | 'ambient' | 'foreground';
}

/**
 * Poetic, atmospheric animated theme scenes.
 * - `hero`: sits behind the Overview hero card with theme-specific subtle emblem & motion.
 * - `ambient`: sits behind the app shell (.app-content) with soft atmospheric glow & silhouettes.
 * - `foreground`: lightweight drifting/flowing particle layer above content (pointer-events: none)
 *   so every poetic theme remains alive across video grids and custom wallpapers.
 */
export function ThemeScene({ palette, variant = 'hero' }: ThemeSceneProps) {
  if (palette === 'classic') {
    return null;
  }

  if (variant === 'foreground') {
    return (
      <div className={`theme-scene-foreground theme-scene-fg-${palette}`} aria-hidden="true">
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
        {palette === 'snow' && (
          <>
            <span className="fg-snow fg-snow-1" />
            <span className="fg-snow fg-snow-2" />
            <span className="fg-snow fg-snow-3" />
            <span className="fg-snow fg-snow-4" />
            <span className="fg-snow fg-snow-5" />
            <span className="fg-snow fg-snow-6" />
            <span className="fg-snow fg-snow-7" />
            <span className="fg-snow fg-snow-8" />
            <span className="fg-snow fg-snow-9" />
            <span className="fg-snow fg-snow-10" />
          </>
        )}
        {palette === 'maple' && (
          <>
            <span className="fg-leaf fg-leaf-1" />
            <span className="fg-leaf fg-leaf-2" />
            <span className="fg-leaf fg-leaf-3" />
            <span className="fg-leaf fg-leaf-4" />
            <span className="fg-leaf fg-leaf-5" />
            <span className="fg-leaf fg-leaf-6" />
            <span className="fg-leaf fg-leaf-7" />
            <span className="fg-leaf fg-leaf-8" />
          </>
        )}
        {palette === 'rain' && (
          <>
            <span className="fg-raindrop fg-raindrop-1" />
            <span className="fg-raindrop fg-raindrop-2" />
            <span className="fg-raindrop fg-raindrop-3" />
            <span className="fg-raindrop fg-raindrop-4" />
            <span className="fg-raindrop fg-raindrop-5" />
            <span className="fg-raindrop fg-raindrop-6" />
            <span className="fg-raindrop fg-raindrop-7" />
            <span className="fg-raindrop fg-raindrop-8" />
            <span className="fg-raindrop fg-raindrop-9" />
            <span className="fg-raindrop fg-raindrop-10" />
            <span className="fg-ripple fg-ripple-1" />
            <span className="fg-ripple fg-ripple-2" />
            <span className="fg-ripple fg-ripple-3" />
          </>
        )}
        {palette === 'firefly' && (
          <>
            <span className="fg-firefly fg-firefly-1" />
            <span className="fg-firefly fg-firefly-2" />
            <span className="fg-firefly fg-firefly-3" />
            <span className="fg-firefly fg-firefly-4" />
            <span className="fg-firefly fg-firefly-5" />
            <span className="fg-firefly fg-firefly-6" />
            <span className="fg-firefly fg-firefly-7" />
            <span className="fg-firefly fg-firefly-8" />
            <span className="fg-firefly fg-firefly-9" />
            <span className="fg-firefly fg-firefly-10" />
          </>
        )}
        {palette === 'aurora' && (
          <>
            <span className="fg-aurora-ribbon fg-aurora-ribbon-1" />
            <span className="fg-aurora-ribbon fg-aurora-ribbon-2" />
            <span className="fg-stardust fg-stardust-1" />
            <span className="fg-stardust fg-stardust-2" />
            <span className="fg-stardust fg-stardust-3" />
            <span className="fg-stardust fg-stardust-4" />
            <span className="fg-stardust fg-stardust-5" />
            <span className="fg-stardust fg-stardust-6" />
          </>
        )}
        {palette === 'arina' && (
          <>
            <span className="fg-arina-beam fg-arina-beam-1" />
            <span className="fg-arina-beam fg-arina-beam-2" />
            <span className="fg-arina-spark fg-arina-spark-1" />
            <span className="fg-arina-spark fg-arina-spark-2" />
            <span className="fg-arina-spark fg-arina-spark-3" />
            <span className="fg-arina-spark fg-arina-spark-4" />
            <span className="fg-arina-spark fg-arina-spark-5" />
            <span className="fg-arina-spark fg-arina-spark-6" />
            <span className="fg-arina-spark fg-arina-spark-7" />
            <span className="fg-arina-spark fg-arina-spark-8" />
          </>
        )}
      </div>
    );
  }

  if (variant === 'ambient') {
    return (
      <div className={`theme-scene-ambient theme-scene-ambient-${palette}`} aria-hidden="true">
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
        {palette === 'snow' && (
          <>
            <span className="ambient-snow-glow" />
            <span className="ambient-snow-moon" />
            <svg className="ambient-snow-peaks" viewBox="0 0 1200 160" preserveAspectRatio="none">
              <path d="M0 160 L0 116 L180 68 L360 114 L570 48 L790 108 L990 62 L1200 104 L1200 160 Z" fill="currentColor" opacity="0.22" />
              <path d="M0 160 L0 132 Q310 92 640 126 T1200 108 L1200 160 Z" fill="currentColor" opacity="0.16" />
            </svg>
          </>
        )}
        {palette === 'maple' && (
          <>
            <span className="ambient-maple-glow" />
            <span className="ambient-maple-sun" />
            <svg className="ambient-maple-hills" viewBox="0 0 1200 140" preserveAspectRatio="none">
              <path d="M0 140 L0 98 Q290 50 610 92 T1200 66 L1200 140 Z" fill="currentColor" opacity="0.22" />
            </svg>
          </>
        )}
        {palette === 'rain' && (
          <>
            <span className="ambient-rain-mist" />
            <span className="ambient-rain-haze" />
            <svg className="ambient-rain-roof" viewBox="0 0 1200 120" preserveAspectRatio="none">
              <path d="M0 120 L0 88 Q360 58 720 84 T1200 70 L1200 120 Z" fill="currentColor" opacity="0.18" />
            </svg>
          </>
        )}
        {palette === 'firefly' && (
          <>
            <span className="ambient-firefly-glow" />
            <span className="ambient-firefly-moon" />
            <span className="ambient-firefly-orb ambient-firefly-orb-1" />
            <span className="ambient-firefly-orb ambient-firefly-orb-2" />
          </>
        )}
        {palette === 'aurora' && (
          <>
            <span className="ambient-aurora-veil ambient-aurora-veil-1" />
            <span className="ambient-aurora-veil ambient-aurora-veil-2" />
            <span className="ambient-aurora-star ambient-aurora-star-1" />
            <span className="ambient-aurora-star ambient-aurora-star-2" />
            <span className="ambient-aurora-star ambient-aurora-star-3" />
            <span className="ambient-aurora-star ambient-aurora-star-4" />
            <span className="ambient-aurora-star ambient-aurora-star-5" />
          </>
        )}
        {palette === 'arina' && (
          <>
            <span className="ambient-arina-spotlight" />
            <span className="ambient-arina-bokeh ambient-arina-bokeh-1" />
            <span className="ambient-arina-bokeh ambient-arina-bokeh-2" />
            <span className="ambient-arina-bokeh ambient-arina-bokeh-3" />
          </>
        )}
      </div>
    );
  }

  return (
    <div className={`theme-scene theme-scene-${palette}`} aria-hidden="true">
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
      {palette === 'snow' && (
        <>
          <span className="scene-snow-halo" />
          <span className="scene-poem-seal scene-snow-seal">雪</span>
          <span className="scene-snow-flake scene-snow-flake-1" />
          <span className="scene-snow-flake scene-snow-flake-2" />
          <span className="scene-snow-flake scene-snow-flake-3" />
          <span className="scene-snow-flake scene-snow-flake-4" />
        </>
      )}
      {palette === 'maple' && (
        <>
          <span className="scene-maple-sun" />
          <span className="scene-poem-seal scene-maple-seal">楓</span>
          <span className="scene-maple-leaf scene-maple-leaf-1" />
          <span className="scene-maple-leaf scene-maple-leaf-2" />
          <span className="scene-maple-leaf scene-maple-leaf-3" />
          <span className="scene-maple-leaf scene-maple-leaf-4" />
        </>
      )}
      {palette === 'rain' && (
        <>
          <span className="scene-rain-glow" />
          <span className="scene-poem-seal scene-rain-seal">雨</span>
          <span className="scene-rain-streak scene-rain-streak-1" />
          <span className="scene-rain-streak scene-rain-streak-2" />
          <span className="scene-rain-streak scene-rain-streak-3" />
          <span className="scene-rain-streak scene-rain-streak-4" />
          <span className="scene-rain-ripple" />
        </>
      )}
      {palette === 'firefly' && (
        <>
          <span className="scene-firefly-moon" />
          <span className="scene-poem-seal scene-firefly-seal">螢</span>
          <span className="scene-hero-firefly scene-hero-firefly-1" />
          <span className="scene-hero-firefly scene-hero-firefly-2" />
          <span className="scene-hero-firefly scene-hero-firefly-3" />
          <span className="scene-hero-firefly scene-hero-firefly-4" />
        </>
      )}
      {palette === 'aurora' && (
        <>
          <span className="scene-aurora-wave scene-aurora-wave-1" />
          <span className="scene-aurora-wave scene-aurora-wave-2" />
          <span className="scene-poem-seal scene-aurora-seal">極</span>
          <span className="scene-aurora-dust scene-aurora-dust-1" />
          <span className="scene-aurora-dust scene-aurora-dust-2" />
          <span className="scene-aurora-dust scene-aurora-dust-3" />
        </>
      )}
      {palette === 'arina' && (
        <>
          <span className="scene-arina-halo" />
          <span className="scene-arina-signature" />
          <span className="scene-arina-star scene-arina-star-1" />
          <span className="scene-arina-star scene-arina-star-2" />
          <span className="scene-arina-star scene-arina-star-3" />
          <span className="scene-arina-star scene-arina-star-4" />
        </>
      )}
    </div>
  );
}
