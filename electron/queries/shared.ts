import { extsForType, type MediaType } from '../media';

export function escapeSqlLike(value: string): string {
  return value.replace(/[!%_]/g, (ch) => `!${ch}`);
}

// 所有被标记隐藏的目录，以及它们的后代目录。
export const HIDDEN_FOLDERS_CTE = `
  WITH RECURSIVE hidden_folders(id) AS (
    SELECT f.id
    FROM folders f
    LEFT JOIN hidden_folder_paths h ON h.path = f.path
    WHERE f.hidden = 1 OR h.path IS NOT NULL
    UNION ALL
    SELECT child.id
    FROM folders child
    JOIN hidden_folders parent ON child.parent_id = parent.id
  )
`;

// 直接导入的文件 folder_id 为空，也应继续显示。
export const VISIBLE_VIDEO_CONDITION = `(v.folder_id IS NULL OR v.folder_id NOT IN (SELECT id FROM hidden_folders))`;

// 构造 ext 过滤子句（返回 { clause, params }，'all' 时 clause 为空串）
export function extClause(type: MediaType | undefined, col = 'v.ext'): { clause: string; params: string[] } {
  const exts = extsForType(type ?? 'all');
  if (exts.length === 0) return { clause: '', params: [] };
  return {
    clause: `${col} IN (${exts.map(() => '?').join(',')})`,
    params: exts,
  };
}
