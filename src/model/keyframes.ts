import type { AnimProp, Clip, Ease, Keyframe, Transform } from './types';

export const ANIM_PROPS: AnimProp[] = ['position', 'scale', 'rotation', 'opacity'];

const curve = (ease: Ease, u: number): number => {
  if (ease === 'hold') return 0;
  if (ease === 'smooth') return u * u * (3 - 2 * u);
  return u;
};

/** 구간의 움직임 방식은 앞쪽 키프레임의 ease가 정한다. */
export const sampleKeyframes = (list: Keyframe[], t: number): number[] => {
  if (t <= list[0].t) return list[0].v;
  const last = list[list.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (list[i + 1].t <= t) i++;
  const a = list[i];
  const b = list[i + 1];
  const u = curve(a.ease, (t - a.t) / (b.t - a.t));
  return a.v.map((v, k) => v + (b.v[k] - v) * u);
};

export const transformAt = (c: Clip, t: number): Transform => {
  const local = t - c.start;
  const out = { ...c.transform };
  for (const prop of ANIM_PROPS) {
    const list = c.keyframes[prop];
    if (list?.length) out[prop] = sampleKeyframes(list, local);
  }
  return out;
};

const SAME = 1e-3;

export const keyframeIndexAt = (list: Keyframe[] | undefined, local: number): number =>
  list ? list.findIndex((k) => Math.abs(k.t - local) < SAME) : -1;

export const upsertKeyframe = (list: Keyframe[], local: number, v: number[]): Keyframe[] => {
  const i = keyframeIndexAt(list, local);
  if (i >= 0) return list.map((k, n) => (n === i ? { ...k, v } : k));
  const before = list.filter((k) => k.t < local);
  const ease = before.length ? before[before.length - 1].ease : (list[0]?.ease ?? 'smooth');
  return [...list, { t: local, v, ease }].sort((a, b) => a.t - b.t);
};

/** 키프레임이 켜진 속성은 현재 시각에 키를 찍고, 아니면 기본값을 바꾼다. */
export const applyTransform = (c: Clip, patch: Partial<Transform>, t: number): Partial<Clip> => {
  const local = Math.min(Math.max(t - c.start, 0), c.duration);
  const transform = { ...c.transform };
  const keyframes = { ...c.keyframes };
  for (const prop of ANIM_PROPS) {
    const v = patch[prop];
    if (!v) continue;
    const list = keyframes[prop];
    if (list?.length) keyframes[prop] = upsertKeyframe(list, local, v);
    else transform[prop] = v;
  }
  return { transform, keyframes };
};
