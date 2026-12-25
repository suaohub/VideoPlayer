import type { BrowserWindow, WebContents } from 'electron';
import { resolve } from 'path';

// 图片扩展名 → MIME，用于 comic:// 和 media://wallpaper 协议响应头
export const IMAGE_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

export function normalizeComparePathKey(filePath: string): string {
  return process.platform === 'win32' ? resolve(filePath).toLowerCase() : resolve(filePath);
}

export interface ActiveTaskRefs {
  merge: { sender: WebContents; controller: AbortController } | null;
  compress: AbortController | null;
  trimScan: AbortController | null;
  trimBatch: AbortController | null;
  duplicateScan: AbortController | null;
}

export interface IpcContext {
  defaultUserData: string;
  getMainWindow: () => BrowserWindow | null;
  allowedWallpaperPaths: Set<string>;
  allowedComparePaths: Set<string>;
  activeTasks: ActiveTaskRefs;
  notifyLibraryAutoSynced: () => void;
  sendOperationProgress: (kind: 'delete' | 'organize', current: number, total: number, detail?: string) => void;
  getActiveBackgroundTaskNames: () => string[];
  setAllowCloseWithActiveTasks: (allow: boolean) => void;
  setQuittingAfterMpvStop: (quitting: boolean) => void;
}
