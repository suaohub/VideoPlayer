import type { ThemePalette } from '../themePalettes';

interface ThemeSceneProps {
  palette: ThemePalette;
  variant?: 'hero' | 'ambient';
}

/**
 * Living animated theme illustrations.
 * - `hero`: sits behind the Overview hero poster card with theme-specific animated objects.
 * - `ambient`: sits behind the whole app shell (.app-content) with subtle motion & SVG illustrations.
 * Never intercepts pointer input.
 */
export function ThemeScene({ palette, variant = 'hero' }: ThemeSceneProps) {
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
              <path d="M0 140 L0 95 Q240 42 520 86 T1200 62 L1200 140 Z" fill="currentColor" opacity="0.24" />
              <path d="M0 140 L0 112 Q360 76 740 108 T1200 94 L1200 140 Z" fill="currentColor" opacity="0.14" />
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
              <path d="M250 18 C190 48, 130 88, 62 152" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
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
              <circle cx="72" cy="68" r="46" fill="currentColor" opacity="0.22" />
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
    </div>
  );
}
