// Logical pixels (DIP/CSS px). Responsive content still needs room for a usable list.
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 360;
export const CONTENT_MIN_WIDTH = 600;
export const WINDOW_MIN_WIDTH = SIDEBAR_MAX_WIDTH + CONTENT_MIN_WIDTH;

export function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width));
}
