import { readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { FileAnalysisData, FolderStorageRow } from '../src/fileAnalysis';
import { IMAGE_EXTS } from './media';

/** Read actual logical file sizes; comic size in the library is a page count. */
export async function measureFileStorage(data: FileAnalysisData): Promise<FileAnalysisData> {
  const files = data.files ?? [];
  const measured = new Map<number, number>();
  let next = 0;
  let unavailableFiles = 0;
  await Promise.all(Array.from({ length: Math.min(12, files.length) }, async () => {
    while (next < files.length) {
      const file = files[next++];
      try {
        const info = await stat(file.path);
        let bytes = info.size;
        if (file.ext.toLowerCase() === '.comic') {
          if (!info.isDirectory()) throw new Error('Comic directory unavailable');
          bytes = 0;
          const pending = [file.path];
          while (pending.length) {
            const directory = pending.pop()!;
            for (const entry of await readdir(directory, { withFileTypes: true })) {
              const entryPath = join(directory, entry.name);
              if (entry.isDirectory() && !entry.name.startsWith('.')) pending.push(entryPath);
              else if (entry.isFile() && IMAGE_EXTS.has(extname(entry.name).toLowerCase())) bytes += (await stat(entryPath)).size;
            }
          }
        } else if (!info.isFile()) throw new Error('Media file unavailable');
        measured.set(file.id, bytes);
      } catch { unavailableFiles++; }
    }
  }));
  const actualFiles = files.filter(file => measured.has(file.id)).map(file => ({ ...file, bytes: measured.get(file.id)! }));
  const groups = new Map<string, FolderStorageRow>();
  for (const file of actualFiles) {
    const key = String(file.folderId) + ':' + file.ext.toLowerCase();
    const row = groups.get(key) ?? { folderId: file.folderId, ext: file.ext.toLowerCase(), bytes: 0, count: 0, markedBytes: 0 };
    row.bytes += file.bytes; row.count++; row.markedBytes += file.marked ? file.bytes : 0;
    groups.set(key, row);
  }
  return { ...data, rows: [...groups.values()], files: actualFiles, checkedAt: Date.now(), unavailableFiles };
}
