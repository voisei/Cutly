import { describe, expect, it } from 'vitest';
import { makeClip } from '../src/model/factory';
import { applyCrop, clipBox, hitBox, resizeBox, rotate, snapMove, type Box } from '../src/model/geometry';
import { applyTransform, sampleKeyframes, transformAt } from '../src/model/keyframes';

const box: Box = { cx: 100, cy: 100, w: 80, h: 40, rot: 30 };
const corner = (b: Box, hx: number, hy: number) => {
  const r = rotate({ x: (hx * b.w) / 2, y: (hy * b.h) / 2 }, b.rot);
  return { x: b.cx + r.x, y: b.cy + r.y };
};

describe('크기 조절', () => {
  it('회전된 상태에서도 반대쪽 모서리는 고정되고 비율이 유지된다', () => {
    const p = corner({ ...box, w: 160, h: 80 }, 1, 1);
    const r = resizeBox(box, 1, 1, p, false, false);
    expect(r.w / r.h).toBeCloseTo(2);
    expect(r.w).toBeGreaterThan(box.w);
    const a = corner(box, -1, -1);
    const b = corner(r, -1, -1);
    expect(b.x).toBeCloseTo(a.x);
    expect(b.y).toBeCloseTo(a.y);
  });
  it('변을 끌면 한 방향만 변하고, 뒤집히지 않는다', () => {
    const r = resizeBox({ ...box, rot: 0 }, 1, 0, { x: 200, y: 0 }, false, false);
    expect(r).toMatchObject({ w: 140, h: 40, cx: 130, cy: 100 });
    expect(resizeBox({ ...box, rot: 0 }, 1, 0, { x: -500, y: 0 }, false, false).w).toBe(4);
  });
  it('중심 고정 모드', () => {
    expect(resizeBox({ ...box, rot: 0 }, 1, 0, { x: 160, y: 100 }, false, true)).toMatchObject({ w: 120, cx: 100 });
  });
});

it('회전된 상자의 바깥은 클릭되지 않는다', () => {
  const b = { ...box, rot: 90 };
  expect(hitBox(b, { x: 100, y: 135 })).toBe(true);
  expect(hitBox(b, { x: 135, y: 100 })).toBe(false);
});

it('중앙과 가장자리에 붙는다', () => {
  const s = snapMove({ cx: 98, cy: 23, w: 40, h: 40, rot: 0 }, { w: 200, h: 200 }, 5);
  expect(s).toEqual({ dx: 2, dy: -3, guideX: 100, guideY: 0 });
});

it('잘라내도 남은 그림은 제자리에 있다', () => {
  const natural = { w: 100, h: 50 };
  for (const flipX of [false, true]) {
    const c = makeClip('gif', '', 0, 5, {
      flipX,
      transform: { position: [200, 200], scale: [2, 2], rotation: [90], opacity: [1] },
    });
    const next = { ...c, ...applyCrop(c, { l: 0.2, t: 0, r: 0, b: 0 }, natural, c.transform) };
    // 잘리지 않은 쪽 변의 위치가 그대로여야 한다.
    const side = flipX ? -1 : 1;
    const before = corner(clipBox(c, c.transform, natural), side, 0);
    const after = corner(clipBox(next, next.transform, natural), side, 0);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  }
});

describe('키프레임', () => {
  const keys = [
    { t: 0, v: [0], ease: 'linear' as const },
    { t: 2, v: [10], ease: 'hold' as const },
    { t: 4, v: [20], ease: 'smooth' as const },
  ];
  it('구간별 방식대로 보간하고 바깥은 끝값을 유지한다', () => {
    expect(sampleKeyframes(keys, -1)).toEqual([0]);
    expect(sampleKeyframes(keys, 1)).toEqual([5]);
    expect(sampleKeyframes(keys, 3)).toEqual([10]);
    expect(sampleKeyframes(keys, 9)).toEqual([20]);
  });
  it('키프레임이 있는 속성만 새 키를 찍고, 같은 시각이면 덮어쓴다', () => {
    let c = makeClip('gif', '', 1, 5, { keyframes: { rotation: [{ t: 0, v: [0], ease: 'smooth' }] } });
    c = { ...c, ...applyTransform(c, { rotation: [90], opacity: [0.5] }, 3) };
    c = { ...c, ...applyTransform(c, { rotation: [80] }, 3) };
    expect(c.keyframes.rotation).toHaveLength(2);
    expect(c.keyframes.opacity).toBeUndefined();
    expect(c.transform.opacity).toEqual([0.5]);
    expect(transformAt(c, 3).rotation).toEqual([80]);
    expect(transformAt(c, 2).rotation).toEqual([40]);
  });
});
