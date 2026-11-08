export function defaultMergeName(sourceName: string): string {
  const stem = sourceName.replace(/\.[^.]+$/, '') || '视频';
  return `${stem.slice(0, 160)}_合并.mp4`;
}

export function normalizeMergeName(value: string): string {
  const name = value.trim();
  if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name)) throw new Error('文件名不能为空，且不能包含路径或特殊字符');
  const result = /\.mp4$/i.test(name) ? name : `${name}.mp4`;
  if (result.length > 200 || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(result)) throw new Error('文件名过长或为系统保留名称');
  return result;
}

export function sourceDirectory(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}
