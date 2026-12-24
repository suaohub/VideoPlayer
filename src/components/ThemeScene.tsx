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
        {palette === 'christmas' && (
          <>
            <svg className="fg-xmas-garland" viewBox="0 0 1200 54" preserveAspectRatio="none">
              <path
                d="M0 4 Q150 32 300 10 Q450 36 600 12 Q750 36 900 10 Q1050 32 1200 4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
                opacity="0.34"
              />
              <circle className="fg-xmas-bulb fg-xmas-bulb-gold fg-xmas-bulb-1" cx="110" cy="18" r="4.2" />
              <circle className="fg-xmas-bulb fg-xmas-bulb-red fg-xmas-bulb-2" cx="230" cy="20" r="4.0" />
              <circle className="fg-xmas-bulb fg-xmas-bulb-pine fg-xmas-bulb-3" cx="380" cy="24" r="4.2" />
              <circle className="fg-xmas-bulb fg-xmas-bulb-gold fg-xmas-bulb-4" cx="515" cy="22" r="4.4" />
              <circle className="fg-xmas-bulb fg-xmas-bulb-red fg-xmas-bulb-5" cx="685" cy="22" r="4.2" />
              <circle className="fg-xmas-bulb fg-xmas-bulb-gold fg-xmas-bulb-6" cx="820" cy="24" r="4.0" />
              <circle className="fg-xmas-bulb fg-xmas-bulb-pine fg-xmas-bulb-7" cx="970" cy="20" r="4.2" />
              <circle className="fg-xmas-bulb fg-xmas-bulb-red fg-xmas-bulb-8" cx="1095" cy="17" r="4.0" />
            </svg>
            <span className="fg-xmas-snow fg-xmas-snow-1" />
            <span className="fg-xmas-snow fg-xmas-snow-2" />
            <span className="fg-xmas-snow fg-xmas-snow-3" />
            <span className="fg-xmas-snow fg-xmas-snow-4" />
            <span className="fg-xmas-snow fg-xmas-snow-5" />
            <span className="fg-xmas-snow fg-xmas-snow-6" />
            <span className="fg-xmas-snow fg-xmas-snow-7" />
            <span className="fg-xmas-snow fg-xmas-snow-8" />
            <span className="fg-xmas-spark fg-xmas-spark-1" />
            <span className="fg-xmas-spark fg-xmas-spark-2" />
            <span className="fg-xmas-spark fg-xmas-spark-3" />
            <span className="fg-xmas-spark fg-xmas-spark-4" />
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
        {palette === 'christmas' && (
          <>
            <span className="ambient-xmas-glow" />
            <span className="ambient-xmas-moon" />
            <svg className="ambient-xmas-forest" viewBox="0 0 1200 190" preserveAspectRatio="none">
              <path
                d="M0 190 L0 132 Q240 82 500 122 T1020 96 L1200 118 L1200 190 Z"
                fill="currentColor"
                opacity="0.14"
              />
              <path
                d="M0 190 L0 154 L46 154 L66 116 L86 154 L112 154 L138 96 L164 154 L204 154 L224 124 L244 154 L310 154 L334 108 L358 154 L790 154 L818 112 L846 154 L890 154 L924 82 L958 154 L982 154 L1008 104 L1034 154 L1070 154 L1106 72 L1142 154 L1162 154 L1182 118 L1200 154 L1200 190 Z"
                fill="currentColor"
                opacity="0.22"
              />
              <circle className="ambient-xmas-tree-star" cx="924" cy="76" r="4.2" fill="currentColor" />
              <circle className="ambient-xmas-tree-star ambient-xmas-tree-star-2" cx="1106" cy="65" r="5" fill="currentColor" />
            </svg>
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
      {palette === 'christmas' && (
        <>
          <span className="scene-xmas-halo" />
          <svg className="scene-xmas-tree" viewBox="0 0 180 220" fill="none">
            <path
              className="scene-xmas-topstar"
              d="M90 10 L95 25 L111 25 L98 34 L103 49 L90 40 L77 49 L82 34 L69 25 L85 25 Z"
            />
            <path
              d="M90 44 L124 94 L106 94 L138 140 L116 140 L152 188 L28 188 L64 140 L42 140 L74 94 L56 94 Z"
              fill="currentColor"
              opacity="0.24"
            />
            <rect x="81" y="188" width="18" height="22" rx="3" fill="currentColor" opacity="0.28" />
            <path
              d="M66 88 Q90 102 114 86 M52 132 Q90 152 128 130 M40 174 Q90 194 140 172"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              opacity="0.48"
            />
            <circle className="scene-xmas-ornament is-red" cx="76" cy="96" r="4.5" />
            <circle className="scene-xmas-ornament is-gold" cx="104" cy="90" r="4" />
            <circle className="scene-xmas-ornament is-gold" cx="68" cy="138" r="4.8" />
            <circle className="scene-xmas-ornament is-red" cx="96" cy="144" r="5" />
            <circle className="scene-xmas-ornament is-red" cx="120" cy="134" r="4.2" />
            <circle className="scene-xmas-ornament is-gold" cx="58" cy="176" r="4.6" />
            <circle className="scene-xmas-ornament is-red" cx="92" cy="180" r="5" />
            <circle className="scene-xmas-ornament is-gold" cx="126" cy="174" r="4.6" />
          </svg>
          <span className="scene-poem-seal scene-xmas-seal">聖</span>
          <span className="scene-xmas-flake scene-xmas-flake-1" />
          <span className="scene-xmas-flake scene-xmas-flake-2" />
          <span className="scene-xmas-flake scene-xmas-flake-3" />
          <span className="scene-xmas-flake scene-xmas-flake-4" />
        </>
      )}
    </div>
  );
}
