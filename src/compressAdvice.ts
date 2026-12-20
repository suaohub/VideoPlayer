import type { CompressMaxResolution, CompressPreset, CompressSettings } from './types';

export type CompressibilityLevel = 'recommended' | 'compressible' | 'skip' | 'unknown';

export interface CompressibilityInput {
  codec?: string | null;
  width?: number | null;
  height?: number | null;
  sizeBytes?: number | null;
  durationSec?: number | null;
  bitrateBps?: number | null;
}

export interface CompressibilityAssessment {
  /** 是否应执行压缩（false 表示开启智能跳过时将跳过） */
  shouldCompress: boolean;
  /** 视觉提示级别 */
  level: CompressibilityLevel;
  /** 队列卡片上的简短标签 */
  badge: string;
  /** 完整可读的判断原因（无论能否压缩都会给出明确提示） */
  reason: string;
  /** 估算或实测码率 (Mbps) */
  bitrateMbps: number | null;
  /** 当前分辨率 + 档位对应的参考阈值 (Mbps) */
  thresholdMbps: number | null;
}

const HIGH_EFFICIENCY_CODECS = new Set(['hevc', 'h265', 'h.265', 'x265', 'av1', 'av01']);

export function normalizeCodecName(codec?: string | null): string {
  if (!codec) return '';
  return codec.trim().toLowerCase();
}

export function isHighEfficiencyCodec(codec?: string | null): boolean {
  const norm = normalizeCodecName(codec);
  return HIGH_EFFICIENCY_CODECS.has(norm);
}

export function formatCodecDisplay(codec?: string | null): string {
  const norm = normalizeCodecName(codec);
  if (!norm) return '未知编码';
  if (norm === 'hevc' || norm === 'h265' || norm === 'h.265' || norm === 'x265') return 'HEVC';
  if (norm === 'av1' || norm === 'av01') return 'AV1';
  if (norm === 'h264' || norm === 'avc' || norm === 'avc1' || norm === 'x264') return 'H.264';
  return norm.toUpperCase();
}

export function willDownscaleVideo(
  width?: number | null,
  height?: number | null,
  maxResolution?: CompressMaxResolution,
): boolean {
  if (!maxResolution || maxResolution === 'original') return false;
  if (!width || !height || width <= 0 || height <= 0) return false;
  const maxLongEdge = maxResolution === '1080p' ? 1920 : 1280;
  const maxShortEdge = maxResolution === '1080p' ? 1080 : 720;
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  return longEdge > maxLongEdge || shortEdge > maxShortEdge;
}

export function estimateBitrateMbps(input: CompressibilityInput): number | null {
  if (input.bitrateBps != null && Number.isFinite(input.bitrateBps) && input.bitrateBps > 0) {
    return input.bitrateBps / 1_000_000;
  }
  if (
    input.sizeBytes != null && Number.isFinite(input.sizeBytes) && input.sizeBytes > 0 &&
    input.durationSec != null && Number.isFinite(input.durationSec) && input.durationSec > 0
  ) {
    return (input.sizeBytes * 8) / input.durationSec / 1_000_000;
  }
  return null;
}

/**
 * 计算 HEVC / AV1 在当前分辨率和压缩档位下的“值得继续压缩”码率阈值 (Mbps)。
 * 高于阈值说明原片码率仍较高，二次压缩通常仍有可观空间收益；
 * 低于或等于阈值说明已足够紧凑，再压不仅省不了多少空间，还会白白损失代际画质。
 */
export function getSmartBitrateThresholdMbps(
  width?: number | null,
  height?: number | null,
  preset: CompressPreset = 'balanced',
  codec?: string | null,
): number {
  let base = 4.5; // 默认按 1080p 参考
  if (width && height && width > 0 && height > 0) {
    const pixels = width * height;
    if (pixels >= 3840 * 2160 * 0.8) base = 12.0;        // 4K
    else if (pixels >= 2560 * 1440 * 0.8) base = 7.5;    // 2K / 1440p
    else if (pixels >= 1920 * 1080 * 0.8) base = 4.5;    // 1080p
    else if (pixels >= 1280 * 720 * 0.8) base = 2.4;     // 720p
    else base = 1.4;                                     // < 720p
  }

  const presetFactor = preset === 'quality' ? 1.25 : preset === 'smaller' ? 0.78 : 1.0;
  const norm = normalizeCodecName(codec);
  const codecFactor = norm === 'av1' || norm === 'av01' ? 1.2 : 1.0;

  return Math.round(base * presetFactor * codecFactor * 10) / 10;
}

export function formatBitrateMbps(mbps: number | null): string {
  if (mbps == null || !Number.isFinite(mbps) || mbps <= 0) return '';
  return mbps >= 10 ? `${mbps.toFixed(1)} Mbps` : `${mbps.toFixed(2)} Mbps`;
}

export function evaluateCompressibility(
  input: CompressibilityInput,
  settings: Pick<CompressSettings, 'preset' | 'maxResolution' | 'skipAlreadyCompressed'>,
): CompressibilityAssessment {
  const codec = normalizeCodecName(input.codec);
  const codecLabel = formatCodecDisplay(codec);
  const bitrateMbps = estimateBitrateMbps(input);
  const bitrateText = formatBitrateMbps(bitrateMbps);
  const downscale = willDownscaleVideo(input.width, input.height, settings.maxResolution);

  // 1. 尚无编码信息（例如媒体库尚未扫描元数据）
  if (!codec) {
    return {
      shouldCompress: true,
      level: 'unknown',
      badge: '待自动检测',
      reason: bitrateText
        ? `当前平均码率约 ${bitrateText}，开始压缩前将自动检测编码并判断是否值得压缩`
        : '开始压缩前将自动检测视频编码与码率，并给出压缩或跳过建议',
      bitrateMbps,
      thresholdMbps: null,
    };
  }

  // 2. 非 HEVC/AV1 编码（如 H.264、MPEG4、VP9 等）
  if (!isHighEfficiencyCodec(codec)) {
    const detailParts = [
      `原片为 ${codecLabel}${bitrateText ? `（${bitrateText}）` : ''}`,
      downscale ? `且将降至 ${settings.maxResolution}` : '',
      '转码 HEVC 通常可明显瘦身',
    ].filter(Boolean);
    return {
      shouldCompress: true,
      level: 'recommended',
      badge: '建议压缩',
      reason: detailParts.join('，'),
      bitrateMbps,
      thresholdMbps: null,
    };
  }

  // 3. HEVC / AV1 且触发降分辨率
  if (downscale) {
    return {
      shouldCompress: true,
      level: 'compressible',
      badge: '降分辨率可压',
      reason: `原片虽为 ${codecLabel}${bitrateText ? `（${bitrateText}）` : ''}，但将降至 ${settings.maxResolution}，可继续压缩瘦身`,
      bitrateMbps,
      thresholdMbps: null,
    };
  }

  // 4. HEVC / AV1 且保持原分辨率：按码率阈值智能判断
  const thresholdMbps = getSmartBitrateThresholdMbps(input.width, input.height, settings.preset, codec);
  const thresholdText = formatBitrateMbps(thresholdMbps);

  if (bitrateMbps != null) {
    if (bitrateMbps > thresholdMbps) {
      return {
        shouldCompress: true,
        level: 'compressible',
        badge: '高码率可压',
        reason: `高码率 ${codecLabel}（${bitrateText} > 阈值 ${thresholdText}），仍有压缩空间，可执行压缩`,
        bitrateMbps,
        thresholdMbps,
      };
    }

    if (settings.skipAlreadyCompressed) {
      return {
        shouldCompress: false,
        level: 'skip',
        badge: '已紧凑·将跳过',
        reason: `低码率 ${codecLabel}（${bitrateText} ≤ 阈值 ${thresholdText}），已足够紧凑，再压收益低且易损画质，将自动跳过`,
        bitrateMbps,
        thresholdMbps,
      };
    }

    return {
      shouldCompress: true,
      level: 'compressible',
      badge: '强制重压',
      reason: `低码率 ${codecLabel}（${bitrateText} ≤ 阈值 ${thresholdText}），已关闭智能跳过，将按当前档位强制压缩`,
      bitrateMbps,
      thresholdMbps,
    };
  }

  // 5. HEVC / AV1 但暂时缺少码率估算（例如 DB 缺少时长）
  if (settings.skipAlreadyCompressed) {
    return {
      shouldCompress: false,
      level: 'skip',
      badge: '高效编码·待复核',
      reason: `原片已是 ${codecLabel} 且暂缺码率数据，开始后将实测码率并智能决定压缩或跳过`,
      bitrateMbps: null,
      thresholdMbps,
    };
  }

  return {
    shouldCompress: true,
    level: 'compressible',
    badge: '强制重压',
    reason: `原片已是 ${codecLabel}，已关闭智能跳过，将执行压缩`,
    bitrateMbps: null,
    thresholdMbps,
  };
}
