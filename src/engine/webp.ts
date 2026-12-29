/** 움직이는 WebP 묶기. 프레임 하나하나는 브라우저의 WebP 인코더가 만들고, 여기서는 하나의 파일로 잇는다. */

export interface WebpFrame {
  /** VP8/VP8L(와 ALPH) 청크 */
  data: Uint8Array<ArrayBuffer>;
  x: number;
  y: number;
  w: number;
  h: number;
  ms: number;
}

const tag = (b: Uint8Array, at: number): string => String.fromCharCode(...b.subarray(at, at + 4));

/** 한 장짜리 WebP 파일에서 그림 데이터 청크만 꺼낸다. */
export const imageChunks = (file: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  if (tag(file, 0) !== 'RIFF' || tag(file, 8) !== 'WEBP') throw new Error('WebP 데이터가 아닙니다.');
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const parts: Uint8Array[] = [];
  for (let at = 12; at + 8 <= file.length; ) {
    const size = 8 + view.getUint32(at + 4, true);
    const end = at + size + (size % 2);
    if (['ALPH', 'VP8 ', 'VP8L'].includes(tag(file, at))) parts.push(file.subarray(at, end));
    at = end;
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let n = 0;
  for (const p of parts) {
    out.set(p, n);
    n += p.length;
  }
  return out;
};

const FRAME_HEADER = 24;
/** 파일에서 프레임 하나가 차지하는 크기 */
export const frameBytes = (f: WebpFrame): number => FRAME_HEADER + f.data.length;

const chunk = (name: string, size: number, write: (v: DataView) => void): Uint8Array<ArrayBuffer> => {
  const b = new Uint8Array(8 + size);
  const v = new DataView(b.buffer);
  for (let i = 0; i < 4; i++) b[i] = name.charCodeAt(i);
  v.setUint32(4, size, true);
  write(v);
  return b;
};
const u24 = (v: DataView, at: number, n: number): void => {
  v.setUint16(at, n & 0xffff, true);
  v.setUint8(at + 2, n >>> 16);
};

export const muxWebp = (w: number, h: number, frames: WebpFrame[], alpha: boolean): Uint8Array<ArrayBuffer>[] => {
  const parts = [
    chunk('VP8X', 10, (v) => {
      v.setUint8(8, 0x02 | (alpha ? 0x10 : 0));
      u24(v, 12, w - 1);
      u24(v, 15, h - 1);
    }),
    // 배경은 투명, 반복은 무한(0)
    chunk('ANIM', 6, () => {}),
  ];
  for (const f of frames) {
    const head = chunk('ANMF', 16, (v) => {
      v.setUint32(4, 16 + f.data.length, true);
      u24(v, 8, f.x / 2);
      u24(v, 11, f.y / 2);
      u24(v, 14, f.w - 1);
      u24(v, 17, f.h - 1);
      u24(v, 20, f.ms);
      // 아래 그림과 섞지 않고 덮어쓴다.
      v.setUint8(23, 0x02);
    });
    parts.push(head, f.data);
  }
  const size = parts.reduce((n, p) => n + p.length, 0);
  const riff = new Uint8Array(12);
  riff.set([...'RIFF'].map((c) => c.charCodeAt(0)));
  new DataView(riff.buffer).setUint32(4, 4 + size, true);
  riff.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8);
  return [riff, ...parts];
};

/** 두 프레임에서 달라진 부분을 감싸는 사각형. 같으면 null. WebP 규격상 x, y는 짝수여야 한다. */
export const changedBox = (
  now: Uint8ClampedArray,
  prev: Uint8ClampedArray,
  w: number,
  h: number,
): { x: number; y: number; w: number; h: number } | null => {
  const a = new Uint32Array(now.buffer, now.byteOffset, w * h);
  const b = new Uint32Array(prev.buffer, prev.byteOffset, w * h);
  let first = 0;
  while (first < a.length && a[first] === b[first]) first++;
  if (first === a.length) return null;
  let last = a.length - 1;
  while (a[last] === b[last]) last--;
  const top = Math.floor(first / w);
  const bottom = Math.floor(last / w);
  let l = w;
  let r = -1;
  for (let y = top; y <= bottom; y++) {
    const row = y * w;
    for (let x = 0; x < l; x++) if (a[row + x] !== b[row + x]) l = x;
    for (let x = w - 1; x > r; x--) if (a[row + x] !== b[row + x]) r = x;
  }
  const x = l - (l % 2);
  const y = top - (top % 2);
  return { x, y, w: r + 1 - x, h: bottom + 1 - y };
};
