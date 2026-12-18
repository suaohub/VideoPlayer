import type { ThemePalette } from '../themePalettes';

/** Decorative objects sit behind the real media poster and never intercept input. */
export function ThemeScene({ palette }: { palette: ThemePalette }) {
  if (palette === 'classic') return null;
  return (
    <div className={`theme-scene theme-scene-${palette}`} aria-hidden="true">
      {palette === 'sunset' && <>
        <span className="scene-projector-beam" />
        <span className="scene-reel"><i /><i /><i /><i /><b /></span>
        <span className="scene-film"><i /><i /><i /><i /><i /></span>
        <span className="scene-ticket"><i /><i /><i /></span>
      </>}
      {palette === 'forest' && <>
        <span className="scene-botanical scene-botanical-left"><i /><i /><i /><i /><i /><i /></span>
        <span className="scene-botanical scene-botanical-right"><i /><i /><i /><i /><i /><i /></span>
        <span className="scene-book scene-book-back" />
        <span className="scene-book scene-book-front" />
        <span className="scene-bookmark" />
      </>}
      {palette === 'lunar' && <>
        <span className="scene-orbit scene-orbit-outer" />
        <span className="scene-orbit scene-orbit-inner" />
        <span className="scene-moon" />
        <span className="scene-signal"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></span>
        <span className="scene-coordinate scene-coordinate-top" />
        <span className="scene-coordinate scene-coordinate-bottom" />
      </>}
    </div>
  );
}
