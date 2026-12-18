export interface MapRect { x: number; y: number; width: number; height: number }
export interface MapItem { key: string; bytes: number }
export interface MapTile extends MapRect { key: string; bytes: number }

// Balanced binary treemap: every rectangle has exactly its share of the canvas.
export function layoutTreemap(items: MapItem[], width: number, height: number): MapTile[] {
  const result: MapTile[] = [];
  const positive = items.filter(item => Number.isFinite(item.bytes) && item.bytes > 0);
  const place = (start: number, end: number, total: number, rect: MapRect) => {
    if (end - start === 1) { result.push({ ...positive[start], ...rect }); return; }
    let split = start + 1;
    let sum = positive[start].bytes;
    while (split < end - 1 && Math.abs(sum + positive[split].bytes - total / 2) < Math.abs(sum - total / 2)) sum += positive[split++].bytes;
    const ratio = sum / total;
    if (rect.width >= rect.height) {
      const part = rect.width * ratio;
      place(start, split, sum, { ...rect, width: part });
      place(split, end, total - sum, { ...rect, x: rect.x + part, width: rect.width - part });
    } else {
      const part = rect.height * ratio;
      place(start, split, sum, { ...rect, height: part });
      place(split, end, total - sum, { ...rect, y: rect.y + part, height: rect.height - part });
    }
  };
  if (positive.length && width > 0 && height > 0) place(0, positive.length, positive.reduce((sum, item) => sum + item.bytes, 0), { x: 0, y: 0, width, height });
  return result;
}
