import { describe, expect, it } from 'vitest';
import { sampleFrames } from '../src/engine/sample-frames';
import { changedBox, frameBytes, imageChunks, muxWebp, type WebpFrame } from '../src/engine/webp';
import { animatedMime } from '../src/media/animated';

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('WebP 묶기', () => {
  it('한 장짜리 파일에서 그림 청크만 꺼내고 홀수 길이의 채움 바이트를 지킨다', () => {
    const file = new Uint8Array([
      ...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'),
      ...text('VP8X'), 10, 0, 0, 0, ...Array(10).fill(0),
      ...text('ALPH'), 3, 0, 0, 0, 1, 2, 3, 0,
      ...text('EXIF'), 2, 0, 0, 0, 9, 9,
      ...text('VP8 '), 2, 0, 0, 0, 7, 8,
    ]);
    expect([...imageChunks(file)]).toEqual([...text('ALPH'), 3, 0, 0, 0, 1, 2, 3, 0, ...text('VP8 '), 2, 0, 0, 0, 7, 8]);
    expect(() => imageChunks(new Uint8Array(20))).toThrow();
  });

  it('머리말과 크기가 맞는 움직이는 WebP를 만든다', () => {
    const data = new Uint8Array([...text('VP8 '), 2, 0, 0, 0, 7, 8]);
    const frame: WebpFrame = { data, x: 4, y: 6, w: 300, h: 200, ms: 70000 };
    const parts = muxWebp(1080, 1620, [frame, frame], true);
    const bytes = new Uint8Array(parts.flatMap((p) => [...p]));
    const v = new DataView(bytes.buffer);
    expect(animatedMime(bytes)).toBe('image/webp');
    expect(v.getUint32(4, true)).toBe(bytes.length - 8);
    expect(bytes[20]).toBe(0x12);
    expect(v.getUint16(24, true)).toBe(1079);
    expect(v.getUint16(27, true)).toBe(1619);
    const at = 12 + 18 + 14;
    expect(String.fromCharCode(...bytes.subarray(at, at + 4))).toBe('ANMF');
    expect([bytes[at + 8], bytes[at + 11]]).toEqual([2, 3]);
    expect(v.getUint16(at + 20, true) + (bytes[at + 22] << 16)).toBe(70000);
    expect(bytes.length).toBe(at + 2 * frameBytes(frame));
  });

  it('달라진 부분을 짝수 자리에서 시작하는 사각형으로 감싼다', () => {
    const a = new Uint8ClampedArray(8 * 6 * 4);
    const b = a.slice();
    expect(changedBox(b, a, 8, 6)).toBeNull();
    b[(3 * 8 + 3) * 4] = 9;
    b[(4 * 8 + 6) * 4] = 9;
    expect(changedBox(b, a, 8, 6)).toEqual({ x: 2, y: 2, w: 5, h: 3 });
  });
});

describe('용량을 어림할 프레임 고르기', () => {
  it('짧으면 전부 잰다', () => {
    const s = sampleFrames(['a', 'a', 'b', 'b'], 4, 5, true);
    expect(s).toEqual({ full: [0], delta: [1, 2, 3], cuts: [2] });
  });
  it('길면 일부만 재되 장면이 바뀌는 순간은 따로 잰다', () => {
    const scenes = Array.from({ length: 600 }, (_, i) => (i < 260 ? 'a' : 'b'));
    const s = sampleFrames(scenes, 4, 5, true);
    expect(s.cuts).toEqual([260]);
    expect(s.delta).toContain(260);
    expect(s.delta.length).toBeLessThan(25);
    expect(Math.max(...s.delta)).toBeLessThan(600);
    expect(sampleFrames(scenes, 3, 14, false).delta).not.toContain(260);
  });
});
