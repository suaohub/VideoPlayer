import { lstat, rm } from 'node:fs/promises';
import { isAbsolute, parse, resolve } from 'node:path';

export async function deleteDirectoryVerified(directory: string, operations = { lstat, rm }): Promise<void> {
  if (!isAbsolute(directory)) throw new Error('拒绝删除非绝对路径');
  const target = resolve(directory);
  if (target === parse(target).root) throw new Error('不允许删除磁盘或共享根目录');
  await operations.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  try { await operations.lstat(target); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  throw new Error('删除后目录仍存在，可能被程序占用或重新创建；已保留媒体库记录，请检查磁盘目录');
}
