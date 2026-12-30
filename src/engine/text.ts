import type { Size } from '../model/geometry';
import type { TextStyle } from '../model/types';
import { ensureFont, fontsChanged, onFontsChanged } from './fonts';
import type { Drawable } from './render';

const SYSTEM = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

const measure = new OffscreenCanvas(1, 1).getContext('2d')!;

const fontOf = (s: TextStyle): string => {
  const family = s.font === 'system' ? SYSTEM : s.font === 'serif' ? 'serif' : `"${s.font}", ${SYSTEM}`;
  return `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${s.size}px ${family}`;
};

const padOf = (s: TextStyle): { x: number; y: number } => {
  const around = s.strokeWidth + (s.glow ? s.size * 0.3 : 0);
  return { x: s.size * 0.28 + around, y: s.size * 0.12 + around };
};

const segments = new Intl.Segmenter('ko', { granularity: 'grapheme' });
const letters = (line: string): string[] => [...segments.segment(line)].map((x) => x.segment);

/** 자간이 있으면 글자마다 놓을 자리를 직접 계산한다. ctx.letterSpacing이 없는 브라우저에서도 같은 결과가 나온다. */
const layoutLine = (ctx: OffscreenCanvasRenderingContext2D, line: string, s: TextStyle): { width: number; parts: [string, number][] } => {
  if (!s.letterSpacing) return { width: ctx.measureText(line).width, parts: [[line, 0]] };
  const gap = s.letterSpacing * s.size;
  let x = 0;
  const parts = letters(line).map((ch): [string, number] => {
    const at: [string, number] = [ch, x];
    x += ctx.measureText(ch).width + gap;
    return at;
  });
  return { width: Math.max(0, x - gap), parts };
};

const sizes = new Map<string, Size>();

export const textSize = (s: TextStyle): Size => {
  const key = JSON.stringify(s);
  const known = sizes.get(key);
  if (known) return known;
  void loadFont(s);
  measure.font = fontOf(s);
  const lines = s.content.split('\n');
  const w = Math.max(s.size * 0.5, ...lines.map((l) => layoutLine(measure, l, s).width));
  const pad = padOf(s);
  const size = { w: w + pad.x * 2, h: lines.length * s.size * s.lineHeight + pad.y * 2 };
  if (sizes.size > 300) sizes.clear();
  sizes.set(key, size);
  return size;
};

const cache = new Map<string, Drawable>();
const MAX_SIDE = 4096;

/** 글자를 필요한 해상도로 한 번만 그려 두고 이미지처럼 쓴다. typed는 앞에서부터 보일 글자의 비율(타자기 효과). */
export const textImage = (s: TextStyle, pixelScale: number, typed = 1): Drawable => {
  const { w, h } = textSize(s);
  // 크기 애니메이션 때마다 다시 그리지 않도록 √2 단위로 올림한다.
  const step = 2 ** (Math.ceil(Math.log2(Math.max(pixelScale, 0.05)) * 2) / 2);
  const k = Math.min(step, MAX_SIDE / w, MAX_SIDE / h);
  const total = letters(s.content.replaceAll('\n', '')).length;
  let shown = typed >= 1 ? total : Math.floor(total * typed);
  const key = `${k.toFixed(3)}|${shown}|${JSON.stringify(s)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(w * k)), Math.max(1, Math.ceil(h * k)));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(k, k);
  const pad = padOf(s);
  if (s.background && shown > 0) {
    ctx.fillStyle = s.background;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, s.size * 0.16);
    ctx.fill();
  }
  ctx.font = fontOf(s);
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  s.content.split('\n').forEach((line, i) => {
    const { width } = layoutLine(ctx, line, s);
    const all = letters(line);
    const text = shown >= all.length ? line : all.slice(0, shown).join('');
    shown = Math.max(0, shown - all.length);
    if (!text) return;
    // 타자기처럼 일부만 보일 때도 자리는 줄 전체를 기준으로 잡아야 글자가 밀리지 않는다.
    const left = s.align === 'left' ? pad.x : s.align === 'right' ? w - pad.x - width : (w - width) / 2;
    const { parts } = layoutLine(ctx, text, s);
    const y = pad.y + (i + 0.5) * s.size * s.lineHeight;
    const each = (draw: (t: string, x: number) => void) => parts.forEach(([t, x]) => draw(t, left + x));
    const paint = () => {
      if (s.strokeWidth > 0) {
        ctx.strokeStyle = s.strokeColor;
        ctx.lineWidth = s.strokeWidth * 2;
        each((t, x) => ctx.strokeText(t, x, y));
        ctx.shadowColor = 'transparent';
      }
      if (s.color2) {
        const g = ctx.createLinearGradient(0, y - s.size * 0.5, 0, y + s.size * 0.5);
        g.addColorStop(0, s.color);
        g.addColorStop(1, s.color2);
        ctx.fillStyle = g;
      } else ctx.fillStyle = s.color;
      each((t, x) => ctx.fillText(t, x, y));
      ctx.shadowColor = 'transparent';
    };
    if (s.glow) {
      for (const blur of [0.45, 0.22, 0.1]) {
        ctx.shadowColor = s.glow;
        ctx.shadowBlur = s.size * blur * k;
        ctx.shadowOffsetY = 0;
        paint();
      }
    }
    if (s.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = s.size * 0.1 * k;
      ctx.shadowOffsetY = s.size * 0.04 * k;
    }
    paint();
  });
  const made = { image: canvas, w: canvas.width, h: canvas.height };
  if (cache.size > 120) cache.delete(cache.keys().next().value!);
  cache.set(key, made);
  return made;
};

const loads = new Map<string, Promise<void>>();

/**
 * 이 글자를 그리는 데 필요한 글꼴 조각을 불러온다. 화면 밖 캔버스에 그리는 것만으로는
 * 브라우저가 글꼴을 받아 오지 않으므로, 처음 그리는 글자마다 직접 요청하고 도착하면 다시 그린다.
 */
export const loadFont = (s: TextStyle): Promise<void> => {
  const key = `${fontOf(s)}\n${s.content}`;
  const known = loads.get(key);
  if (known) return known;
  const job = (async () => {
    if (!(await ensureFont(s.font))) return void loads.delete(key);
    await document.fonts.load(fontOf(s), s.content || '가');
    fontsChanged();
  })().catch((e) => {
    loads.delete(key);
    console.warn('글꼴을 불러오지 못했습니다.', e);
  });
  if (loads.size > 500) loads.clear();
  loads.set(key, job);
  return job;
};

onFontsChanged(() => {
  sizes.clear();
  cache.clear();
});
