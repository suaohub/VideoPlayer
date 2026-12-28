export interface LetterboxCrop {
  scale: number;
  shiftYPercent: number;
}

const SAMPLE_W = 64;
const SAMPLE_H = 36;
const MAX_BAR_ROWS = 9; // up to 25% per side
const CACHE_LIMIT = 2000;

const cropCache = new Map<string, LetterboxCrop | null>();
let sampleCtx: CanvasRenderingContext2D | null = null;

function getSampleContext(): CanvasRenderingContext2D | null {
  if (sampleCtx) return sampleCtx;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_W;
  canvas.height = SAMPLE_H;
  sampleCtx = canvas.getContext('2d', { willReadFrequently: true });
  return sampleCtx;
}

/**
 * Inspects a loaded landscape thumbnail for symmetric baked-in top/bottom
 * cinema letterbox black bars (e.g. 2.0:1 / 2.35:1 TV dramas encoded in 16:9).
 * Returns the minimal CSS scale + vertical shift to clip the black bars cleanly,
 * or null if the frame is already full-bleed or too dark to judge safely.
 */
export function detectLetterboxCrop(img: HTMLImageElement): LetterboxCrop | null {
  const key = img.currentSrc || img.src;
  if (!key) return null;
  if (cropCache.has(key)) return cropCache.get(key) ?? null;

  const { naturalWidth, naturalHeight } = img;
  if (!naturalWidth || !naturalHeight || naturalWidth / naturalHeight < 1.25) {
    cacheSet(key, null);
    return null;
  }

  const ctx = getSampleContext();
  if (!ctx) return null;

  let data: Uint8ClampedArray;
  try {
    ctx.clearRect(0, 0, SAMPLE_W, SAMPLE_H);
    ctx.drawImage(img, 0, 0, SAMPLE_W, SAMPLE_H);
    data = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
  } catch {
    // Tainted canvas or unsupported source — leave untouched
    return null;
  }

  const isBlackBarRow = (y: number): boolean => {
    let darkCount = 0;
    let darkLumaSum = 0;
    const xStart = 4;
    const xEnd = SAMPLE_W - 4;
    const span = xEnd - xStart;
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * SAMPLE_W + x) * 4;
      const luma = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
      if (luma <= 20) {
        darkCount++;
        darkLumaSum += luma;
      }
    }
    const darkRatio = darkCount / span;
    const darkMean = darkCount > 0 ? darkLumaSum / darkCount : 255;
    return darkRatio >= 0.85 && darkMean <= 12;
  };

  let topRows = 0;
  while (topRows < MAX_BAR_ROWS && isBlackBarRow(topRows)) topRows++;

  let bottomRows = 0;
  while (bottomRows < MAX_BAR_ROWS && isBlackBarRow(SAMPLE_H - 1 - bottomRows)) bottomRows++;

  // Require real symmetric top & bottom bars (>= ~5.5% each)
  if (topRows < 2 || bottomRows < 2 || Math.abs(topRows - bottomRows) > 2) {
    cacheSet(key, null);
    return null;
  }

  // Guard against fade-to-black / near-solid-black frames
  const midStart = topRows + 1;
  const midEnd = SAMPLE_H - 1 - bottomRows;
  if (midEnd - midStart < 10) {
    cacheSet(key, null);
    return null;
  }
  let midLumaSum = 0;
  let midCount = 0;
  let brightPixels = 0;
  for (let y = midStart; y < midEnd; y++) {
    for (let x = 4; x < SAMPLE_W - 4; x++) {
      const idx = (y * SAMPLE_W + x) * 4;
      const luma = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
      midLumaSum += luma;
      midCount++;
      if (luma >= 32) brightPixels++;
    }
  }
  if (midCount === 0 || midLumaSum / midCount < 16 || brightPixels / midCount < 0.12) {
    cacheSet(key, null);
    return null;
  }

  const topFrac = topRows / SAMPLE_H;
  const bottomFrac = bottomRows / SAMPLE_H;
  // Add small 1.6% edge buffer per side to cleanly clip anti-aliased bar borders
  const visibleFrac = Math.max(0.68, 1 - topFrac - bottomFrac - 0.032);
  const scale = Number(Math.min(1.42, 1 / visibleFrac).toFixed(3));
  const shiftYPercent = Number((((bottomFrac - topFrac) / 2) * 100).toFixed(2));
  const result: LetterboxCrop = { scale, shiftYPercent };
  cacheSet(key, result);
  return result;
}

function cacheSet(key: string, value: LetterboxCrop | null): void {
  if (cropCache.size >= CACHE_LIMIT) {
    const firstKey = cropCache.keys().next().value;
    if (firstKey !== undefined) cropCache.delete(firstKey);
  }
  cropCache.set(key, value);
}
