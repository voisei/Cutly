import { describe, expect, it } from 'vitest';
import { ANIMS, LOOKS, NO_FILTERS, NO_FX, TEXT_STYLES, TRANSITIONS } from '../src/model/catalog';
import { FONT_GROUPS } from '../src/font-list';
import { makeClip, makeProject, upgradeProject } from '../src/model/factory';
import { motionAt } from '../src/model/motion';
import { parseSubtitles } from '../src/model/subtitles';
import { canMix, heldSourceTime, liveOf, scenesAt, soundLevel, splitClip } from '../src/model/timeline';
import type { Asset, Clip, Project } from '../src/model/types';

const video: Asset = { id: 'v', kind: 'video', name: 'v', mime: '', width: 10, height: 10, duration: 6, hasAudio: true };

/** 4초 + 4초, 사이에 1초짜리 전환 */
const pair = (extra: Partial<Clip> = {}): { p: Project; a: Clip; b: Clip } => {
  const p = makeProject();
  const lane = p.tracks.find((t) => t.kind === 'visual')!.id;
  const a = makeClip('video', lane, 0, 4, { assetId: 'v' });
  const b = makeClip('video', lane, 4, 4, { assetId: 'v', transition: { type: 'dissolve', duration: 1 }, ...extra });
  return { p: { ...p, assets: [video], clips: [a, b] }, a, b };
};

describe('전환', () => {
  it('경계 앞뒤로 절반씩 두 장면을 한데 묶는다', () => {
    const { p, a, b } = pair();
    expect(scenesAt(p, 3.4).map((s) => [s.clip.id, s.mix])).toEqual([[a.id, null]]);
    const [mid, ...rest] = scenesAt(p, 4);
    expect(rest).toEqual([]);
    expect(mid.mix).toMatchObject({ a: { id: a.id }, b: { id: b.id } });
    expect(mid.progress).toBeCloseTo(0.5);
    expect(scenesAt(p, 4.6).map((s) => [s.clip.id, s.mix])).toEqual([[b.id, null]]);
  });

  it('클립보다 길 수 없고, 떨어지면 사라졌다가 붙이면 돌아온다', () => {
    const { p, a, b } = pair({ transition: { type: 'circle', duration: 20 } });
    expect(liveOf(p, b).from).toBeCloseTo(2);
    const apart = { ...p, clips: [a, { ...b, start: 5 }] };
    expect(liveOf(apart, apart.clips[1]).head).toBeNull();
    expect(scenesAt(apart, 4.5)).toEqual([]);
    expect(canMix(apart, a, apart.clips[1])).toBe(false);
  });

  it('짧은 클립 양쪽에 전환이 있어도 서로 겹치지 않는다', () => {
    const { p, a, b } = pair({ duration: 0.5 });
    const c = makeClip('video', a.trackId, 4.5, 4, { assetId: 'v', transition: { type: 'dissolve', duration: 2 } });
    const q = { ...p, clips: [a, b, c] };
    expect(liveOf(q, b).head!.to).toBeLessThanOrEqual(liveOf(q, b).tail!.from + 1e-9);
    for (let i = 0; i < 170; i++) expect(scenesAt(q, i / 20)).toHaveLength(1);
  });

  it('잘라 둔 부분을 쓰고, 원본이 모자라면 끝 장면에 멈춘다', () => {
    const { p, a, b } = pair();
    expect(heldSourceTime(p, a, 4.4)).toBeCloseTo(4.4);
    expect(heldSourceTime(p, b, 3.6)).toBe(0);
    expect(heldSourceTime(p, { ...a, offset: 2 }, 4.4)).toBeLessThan(6);
  });

  it('소리는 합친 세기를 지키며 넘어간다', () => {
    const { p, a, b } = pair();
    for (const t of [3.5, 3.7, 4, 4.3, 4.49]) expect(soundLevel(p, a, t) ** 2 + soundLevel(p, b, t) ** 2).toBeCloseTo(1);
    expect(soundLevel(p, a, 2)).toBe(1);
  });

  it('클립을 나누면 전환과 등장은 앞쪽에, 퇴장은 뒤쪽에 남는다', () => {
    const anim = { type: 'fade', duration: 0.5 } as const;
    const { b } = pair({ animIn: anim, animOut: anim });
    const [left, right] = splitClip(b, 6, 'n')!;
    expect([left.transition?.type, left.animIn, left.animOut]).toEqual(['dissolve', anim, null]);
    expect([right.transition, right.animIn, right.animOut]).toEqual([null, null, anim]);
  });
});

describe('움직임 효과', () => {
  it('등장이 끝나면 제자리에 그대로 있다', () => {
    const plain = motionAt(makeClip('image', 't', 0, 5), 2, false, false);
    for (const [type] of ANIMS) {
      const c = makeClip('image', 't', 0, 5, { animIn: { type, duration: 1 }, animOut: { type, duration: 1 } });
      expect(motionAt(c, 2, false, false), type).toEqual(plain);
      expect(motionAt(c, 0.3, false, false), type).not.toEqual(plain);
      // 전환이 있는 쪽은 전환이 맡는다.
      expect(motionAt(c, 0.3, true, false), type).toEqual(plain);
    }
  });
});

describe('목록', () => {
  it('이름과 종류가 겹치지 않는다', () => {
    for (const ids of [
      TRANSITIONS.flatMap((g) => g.items.map(([id]) => id as string)),
      ANIMS.map(([id]) => id as string),
      LOOKS.map((l) => l.id),
      FONT_GROUPS.flatMap((g) => g.fonts.map((f) => f.family)),
      FONT_GROUPS.flatMap((g) => g.fonts.map((f) => f.label)),
    ])
      expect(new Set(ids).size).toBe(ids.length);
  });
  it('필터와 글자 꾸밈은 있는 값만 쓴다', () => {
    for (const l of LOOKS) {
      expect(Object.keys(NO_FILTERS)).toEqual(expect.arrayContaining(Object.keys(l.filters ?? {})));
      expect(Object.keys(NO_FX)).toEqual(expect.arrayContaining(Object.keys(l.fx ?? {})));
    }
    const fonts = FONT_GROUPS.flatMap((g) => g.fonts.map((f) => f.family));
    for (const s of TEXT_STYLES) expect(fonts).toContain(s.style.font);
  });
});

describe('예전 프로젝트', () => {
  it('없던 값을 채우고 있던 값은 그대로 둔다', () => {
    const { p } = pair({ volume: 0.4 });
    const old = structuredClone(p) as unknown as { clips: Record<string, unknown>[] };
    for (const c of old.clips) for (const k of ['fx', 'frame', 'transition', 'animIn', 'animOut', 'animLoop', 'fill']) delete c[k];
    const [, b] = upgradeProject(old as unknown as Project).clips;
    expect(b).toMatchObject({ volume: 0.4, transition: null, animIn: null, fx: NO_FX, frame: { shape: 'rect' } });
  });
});

describe('자막 파일', () => {
  it('SRT와 WebVTT를 읽는다', () => {
    expect(parseSubtitles('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<b>안녕</b>\r\n둘째 줄\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\n끝')).toEqual([
      { start: 1.5, end: 3, text: '안녕\n둘째 줄' },
      { start: 3600, end: 3601, text: '끝' },
    ]);
    expect(parseSubtitles('WEBVTT\n\nNOTE 메모\n\n00:02.5 --> 00:04.000 align:middle\n자막')).toEqual([{ start: 2.5, end: 4, text: '자막' }]);
  });
  it('잘못된 문장은 건너뛴다', () => {
    expect(parseSubtitles('아무 글')).toEqual([]);
    expect(parseSubtitles('1\n00:00:03,000 --> 00:00:02,000\n거꾸로')).toEqual([]);
  });
});
