import { applyPalette, quantize, type Palette } from 'gifenc';

export interface GifFrame {
  index: Uint8Array;
  palette: Palette;
  transparentIndex: number;
  /** 1/100초 */
  delay: number;
}

/**
 * 한 프레임을 256색으로 줄인다. prev가 있으면 바뀐 픽셀만 담는다.
 * 정지 이미지 위에서 GIF만 움직이는 경우 용량이 크게 줄고, 색도 움직이는 부분에 집중된다.
 * 바뀐 픽셀이 없으면 null.
 */
export const gifFrame = (
  rgba: Uint8ClampedArray,
  prev: Uint8ClampedArray | null,
  delay: number,
): GifFrame | null => {
  const now32 = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4);
  const prev32 = prev ? new Uint32Array(prev.buffer, prev.byteOffset, prev.length / 4) : null;
  const picked = new Uint32Array(now32.length);
  const where = new Uint32Array(now32.length);
  let n = 0;
  for (let i = 0; i < now32.length; i++) {
    if (rgba[i * 4 + 3] < 128 || (prev32 && prev32[i] === now32[i])) continue;
    picked[n] = now32[i];
    where[n++] = i;
  }
  if (prev && n === 0) return null;
  const compact = new Uint8Array(picked.buffer, 0, n * 4);
  const palette: Palette = n ? quantize(compact, 255, { format: 'rgb565' }) : [];
  const transparentIndex = palette.length;
  const index = new Uint8Array(now32.length).fill(transparentIndex);
  if (n) {
    const mapped = applyPalette(compact, palette, 'rgb565');
    for (let i = 0; i < n; i++) index[where[i]] = mapped[i];
  }
  palette.push([0, 0, 0]);
  return { index, palette, transparentIndex, delay };
};
