import { transformAt } from '../model/keyframes';
import { clipBox, croppedSize, type Box, type Size } from '../model/geometry';
import { fadeFactor, gifTime, visibleClips } from '../model/timeline';
import type { Clip, Filters, Project } from '../model/types';
import { frameIndexAt } from '../media/animated';
import { getMedia } from '../media/library';
import { textImage, textSize } from './text';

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
  const a = p.assets.find((x) => x.id === c.assetId);
  return { w: a?.width || 1, h: a?.height || 1 };
};

export const boxAt = (p: Project, c: Clip, t: number): Box => clipBox(c, transformAt(c, t), naturalSize(p, c));

const stillFrame = (c: Clip, t: number, pixelScale: number): Drawable | null => {
  if (c.type === 'text') return textImage(c.text!, pixelScale);
  const m = getMedia(c.assetId);
  if (m?.animated) {
    const image = m.animated.frames[frameIndexAt(m.animated.starts, gifTime(c, t, m.animated.duration))];
    return { image, w: image.width, h: image.height };
  }
  return m?.bitmap ? { image: m.bitmap, w: m.bitmap.width, h: m.bitmap.height } : null;
};

const filterString = (f: Filters, scale: number): string => {
  const out: string[] = [];
  if (f.brightness !== 1) out.push(`brightness(${f.brightness})`);
  if (f.contrast !== 1) out.push(`contrast(${f.contrast})`);
  if (f.saturate !== 1) out.push(`saturate(${f.saturate})`);
  if (f.hue !== 0) out.push(`hue-rotate(${f.hue}deg)`);
  if (f.blur > 0) out.push(`blur(${f.blur * scale}px)`);
  return out.length ? out.join(' ') : 'none';
};

/** t초의 화면을 그린다. 미리보기와 내보내기가 모두 이 함수를 쓰므로 결과가 같다. */
export const renderFrame = (ctx: Ctx, p: Project, t: number, video: VideoFrames, scale: number): void => {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (supportsFilters) ctx.filter = 'none';
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (p.background) {
    ctx.fillStyle = p.background;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  }
  for (const c of visibleClips(p, t)) {
    const tr = transformAt(c, t);
    const alpha = tr.opacity[0] * fadeFactor(c, t);
    if (alpha <= 0) continue;
    const natural = naturalSize(p, c);
    const d =
      c.type === 'video' ? video(c, t) : stillFrame(c, t, scale * Math.max(Math.abs(tr.scale[0]), Math.abs(tr.scale[1])));
    if (!d) continue;
    const { w, h } = croppedSize(natural, c.crop);
    if (w <= 0 || h <= 0) continue;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.translate(tr.position[0], tr.position[1]);
    ctx.rotate((tr.rotation[0] * Math.PI) / 180);
    ctx.scale(tr.scale[0] * (c.flipX ? -1 : 1), tr.scale[1] * (c.flipY ? -1 : 1));
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = c.blend;
    if (supportsFilters) ctx.filter = filterString(c.filters, scale);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      d.image,
      c.crop.l * d.w,
      c.crop.t * d.h,
      (1 - c.crop.l - c.crop.r) * d.w,
      (1 - c.crop.t - c.crop.b) * d.h,
      -w / 2,
      -h / 2,
      w,
      h,
    );
    ctx.restore();
  }
};
