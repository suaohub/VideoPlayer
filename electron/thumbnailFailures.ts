import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

export interface ThumbnailFailure {
  time: number;
  path: string;
  reason: string;
  detail: string;
}

export function explainThumbnailFailure(detail: string): string {
  if (/prim:reserved|trc:reserved|csp:reserved/i.test(detail)) return '视频色彩参数含保留值，FFmpeg 截图转换失败。';
  if (/单个视频处理超过 30 秒/.test(detail)) return '单个视频生成缩略图超过 30 秒，已终止并移出本轮队列，可稍后手动重试。';
  if (/ENOENT|No such file|不存在|无法访问/i.test(detail)) return '源文件或 FFmpeg 不存在，或者磁盘未连接，请检查下方路径。';
  if (/EACCES|EPERM|Permission denied|Access is denied/i.test(detail)) return '文件或缩略图目录没有访问权限，或正被其他程序占用。';
  if (/timeout|超时/i.test(detail)) return '读取或解码超时，可能是磁盘响应慢、网络盘离线或视频损坏。';
  if (/ENOSPC|No space left/i.test(detail)) return '缩略图所在磁盘空间不足。';
  if (/Invalid data|moov atom|corrupt|Invalid NAL/i.test(detail)) return '视频可能损坏或未下载完整，请尝试播放原文件。';
  if (/matches no streams|does not contain any stream|Stream map/i.test(detail)) return '文件中没有可读取的视频流。';
  if (/decoder|codec|unsupported/i.test(detail)) return '视频编码可能不受当前 FFmpeg 支持，请查看原始错误。';
  return '未能生成有效图片，可能是视频解码、截帧位置或输出目录问题，请查看原始错误。';
}

const logPath = () => path.join(app.getPath('userData'), 'logs', 'thumbnail-failures.jsonl');
const normalizeKey = (filePath: string) => filePath.replace(/\//g, '\\').toLowerCase();

function readAllFailures(): ThumbnailFailure[] {
  try {
    return fs.readFileSync(logPath(), 'utf8').split('\n').filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line) as ThumbnailFailure]; } catch { return []; }
    });
  } catch {
    return [];
  }
}

function writeAllFailures(entries: ThumbnailFailure[]) {
  const target = logPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const trimmed = entries.slice(-200);
  fs.writeFileSync(target, trimmed.length ? trimmed.map((item) => JSON.stringify(item)).join('\n') + '\n' : '');
}

export function recordThumbnailFailure(filePath: string, detail: string) {
  if (path.basename(filePath).startsWith('.medianest-merge-')) return;
  try {
    const key = normalizeKey(filePath);
    const existing = readAllFailures().filter((item) => normalizeKey(item.path) !== key);
    const entry: ThumbnailFailure = {
      time: Date.now(),
      path: filePath,
      reason: explainThumbnailFailure(detail),
      detail: detail.slice(-12000),
    };
    existing.push(entry);
    writeAllFailures(existing);
  } catch (error) {
    console.warn('[thumbnail] could not write failure log:', error);
  }
}

export function clearThumbnailFailure(filePath: string) {
  clearThumbnailFailures([filePath]);
}

export function clearThumbnailFailures(filePaths: string[]) {
  try {
    const target = logPath();
    if (!fs.existsSync(target)) return;
    const keys = new Set(filePaths.map(normalizeKey));
    const existing = readAllFailures();
    const next = existing.filter((item) => !keys.has(normalizeKey(item.path)));
    if (next.length !== existing.length) writeAllFailures(next);
  } catch (error) {
    console.warn('[thumbnail] could not clear failure log entry:', error);
  }
}

export function clearAllThumbnailFailures() {
  try {
    const target = logPath();
    if (fs.existsSync(target)) fs.writeFileSync(target, '');
  } catch (error) {
    console.warn('[thumbnail] could not clear failure log:', error);
  }
}

export function getThumbnailFailures(isRegistered?: (filePath: string) => boolean): ThumbnailFailure[] {
  const existing = readAllFailures();
  const retained = existing.filter((item) => {
    if (path.basename(item.path).startsWith('.medianest-merge-')) return false;
    if (isRegistered && !isRegistered(item.path)) return false;
    try {
      return fs.statSync(item.path).isFile();
    } catch (error) {
      // Preserve diagnostics for disconnected drives and permission errors.
      const code = (error as NodeJS.ErrnoException).code;
      return !(['ENOENT', 'ENOTDIR'].includes(code ?? '') && fs.existsSync(path.parse(item.path).root));
    }
  });
  if (retained.length !== existing.length) writeAllFailures(retained);
  return retained.slice(-200).reverse().map(item => ({ ...item, reason: explainThumbnailFailure(item.detail) }));
}
