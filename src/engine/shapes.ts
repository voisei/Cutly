import type { FrameShape } from '../model/types';

const polygon = (points: [number, number][], w: number, h: number): Path2D => {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x * w, y * h) : p.moveTo(x * w, y * h)));
  p.closePath();
  return p;
};

const STAR = Array.from({ length: 10 }, (_, i): [number, number] => {
  const r = i % 2 ? 0.2 : 0.5;
  const a = (i * Math.PI) / 5 - Math.PI / 2;
  // 별의 아래쪽이 비어 보이지 않게 상자를 꽉 채운다.
  return [0.5 + (r * Math.cos(a)) / 0.951, (0.5 + r * Math.sin(a)) / 0.9045];
});

/** (0,0)-(w,h)를 채우는 모양 */
export const shapePath = (shape: FrameShape, w: number, h: number, radius = 0): Path2D => {
  const p = new Path2D();
  switch (shape) {
    case 'circle':
      p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      return p;
    case 'heart':
      p.moveTo(w * 0.5, h);
      p.bezierCurveTo(w * 0.36, h * 0.86, 0, h * 0.62, 0, h * 0.3);
      p.bezierCurveTo(0, h * 0.1, w * 0.14, 0, w * 0.28, 0);
      p.bezierCurveTo(w * 0.39, 0, w * 0.47, h * 0.07, w * 0.5, h * 0.17);
      p.bezierCurveTo(w * 0.53, h * 0.07, w * 0.61, 0, w * 0.72, 0);
      p.bezierCurveTo(w * 0.86, 0, w, h * 0.1, w, h * 0.3);
      p.bezierCurveTo(w, h * 0.62, w * 0.64, h * 0.86, w * 0.5, h);
      p.closePath();
      return p;
    case 'star':
      return polygon(STAR, w, h);
    case 'diamond':
      return polygon([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], w, h);
    case 'triangle':
      return polygon([[0.5, 0], [1, 1], [0, 1]], w, h);
    case 'hexagon':
      return polygon([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]], w, h);
    case 'arrow':
      return polygon([[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7]], w, h);
    case 'bubble': {
      const body = h * 0.8;
      const r = Math.min(w, body) * 0.28;
      p.moveTo(r, 0);
      p.arcTo(w, 0, w, body, r);
      p.arcTo(w, body, 0, body, r);
      p.lineTo(w * 0.42, body);
      p.lineTo(w * 0.2, h);
      p.lineTo(w * 0.24, body);
      p.arcTo(0, body, 0, 0, Math.min(r, w * 0.24));
      p.arcTo(0, 0, w, 0, r);
      p.closePath();
      return p;
    }
    default:
      p.roundRect(0, 0, w, h, (Math.min(w, h) / 2) * Math.min(1, Math.max(0, radius)));
      return p;
  }
};
