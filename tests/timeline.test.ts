import { describe, expect, it } from 'vitest';
import { makeClip, makeProject } from '../src/model/factory';
import {
  findFreeStart,
  formatTime,
  gifTime,
  pickTrack,
  snapEdges,
  sourceTime,
  splitClip,
  trimEnd,
  trimStart,
  visibleClips,
  withSpeed,
} from '../src/model/timeline';
import { transformAt } from '../src/model/keyframes';
import { rollEdit, touches, withDuration } from '../src/model/timeline';
import type { Asset, Clip, Project } from '../src/model/types';

const video: Asset = { id: 'v', kind: 'video', name: 'v', mime: '', width: 10, height: 10, duration: 10, hasAudio: true };

const withClips = (...clips: ((p: Project) => Clip)[]): Project => {
  const p = makeProject();
  return { ...p, assets: [video], clips: clips.map((f) => f(p)) };
};
const V1 = (p: Project) => p.tracks[1].id;
const V2 = (p: Project) => p.tracks[0].id;

describe('트랙 배치', () => {
  it('이미지가 깔린 시간대에 넣는 GIF는 그 위 트랙으로 간다', () => {
    const p = withClips((q) => makeClip('image', V1(q), 0, 5));
    expect(pickTrack(p, 'gif', 1, 2).trackId).toBe(V2(p));
  });
  it('시간이 겹치지 않으면 맨 아래 트랙을 쓴다', () => {
    const p = withClips((q) => makeClip('image', V1(q), 0, 5));
    expect(pickTrack(p, 'image', 5, 2).trackId).toBe(V1(p));
  });
  it('위 트랙이 다 차 있으면 새 트랙을 맨 위에 만든다', () => {
    const p = withClips((q) => makeClip('image', V1(q), 0, 5), (q) => makeClip('gif', V2(q), 0, 5));
    const r = pickTrack(p, 'gif', 0, 5);
    expect(r.tracks).toHaveLength(4);
    expect(r.tracks[0].id).toBe(r.trackId);
  });
  it('겹치는 위치에 놓으면 가장 가까운 빈자리로 옮긴다', () => {
    const p = withClips((q) => makeClip('image', V1(q), 2, 3), (q) => makeClip('image', V1(q), 6, 1));
    expect(findFreeStart(p, V1(p), 1.5, 1)).toBe(1);
    expect(findFreeStart(p, V1(p), 4.6, 1)).toBe(5);
    expect(findFreeStart(p, V1(p), 5, 2)).toBe(7);
    expect(findFreeStart(p, V1(p), -3, 1)).toBe(0);
  });
  it('위 트랙이 나중에(앞에) 그려지고, 숨긴 트랙은 빠진다', () => {
    const p = withClips((q) => makeClip('gif', V2(q), 0, 5, { id: 'top' }), (q) => makeClip('image', V1(q), 0, 5, { id: 'base' }));
    expect(visibleClips(p, 1).map((c) => c.id)).toEqual(['base', 'top']);
    p.tracks[0].hidden = true;
    expect(visibleClips(p, 1).map((c) => c.id)).toEqual(['base']);
    expect(visibleClips(p, 5)).toEqual([]);
  });
});

describe('다듬기', () => {
  it('영상은 원본 길이 밖으로 늘릴 수 없다', () => {
    const p = withClips((q) => makeClip('video', V1(q), 3, 4, { assetId: 'v', offset: 2 }));
    const c = p.clips[0];
    expect(trimEnd(p, c, 100, video).duration).toBe(8);
    expect(trimStart(p, c, 0)).toMatchObject({ start: 1, duration: 6, offset: 0 });
  });
  it('옆 클립을 침범하지 않는다', () => {
    const p = withClips((q) => makeClip('gif', V1(q), 2, 2), (q) => makeClip('gif', V1(q), 5, 1), (q) => makeClip('gif', V1(q), 0, 1));
    expect(trimEnd(p, p.clips[0], 9, undefined).duration).toBe(3);
    expect(trimStart(p, p.clips[0], 0).start).toBe(1);
  });
  it('GIF 앞을 잘라도 남은 부분의 움직임은 그대로다', () => {
    const p = withClips((q) => makeClip('gif', V1(q), 0, 5, { speed: 1.5 }));
    const c = p.clips[0];
    const cut = { ...c, ...trimStart(p, c, 1.3) };
    expect(gifTime(cut, 3, 0.8)).toBeCloseTo(gifTime(c, 3, 0.8), 6);
  });
  it('나눈 두 조각은 원래 클립과 똑같은 화면을 보여준다', () => {
    const p = withClips((q) =>
      makeClip('video', V1(q), 1, 6, {
        speed: 1.5,
        keyframes: { position: [{ t: 0, v: [0, 0], ease: 'smooth' }, { t: 5, v: [100, 50], ease: 'linear' }] },
      }),
    );
    const c = p.clips[0];
    const [a, b] = splitClip(c, 3, 'n')!;
    expect(a.duration + b.duration).toBeCloseTo(c.duration);
    for (const t of [1.5, 2.9]) expect(transformAt(a, t).position).toEqual(transformAt(c, t).position);
    for (const t of [3.1, 5.5]) {
      expect(sourceTime(b, t)).toBeCloseTo(sourceTime(c, t), 6);
      transformAt(b, t).position.forEach((v, i) => expect(v).toBeCloseTo(transformAt(c, t).position[i], 6));
    }
    expect(splitClip(c, 1, 'n')).toBeNull();
    expect(splitClip(c, 7, 'n')).toBeNull();
  });
  it('영상 속도를 올리면 같은 구간이 짧아지고, GIF는 길이를 유지한다', () => {
    const p = withClips((q) => makeClip('video', V1(q), 0, 4), (q) => makeClip('gif', V2(q), 0, 4));
    expect(withSpeed(p, p.clips[0], 2)).toEqual({ speed: 2, duration: 2 });
    expect(withSpeed(p, p.clips[1], 2)).toEqual({ speed: 2 });
  });
});

describe('GIF 재생 방식', () => {
  const at = (extra: Partial<Clip>, t: number) => gifTime(makeClip('gif', '', 0, 10, extra), t, 2);
  it('반복 / 한 번만 / 왕복 / 거꾸로', () => {
    expect(at({}, 4.5)).toBeCloseTo(0.5);
    expect(at({ gifMode: 'once' }, 4.5)).toBeCloseTo(2, 3);
    expect(at({ gifMode: 'pingpong' }, 2.5)).toBeCloseTo(1.5);
    expect(at({ gifReverse: true }, 0.5)).toBeCloseTo(1.5, 3);
    expect(at({ offset: -0.5 }, 0)).toBeCloseTo(1.5);
  });
});

it('스냅은 가장 가까운 후보를 고르고 멀면 무시한다', () => {
  expect(snapEdges([1.04, 3], [1, 2.95], 0.1)).toMatchObject({ at: 1 });
  expect(snapEdges([1.5], [1, 2], 0.1)).toEqual({ delta: 0, at: null });
});

it('시간 표기는 분:초:프레임', () => {
  expect(formatTime(61.5, 30)).toBe('01:01:15');
  expect(formatTime(0.99999, 30)).toBe('00:01:00');
});

describe('클립 길이', () => {
  const three = () =>
    withClips(
      (q) => makeClip('image', V1(q), 0, 2),
      (q) => makeClip('image', V1(q), 2, 2),
      (q) => makeClip('image', V1(q), 5, 1),
      (q) => makeClip('gif', V2(q), 0, 6),
    );
  const spans = (p: Project) => p.clips.map((c) => [c.start, c.duration]);

  it('초를 정하면 붙어 있던 뒤 클립이 따라오고 다른 트랙은 그대로다', () => {
    const p = three();
    expect(spans(withDuration(p, p.clips[0], 3.25))).toEqual([[0, 3.25], [3.25, 2], [6.25, 1], [0, 6]]);
    expect(spans(withDuration(p, p.clips[0], 0.5))).toEqual([[0, 0.5], [0.5, 2], [3.5, 1], [0, 6]]);
  });
  it('떨어져 있던 클립은 자리가 모자랄 때만 민다', () => {
    const p = three();
    expect(spans(withDuration(p, p.clips[1], 2.5))[2]).toEqual([5, 1]);
    expect(spans(withDuration(p, p.clips[1], 4))[2]).toEqual([6, 1]);
  });
  it('영상은 원본보다 길어지지 않는다', () => {
    const p = withClips((q) => makeClip('video', V1(q), 0, 2, { assetId: 'v', offset: 1 }));
    p.assets = [{ id: 'v', kind: 'video', duration: 4 } as Asset];
    expect(withDuration(p, p.clips[0], 10).clips[0].duration).toBeCloseTo(3);
  });

  const roll = (p: Project, to: number) => {
    const [a, b] = p.clips;
    const [l, r] = rollEdit(p, a, b, to, p.assets.find((x) => x.id === a.assetId));
    return [{ ...a, ...l }, { ...b, ...r }];
  };
  it('경계를 옮기면 한쪽이 늘어난 만큼 다른 쪽이 줄고 계속 붙어 있다', () => {
    const p = three();
    expect(touches(p, p.clips[0], p.clips[1])).toBe(true);
    expect(touches(p, p.clips[1], p.clips[2])).toBe(false);
    for (const to of [0.7, 1.5, 3.2, -4, 99]) {
      const [a, b] = roll(p, to);
      expect(a.start).toBe(0);
      expect(a.duration).toBeCloseTo(b.start);
      expect(b.start + b.duration).toBeCloseTo(4);
      expect(Math.min(a.duration, b.duration)).toBeGreaterThanOrEqual(0.05 - 1e-9);
    }
  });
  it('경계를 옮길 때 양쪽 영상의 원본 범위를 넘지 않는다', () => {
    const p = withClips(
      (q) => makeClip('video', V1(q), 0, 2, { assetId: 'v' }),
      (q) => makeClip('video', V1(q), 2, 2, { assetId: 'v', offset: 0.5 }),
    );
    p.assets = [{ id: 'v', kind: 'video', duration: 2.4 } as Asset];
    expect(roll(p, 3)[0].duration).toBeCloseTo(2.4);
    expect(roll(p, 3)[1].start).toBeCloseTo(2.4);
    expect(roll(p, 1)[1]).toMatchObject({ start: 1.5, offset: 0 });
    expect(roll(p, 1)[0].duration).toBeCloseTo(1.5);
  });
});
