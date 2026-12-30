import { easeInOut, easeOut } from '../model/motion';
import type { FrameShape, TransitionType } from '../model/types';
import type { Ctx } from './render';
import { shapePath } from './shapes';

type Layer = OffscreenCanvas;
type Draw = (c: Ctx, a: Layer, b: Layer, p: number, w: number, h: number) => void;

const TAU = Math.PI * 2;
/** 되풀이해도 같은 값이 나오는 난수. 미리보기와 결과물이 같아야 한다. */
const noise = (n: number): number => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

const at = (c: Ctx, img: Layer, x = 0, y = 0, alpha = 1): void => {
  c.globalAlpha = Math.min(1, Math.max(0, alpha));
  c.drawImage(img, x, y);
  c.globalAlpha = 1;
};

/** 화면 가운데를 중심으로 크기와 각도를 바꿔 그린다. */
const around = (c: Ctx, img: Layer, w: number, h: number, sx: number, sy = sx, turn = 0, alpha = 1): void => {
  c.save();
  c.translate(w / 2, h / 2);
  c.rotate(turn);
  c.scale(sx, sy);
  c.globalAlpha = Math.min(1, Math.max(0, alpha));
  c.drawImage(img, -w / 2, -h / 2);
  c.restore();
};

const clipped = (c: Ctx, path: Path2D, draw: () => void): void => {
  c.save();
  c.clip(path);
  draw();
  c.restore();
};

const rects = (list: [number, number, number, number][]): Path2D => {
  const p = new Path2D();
  for (const r of list) p.rect(...r);
  return p;
};

/** 두 장면을 밝기 변화 없이 섞는다. */
const cross = (c: Ctx, a: () => void, b: () => void): void => {
  a();
  c.globalCompositeOperation = 'lighter';
  b();
  c.globalCompositeOperation = 'source-over';
};

const blurred = (c: Ctx, px: number, draw: () => void): void => {
  if (!('filter' in c)) return draw();
  c.filter = px > 0.3 ? `blur(${px}px)` : 'none';
  draw();
  c.filter = 'none';
};

const push = (dx: number, dy: number): Draw => (c, a, b, p, w, h) => {
  const e = easeInOut(p);
  at(c, a, dx * e * w, dy * e * h);
  at(c, b, dx * (e - 1) * w, dy * (e - 1) * h);
};
const cover = (dx: number, dy: number): Draw => (c, a, b, p, w, h) => {
  const e = easeOut(p);
  at(c, a);
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.5)';
  c.shadowBlur = Math.min(w, h) * 0.05;
  at(c, b, dx * (e - 1) * w, dy * (e - 1) * h);
  c.restore();
};
/** b가 나타나는 자리를 a에서 지우고 채운다. 투명한 장면이 겹쳐 보이지 않고, 경계에 틈도 생기지 않는다. */
const reveal = (area: (p: number, w: number, h: number) => Path2D): Draw => (c, a, b, p, w, h) => {
  const path = area(p, w, h);
  at(c, a);
  c.globalCompositeOperation = 'destination-out';
  c.fill(path);
  c.globalCompositeOperation = 'lighter';
  clipped(c, path, () => at(c, b));
  c.globalCompositeOperation = 'source-over';
};
const through = (color: string): Draw => (c, a, b, p, w, h) => {
  at(c, p < 0.5 ? a : b);
  c.globalAlpha = 1 - Math.abs(p * 2 - 1);
  c.fillStyle = color;
  c.globalCompositeOperation = 'source-atop';
  c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
};
const iris = (shape: FrameShape): Draw =>
  reveal((p, w, h) => {
    // 끝날 때 모양이 화면 네 귀퉁이까지 덮어야 한다.
    const s = Math.hypot(w, h) * (shape === 'circle' ? 1.02 : shape === 'star' ? 3 : 2.1) * easeInOut(p);
    const path = new Path2D();
    const y = shape === 'heart' ? 0.42 : shape === 'star' ? 0.55 : 0.5;
    path.addPath(shapePath(shape, s, s), new DOMMatrix().translate(w / 2 - s / 2, h / 2 - s * y));
    return path;
  });

const DRAW: Record<TransitionType, Draw> = {
  dissolve: (c, a, b, p) => cross(c, () => at(c, a, 0, 0, 1 - p), () => at(c, b, 0, 0, p)),
  black: through('#000'),
  white: through('#fff'),
  blur: (c, a, b, p, w, h) => {
    const px = Math.sin(p * Math.PI) * Math.min(w, h) * 0.04;
    // 흐려지면서 가장자리가 비지 않게 살짝 키운다.
    const k = 1 + Math.sin(p * Math.PI) * 0.12;
    blurred(c, px, () => cross(c, () => around(c, a, w, h, k, k, 0, 1 - p), () => around(c, b, w, h, k, k, 0, p)));
  },
  pushLeft: push(-1, 0),
  pushRight: push(1, 0),
  pushUp: push(0, -1),
  pushDown: push(0, 1),
  whip: (c, a, b, p, w) => {
    const e = easeInOut(p);
    const trail = Math.sin(p * Math.PI) * w * 0.12;
    const n = 7;
    for (let i = 0; i < n; i++) {
      const x = -e * w + trail * (i / (n - 1) - 0.5);
      at(c, a, x, 0, 1 / (i + 1));
      at(c, b, x + w, 0, 1 / (i + 1));
    }
  },
  slices: (c, a, b, p, w, h) => {
    const n = 6;
    for (let i = 0; i < n; i++) {
      const e = easeInOut(Math.min(1, Math.max(0, p * 1.5 - (i / (n - 1)) * 0.5)));
      const dir = i % 2 ? 1 : -1;
      clipped(c, rects([[0, (i * h) / n, w, h / n + 0.6]]), () => {
        at(c, a, dir * e * w, 0);
        at(c, b, dir * (e - 1) * w, 0);
      });
    }
  },
  coverLeft: cover(-1, 0),
  coverRight: cover(1, 0),
  coverUp: cover(0, -1),
  coverDown: cover(0, 1),
  wipeLeft: reveal((p, w, h) => rects([[w * (1 - p), 0, w * p, h]])),
  wipeRight: reveal((p, w, h) => rects([[0, 0, w * p, h]])),
  wipeUp: reveal((p, w, h) => rects([[0, h * (1 - p), w, h * p]])),
  wipeDown: reveal((p, w, h) => rects([[0, 0, w, h * p]])),
  diagonal: reveal((p, w, h) => {
    const x = p * (w + h);
    const path = new Path2D(`M0 0H${x}L${x - h} ${h}H${Math.min(0, x - h)}Z`);
    return path;
  }),
  clock: reveal((p, w, h) => {
    const path = new Path2D();
    path.moveTo(w / 2, h / 2);
    path.arc(w / 2, h / 2, Math.hypot(w, h), -TAU / 4, -TAU / 4 + TAU * Math.min(p, 0.9999));
    path.closePath();
    return path;
  }),
  doors: reveal((p, w, h) => {
    const half = (easeInOut(p) * w) / 2;
    return rects([[w / 2 - half, 0, half * 2, h]]);
  }),
  blinds: reveal((p, w, h) => {
    const n = 8;
    return rects(Array.from({ length: n }, (_, i) => [0, (i * h) / n, w, (h / n) * p]));
  }),
  checker: reveal((p, w, h) => {
    const nx = 8;
    const ny = Math.max(2, Math.round((nx * h) / w));
    const list: [number, number, number, number][] = [];
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const k = Math.min(1, Math.max(0, (x + y) % 2 ? p * 2 - 1 : p * 2));
        if (k > 0) list.push([(x * w) / nx, (y * h) / ny, (w / nx) * k, h / ny]);
      }
    return rects(list);
  }),
  circle: iris('circle'),
  heart: iris('heart'),
  star: iris('star'),
  diamond: iris('diamond'),
  zoom: (c, a, b, p, w, h) => {
    const e = easeInOut(p);
    cross(c, () => around(c, a, w, h, 1 + e * 1.6, undefined, 0, 1 - p), () => around(c, b, w, h, 1.35 - e * 0.35, undefined, 0, p));
  },
  zoomOut: (c, a, b, p, w, h) => {
    at(c, b);
    const e = easeInOut(p);
    around(c, a, w, h, 1 - e, undefined, 0, 1);
  },
  spin: (c, a, b, p, w, h) => {
    const e = easeInOut(p);
    const k = 1 + Math.sin(p * Math.PI) * 0.6;
    cross(c, () => around(c, a, w, h, k, k, e * Math.PI, 1 - p), () => around(c, b, w, h, k, k, (e - 1) * Math.PI, p));
  },
  flip: (c, a, b, p, w, h) => {
    const turn = Math.cos(easeInOut(p) * Math.PI);
    around(c, turn > 0 ? a : b, w, h, Math.max(0.001, Math.abs(turn)), 1 - (1 - Math.abs(turn)) * 0.08);
  },
  shake: (c, a, b, p, w, h) => {
    const power = Math.sin(p * Math.PI) * Math.min(w, h) * 0.07;
    const step = Math.floor(p * 14);
    around(c, p < 0.5 ? a : b, w, h, 1 + 0.14 * Math.sin(p * Math.PI));
    c.globalAlpha = 0.65 * Math.sin(p * Math.PI);
    c.drawImage(p < 0.5 ? a : b, (noise(step) - 0.5) * 2 * power, (noise(step + 50) - 0.5) * 2 * power);
    c.globalAlpha = 1;
  },
  glitch: (c, a, b, p, w, h) => {
    const step = Math.floor(p * 12);
    const power = Math.sin(p * Math.PI);
    const n = 14;
    for (let i = 0; i < n; i++) {
      const r = noise(step * 31 + i);
      const img = r < p ? b : a;
      const dx = r > 0.45 ? (noise(step * 17 + i * 3) - 0.5) * w * 0.35 * power : 0;
      clipped(c, rects([[0, (i * h) / n, w, h / n + 0.6]]), () => {
        at(c, img);
        at(c, img, dx, 0);
        if (Math.abs(dx) > 1) {
          c.globalCompositeOperation = 'source-atop';
          c.globalAlpha = 0.35 * power;
          c.fillStyle = i % 2 ? '#00f0ff' : '#ff0055';
          c.fillRect(0, 0, w, h);
          c.globalAlpha = 1;
          c.globalCompositeOperation = 'source-over';
        }
      });
    }
  },
  pixel: (c, a, b, p, w, h) => {
    const cell = Math.max(1, Math.sin(p * Math.PI) * Math.min(w, h) * 0.12);
    const small = new OffscreenCanvas(Math.max(1, Math.round(w / cell)), Math.max(1, Math.round(h / cell)));
    const s = small.getContext('2d')!;
    s.imageSmoothingQuality = 'high';
    s.drawImage(p < 0.5 ? a : b, 0, 0, small.width, small.height);
    c.imageSmoothingEnabled = false;
    c.drawImage(small, 0, 0, w, h);
    c.imageSmoothingEnabled = true;
  },
  stretch: (c, a, b, p, w, h) => {
    const e = easeInOut(p);
    c.drawImage(a, 0, 0, w * (1 - e), h);
    c.drawImage(b, w * (1 - e), 0, w * e, h);
  },
};

/** 비어 있는 캔버스에 두 장면을 섞어 그린다. p는 0(앞 장면)..1(뒤 장면) */
export const drawTransition = (c: Ctx, type: TransitionType, a: Layer, b: Layer, p: number): void =>
  (DRAW[type] ?? DRAW.dissolve)(c, a, b, p, a.width, a.height);
