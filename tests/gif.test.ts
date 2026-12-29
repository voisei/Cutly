import { describe, expect, it } from 'vitest';
import { gifFrame } from '../src/engine/gif-frame';
import { animatedMime, frameIndexAt, normalizeDelay } from '../src/media/animated';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

describe('움직이는 이미지 판별', () => {
  it('GIF, 움직이는 WebP, APNG만 골라낸다', () => {
    const png = [0x89, ...'PNG\r\n\x1a\n'].map((c) => (typeof c === 'string' ? c.charCodeAt(0) : c));
    const ihdr = [0, 0, 0, 1, ...[...'IHDR'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0, 0];
    expect(animatedMime(bytes('GIF89a'))).toBe('image/gif');
    expect(animatedMime(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, 0x12]))).toBe('image/webp');
    expect(animatedMime(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, 0x10]))).toBeNull();
    expect(animatedMime(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ', [10, 0, 0, 0, 0xff]))).toBeNull();
    expect(animatedMime(bytes(png, ihdr, [0, 0, 0, 8], 'acTL', [0, 0]))).toBe('image/png');
    expect(animatedMime(bytes(png, ihdr, [0, 0, 0, 8], 'IDAT', [0, 0]))).toBeNull();
    expect(animatedMime(bytes('hello'))).toBeNull();
  });
});

it('브라우저처럼 너무 짧은 딜레이는 100ms로 본다', () => {
  expect([0, 10, 20, 70].map(normalizeDelay)).toEqual([100, 100, 20, 70]);
});

it('시각에 맞는 프레임을 찾는다', () => {
  const starts = [0, 0.1, 0.4, 0.5];
  expect([0, 0.05, 0.1, 0.39, 0.45, 9].map((t) => frameIndexAt(starts, t))).toEqual([0, 0, 1, 1, 2, 3]);
});

describe('GIF 프레임 만들기', () => {
  const red = [255, 0, 0, 255];
  const blue = [0, 0, 255, 255];
  it('이전 프레임과 같은 픽셀은 투명으로 비워 둔다', () => {
    const a = new Uint8ClampedArray([...red, ...red, ...red]);
    const b = new Uint8ClampedArray([...red, ...blue, ...red]);
    const f = gifFrame(b, a, 5)!;
    expect([...f.index].map((i) => i === f.transparentIndex)).toEqual([true, false, true]);
    const [r, , bl] = f.palette[f.index[1]];
    expect(bl).toBeGreaterThan(200);
    expect(r).toBeLessThan(40);
    expect(gifFrame(a, a, 5)).toBeNull();
  });
  it('투명한 픽셀은 투명으로 저장하고, 완전히 빈 화면도 프레임이 된다', () => {
    const f = gifFrame(new Uint8ClampedArray([...red, 0, 0, 0, 0]), null, 5)!;
    expect([...f.index].map((i) => i === f.transparentIndex)).toEqual([false, true]);
    expect(gifFrame(new Uint8ClampedArray(8), null, 5)).not.toBeNull();
  });
});
