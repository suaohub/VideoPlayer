import Database from 'better-sqlite3';
import { app } from 'electron';
import { mkdir, readdir, stat, unlink, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { closeDatabase, getDatabasePath, getDb, initDatabase } from './db';

const AUTO_BACKUP_PREFIX = 'medianest-auto-';
const MANUAL_BACKUP_PREFIX = 'medianest-manual-';
const PRE_RESTORE_PREFIX = 'medianest-prerestore-';
const MAX_AUTO_BACKUPS = 5;
const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface DbBackupItem {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: number;
  kind: 'auto' | 'manual' | 'prerestore';
}

export interface DbBackupSummary {
  backupDir: string;
  dbSizeBytes: number;
  backups: DbBackupItem[];
}

export function getDbBackupDir(): string {
  return join(app.getPath('userData'), 'backups');
}

function formatTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function classifyBackupKind(fileName: string): DbBackupItem['kind'] {
  if (fileName.startsWith(PRE_RESTORE_PREFIX)) return 'prerestore';
  if (fileName.startsWith(MANUAL_BACKUP_PREFIX)) return 'manual';
  return 'auto';
}

async function pruneOldAutoBackups(backupDir: string): Promise<void> {
  try {
    const entries = await readdir(backupDir);
    const autoFiles: Array<{ filePath: string; mtimeMs: number }> = [];
    for (const entry of entries) {
      if (!entry.startsWith(AUTO_BACKUP_PREFIX) || !entry.endsWith('.db')) continue;
      const fullPath = join(backupDir, entry);
      try {
        const info = await stat(fullPath);
        if (info.isFile()) autoFiles.push({ filePath: fullPath, mtimeMs: info.mtimeMs });
      } catch {
        // ignore vanished file
      }
    }
    autoFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const stale = autoFiles.slice(MAX_AUTO_BACKUPS);
    for (const item of stale) {
      await unlink(item.filePath).catch(() => {});
    }
  } catch {
    // ignore prune failures
  }
}

export async function listDbBackups(): Promise<DbBackupSummary> {
  const backupDir = getDbBackupDir();
  let dbSizeBytes = 0;
  try {
    const dbInfo = await stat(getDatabasePath());
    dbSizeBytes = dbInfo.size;
  } catch {
    dbSizeBytes = 0;
  }

  const backups: DbBackupItem[] = [];
  if (existsSync(backupDir)) {
    const entries = await readdir(backupDir);
    for (const entry of entries) {
      if (!entry.endsWith('.db')) continue;
      const fullPath = join(backupDir, entry);
      try {
        const info = await stat(fullPath);
        if (!info.isFile()) continue;
        backups.push({
          fileName: entry,
          filePath: fullPath,
          sizeBytes: info.size,
          createdAt: Math.round(info.mtimeMs),
          kind: classifyBackupKind(entry),
        });
      } catch {
        // ignore unreadable file
      }
    }
  }

  backups.sort((a, b) => b.createdAt - a.createdAt);
  return { backupDir, dbSizeBytes, backups };
}

export async function createDbBackup(kind: 'auto' | 'manual' | 'prerestore' = 'manual'): Promise<DbBackupItem> {
  const backupDir = getDbBackupDir();
  await mkdir(backupDir, { recursive: true });
  const prefix = kind === 'auto'
    ? AUTO_BACKUP_PREFIX
    : kind === 'prerestore'
      ? PRE_RESTORE_PREFIX
      : MANUAL_BACKUP_PREFIX;
  const fileName = `${prefix}${formatTimestamp(new Date())}.db`;
  const targetPath = join(backupDir, fileName);

  await getDb().backup(targetPath);
  const info = await stat(targetPath);

  if (kind === 'auto') {
    await pruneOldAutoBackups(backupDir);
  }

  return {
    fileName,
    filePath: targetPath,
    sizeBytes: info.size,
    createdAt: Math.round(info.mtimeMs),
    kind,
  };
}

export async function exportDbBackupToFile(destPath: string): Promise<{ filePath: string; sizeBytes: number }> {
  await getDb().backup(destPath);
  const info = await stat(destPath);
  return { filePath: destPath, sizeBytes: info.size };
}

export async function maybeRunScheduledDbBackup(): Promise<DbBackupItem | null> {
  try {
    const summary = await listDbBackups();
    const latestAuto = summary.backups.find((item) => item.kind === 'auto');
    if (latestAuto && Date.now() - latestAuto.createdAt < AUTO_BACKUP_INTERVAL_MS) {
      return null;
    }
    return await createDbBackup('auto');
  } catch (error) {
    console.warn('[db-backup] Scheduled auto backup failed:', error);
    return null;
  }
}

function verifyBackupSqliteFile(sourcePath: string): { ok: true } | { ok: false; error: string } {
  let probe: Database.Database | null = null;
  try {
    probe = new Database(sourcePath, { readonly: true, fileMustExist: true });
    const check = probe.pragma('quick_check', { simple: true });
    if (check !== 'ok') {
      return { ok: false, error: '备份文件完整性校验失败，文件可能已损坏' };
    }
    const tables = probe
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const tableSet = new Set(tables.map((row) => row.name));
    const required = ['videos', 'folders', 'settings'];
    const missing = required.filter((name) => !tableSet.has(name));
    if (missing.length > 0) {
      return { ok: false, error: `不是有效的 MediaNest 数据库文件（缺少 ${missing.join(', ')} 表）` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `无法读取备份文件：${error instanceof Error ? error.message : String(error)}` };
  } finally {
    try {
      probe?.close();
    } catch {
      // ignore close error
    }
  }
}

export async function restoreDbBackupFromFile(
  sourcePath: string,
): Promise<{ success: true; restoredFrom: string } | { success: false; error: string }> {
  if (!sourcePath || !existsSync(sourcePath)) {
    return { success: false, error: '所选备份文件不存在' };
  }
  const dbPath = getDatabasePath();
  const samePath = process.platform === 'win32'
    ? resolve(sourcePath).toLowerCase() === resolve(dbPath).toLowerCase()
    : resolve(sourcePath) === resolve(dbPath);
  if (samePath) {
    return { success: false, error: '不能将当前正在使用的主数据库文件直接作为备份源恢复' };
  }
  const verified = verifyBackupSqliteFile(sourcePath);
  if (!verified.ok) {
    return { success: false, error: verified.error };
  }

  // 恢复前先自动保留一份当前库的保护快照，防止误恢复。
  try {
    await createDbBackup('prerestore');
  } catch (error) {
    console.warn('[db-backup] Pre-restore safety snapshot failed:', error);
  }

  closeDatabase();
  try {
    // 清理旧的 WAL/SHM 伴生文件，避免重启后与替换后的主库不匹配。
    await unlink(`${dbPath}-wal`).catch(() => {});
    await unlink(`${dbPath}-shm`).catch(() => {});
    await copyFile(sourcePath, dbPath);
    return { success: true, restoredFrom: basename(sourcePath) };
  } catch (error) {
    // 覆盖失败时立即重连当前数据库，避免运行中的应用持有已关闭的 DB 句柄。
    try {
      initDatabase();
    } catch (reopenError) {
      console.error('[db-backup] Failed to reopen database after restore error:', reopenError);
    }
    return {
      success: false,
      error: `写入主数据库失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
