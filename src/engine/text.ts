import type { Size } from '../model/geometry';
import type { TextStyle } from '../model/types';
import type { Drawable } from './render';

const SYSTEM = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

export const FONTS: { id: string; label: string }[] = [
  { id: 'Jua', label: '주아' },
  { id: 'Black Han Sans', label: '검은고딕' },
  { id: 'Do Hyeon', label: '도현' },
  { id: 'Nanum Pen Script', label: '나눔 손글씨 펜' },
  { id: 'system', label: '기본 고딕' },
  { id: 'serif', label: '명조' },
];

const LINE = 1.25;
const measure = new OffscreenCanvas(1, 1).getContext('2d')!;

const fontOf = (s: TextStyle): string => {
  const family = s.font === 'system' ? SYSTEM : s.font === 'serif' ? 'serif' : `"${s.font}", ${SYSTEM}`;
  return `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${s.size}px ${family}`;
};

const padOf = (s: TextStyle): { x: number; y: number } => ({
  x: s.size * 0.28 + s.strokeWidth,
  y: s.size * 0.12 + s.strokeWidth,
});

export const textSize = (s: TextStyle): Size => {
  measure.font = fontOf(s);
  const lines = s.content.split('\n');
  const w = Math.max(s.size * 0.5, ...lines.map((l) => measure.measureText(l).width));
  const pad = padOf(s);
  return { w: w + pad.x * 2, h: lines.length * s.size * LINE + pad.y * 2 };
};

const cache = new Map<string, Drawable>();
const MAX_SIDE = 4096;

/** 글자를 필요한 해상도로 한 번만 그려 두고 이미지처럼 쓴다. */
export const textImage = (s: TextStyle, pixelScale: number): Drawable => {
  const { w, h } = textSize(s);
  // 크기 애니메이션 때마다 다시 그리지 않도록 √2 단위로 올림한다.
  const step = 2 ** (Math.ceil(Math.log2(Math.max(pixelScale, 0.05)) * 2) / 2);
  const k = Math.min(step, MAX_SIDE / w, MAX_SIDE / h);
  const key = `${k.toFixed(3)}|${JSON.stringify(s)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(w * k)), Math.max(1, Math.ceil(h * k)));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(k, k);
  const pad = padOf(s);
  if (s.background) {
    ctx.fillStyle = s.background;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, s.size * 0.16);
    ctx.fill();
  }
  ctx.font = fontOf(s);
  ctx.textAlign = s.align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const x = s.align === 'left' ? pad.x : s.align === 'right' ? w - pad.x : w / 2;
  s.content.split('\n').forEach((line, i) => {
    const y = pad.y + (i + 0.5) * s.size * LINE;
    if (s.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = s.size * 0.1 * k;
      ctx.shadowOffsetY = s.size * 0.04 * k;
    }
    if (s.strokeWidth > 0) {
      ctx.strokeStyle = s.strokeColor;
      ctx.lineWidth = s.strokeWidth * 2;
      ctx.strokeText(line, x, y);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = s.color;
    ctx.fillText(line, x, y);
    ctx.shadowColor = 'transparent';
  });
  const made = { image: canvas, w: canvas.width, h: canvas.height };
  if (cache.size > 60) cache.delete(cache.keys().next().value!);
  cache.set(key, made);
  return made;
};

export const loadFont = async (s: TextStyle): Promise<void> => {
  try {
    await document.fonts.load(fontOf(s), s.content || '가');
  } catch (e) {
    console.warn('글꼴을 불러오지 못했습니다.', e);
  }
};

/** 웹폰트가 늦게 도착하면 대체 글꼴로 그려 둔 이미지를 버린다. */
export const onFontsLoaded = (fn: () => void): void => {
  document.fonts.addEventListener('loadingdone', () => {
    cache.clear();
    fn();
  });
};
