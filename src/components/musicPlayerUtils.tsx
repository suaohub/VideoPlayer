export type RepeatMode = 'off' | 'all' | 'one';

export const SLEEP_OPTIONS = [0, 15, 30, 60];
export const WHEEL_MIN_HINT_KEY = 'medianest:hint:music-wheel-min';
export const WHEEL_MAX_HINT_KEY = 'medianest:hint:music-wheel-max';

export function readHintSeen(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return true;
  }
}

export function writeHintSeen(key: string) {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // ignore storage errors
  }
}

export function WheelMouseIcon({ direction }: { direction: 'down' | 'up' }) {
  return (
    <span className={`music-wheel-mouse is-${direction}`} aria-hidden="true">
      <svg width="16" height="22" viewBox="0 0 16 22" fill="none">
        <rect x="1.25" y="1.25" width="13.5" height="19.5" rx="6.75" stroke="currentColor" strokeWidth="1.5" />
        <rect className="music-wheel-dot" x="6.75" y="5.5" width="2.5" height="5" rx="1.25" fill="currentColor" />
      </svg>
      <span className="music-wheel-arrows">
        <i />
        <i />
      </span>
    </span>
  );
}

export function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remaining = safe % 60;
  return hours
    ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remaining).padStart(2, '0')
    : String(minutes).padStart(2, '0') + ':' + String(remaining).padStart(2, '0');
}

export function parseTitle(name: string) {
  const parts = name.replace(/\.[^.]+$/, '').split(/\s+-\s+/);
  return parts.length > 1
    ? { title: parts.slice(1).join(' - '), artist: parts[0] }
    : { title: parts[0], artist: '本地音乐' };
}
