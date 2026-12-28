import type { ThemePalette } from '../themePalettes';

interface ThemeSceneProps {
  palette: ThemePalette;
  variant?: 'hero' | 'ambient' | 'foreground';
}

/**
 * Atmospheric animated theme scenes for Ink Wash and Christmas themes.
 * - `hero`: sits behind the Overview hero card with theme-specific subtle emblem & motion.
 * - `ambient`: sits behind the app shell (.app-content) with soft atmospheric glow & silhouettes.
 * - `foreground`: lightweight drifting particle layer above content (pointer-events: none)
 *   so active themes remain alive across video grids and custom wallpapers.
 */
export function ThemeScene({ palette, variant = 'hero' }: ThemeSceneProps) {
  if (palette === 'classic') {
    return null;
  }

  if (variant === 'foreground') {
    return (
      <div className={`theme-scene-foreground theme-scene-fg-${palette}`} aria-hidden="true">
        {palette === 'christmas' && (
          <>
            <span className="fg-xmas-crystal fg-xmas-crystal-1">❄</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-2">❅</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-3">❄</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-4">❆</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-5">❄</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-6">❅</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-7">❄</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-8">❆</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-9 is-blizzard-only">❄</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-10 is-blizzard-only">❅</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-11 is-blizzard-only">❄</span>
            <span className="fg-xmas-crystal fg-xmas-crystal-12 is-blizzard-only">❆</span>
            <span className="fg-xmas-spark fg-xmas-spark-1" />
            <span className="fg-xmas-spark fg-xmas-spark-2" />
            <span className="fg-xmas-spark fg-xmas-spark-3" />
            <span className="fg-xmas-spark fg-xmas-spark-4" />
          </>
        )}
        {palette === 'starlight' && (
          <>
            <span className="fg-starlight-glint fg-starlight-glint-1" />
            <span className="fg-starlight-glint fg-starlight-glint-2" />
            <span className="fg-starlight-glint fg-starlight-glint-3" />
            <span className="fg-starlight-glint fg-starlight-glint-4" />
            <span className="fg-starlight-glint fg-starlight-glint-5" />
            <span className="fg-starlight-glint fg-starlight-glint-6" />
          </>
        )}
        {palette === 'prayer' && (
          <>
            <span className="fg-prayer-mote fg-prayer-mote-1" />
            <span className="fg-prayer-mote fg-prayer-mote-2" />
            <span className="fg-prayer-mote fg-prayer-mote-3" />
            <span className="fg-prayer-mote fg-prayer-mote-4" />
            <span className="fg-prayer-mote is-spark fg-prayer-mote-5" />
            <span className="fg-prayer-mote is-spark fg-prayer-mote-6" />
          </>
        )}
        {palette === 'ink' && (
          <>
            <span className="fg-ink-leaf fg-ink-leaf-1" />
            <span className="fg-ink-leaf fg-ink-leaf-2" />
            <span className="fg-ink-leaf fg-ink-leaf-3" />
            <span className="fg-ink-leaf fg-ink-leaf-4" />
            <span className="fg-ink-leaf fg-ink-leaf-5" />
            <span className="fg-ink-leaf fg-ink-leaf-6" />
          </>
        )}
      </div>
    );
  }

  if (variant === 'ambient') {
    return (
      <div className={`theme-scene-ambient theme-scene-ambient-${palette}`} aria-hidden="true">
        {palette === 'swiss' && (
          <>
            <span className="ambient-swiss-grid" />
            <span className="ambient-swiss-ruler" />
          </>
        )}
        {palette === 'starlight' && (
          <span className="ambient-starlight-halo" />
        )}
        {palette === 'prayer' && (
          <span className="ambient-prayer-sunbeam" />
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
        {palette === 'ink' && (
          <>
            <span className="ambient-ink-sun" />
            <svg className="ambient-ink-bamboo" viewBox="0 0 260 280" fill="none">
              <path d="M236 -8 C222 44, 212 104, 206 184" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity="0.46" />
              <path d="M250 -4 C244 58, 240 124, 238 220" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" opacity="0.34" />
              <path d="M216 54 C194 64, 174 78, 152 96" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.42" />
              <path d="M210 112 C188 124, 168 142, 150 162" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" opacity="0.36" />
              {/* 疏竹墨叶 */}
              <path d="M180 76 C160 66, 138 66, 120 74 C140 76, 160 80, 180 76 Z" fill="currentColor" opacity="0.52" />
              <path d="M174 80 C156 84, 138 94, 124 108 C142 98, 158 90, 174 80 Z" fill="currentColor" opacity="0.46" />
              <path d="M196 64 C180 48, 162 40, 144 38 C162 48, 178 56, 196 64 Z" fill="currentColor" opacity="0.4" />
              <path d="M176 136 C154 128, 134 130, 114 138 C136 138, 156 142, 176 136 Z" fill="currentColor" opacity="0.44" />
              <path d="M170 142 C154 150, 140 164, 130 180 C144 166, 158 154, 170 142 Z" fill="currentColor" opacity="0.38" />
              <path d="M232 94 C216 84, 200 84, 186 90 C202 92, 216 96, 232 94 Z" fill="currentColor" opacity="0.34" />
            </svg>
            <svg className="ambient-ink-mountains" viewBox="0 0 1200 240" preserveAspectRatio="none">
              <defs>
                <linearGradient id="ink-mtn-far" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.13" />
                  <stop offset="68%" stopColor="currentColor" stopOpacity="0.04" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="ink-mtn-mid" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.21" />
                  <stop offset="72%" stopColor="currentColor" stopOpacity="0.06" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="ink-mtn-near" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.30" />
                  <stop offset="62%" stopColor="currentColor" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0.04" />
                </linearGradient>
              </defs>
              {/* 远山清墨（云岚留白） */}
              <path d="M0 240 L0 138 C110 88, 210 62, 330 108 C450 154, 540 54, 690 96 C830 134, 960 44, 1095 88 L1200 72 L1200 240 Z" fill="url(#ink-mtn-far)" />
              {/* 中景淡墨层峦 */}
              <path d="M0 240 L0 166 C140 120, 270 102, 410 144 C560 186, 680 98, 845 138 C980 172, 1090 104, 1200 132 L1200 240 Z" fill="url(#ink-mtn-mid)" />
              {/* 近岸浓墨缓坡 */}
              <path d="M0 240 L0 198 C210 170, 390 196, 620 184 C840 172, 1020 156, 1200 174 L1200 240 Z" fill="url(#ink-mtn-near)" />
              {/* 寒江扁舟独钓剪影 */}
              <g className="ambient-ink-boat" transform="translate(888, 196)" fill="currentColor">
                <path d="M0 8 Q20 15 44 8 Q36 12 22 12 Q8 12 0 8 Z" opacity="0.58" />
                <path d="M16 8 L19 2 L24 8 Z" opacity="0.52" />
                <path d="M17.5 1.5 Q20 -0.5 22.5 1.5 Z" opacity="0.58" />
                <path d="M24 5 L38 -2" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" opacity="0.44" />
                <path d="M-12 15 Q18 18 54 15" stroke="currentColor" strokeWidth="0.8" strokeLinecap="round" opacity="0.24" />
                <path d="M2 19 Q22 21 42 19" stroke="currentColor" strokeWidth="0.7" strokeLinecap="round" opacity="0.16" />
              </g>
            </svg>
          </>
        )}
      </div>
    );
  }

  return (
    <div className={`theme-scene theme-scene-${palette}`} aria-hidden="true">
      {palette === 'swiss' && (
        <>
          <svg className="scene-swiss-reticle" viewBox="0 0 180 180" fill="none">
            <circle cx="90" cy="90" r="78" stroke="currentColor" strokeWidth="1" strokeDasharray="2 6" />
            <circle cx="90" cy="90" r="52" stroke="currentColor" strokeWidth="0.9" opacity="0.7" />
            <path d="M90 6 V26 M90 154 V174 M6 90 H26 M154 90 H174" stroke="currentColor" strokeWidth="1.1" />
            <path d="M84 90 H96 M90 84 V96" stroke="currentColor" strokeWidth="1.1" />
          </svg>
          <span className="scene-swiss-dot" />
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
            <rect x="81" y="188" width="18" height="22" rx="3" fill="currentColor" opacity="0.34" />
            {/* 树下礼物盒 */}
            <g className="scene-xmas-gifts">
              <rect x="34" y="184" width="26" height="24" rx="3" fill="#d9424a" opacity="0.9" />
              <rect x="45" y="184" width="4" height="24" fill="#ffd97a" />
              <rect x="34" y="194" width="26" height="3.5" fill="#ffd97a" />
              <rect x="118" y="188" width="28" height="20" rx="3" fill="#e6b249" opacity="0.92" />
              <rect x="130" y="188" width="4" height="20" fill="#d9424a" />
              <rect x="118" y="196" width="28" height="3.5" fill="#d9424a" />
              <rect x="148" y="194" width="18" height="14" rx="2.5" fill="#2c8a62" opacity="0.92" />
              <rect x="155" y="194" width="3.5" height="14" fill="#ffd97a" />
            </g>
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
      {palette === 'starlight' && (
        <>
          <span className="scene-starlight-wash" />
          <span className="scene-poem-seal scene-starlight-seal">星</span>
          <span className="scene-starlight-spark scene-starlight-spark-1" />
          <span className="scene-starlight-spark scene-starlight-spark-2" />
          <span className="scene-starlight-spark scene-starlight-spark-3" />
        </>
      )}
      {palette === 'prayer' && (
        <>
          <span className="scene-prayer-halo" />
          <span className="scene-poem-seal scene-prayer-seal">祈</span>
        </>
      )}
      {palette === 'ink' && (
        <>
          <span className="scene-ink-wash" />
          <span className="scene-poem-seal scene-ink-seal">墨</span>
          <span className="scene-ink-stroke scene-ink-stroke-1" />
          <span className="scene-ink-stroke scene-ink-stroke-2" />
          <span className="scene-ink-stroke scene-ink-stroke-3" />
        </>
      )}
    </div>
  );
}
