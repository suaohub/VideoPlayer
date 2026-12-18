export const mergeCompressionCrf = { quality: 20, balanced: 22, smaller: 24 } as const;
export type MergeCompression = 'off' | keyof typeof mergeCompressionCrf;

export interface MergeOutputSettings {
  mode: 'auto' | 'follow' | 'custom';
  referencePath?: string;
  width?: number;
  height?: number;
  fps?: number;
  fit: 'contain' | 'cover';
  toneMapHdr: boolean;
  compression?: MergeCompression;
  compressionEncoder?: 'auto' | 'cpu';
}

export interface MergeSourceInfo {
  path: string; duration: number; width: number; height: number; fps: number; rate: string;
  codec: string; audioCodec: string | null; audioChannels: number; hdr: boolean;
  copyKey: string | null;
}

export interface MergeInspection {
  sources: MergeSourceInfo[];
  failures: { path: string; error: string }[];
}

export const defaultMergeOutput = (): MergeOutputSettings => ({ mode: 'auto', fit: 'contain', toneMapHdr: false, compression: 'off' });
export const mergePathKey = (path: string) => path.replace(/\\/g, '/').toLowerCase();

export function validateMergeOutput(value: unknown): MergeOutputSettings {
  if (value == null) return defaultMergeOutput();
  const settings = value as MergeOutputSettings;
  if (!['auto', 'follow', 'custom'].includes(settings.mode) || !['contain', 'cover'].includes(settings.fit)
    || typeof settings.toneMapHdr !== 'boolean') throw new Error('输出规格设置无效');
  const compression = settings.compression === undefined ? 'off' : settings.compression;
  if (compression !== 'off' && (typeof compression !== 'string' || !Object.prototype.hasOwnProperty.call(mergeCompressionCrf, compression)))
    throw new Error('压缩质量设置无效');
  const compressionEncoder = settings.compressionEncoder === undefined ? 'auto' : settings.compressionEncoder;
  if (compressionEncoder !== 'auto' && compressionEncoder !== 'cpu') throw new Error('压缩编码器设置无效');
  if (settings.mode === 'follow' && (typeof settings.referencePath !== 'string' || !settings.referencePath.trim()))
    throw new Error('请选择要跟随的片段');
  if (settings.mode === 'custom' && (!Number.isInteger(settings.width) || !Number.isInteger(settings.height)
    || settings.width! < 2 || settings.height! < 2 || settings.width! > 7680 || settings.height! > 7680
    || settings.width! % 2 !== 0 || settings.height! % 2 !== 0 || ![24, 25, 30, 50, 60].includes(settings.fps!)))
    throw new Error('自定义规格无效，请选择有效的分辨率与帧率');
  return { mode: settings.mode, fit: settings.fit, toneMapHdr: settings.toneMapHdr, compression, compressionEncoder,
    referencePath: settings.referencePath, width: settings.width, height: settings.height, fps: settings.fps };
}

export function planMergeOutput(sources: MergeSourceInfo[], raw: MergeOutputSettings = defaultMergeOutput()) {
  if (!sources.length) throw new Error('没有可用的素材信息');
  const settings = validateMergeOutput(raw);
  const counts = new Map<string, { count: number; source: MergeSourceInfo }>();
  for (const source of sources) {
    const key = [source.width, source.height, source.rate].join('/');
    const entry = counts.get(key) ?? { count: 0, source };
    entry.count++; counts.set(key, entry);
  }
  const recommended = [...counts.values()].sort((a, b) => b.count - a.count
    || a.source.width * a.source.height - b.source.width * b.source.height || a.source.fps - b.source.fps)[0].source;
  const reference = settings.mode === 'follow'
    ? sources.find(source => mergePathKey(source.path) === mergePathKey(settings.referencePath ?? '')) : recommended;
  if (!reference) throw new Error('跟随的片段已移除，请重新选择输出规格');
  const target = settings.mode === 'custom'
    ? { width: settings.width!, height: settings.height!, fps: settings.fps!, rate: String(settings.fps) }
    : { width: reference.width, height: reference.height, fps: reference.fps, rate: reference.rate };
  const hasHdr = sources.some(source => source.hdr);
  const compress = settings.compression !== 'off';
  const outputCodec = compress ? 'hevc' : 'h264';
  const codecLabel = compress ? 'HEVC / H.265' : 'H.264';
  // copyKey comes from a strict FFprobe signature, never from library metadata.
  const copy = !compress && sources.length >= 2 && !hasHdr && !!sources[0].copyKey && sources.every(source =>
    source.copyKey === sources[0].copyKey && source.width === target.width && source.height === target.height
      && Math.abs(source.fps - target.fps) < .001);
  const differences = [
    new Set(sources.map(source => source.width + 'x' + source.height)).size > 1 ? '分辨率不同' : '',
    new Set(sources.map(source => source.rate)).size > 1 ? '帧率不同' : '',
    new Set(sources.map(source => source.codec)).size > 1 ? '编码不同' : '',
    new Set(sources.map(source => source.audioCodec + '/' + source.audioChannels)).size > 1 ? '音轨不同' : '',
    hasHdr ? '包含 HDR' : '',
  ].filter(Boolean);
  const changes = sources.map(source => {
    const messages: string[] = [];
    if (source.width !== target.width || source.height !== target.height) {
      if (Math.abs(source.width / source.height - target.width / target.height) > .015)
        messages.push(settings.fit === 'cover' ? '居中裁切，画面边缘会被裁掉' : '完整显示，空白补黑边');
      else messages.push(source.width * source.height > target.width * target.height
        ? '缩小至 ' + target.width + ' × ' + target.height : '放大画面，不增加原有细节');
    }
    if (Math.abs(source.fps - target.fps) > .001) messages.push(+source.fps.toFixed(3) + ' → ' + +target.fps.toFixed(3)
      + ' fps' + (source.fps < target.fps ? '（复制帧）' : ''));
    if (!copy && source.codec !== outputCodec) messages.push(source.codec.toUpperCase() + ' → ' + codecLabel);
    if (!source.audioCodec && sources.some(item => item.audioCodec)) messages.push('此段补静音');
    if (source.hdr) messages.push('HDR → SDR 色调映射');
    return { path: source.path, messages };
  });
  return { target, recommended, copy, compress, codecLabel, hasHdr, needsHdrConfirmation: hasHdr && !settings.toneMapHdr, differences, changes };
}
