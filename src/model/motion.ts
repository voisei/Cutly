import type { AnimType, Clip, LoopType } from './types';

/** 등장·퇴장·반복 움직임이 원래 모습에 더하는 값 */
export interface Motion {
  /** 화면 밖으로 완전히 나간 정도. 방향은 부호 */
  out: [number, number];
  /** 프로젝트 짧은 변에 대한 비율로 옮기는 거리 */
  shift: [number, number];
  scale: [number, number];
  /** 도 */
  rotation: number;
  alpha: number;
  /** 프로젝트 짧은 변에 대한 비율 */
  blur: number;
  /** 왼쪽부터 보이는 비율 */
  reveal: number;
  /** 글자가 나타난 비율 */
  typed: number;
}

export const still = (): Motion => ({
  out: [0, 0],
  shift: [0, 0],
  scale: [1, 1],
  rotation: 0,
  alpha: 1,
  blur: 0,
  reveal: 1,
  typed: 1,
});

const clamp = (v: number): number => Math.min(1, Math.max(0, v));
export const easeOut = (x: number): number => 1 - (1 - x) ** 3;
export const easeInOut = (x: number): number => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const overshoot = (x: number): number => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
const bounce = (x: number): number => {
  const n = 7.5625;
  if (x < 1 / 2.75) return n * x * x;
  if (x < 2 / 2.75) return n * (x - 1.5 / 2.75) ** 2 + 0.75;
  if (x < 2.5 / 2.75) return n * (x - 2.25 / 2.75) ** 2 + 0.9375;
  return n * (x - 2.625 / 2.75) ** 2 + 0.984375;
};

/** x=0이면 완전히 숨은 상태, 1이면 제자리. 퇴장은 거꾸로 돌린다. */
export const applyAnim = (m: Motion, type: AnimType, x: number): void => {
  const e = easeOut(x);
  const zoom = (k: number) => {
    m.scale[0] *= Math.max(0, k);
    m.scale[1] *= Math.max(0, k);
  };
  switch (type) {
    case 'fade':
      m.alpha *= x;
      return;
    case 'pop':
      zoom(overshoot(x));
      m.alpha *= clamp(x * 4);
      return;
    case 'zoom':
      zoom(0.3 + 0.7 * e);
      m.alpha *= clamp(x * 2);
      return;
    case 'left':
      m.out[0] -= 1 - e;
      return;
    case 'right':
      m.out[0] += 1 - e;
      return;
    case 'up':
      m.out[1] -= 1 - e;
      return;
    case 'down':
      m.out[1] += 1 - e;
      return;
    case 'drop':
      m.out[1] -= 1 - bounce(x);
      return;
    case 'spin':
      m.rotation -= (1 - e) * 360;
      zoom(e);
      return;
    case 'flip':
      m.scale[0] *= e;
      return;
    case 'blur':
      m.blur += (1 - x) * 0.05;
      m.alpha *= x;
      return;
    case 'wipe':
      m.reveal = Math.min(m.reveal, easeInOut(x));
      return;
    case 'type':
      m.typed = Math.min(m.typed, x);
  }
};

export const applyLoop = (m: Motion, type: LoopType, t: number): void => {
  const w = t * Math.PI * 2;
  switch (type) {
    case 'shake':
      m.shift[0] += 0.012 * Math.sin(w * 4);
      m.rotation += 2.5 * Math.sin(w * 4 + 1);
      return;
    case 'pulse': {
      const k = 1 + 0.09 * Math.max(0, Math.sin(w * 1.4)) ** 3;
      m.scale[0] *= k;
      m.scale[1] *= k;
      return;
    }
    case 'float':
      m.shift[1] += 0.02 * Math.sin(w * 0.5);
      return;
    case 'swing':
      m.rotation += 9 * Math.sin(w * 0.8);
      return;
    case 'rotate':
      m.rotation += (t * 180) % 360;
      return;
    case 'blink':
      m.alpha *= Math.sin(w * 1.2) > -0.3 ? 1 : 0;
  }
};

/** skipIn/skipOut: 그쪽에 전환이 걸려 있으면 등장·퇴장을 쉰다. */
export const motionAt = (c: Clip, t: number, skipIn: boolean, skipOut: boolean): Motion => {
  const m = still();
  const local = t - c.start;
  const span = (d: number) => Math.max(0.01, Math.min(d, c.duration));
  if (c.animIn && !skipIn && local < c.animIn.duration) applyAnim(m, c.animIn.type, clamp(local / span(c.animIn.duration)));
  const left = c.duration - local;
  if (c.animOut && !skipOut && left < c.animOut.duration) applyAnim(m, c.animOut.type, clamp(left / span(c.animOut.duration)));
  if (c.animLoop) applyLoop(m, c.animLoop.type, local * c.animLoop.speed);
  return m;
};
