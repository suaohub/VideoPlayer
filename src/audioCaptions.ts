export type AudioCaptionLine = {
  start: number;
  end?: number;
  text: string;
};

function parseLrcTime(minutesText: string, secondsText: string, fractionText = ''): number {
  const fraction = fractionText ? Number(`0.${fractionText}`) : 0;
  return Number(minutesText) * 60 + Number(secondsText) + fraction;
}

function parseLrc(content: string): AudioCaptionLine[] {
  const lines: AudioCaptionLine[] = [];
  for (const sourceLine of content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const matches = [...sourceLine.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!matches.length) continue;
    const text = sourceLine.slice(matches[matches.length - 1].index! + matches[matches.length - 1][0].length).trim();
    if (!text) continue;
    for (const match of matches) {
      lines.push({ start: parseLrcTime(match[1], match[2], match[3]), text });
    }
  }
  return lines.sort((first, second) => first.start - second.start);
}

function parseSrtTime(value: string): number | null {
  const match = /^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(`0.${match[4]}`);
}

function cleanSrtText(value: string): string {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseSrt(content: string): AudioCaptionLine[] {
  const sourceLines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const lines: AudioCaptionLine[] = [];
  for (let index = 0; index < sourceLines.length; index += 1) {
    const timing = /^\s*(\d{1,3}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,3}:\d{2}:\d{2}[,.]\d{1,3})/.exec(sourceLines[index]);
    if (!timing) continue;
    const start = parseSrtTime(timing[1]);
    const end = parseSrtTime(timing[2]);
    if (start === null || end === null) continue;
    const textLines: string[] = [];
    for (index += 1; index < sourceLines.length && sourceLines[index].trim(); index += 1) {
      const text = cleanSrtText(sourceLines[index]);
      if (text) textLines.push(text);
    }
    const text = textLines.join('\n');
    if (text) lines.push({ start, end, text });
  }
  return lines.sort((first, second) => first.start - second.start);
}

export function parseAudioCaptions(lrc: string | null, srt: string | null): AudioCaptionLine[] {
  const parsed = lrc?.trim() ? parseLrc(lrc) : [];
  return parsed.length ? parsed : srt?.trim() ? parseSrt(srt) : [];
}

export function parseAudioCaptionText(format: 'lrc' | 'srt', content: string): AudioCaptionLine[] {
  return format === 'lrc' ? parseLrc(content) : parseSrt(content);
}

export function getActiveCaptionIndex(lines: AudioCaptionLine[], position: number): number {
  let low = 0;
  let high = lines.length - 1;
  let active = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].start <= position) {
      active = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return active;
}
