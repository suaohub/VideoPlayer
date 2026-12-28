import type { Folder } from './types';

/** Windows 盘符根目录（例如 E:\）的 basename 为空，用盘符补一个可读名称。 */
export function formatAppFolderLabel(folder: Pick<Folder, 'name' | 'path'>): string {
  const trimmed = folder.name.trim();
  if (trimmed) return trimmed;
  const driveRoot = folder.path.match(/^([a-z]):[\\/]*$/i);
  if (driveRoot) return `${driveRoot[1].toUpperCase()}盘`;
  return folder.name;
}

/** 将扁平目录列表构建为「目录 id -> 完整层级路径（A / B / C）」映射。 */
export function buildAppFolderPaths(folders: Folder[]): Map<number, string> {
  const byId = new Map<number, Folder>();
  for (const folder of folders) byId.set(folder.id, folder);
  const resolved = new Map<number, string>();
  for (const folder of folders) {
    const segments: string[] = [];
    const visited = new Set<number>();
    let cursor: Folder | undefined = folder;
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      const label = formatAppFolderLabel(cursor);
      if (label) segments.push(label);
      cursor = cursor.parent_id != null ? byId.get(cursor.parent_id) : undefined;
    }
    segments.reverse();
    if (segments.length > 0) resolved.set(folder.id, segments.join(' / '));
  }
  return resolved;
}
