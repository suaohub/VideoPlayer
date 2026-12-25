import { app } from 'electron';
import { resolve, sep } from 'node:path';
import { getDb } from './db';

const normalizeKey = (targetPath: string): string => {
  const resolved = resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

let cachedRoots: string[] | null = null;
let cachedStandaloneFiles: Set<string> | null = null;

export function invalidateLibraryPathCache(): void {
  cachedRoots = null;
  cachedStandaloneFiles = null;
}

function loadLibraryScope(): { roots: string[]; standaloneFiles: Set<string> } {
  const db = getDb();
  const folderRows = db.prepare(`
    SELECT path
    FROM folders
    WHERE id = import_root_id OR (import_root_id IS NULL AND parent_id IS NULL)
  `).all() as Array<{ path: string }>;

  const roots = Array.from(new Set(folderRows.map((row) => normalizeKey(row.path))));
  const standaloneRows = db.prepare(`
    SELECT path
    FROM videos
    WHERE folder_id IS NULL
  `).all() as Array<{ path: string }>;
  const standaloneFiles = new Set(standaloneRows.map((row) => normalizeKey(row.path)));

  cachedRoots = roots;
  cachedStandaloneFiles = standaloneFiles;
  return { roots, standaloneFiles };
}

function isInsideRoot(targetKey: string, rootKey: string): boolean {
  if (targetKey === rootKey) return true;
  const prefix = rootKey.endsWith(sep) ? rootKey : rootKey + sep;
  return targetKey.startsWith(prefix);
}

function checkAgainstLoadedScope(targetKey: string, scope: { roots: string[]; standaloneFiles: Set<string> }): boolean {
  if (scope.standaloneFiles.has(targetKey)) return true;
  if (scope.roots.some((rootKey) => isInsideRoot(targetKey, rootKey))) return true;
  const userDataKey = normalizeKey(app.getPath('userData'));
  return isInsideRoot(targetKey, userDataKey);
}

/**
 * 校验本地文件路径是否属于已导入的媒体库根目录、单文件记录或应用缓存目录，
 * 防止渲染进程侧通过自定义协议或 IPC 越权读取库外任意本地文件。
 */
export function isPathInImportedLibrary(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  let targetKey: string;
  try {
    targetKey = normalizeKey(filePath);
  } catch {
    return false;
  }

  try {
    if (cachedRoots && cachedStandaloneFiles) {
      if (checkAgainstLoadedScope(targetKey, { roots: cachedRoots, standaloneFiles: cachedStandaloneFiles })) {
        return true;
      }
      // 缓存未命中时刷新一次，避免刚导入的新目录/文件因缓存延迟被误拒。
      if (checkAgainstLoadedScope(targetKey, loadLibraryScope())) {
        return true;
      }
    } else if (checkAgainstLoadedScope(targetKey, loadLibraryScope())) {
      return true;
    }
    // 兜底：若该路径已直接登记在 videos 表（如特殊移动或单文件记录），直接放行。
    const directRow = getDb()
      .prepare('SELECT 1 FROM videos WHERE path = ? COLLATE NOCASE LIMIT 1')
      .get(resolve(filePath));
    return Boolean(directRow);
  } catch {
    return false;
  }
}
