import { existsSync, watch, type FSWatcher } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { getDb } from './db';
import { refreshImportedFolders, refreshImportedSubfolders } from './scanner';
import { hasActiveHeavyBackgroundTask } from './taskManager';
import { logInfo, logWarn } from './logger';

type LibraryChangedCallback = () => void;

const DEBOUNCE_MS = 1600;
const watchers = new Map<string, FSWatcher>();
const pendingDirs = new Map<string, string>(); // key -> dirPath (with root fallback)
let pendingRemoval = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let watchEnabled = false;
let libraryChangedCallback: LibraryChangedCallback | null = null;

function isNoiseFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith('.tmp')
    || lower.endsWith('.part')
    || lower.endsWith('.crdownload')
    || lower.endsWith('.download')
    || lower === 'thumbs.db'
    || lower === '.ds_store'
  );
}

function findTrackedDirectory(startDir: string, rootPath: string): string {
  const db = getDb();
  const stmt = db.prepare('SELECT path FROM folders WHERE path = ? COLLATE NOCASE LIMIT 1');
  const rootResolved = resolve(rootPath);
  const rootKey = process.platform === 'win32' ? rootResolved.toLowerCase() : rootResolved;
  let current = resolve(startDir);
  for (let depth = 0; depth < 24; depth++) {
    if (existsSync(current)) {
      const row = stmt.get(current) as { path: string } | undefined;
      if (row?.path) return row.path;
    }
    const curKey = process.platform === 'win32' ? current.toLowerCase() : current;
    if (curKey === rootKey) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return rootResolved;
}

function scheduleFlush(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flushPendingDirs();
  }, DEBOUNCE_MS);
}

async function flushPendingDirs(): Promise<void> {
  if (!watchEnabled || flushing || (pendingDirs.size === 0 && !pendingRemoval)) return;
  if (hasActiveHeavyBackgroundTask()) {
    scheduleFlush();
    return;
  }
  flushing = true;
  const shouldFullRefresh = pendingRemoval;
  const batch = Array.from(pendingDirs.values());
  pendingDirs.clear();
  pendingRemoval = false;
  try {
    if (shouldFullRefresh) {
      const result = await refreshImportedFolders();
      if (result.newFiles > 0 || result.deletedFiles > 0) {
        logInfo('watcher', `Auto-synced library (+${result.newFiles} -${result.deletedFiles})`);
        libraryChangedCallback?.();
      }
    } else if (batch.length > 0) {
      const result = refreshImportedSubfolders(batch);
      if (result.newFiles > 0) {
        logInfo('watcher', `Auto-synced subfolders (+${result.newFiles})`);
        libraryChangedCallback?.();
      }
    }
  } catch (error) {
    logWarn('watcher', 'Auto-refresh failed for changed directories', error);
  } finally {
    flushing = false;
    if ((pendingDirs.size > 0 || pendingRemoval) && watchEnabled) {
      scheduleFlush();
    }
  }
}

export function stopFolderWatchers(): void {
  watchEnabled = false;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  pendingDirs.clear();
  pendingRemoval = false;
  for (const watcher of watchers.values()) {
    try {
      watcher.close();
    } catch {
      // ignore close errors
    }
  }
  watchers.clear();
}

export function syncFolderWatchers(enabled: boolean, onLibraryChanged?: LibraryChangedCallback): void {
  if (onLibraryChanged) {
    libraryChangedCallback = onLibraryChanged;
  }
  if (!enabled) {
    stopFolderWatchers();
    return;
  }
  watchEnabled = true;

  let roots: Array<{ path: string }> = [];
  try {
    roots = getDb().prepare(`
      SELECT path
      FROM folders
      WHERE id = import_root_id OR (import_root_id IS NULL AND parent_id IS NULL)
    `).all() as Array<{ path: string }>;
  } catch {
    return;
  }

  const desiredKeys = new Map<string, string>();
  for (const row of roots) {
    const resolved = resolve(row.path);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!desiredKeys.has(key) && existsSync(resolved)) {
      desiredKeys.set(key, resolved);
    }
  }

  for (const [key, watcher] of watchers.entries()) {
    if (!desiredKeys.has(key)) {
      try {
        watcher.close();
      } catch {
        // ignore close errors
      }
      watchers.delete(key);
    }
  }

  for (const [key, rootPath] of desiredKeys.entries()) {
    if (watchers.has(key)) continue;
    try {
      const watcher = watch(rootPath, { recursive: true }, (eventType, fileName) => {
        if (!watchEnabled) return;
        if (typeof fileName === 'string' && fileName) {
          if (isNoiseFileName(fileName)) return;
          const changedPath = join(rootPath, fileName);
          if (eventType === 'rename' && !existsSync(changedPath)) {
            pendingRemoval = true;
          } else {
            const targetDir = findTrackedDirectory(dirname(changedPath), rootPath);
            const dirKey = process.platform === 'win32' ? targetDir.toLowerCase() : targetDir;
            pendingDirs.set(dirKey, targetDir);
          }
        } else {
          const rootKey = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath;
          pendingDirs.set(rootKey, rootPath);
        }
        scheduleFlush();
      });
      watcher.on('error', (error) => {
        logWarn('watcher', `Watcher error on ${rootPath}`, error);
        try {
          watcher.close();
        } catch {
          // ignore
        }
        watchers.delete(key);
      });
      watchers.set(key, watcher);
    } catch (error) {
      logWarn('watcher', `Unable to watch folder ${rootPath}`, error);
    }
  }
}
