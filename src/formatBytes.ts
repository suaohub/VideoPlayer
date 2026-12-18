/** Windows Explorer uses powers of 1024 while labeling the units KB/MB/GB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const unit = Math.max(0, Math.min(5, Math.floor(Math.log(bytes) / Math.log(1024))));
  return (bytes / 1024 ** unit).toLocaleString('zh-CN', { maximumFractionDigits: unit ? 2 : 0 }) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB', 'PB'][unit];
}
export function exactBytes(bytes: number): string {
  return Math.max(0, Math.trunc(Number.isFinite(bytes) ? bytes : 0)).toLocaleString('zh-CN') + ' 字节';
}
