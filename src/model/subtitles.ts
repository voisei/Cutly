export interface Cue {
  start: number;
  end: number;
  text: string;
}

const seconds = (h: string | undefined, m: string, s: string, ms: string): number =>
  (h ? +h : 0) * 3600 + +m * 60 + +s + +ms.padEnd(3, '0') / 1000;

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/;

/** SRT와 WebVTT 자막을 읽는다. */
export const parseSubtitles = (source: string): Cue[] => {
  const out: Cue[] = [];
  for (const block of source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => TIME.test(l));
    if (i < 0) continue;
    const m = TIME.exec(lines[i])!;
    const text = lines.slice(i + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '').trim();
    const start = seconds(m[1], m[2], m[3], m[4]);
    const end = seconds(m[5], m[6], m[7], m[8]);
    if (text && end > start) out.push({ start, end, text });
  }
  return out.sort((a, b) => a.start - b.start);
};
