import type { OrganizeCategory, Video } from './types';

export function normalizeFsPath(value: string): string {
  return String(value || '').replace(/\//g, '\\').replace(/[\\]+$/, '');
}

export function fsPathRoot(value: string): string {
  const normalized = String(value || '').replace(/\//g, '\\');
  const drive = normalized.match(/^([A-Za-z]:)(?:\\|$)/);
  if (drive) return `${drive[1]}\\`;
  return normalized.startsWith('\\') ? '\\' : '/';
}

export function fsPathJoin(parent: string, child: string): string {
  const separator = parent.includes('\\') ? '\\' : '/';
  return `${parent.replace(/[\\/]+$/, '')}${separator}${child}`;
}

export function organizeFolderName(outputPath: string | null): string {
  if (!outputPath) return 'MediaNest整理';
  const normalized = normalizeFsPath(outputPath);
  const segments = normalized.split('\\').filter(Boolean);
  const last = segments[segments.length - 1] ?? '';
  return /^[A-Za-z]:$/.test(last) ? 'MediaNest整理' : last || 'MediaNest整理';
}

export function sameFsPath(first: string, second: string): boolean {
  return normalizeFsPath(first).toLowerCase() === normalizeFsPath(second).toLowerCase();
}

export function expectedOrganizePath(
  video: Video,
  categories: OrganizeCategory[],
  outputPath: string | null,
): string | null {
  if (video.organize_category_id == null) return null;
  const category = categories.find((item) => item.id === video.organize_category_id);
  if (!category) return null;

  const sourcePath = normalizeFsPath(video.source_path || video.path);
  const sourceRoot = fsPathRoot(sourcePath);
  const fallbackFolderName = organizeFolderName(outputPath);
  const targetRoot = outputPath && fsPathRoot(outputPath).toLowerCase() === sourceRoot.toLowerCase()
    ? normalizeFsPath(outputPath)
    : sourceRoot === '/'
      ? '/MediaNest整理'
      : fsPathJoin(sourceRoot, fallbackFolderName);
  return fsPathJoin(fsPathJoin(targetRoot, category.name), video.name);
}

export function isOrganizedVideo(
  video: Video,
  categories: OrganizeCategory[],
  outputPath: string | null,
): boolean {
  const targetPath = expectedOrganizePath(video, categories, outputPath);
  // 整理移动会保留 source_path；只要当前路径已经不同于原始路径，
  // 就说明文件已经离开待整理状态。这个判断也覆盖跨盘回退等情况。
  if (video.source_path && !sameFsPath(video.path, video.source_path)) {
    return true;
  }
  if (targetPath && sameFsPath(video.path, targetPath)) {
    return true;
  }
  if (video.organize_category_id == null) return false;
  const category = categories.find((item) => item.id === video.organize_category_id);
  if (!category) return false;
  const sourcePath = normalizeFsPath(video.source_path || video.path);
  const sourceRoot = fsPathRoot(sourcePath);
  const fallbackFolderName = organizeFolderName(outputPath);
  const targetRoot = outputPath && fsPathRoot(outputPath).toLowerCase() === sourceRoot.toLowerCase()
    ? normalizeFsPath(outputPath)
    : sourceRoot === '/'
      ? '/MediaNest整理'
      : fsPathJoin(sourceRoot, fallbackFolderName);
  const categoryRoot = fsPathJoin(targetRoot, category.name).toLowerCase();
  const currentPath = normalizeFsPath(video.path).toLowerCase();
  return currentPath === categoryRoot || currentPath.startsWith(`${categoryRoot}\\`);
}

export function needsOrganizingVideo(
  video: Video,
  categories: OrganizeCategory[],
  outputPath: string | null,
): boolean {
  if (video.organize_category_id == null) return false;
  const targetPath = expectedOrganizePath(video, categories, outputPath);
  return targetPath != null && !sameFsPath(video.path, targetPath);
}
