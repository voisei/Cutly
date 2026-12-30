import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input } from 'mediabunny';
import { uid } from '../model/factory';
import { gifTime } from '../model/timeline';
import type { Asset, Clip } from '../model/types';
import { animatedMime, decodeAnimated, frameIndexAt, type AnimatedImage } from './animated';

/** 프로젝트(JSON)에 넣을 수 없는 실제 미디어. asset.id로 찾는다. */
export interface Media {
  blob: Blob;
  url: string;
  bitmap?: ImageBitmap;
  animated?: AnimatedImage;
  /** 타임라인에 까는 영상 미리보기 */
  thumbs?: { t: number; image: CanvasImageSource; w: number; h: number }[];
  /** 초당 PEAKS_PER_SEC개의 최대 음량(0~1) */
  peaks?: Float32Array;
}

export const PEAKS_PER_SEC = 40;
const THUMB_H = 72;

const library = new Map<string, Media>();
const listeners = new Set<() => void>();
let version = 0;

export const getMedia = (id: string | null): Media | undefined => (id ? library.get(id) : undefined);
export const libraryVersion = (): number => version;
export const subscribeLibrary = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const changed = () => {
  version++;
  listeners.forEach((fn) => fn());
};

export const openInput = (blob: Blob): Input => new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });

export class ImportError extends Error {}

const loadStill = async (blob: Blob): Promise<ImageBitmap> => {
  try {
    return await createImageBitmap(blob);
  } catch {
    // SVG는 createImageBitmap이 직접 읽지 못한다.
    const img = new Image();
    const url = URL.createObjectURL(blob);
    try {
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || 512;
      const h = img.naturalHeight || 512;
      const k = Math.max(1, 1024 / Math.max(w, h));
      const c = new OffscreenCanvas(Math.round(w * k), Math.round(h * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      return c.transferToImageBitmap();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
};

type Probe = Pick<Asset, 'kind' | 'width' | 'height' | 'duration' | 'hasAudio'>;

const probeTimed = async (blob: Blob): Promise<Probe> => {
  const input = openInput(blob);
  try {
    if (!(await input.canRead())) throw new ImportError('지원하지 않는 파일 형식입니다.');
    const [video, audio, duration] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
      input.computeDuration(),
    ]);
    if (video && !(await video.canDecode())) throw new ImportError('이 브라우저가 재생할 수 없는 영상 코덱입니다.');
    const hasAudio = !!audio && (await audio.canDecode());
    if (!video && !hasAudio) throw new ImportError('재생할 수 있는 영상이나 소리가 없습니다.');
    return {
      kind: video ? 'video' : 'audio',
      width: video ? await video.getDisplayWidth() : 0,
      height: video ? await video.getDisplayHeight() : 0,
      duration,
      hasAudio,
    };
  } finally {
    input.dispose();
  }
};

const makeThumbs = async (media: Media, duration: number): Promise<void> => {
  const input = openInput(media.blob);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return;
    const count = Math.min(40, Math.max(4, Math.ceil(duration / 2)));
    const times = Array.from({ length: count }, (_, i) => (i * duration) / count);
    const thumbs: NonNullable<Media['thumbs']> = [];
    let i = 0;
    for await (const got of new CanvasSink(track, { height: THUMB_H }).canvasesAtTimestamps(times)) {
      if (got) thumbs.push({ t: times[i], image: got.canvas, w: got.canvas.width, h: got.canvas.height });
      i++;
    }
    media.thumbs = thumbs;
    changed();
  } finally {
    input.dispose();
  }
};

const makePeaks = async (media: Media, duration: number): Promise<void> => {
  const input = openInput(media.blob);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return;
    const peaks = new Float32Array(Math.ceil(duration * PEAKS_PER_SEC) + 1);
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const at = Math.floor((timestamp + i / buffer.sampleRate) * PEAKS_PER_SEC);
        const v = Math.abs(data[i]);
        if (at >= 0 && v > peaks[at]) peaks[at] = v;
      }
    }
    media.peaks = peaks;
    changed();
  } finally {
    input.dispose();
  }
};

/** 영상이나 GIF의 한 장면을 원본 크기의 PNG로 꺼낸다. t는 원본 안의 시각 */
export const grabFrame = async (c: Clip, t: number): Promise<Blob> => {
  const media = library.get(c.assetId ?? '')!;
  const png = async (image: CanvasImageSource, w: number, h: number) => {
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d')!.drawImage(image, 0, 0, w, h);
    return canvas.convertToBlob({ type: 'image/png' });
  };
  if (media.animated) {
    const frame = media.animated.frames[frameIndexAt(media.animated.starts, gifTime({ ...c, start: 0, offset: t, speed: 1 }, 0, media.animated.duration))];
    return png(frame, frame.width, frame.height);
  }
  const input = openInput(media.blob);
  try {
    const track = await input.getPrimaryVideoTrack();
    const got = track && (await new CanvasSink(track).getCanvas(Math.max(t, await track.getFirstTimestamp())));
    if (!got) throw new Error('프레임 없음');
    return await png(got.canvas, got.canvas.width, got.canvas.height);
  } finally {
    input.dispose();
  }
};

/** 파일을 해석해 라이브러리에 올리고 메타데이터를 돌려준다. id를 주면 그 id로 되살린다(프로젝트 복원). */
export const loadMedia = async (blob: Blob, name: string, id = uid()): Promise<Asset> => {
  const media: Media = { blob, url: URL.createObjectURL(blob) };
  let probe: Probe;
  try {
    const head = new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer());
    const moving = animatedMime(head);
    if (moving) {
      const animated = await decodeAnimated(new Uint8Array(await blob.arrayBuffer()), moving);
      if (animated && animated.frames.length > 1) media.animated = animated;
    }
    if (media.animated) {
      const { width, height, duration } = media.animated;
      probe = { kind: 'gif', width, height, duration, hasAudio: false };
    } else if (moving || blob.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|svg|avif|gif)$/i.test(name)) {
      try {
        media.bitmap = await loadStill(blob);
      } catch {
        throw new ImportError('이미지를 읽을 수 없습니다.');
      }
      const { width, height } = media.bitmap;
      probe = { kind: 'image', width, height, duration: 0, hasAudio: false };
    } else {
      probe = await probeTimed(blob);
    }
  } catch (e) {
    URL.revokeObjectURL(media.url);
    throw e;
  }
  library.set(id, media);
  changed();
  const warn = (e: unknown) => console.warn(`[${name}] 미리보기 생성 실패`, e);
  if (probe.kind === 'video') makeThumbs(media, probe.duration).catch(warn);
  if (probe.hasAudio) makePeaks(media, probe.duration).catch(warn);
  return { id, name, mime: blob.type, ...probe };
};

export const clearLibrary = (): void => {
  for (const m of library.values()) {
    URL.revokeObjectURL(m.url);
    m.bitmap?.close();
    m.animated?.frames.forEach((f) => f.close());
  }
  library.clear();
  changed();
};
