import { decompressFrames, parseGIF } from 'gifuct-js';

/** 디코딩이 끝난 움직이는 이미지. frames[i]는 starts[i]초부터 보인다. */
export interface AnimatedImage {
  width: number;
  height: number;
  frames: ImageBitmap[];
  starts: number[];
  duration: number;
}

/** 프레임을 통째로 메모리에 올리므로, 이 크기를 넘으면 해상도를 낮춰 보관한다. */
const MEMORY_BUDGET = 384 * 1024 * 1024;

/** 브라우저들은 10ms 이하 딜레이를 100ms로 취급한다. 똑같이 맞춰야 원본과 같은 속도로 보인다. */
export const normalizeDelay = (ms: number): number => (ms <= 10 ? 100 : ms);

const ascii = (b: Uint8Array, at: number, len: number): string => String.fromCharCode(...b.subarray(at, at + len));

/** 움직일 수 있는 형식인지 파일 헤더만 보고 판단한다. */
export const animatedMime = (b: Uint8Array): 'image/gif' | 'image/webp' | 'image/png' | null => {
  if (ascii(b, 0, 4) === 'GIF8') return 'image/gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    // VP8X 헤더의 애니메이션 플래그
    return ascii(b, 12, 4) === 'VP8X' && (b[20] & 0x02) !== 0 ? 'image/webp' : null;
  }
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let at = 8;
    while (at + 8 <= b.length) {
      const type = ascii(b, at + 4, 4);
      if (type === 'acTL') return 'image/png';
      if (type === 'IDAT') return null;
      at += 12 + view.getUint32(at);
    }
  }
  return null;
};

const shrinkFor = (w: number, h: number, count: number): number =>
  Math.min(1, Math.sqrt(MEMORY_BUDGET / (w * h * 4 * count)));

const pack = (width: number, height: number, frames: ImageBitmap[], delays: number[]): AnimatedImage => {
  const starts: number[] = [];
  let t = 0;
  for (const d of delays) {
    starts.push(t / 1000);
    t += normalizeDelay(d);
  }
  return { width, height, frames, starts, duration: t / 1000 };
};

const toBitmap = (src: ImageBitmapSource, w: number, h: number, k: number): Promise<ImageBitmap> =>
  k < 1
    ? createImageBitmap(src, {
        resizeWidth: Math.max(1, Math.round(w * k)),
        resizeHeight: Math.max(1, Math.round(h * k)),
        resizeQuality: 'medium',
      })
    : createImageBitmap(src);

const decodeWithBrowser = async (bytes: Uint8Array<ArrayBuffer>, mime: string): Promise<AnimatedImage> => {
  const decoder = new ImageDecoder({ data: bytes, type: mime, preferAnimation: true });
  try {
    await decoder.tracks.ready;
    await decoder.completed;
    const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
    const frames: ImageBitmap[] = [];
    const delays: number[] = [];
    let width = 0;
    let height = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      width = image.displayWidth;
      height = image.displayHeight;
      frames.push(await toBitmap(image, width, height, shrinkFor(width, height, count)));
      delays.push((image.duration ?? 0) / 1000);
      image.close();
    }
    return pack(width, height, frames, delays);
  } finally {
    decoder.close();
  }
};

/** ImageDecoder가 없는 브라우저(Safari 등)용. GIF만 읽을 수 있다. */
export const decodeGifInScript = async (bytes: Uint8Array<ArrayBuffer>): Promise<AnimatedImage> => {
  const gif = parseGIF(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const parts = decompressFrames(gif, true);
  const { width, height } = gif.lsd;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const patch = new OffscreenCanvas(1, 1);
  const pctx = patch.getContext('2d')!;
  const k = shrinkFor(width, height, parts.length);
  const frames: ImageBitmap[] = [];
  for (const f of parts) {
    const { left, top, width: w, height: h } = f.dims;
    const before = f.disposalType === 3 ? ctx.getImageData(0, 0, width, height) : null;
    patch.width = w;
    patch.height = h;
    pctx.putImageData(new ImageData(new Uint8ClampedArray(f.patch), w, h), 0, 0);
    ctx.drawImage(patch, left, top);
    frames.push(await toBitmap(canvas, width, height, k));
    if (f.disposalType === 2) ctx.clearRect(left, top, w, h);
    else if (before) ctx.putImageData(before, 0, 0);
  }
  return pack(width, height, frames, parts.map((f) => f.delay));
};

export const decodeAnimated = async (bytes: Uint8Array<ArrayBuffer>, mime: string): Promise<AnimatedImage | null> => {
  if (typeof ImageDecoder !== 'undefined' && (await ImageDecoder.isTypeSupported(mime))) {
    return decodeWithBrowser(bytes, mime);
  }
  return mime === 'image/gif' ? decodeGifInScript(bytes) : null;
};

export const frameIndexAt = (starts: number[], t: number): number => {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= t + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};
