import { useEffect, useRef, type ButtonHTMLAttributes } from 'react';

type Paint = (ctx: CanvasRenderingContext2D, progress: number) => void;

/** 작은 미리보기가 그려진 버튼. 마우스를 올리면 progress가 0..1을 되풀이한다. */
export const Tile = ({ label, w, h, paint, moving = false, rest = 0.5, on, ...rest_ }: {
  label: string;
  w: number;
  h: number;
  paint: Paint;
  moving?: boolean;
  /** 가만히 있을 때 보여 줄 순간 */
  rest?: number;
  on?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const raf = useRef(0);
  const latest = useRef(paint);
  latest.current = paint;

  const show = (progress: number) => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    latest.current(ctx, progress);
    ctx.restore();
  };
  const stop = () => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    show(rest);
  };
  const start = () => {
    if (!moving || raf.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now();
    const step = (now: number) => {
      // 1초 움직이고 잠깐 쉰다.
      show(Math.min(1, ((now - t0) % 1400) / 1000));
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => {
    show(rest);
  });
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <button {...rest_} className={`tile${on ? ' on' : ''}`} aria-pressed={on} title={rest_.title ?? label} onPointerEnter={start} onPointerLeave={stop} onFocus={start} onBlur={stop}>
      <canvas ref={canvas} width={w} height={h} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
};
