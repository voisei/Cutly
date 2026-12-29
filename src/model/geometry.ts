import type { Clip, Crop, Transform } from './types';

export interface Vec {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}
/** 회전된 사각형. 중심 + 크기 + 각도(도). */
export interface Box extends Size {
  cx: number;
  cy: number;
  rot: number;
}

const RAD = Math.PI / 180;

export const rotate = (v: Vec, deg: number): Vec => {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
};

export const croppedSize = (natural: Size, crop: Crop): Size => ({
  w: natural.w * (1 - crop.l - crop.r),
  h: natural.h * (1 - crop.t - crop.b),
});

export const clipBox = (clip: Clip, tr: Transform, natural: Size): Box => {
  const s = croppedSize(natural, clip.crop);
  return {
    cx: tr.position[0],
    cy: tr.position[1],
    w: s.w * tr.scale[0],
    h: s.h * tr.scale[1],
    rot: tr.rotation[0],
  };
};

export const hitBox = (b: Box, p: Vec): boolean => {
  const l = rotate({ x: p.x - b.cx, y: p.y - b.cy }, -b.rot);
  return Math.abs(l.x) <= b.w / 2 && Math.abs(l.y) <= b.h / 2;
};

/** 회전을 포함한 바깥 경계 */
export const bounds = (b: Box): { l: number; t: number; r: number; b: number } => {
  const c = Math.abs(Math.cos(b.rot * RAD));
  const s = Math.abs(Math.sin(b.rot * RAD));
  const w = (b.w * c + b.h * s) / 2;
  const h = (b.w * s + b.h * c) / 2;
  return { l: b.cx - w, t: b.cy - h, r: b.cx + w, b: b.cy + h };
};

export type AlignEdge = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export type Bounds = ReturnType<typeof bounds>;

export const unionBounds = (list: Bounds[]): Bounds => ({
  l: Math.min(...list.map((b) => b.l)),
  t: Math.min(...list.map((b) => b.t)),
  r: Math.max(...list.map((b) => b.r)),
  b: Math.max(...list.map((b) => b.b)),
});

/** item을 area의 한쪽 끝이나 가운데에 맞추려면 옮겨야 하는 거리. 다른 축은 건드리지 않는다. */
export const alignShift = (item: Bounds, area: Bounds, edge: AlignEdge): Vec => {
  switch (edge) {
    case 'left':
      return { x: area.l - item.l, y: 0 };
    case 'right':
      return { x: area.r - item.r, y: 0 };
    case 'centerX':
      return { x: (area.l + area.r - item.l - item.r) / 2, y: 0 };
    case 'top':
      return { x: 0, y: area.t - item.t };
    case 'bottom':
      return { x: 0, y: area.b - item.b };
    case 'centerY':
      return { x: 0, y: (area.t + area.b - item.t - item.b) / 2 };
  }
};

export const RATIOS: [number, number][] = [[16, 9], [9, 16], [1, 1], [2, 3], [3, 2], [4, 5], [3, 4], [4, 3]];

/** 짧은 변이 1080인 화면 크기 */
export const ratioSize = (a: number, b: number): Size => {
  const k = 1080 / Math.min(a, b);
  return { w: Math.round(a * k), h: Math.round(b * k) };
};

export const isRatio = (size: Size, [a, b]: [number, number]): boolean => Math.abs((size.w * b) / (size.h * a) - 1) < 0.005;

/**
 * 화면 크기가 바뀔 때 클립의 배율(k)과 위치를 정한다.
 * 화면을 덮던 것은 계속 덮고, 한쪽에 꽉 맞던 것은 계속 꽉 맞춘다. 얹은 것은 크기를 지키되 넘치면 줄이고,
 * 화면 끝에 붙어 있었으면 새 화면에서도 끝에 붙는다.
 */
export const reframe = (box: Box, from: Size, to: Size): { k: number; place: (v: Vec) => Vec } => {
  const { l, t, r, b } = bounds(box);
  const w = r - l;
  const h = b - t;
  const covers = Math.abs(box.rot % 90) < 0.01 && l <= 1 && t <= 1 && r >= from.w - 1 && b >= from.h - 1;
  const filled = Math.max(w / from.w, h / from.h);
  const fit = Math.min(to.w / w, to.h / h);
  let k = Math.min(to.w, to.h) / Math.min(from.w, from.h);
  if (covers) k = Math.max(to.w / w, to.h / h) * Math.min(w / from.w, h / from.h);
  else if (Math.abs(filled - 1) < 0.01) k = fit;
  else if (filled < 1) k = Math.min(k, fit * Math.max(0.92, filled));

  const axis = (off: number, size: number, before: number, after: number): number => {
    const slack = (before - size) / 2;
    const next = (after - size * k) / 2;
    if (covers ? slack > -0.5 : slack < before * 0.01) return off * k;
    const edge = Math.abs(slack);
    const newEdge = covers ? Math.abs(next) : Math.max(0, next);
    return Math.abs(off) <= edge ? (off * newEdge) / edge : Math.sign(off) * (newEdge + (Math.abs(off) - edge) * k);
  };
  return {
    k,
    place: (v) => ({
      x: to.w / 2 + axis(v.x - from.w / 2, w, from.w, to.w),
      y: to.h / 2 + axis(v.y - from.h / 2, h, from.h, to.h),
    }),
  };
};

const MIN_PX = 4;

/**
 * 핸들 드래그로 크기 조절. hx, hy는 핸들 방향(-1, 0, 1).
 * 모서리는 비율 유지, 변은 한 방향으로만 늘린다. fromCenter면 중심 고정, 아니면 반대쪽 고정.
 */
export const resizeBox = (b: Box, hx: number, hy: number, pointer: Vec, free: boolean, fromCenter: boolean): Box => {
  const anchorLocal = fromCenter ? { x: 0, y: 0 } : { x: (-hx * b.w) / 2, y: (-hy * b.h) / 2 };
  const a = rotate(anchorLocal, b.rot);
  const anchor = { x: b.cx + a.x, y: b.cy + a.y };
  const p = rotate({ x: pointer.x - anchor.x, y: pointer.y - anchor.y }, -b.rot);
  const span = fromCenter ? 2 : 1;
  let w = b.w;
  let h = b.h;
  if (hx && hy && !free) {
    // 포인터를 대각선에 투영해 비율을 지킨다.
    const dx = hx * b.w;
    const dy = hy * b.h;
    const k = Math.max(((p.x * dx + p.y * dy) * span) / (dx * dx + dy * dy), MIN_PX / Math.min(b.w, b.h));
    w = b.w * k;
    h = b.h * k;
  } else {
    if (hx) w = Math.max(MIN_PX, p.x * hx * span);
    if (hy) h = Math.max(MIN_PX, p.y * hy * span);
  }
  if (fromCenter) return { ...b, w, h };
  const c = rotate({ x: (hx * w) / 2, y: (hy * h) / 2 }, b.rot);
  return { cx: anchor.x + c.x, cy: anchor.y + c.y, w, h, rot: b.rot };
};

export const angleTo = (b: Box, p: Vec): number => Math.atan2(p.y - b.cy, p.x - b.cx) / RAD;

export const normalizeAngle = (deg: number): number => {
  const m = ((deg % 360) + 360) % 360;
  return m > 180 ? m - 360 : m;
};

export const containScale = (natural: Size, canvas: Size): number =>
  Math.min(canvas.w / natural.w, canvas.h / natural.h);
export const coverScale = (natural: Size, canvas: Size): number =>
  Math.max(canvas.w / natural.w, canvas.h / natural.h);

/** 크롭을 바꿔도 남은 그림이 화면에서 움직이지 않도록 중심을 옮긴다. */
export const applyCrop = (clip: Clip, crop: Crop, natural: Size, tr: Transform): Partial<Clip> => {
  const dx = ((crop.l - crop.r - (clip.crop.l - clip.crop.r)) / 2) * natural.w * tr.scale[0] * (clip.flipX ? -1 : 1);
  const dy = ((crop.t - crop.b - (clip.crop.t - clip.crop.b)) / 2) * natural.h * tr.scale[1] * (clip.flipY ? -1 : 1);
  const d = rotate({ x: dx, y: dy }, tr.rotation[0]);
  const move = (v: number[]) => [v[0] + d.x, v[1] + d.y];
  return {
    crop,
    transform: { ...clip.transform, position: move(clip.transform.position) },
    keyframes: clip.keyframes.position
      ? { ...clip.keyframes, position: clip.keyframes.position.map((k) => ({ ...k, v: move(k.v) })) }
      : clip.keyframes,
  };
};

/** 이동 중인 상자를 캔버스 가장자리·중앙에 붙이고, 보여줄 안내선을 돌려준다. */
export const snapMove = (
  b: Box,
  canvas: Size,
  threshold: number,
): { dx: number; dy: number; guideX: number | null; guideY: number | null } => {
  const e = bounds(b);
  const axis = (lo: number, mid: number, hi: number, size: number) => {
    let best = threshold;
    let d = 0;
    let guide: number | null = null;
    const tryPair = (from: number, to: number) => {
      const gap = to - from;
      if (Math.abs(gap) < best) {
        best = Math.abs(gap);
        d = gap;
        guide = to;
      }
    };
    tryPair(mid, size / 2);
    tryPair(lo, 0);
    tryPair(hi, size);
    return { d, guide };
  };
  const x = axis(e.l, b.cx, e.r, canvas.w);
  const y = axis(e.t, b.cy, e.b, canvas.h);
  return { dx: x.d, dy: y.d, guideX: x.guide, guideY: y.guide };
};
