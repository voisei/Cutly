import { transformAt } from '../model/keyframes';
import { clipBox, croppedSize, type Box, type Size } from '../model/geometry';
import { motionAt, type Motion } from '../model/motion';
import { makeClip } from '../model/factory';
import { fadeFactor, gifTime, liveOf, scenesAt } from '../model/timeline';
import type { Clip, Fill, Filters, Frame, Fx, Project } from '../model/types';
import { frameIndexAt } from '../media/animated';
import { getMedia } from '../media/library';
import { applyFx, needsShader } from './fx';
import { shapePath } from './shapes';
import { textImage, textSize } from './text';
import { drawTransition } from './transitions';

export interface Drawable {
  image: CanvasImageSource;
  /** image의 실제 픽셀 크기 */
  w: number;
  h: number;
}

/** 영상 프레임은 미리보기(<video>)와 내보내기(디코더)가 서로 다르게 가져온다. */
export type VideoFrames = (clip: Clip, t: number) => Drawable | null;

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const supportsFilters = typeof OffscreenCanvasRenderingContext2D !== 'undefined'
  && 'filter' in OffscreenCanvasRenderingContext2D.prototype;

export const naturalSize = (p: Project, c: Clip): Size => {
  if (c.type === 'text') return textSize(c.text!);
  if (c.type === 'shape') return { w: c.fill!.w, h: c.fill!.h };
  if (c.type === 'adjust') return { w: p.width, h: p.height };
  const a = p.assets.find((x) => x.id === c.assetId);
  return { w: a?.width || 1, h: a?.height || 1 };
};

export const boxAt = (p: Project, c: Clip, t: number): Box => clipBox(c, transformAt(c, t), naturalSize(p, c));

const fills = new Map<string, OffscreenCanvas>();
const fillImage = (f: Fill): Drawable => {
  const key = `${f.color}${f.color2}`;
  let image = fills.get(key);
  if (!image) {
    image = new OffscreenCanvas(4, 512);
    const ctx = image.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, f.color);
    g.addColorStop(1, f.color2 ?? f.color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 512);
    if (fills.size > 50) fills.clear();
    fills.set(key, image);
  }
  return { image, w: image.width, h: image.height };
};

/** 영상이 아닌 클립의 그림 */
export const stillFrame = (c: Clip, t: number, pixelScale: number, typed = 1): Drawable | null => {
  if (c.type === 'text') return textImage(c.text!, pixelScale, typed);
  if (c.type === 'shape') return fillImage(c.fill!);
  const m = getMedia(c.assetId);
  if (m?.animated) {
    const image = m.animated.frames[frameIndexAt(m.animated.starts, gifTime(c, t, m.animated.duration))];
    return { image, w: image.width, h: image.height };
  }
  return m?.bitmap ? { image: m.bitmap, w: m.bitmap.width, h: m.bitmap.height } : null;
};

const filterString = (f: Filters, blur: number): string => {
  const out: string[] = [];
  if (f.brightness !== 1) out.push(`brightness(${f.brightness})`);
  if (f.contrast !== 1) out.push(`contrast(${f.contrast})`);
  if (f.saturate !== 1) out.push(`saturate(${f.saturate})`);
  if (f.hue !== 0) out.push(`hue-rotate(${f.hue}deg)`);
  if (blur > 0.05) out.push(`blur(${blur}px)`);
  return out.length ? out.join(' ') : 'none';
};

/** 한 프레임을 그리는 동안만 쓰는 캔버스들. renderFrame은 중간에 멈추지 않으므로 나눠 써도 섞이지 않는다. */
const spare = new Map<string, OffscreenCanvasRenderingContext2D>();
const scratch = (name: string, w: number, h: number): OffscreenCanvasRenderingContext2D => {
  let ctx = spare.get(name);
  if (!ctx) {
    ctx = new OffscreenCanvas(w, h).getContext('2d')!;
    spare.set(name, ctx);
  }
  if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
    ctx.canvas.width = w;
    ctx.canvas.height = h;
  } else {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (supportsFilters) ctx.filter = 'none';
    ctx.clearRect(0, 0, w, h);
  }
  ctx.imageSmoothingQuality = 'high';
  return ctx;
};

const isFramed = (f: Frame): boolean => f.shape !== 'rect' || f.radius > 0 || f.border > 0;

const MAX_LAYER = 3000;
const PLAIN = makeClip('image', '', 0, 1);

/** 효과와 모양을 입힌 그림. 크기와 색 필터는 화면에 얹을 때 적용한다. */
const dress = (source: OffscreenCanvasRenderingContext2D, c: Pick<Clip, 'type' | 'fx' | 'frame'>, unit: number, t: number): OffscreenCanvas => {
  let image = source.canvas;
  const { width: w, height: h } = image;
  if (needsShader(c.fx)) image = applyFx(image, c.fx, unit, t);
  if (c.fx.glow > 0 && supportsFilters) {
    const lit = scratch('glow', w, h);
    lit.drawImage(image, 0, 0);
    lit.globalCompositeOperation = 'screen';
    lit.globalAlpha = c.fx.glow;
    lit.filter = `blur(${Math.max(1, 14 * unit)}px) brightness(1.15)`;
    lit.drawImage(image, 0, 0);
    image = lit.canvas;
  }
  if (!isFramed(c.frame) || c.type === 'adjust') return image;
  const cut = scratch('frame', w, h);
  const path = shapePath(c.frame.shape, w, h, c.frame.radius);
  cut.save();
  cut.clip(path);
  cut.drawImage(image, 0, 0);
  if (c.frame.border > 0) {
    // 선의 바깥 절반은 잘려 나가므로 두 배로 긋는다.
    cut.lineWidth = c.frame.border * unit * 2;
    cut.lineJoin = 'round';
    cut.strokeStyle = c.frame.borderColor;
    cut.stroke(path);
  }
  cut.restore();
  return cut.canvas;
};

/** 필터 하나를 작은 그림에 입혀 보여 준다. */
export const drawLook = (ctx: Ctx, d: Drawable, filters: Filters, fx: Fx): void => {
  const { width: w, height: h } = ctx.canvas;
  const layer = scratch('layer', w, h);
  const k = Math.max(w / d.w, h / d.h);
  layer.drawImage(d.image, (w - d.w * k) / 2, (h - d.h * k) / 2, d.w * k, d.h * k);
  const unit = 0.35;
  const image = dress(layer, { ...PLAIN, fx }, unit, 0);
  if (supportsFilters) ctx.filter = filterString(filters, filters.blur * unit);
  ctx.drawImage(image, 0, 0);
  if (supportsFilters) ctx.filter = 'none';
};

interface Pass {
  p: Project;
  t: number;
  video: VideoFrames;
  scale: number;
}

const drawClip = (ctx: Ctx, c: Clip, { p, t, video, scale }: Pass, blend: GlobalCompositeOperation): void => {
  const { head, tail } = liveOf(p, c);
  const tr = transformAt(c, t);
  const m: Motion = motionAt(c, t, !!head, !!tail);
  const alpha = tr.opacity[0] * fadeFactor(c, t, !!head, !!tail) * m.alpha;
  if (alpha <= 0 || m.scale[0] <= 0 || m.scale[1] <= 0 || m.reveal <= 0) return;

  const short = Math.min(p.width, p.height);
  const filter = filterString(c.filters, (c.filters.blur + m.blur * short) * scale);

  if (c.type === 'adjust') {
    const { width, height } = ctx.canvas;
    const below = scratch('layer', width, height);
    below.drawImage(ctx.canvas, 0, 0);
    const image = dress(below, c, scale, t);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // 투명한 화면에서는 효과를 건 그림 뒤로 원래 그림이 비치지 않게 지운다.
    if (p.background === null && alpha === 1) ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = blend;
    if (supportsFilters) ctx.filter = filter;
    ctx.drawImage(image, 0, 0);
    ctx.restore();
    return;
  }

  const natural = naturalSize(p, c);
  const sx = Math.abs(tr.scale[0]);
  const sy = Math.abs(tr.scale[1]);
  const d = c.type === 'video' ? video(c, t) : stillFrame(c, t, scale * Math.max(sx, sy), m.typed);
  if (!d) return;
  const { w, h } = croppedSize(natural, c.crop);
  if (w <= 0 || h <= 0) return;
  let from = [c.crop.l * d.w, c.crop.t * d.h, (1 - c.crop.l - c.crop.r) * d.w, (1 - c.crop.t - c.crop.b) * d.h] as const;
  let image = d.image;

  if (needsShader(c.fx) || c.fx.glow > 0 || isFramed(c.frame)) {
    // 화면에 나올 크기로 먼저 그려 둬야 테두리와 알갱이의 굵기가 클립 크기에 따라 달라지지 않는다.
    const k = Math.min(1, MAX_LAYER / (Math.max(w * sx, h * sy) * scale));
    const lw = Math.max(1, Math.round(w * sx * scale * k));
    const lh = Math.max(1, Math.round(h * sy * scale * k));
    const layer = scratch('layer', lw, lh);
    layer.drawImage(image, ...from, 0, 0, lw, lh);
    image = dress(layer, c, scale * k, t);
    from = [0, 0, lw, lh];
  }

  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  // 화면 밖으로 나가는 거리는 클립이 어디에 얼마나 크게 있든 딱 안 보일 만큼이다.
  const reach = Math.hypot(w * sx, h * sy) / 2;
  const exit = (dir: number, at: number, side: number) => (dir < 0 ? dir * (at + reach) : dir * (side - at + reach));
  const [px, py] = tr.position;
  ctx.translate(px + exit(m.out[0], px, p.width) + m.shift[0] * short, py + exit(m.out[1], py, p.height) + m.shift[1] * short);
  ctx.rotate(((tr.rotation[0] + m.rotation) * Math.PI) / 180);
  ctx.scale(tr.scale[0] * m.scale[0] * (c.flipX ? -1 : 1), tr.scale[1] * m.scale[1] * (c.flipY ? -1 : 1));
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = blend;
  if (supportsFilters) ctx.filter = filter;
  if (c.frame.shadow > 0) {
    ctx.shadowColor = `rgba(0,0,0,${0.35 + 0.4 * c.frame.shadow})`;
    ctx.shadowBlur = short * 0.06 * c.frame.shadow * scale;
    ctx.shadowOffsetY = short * 0.018 * c.frame.shadow * scale;
  }
  if (m.reveal < 1) {
    ctx.beginPath();
    ctx.rect(c.flipX ? w / 2 - w * m.reveal : -w / 2, -h, w * m.reveal, h * 2);
    ctx.clip();
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, ...from, -w / 2, -h / 2, w, h);
  ctx.restore();
};

/** t초의 화면을 그린다. 미리보기와 내보내기가 모두 이 함수를 쓰므로 결과가 같다. */
export const renderFrame = (ctx: Ctx, p: Project, t: number, video: VideoFrames, scale: number): void => {
  const { width, height } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (supportsFilters) ctx.filter = 'none';
  ctx.clearRect(0, 0, width, height);
  if (p.background) {
    ctx.fillStyle = p.background;
    ctx.fillRect(0, 0, width, height);
  }
  const pass: Pass = { p, t, video, scale };
  for (const { clip, mix, progress } of scenesAt(p, t)) {
    if (!mix) {
      drawClip(ctx, clip, pass, clip.blend);
      continue;
    }
    const a = scratch('mixA', width, height);
    const b = scratch('mixB', width, height);
    const out = scratch('mix', width, height);
    drawClip(a, mix.a, pass, 'source-over');
    drawClip(b, mix.b, pass, 'source-over');
    drawTransition(out, mix.type, a.canvas, b.canvas, progress);
    ctx.save();
    ctx.globalCompositeOperation = mix.a.blend === mix.b.blend ? mix.a.blend : 'source-over';
    ctx.drawImage(out.canvas, 0, 0);
    ctx.restore();
  }
};
