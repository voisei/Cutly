import { GIFEncoder } from 'gifenc';
import {
  AudioBufferSink,
  AudioBufferSource,
  BufferTarget,
  canEncodeAudio,
  CanvasSink,
  CanvasSource,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  MkvOutputFormat,
  Mp4OutputFormat,
  NullTarget,
  Output,
  Quality,
  WebMOutputFormat,
  type Input,
  type InputVideoTrack,
} from 'mediabunny';
import { getMedia, openInput } from '../media/library';
import { heldSourceTime, isAudible, isLiveAt, liveOf, projectDuration, scenesAt, soundLevel, sourceTime } from '../model/timeline';
import type { Clip, Project } from '../model/types';
import { gifFrame, type GifFrame } from './gif-frame';
import { sampleFrames } from './sample-frames';
import { renderFrame, type Drawable, type VideoFrames } from './render';
import { loadFont } from './text';
import { changedBox, frameBytes, imageChunks, muxWebp, type WebpFrame } from './webp';

export type ExportFormat = 'mp4' | 'webm' | 'gif' | 'webp' | 'png';

export interface ExportOptions {
  format: ExportFormat;
  /** 움직임 없이 at 시각의 장면 한 장만 저장한다. */
  still: boolean;
  /** 결과물의 긴 변(px) */
  longSide: number;
  fps: number;
  quality: 'medium' | 'high' | 'very-high';
  /** 한 장으로 저장할 시각 */
  at: number;
}

export interface ExportResult {
  blob: Blob;
  extension: string;
  /** 사용자에게 알려야 할 제약 */
  note: string | null;
}

export const outputSize = (p: Project, longSide: number, even: boolean): { w: number; h: number } => {
  const k = longSide / Math.max(p.width, p.height);
  const fit = (n: number) => (even ? Math.max(2, Math.round((n * k) / 2) * 2) : Math.max(1, Math.round(n * k)));
  return { w: fit(p.width), h: fit(p.height) };
};

/**
 * 색 정보가 없는 영상은 <video>가 720p 미만이면 BT.601, 이상이면 BT.709로 읽지만 WebCodecs는 늘 709로 읽는다.
 * 그대로 두면 미리보기와 결과물의 색이 달라지므로 같은 규칙을 알려 준다.
 */
const matchVideoElementColors = async (track: InputVideoTrack): Promise<void> => {
  const config = await track.getDecoderConfig();
  if (!config || config.colorSpace?.matrix || (await track.getCodedHeight()) >= 720) return;
  const sd: VideoDecoderConfig = {
    ...config,
    colorSpace: { primaries: 'smpte170m', transfer: 'smpte170m', matrix: 'smpte170m', fullRange: false },
  };
  track.getDecoderConfig = async () => sd;
};

const WEBP_QUALITY: Record<ExportOptions['quality'], number> = { medium: 0.6, high: 0.8, 'very-high': 0.92 };

const toWebp = async (canvas: OffscreenCanvas, quality: ExportOptions['quality']): Promise<Blob> => {
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: WEBP_QUALITY[quality] });
  // WebP를 못 만드는 브라우저는 말없이 PNG를 돌려준다.
  if (blob.type !== 'image/webp') throw new Error('이 브라우저는 WebP로 저장할 수 없습니다. 최신 Chrome이나 Edge에서 열어 주세요.');
  return blob;
};

const throwIfAborted = (signal: AbortSignal): void => signal.throwIfAborted();

/** 화면이 멈추지 않게 메인 스레드를 양보한다. setTimeout과 달리 백그라운드 탭에서도 느려지지 않는다. */
const makeBreather = (): (() => Promise<void>) => {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < 24) return;
    await new Promise<void>((ok) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        ok();
      };
      port2.postMessage(0);
    });
    last = performance.now();
  };
};

/** 영상 클립의 프레임을 시간 순서대로 정확히 디코딩한다. */
class VideoReader {
  private open = new Map<string, { input: Input; frames: AsyncGenerator<{ canvas: Drawable['image'] } | null> }>();
  private current = new Map<string, Drawable>();

  constructor(
    private project: Project,
    private times: number[],
  ) {}

  async advance(t: number): Promise<void> {
    for (const c of this.project.clips) {
      if (c.type !== 'video') continue;
      if (!isLiveAt(this.project, c, t)) {
        if (this.open.has(c.id) && t >= liveOf(this.project, c).to - 1e-4) this.close(c.id);
        continue;
      }
      if (!this.open.has(c.id)) await this.start(c);
      const got = (await this.open.get(c.id)!.frames.next()).value;
      if (got) {
        const image = got.canvas as HTMLCanvasElement;
        this.current.set(c.id, { image, w: image.width, h: image.height });
      }
    }
  }

  private async start(c: Clip): Promise<void> {
    const input = openInput(getMedia(c.assetId)!.blob);
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('영상 트랙을 찾을 수 없습니다.');
    await matchVideoElementColors(track);
    // 첫 프레임이 0초보다 늦게 시작하는 파일에서도 앞부분이 비지 않게 한다.
    const first = Math.max(0, await track.getFirstTimestamp());
    const wanted = this.times.filter((t) => isLiveAt(this.project, c, t)).map((t) => Math.max(first, heldSourceTime(this.project, c, t)));
    this.open.set(c.id, { input, frames: new CanvasSink(track, { poolSize: 2 }).canvasesAtTimestamps(wanted) });
  }

  private close(id: string): void {
    const o = this.open.get(id);
    if (!o) return;
    void o.frames.return(undefined);
    o.input.dispose();
    this.open.delete(id);
    this.current.delete(id);
  }

  frame: VideoFrames = (c) => this.current.get(c.id) ?? null;

  dispose(): void {
    for (const id of [...this.open.keys()]) this.close(id);
  }
}

const SAMPLE_RATE = 48000;

/** 클립이 쓰는 구간만 디코딩해 하나의 버퍼로 잇는다. */
const readAudio = async (c: Clip, start: number, end: number): Promise<AudioBuffer | null> => {
  const input = openInput(getMedia(c.assetId)!.blob);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;
    // 전환 때문에 원본의 시작보다 앞을 가리키면 그만큼은 소리가 없다.
    const from = sourceTime(c, start);
    const to = sourceTime(c, end);
    let out: AudioBuffer | null = null;
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(Math.max(0, from), to)) {
      out ??= new AudioBuffer({
        numberOfChannels: Math.min(2, buffer.numberOfChannels),
        length: Math.max(1, Math.ceil((to - from) * buffer.sampleRate)),
        sampleRate: buffer.sampleRate,
      });
      const at = Math.round((timestamp - from) * buffer.sampleRate);
      const skip = Math.max(0, -at);
      if (skip >= buffer.length || at >= out.length) continue;
      for (let ch = 0; ch < out.numberOfChannels; ch++) {
        out.copyToChannel(buffer.getChannelData(ch).subarray(skip), ch, Math.max(0, at));
      }
    }
    return out;
  } finally {
    input.dispose();
  }
};

const mixAudio = async (p: Project, duration: number, signal: AbortSignal): Promise<AudioBuffer | null> => {
  const clips = p.clips.filter((c) => isAudible(p, c));
  if (!clips.length) return null;
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  for (const c of clips) {
    throwIfAborted(signal);
    const live = liveOf(p, c);
    const from = Math.max(0, live.from);
    const span = live.to - from;
    const buffer = await readAudio(c, from, live.to);
    if (!buffer) continue;
    const src = new AudioBufferSourceNode(ctx, { buffer, playbackRate: c.speed });
    const steps = Math.max(2, Math.ceil(span * 60) + 1);
    const curve = Float32Array.from({ length: steps }, (_, i) => c.volume * soundLevel(p, c, from + (span * i) / (steps - 1)));
    const gain = new GainNode(ctx, { gain: curve[0] });
    if (curve.some((v) => v !== curve[0])) gain.gain.setValueCurveAtTime(curve, from, span);
    src.connect(gain).connect(ctx.destination);
    src.start(from);
    src.stop(live.to);
  }
  return ctx.startRendering();
};

/** MP4 소리는 AAC여야 어디서나 재생된다. 브라우저에 AAC 인코더가 없으면 소프트웨어 인코더를 받아 온다. */
const pickAudioCodec = async (mp4: boolean) => {
  if (mp4 && !(await canEncodeAudio('aac'))) {
    try {
      (await import('@mediabunny/aac-encoder')).registerAacEncoder();
    } catch (e) {
      console.warn('AAC 인코더를 불러오지 못했습니다.', e);
    }
  }
  return getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus', 'vorbis'], {
    numberOfChannels: 2,
    sampleRate: SAMPLE_RATE,
  });
};

type Progress = (ratio: number) => void;
type Job = {
  p: Project;
  opts: ExportOptions;
  times: number[];
  canvas: OffscreenCanvas;
  draw: (t: number) => Promise<void>;
  signal: AbortSignal;
  progress: Progress;
};

const pickVideoCodec = async (opts: ExportOptions, canvas: OffscreenCanvas) => {
  const mp4 = opts.format === 'mp4';
  const codec = await getFirstEncodableVideoCodec(mp4 ? ['avc', 'hevc', 'vp9', 'av1'] : ['vp9', 'vp8', 'av1'], {
    width: canvas.width,
    height: canvas.height,
    quality: new Quality(opts.quality),
  });
  if (!codec) throw new Error('이 브라우저는 영상 인코딩을 지원하지 않습니다. 최신 Chrome이나 Edge에서 열어 주세요.');
  return codec;
};

const exportVideo = async ({ p, opts, times, canvas, draw, signal, progress }: Job): Promise<ExportResult> => {
  const mp4 = opts.format === 'mp4';
  const quality = new Quality(opts.quality);
  const codec = await pickVideoCodec(opts, canvas);
  const notes: string[] = [];
  if (mp4 && codec !== 'avc') notes.push('H.264를 쓸 수 없어 다른 코덱으로 저장했습니다. 일부 플레이어에서 안 열릴 수 있습니다.');

  const output = new Output({
    format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  try {
    const video = new CanvasSource(canvas, { codec, quality });
    output.addVideoTrack(video, { frameRate: opts.fps });
    const mixed = await mixAudio(p, times.length / opts.fps, signal);
    let audio: AudioBufferSource | null = null;
    if (mixed) {
      const audioCodec = await pickAudioCodec(mp4);
      if (audioCodec) {
        audio = new AudioBufferSource({ codec: audioCodec, quality: new Quality('high') });
        output.addAudioTrack(audio);
        if (mp4 && audioCodec !== 'aac') notes.push('소리가 Opus로 저장되어 일부 플레이어에서 안 들릴 수 있습니다.');
      } else notes.push('이 브라우저가 소리 인코딩을 지원하지 않아 소리 없이 저장했습니다.');
    }
    await output.start();
    const audioDone = audio && mixed ? audio.add(mixed) : Promise.resolve();
    // 프레임 루프가 먼저 실패해도 처리되지 않은 거부가 남지 않게 한다.
    audioDone.catch(() => {});
    const breathe = makeBreather();
    for (let i = 0; i < times.length; i++) {
      throwIfAborted(signal);
      await draw(times[i]);
      await video.add(i / opts.fps, 1 / opts.fps);
      progress((i + 1) / times.length);
      await breathe();
    }
    await audioDone;
    await output.finalize();
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw e;
  }
  const type = mp4 ? 'video/mp4' : 'video/webm';
  return {
    blob: new Blob([output.target.buffer!], { type }),
    extension: opts.format,
    note: notes.length ? notes.join(' ') : null,
  };
};

const gifDelta = (rgba: Uint8ClampedArray, prev: Uint8ClampedArray | null, clear: boolean, delay: number): GifFrame | null =>
  clear && prev && equal(rgba, prev) ? null : gifFrame(rgba, clear ? null : prev, delay);

const writeGif = (enc: ReturnType<typeof GIFEncoder>, f: GifFrame, w: number, h: number, clear: boolean): void =>
  enc.writeFrame(f.index, w, h, {
    palette: f.palette,
    transparent: true,
    transparentIndex: f.transparentIndex,
    delay: f.delay * 10,
    repeat: 0,
    dispose: clear ? 2 : 1,
  });

/** 앞 프레임과 달라진 부분만 잘라 인코딩한다. 같으면 null. */
const webpDelta = async (
  canvas: OffscreenCanvas,
  rgba: Uint8ClampedArray,
  prev: Uint8ClampedArray | null,
  quality: ExportOptions['quality'],
  ms: number,
): Promise<WebpFrame | null> => {
  const { width, height } = canvas;
  const box = prev ? changedBox(rgba, prev, width, height) : { x: 0, y: 0, w: width, h: height };
  if (!box) return null;
  const part = new OffscreenCanvas(box.w, box.h);
  part.getContext('2d')!.drawImage(canvas, -box.x, -box.y);
  const file = await (await toWebp(part, quality)).arrayBuffer();
  return { ...box, ms, data: imageChunks(new Uint8Array(file)) };
};

const exportWebp = async ({ p, opts, times, canvas, draw, signal, progress }: Job): Promise<ExportResult> => {
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const frames: WebpFrame[] = [];
  const breathe = makeBreather();
  let prev: Uint8ClampedArray | null = null;
  for (let i = 0; i < times.length; i++) {
    throwIfAborted(signal);
    await draw(times[i]);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const ms = Math.round(((i + 1) * 1000) / opts.fps) - Math.round((i * 1000) / opts.fps);
    const frame = await webpDelta(canvas, rgba, prev, opts.quality, ms);
    if (frame) frames.push(frame);
    else frames[frames.length - 1].ms += ms;
    prev = rgba;
    progress((i + 1) / times.length);
    await breathe();
  }
  const blob = new Blob(muxWebp(width, height, frames, p.background === null), { type: 'image/webp' });
  return { blob, extension: 'webp', note: null };
};

const exportGif = async ({ p, opts, times, canvas, draw, signal, progress }: Job): Promise<ExportResult> => {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const { width, height } = canvas;
  const enc = GIFEncoder({ initialCapacity: width * height });
  const clear = p.background === null;
  const breathe = makeBreather();
  let prev: Uint8ClampedArray | null = null;
  let pending: GifFrame | null = null;
  const flush = () => pending && writeGif(enc, pending, width, height, clear);
  for (let i = 0; i < times.length; i++) {
    throwIfAborted(signal);
    await draw(times[i]);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    // GIF 시간 단위는 1/100초라, 누적 오차가 없도록 차이로 계산한다.
    const delay = Math.round(((i + 1) * 100) / opts.fps) - Math.round((i * 100) / opts.fps);
    const frame = gifDelta(rgba, prev, clear, delay);
    if (frame) {
      flush();
      pending = frame;
    } else if (pending) pending.delay += delay;
    prev = rgba;
    progress((i + 1) / times.length);
    await breathe();
  }
  flush();
  enc.finish();
  return { blob: new Blob([enc.bytes()], { type: 'image/gif' }), extension: 'gif', note: null };
};

const equal = (a: Uint8ClampedArray, b: Uint8ClampedArray): boolean => {
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length / 4);
  const y = new Uint32Array(b.buffer, b.byteOffset, b.length / 4);
  return x.every((v, i) => v === y[i]);
};

const isVideo = (f: ExportFormat): boolean => f === 'mp4' || f === 'webm';

/** 그릴 준비를 마친 캔버스를 넘겨 주고, 끝나면 정리한다. */
const withRenderer = async <T>(
  p: Project,
  opts: ExportOptions,
  times: number[],
  use: (canvas: OffscreenCanvas, draw: (t: number) => Promise<void>) => Promise<T>,
): Promise<T> => {
  await Promise.all(p.clips.filter((c) => c.text).map((c) => loadFont(c.text!)));
  const { w, h } = outputSize(p, opts.longSide, isVideo(opts.format));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: !isVideo(opts.format) && !opts.still })!;
  const reader = new VideoReader(p, times);
  try {
    return await use(canvas, async (t) => {
      await reader.advance(t);
      renderFrame(ctx, p, t, reader.frame, w / p.width);
    });
  } finally {
    reader.dispose();
  }
};

const frameTimes = (p: Project, opts: ExportOptions): number[] => {
  const duration = projectDuration(p);
  if (duration <= 0) throw new Error('타임라인이 비어 있습니다.');
  if (opts.still) return [Math.min(opts.at, duration - 1e-3)];
  return Array.from({ length: Math.max(1, Math.round(duration * opts.fps)) }, (_, i) => i / opts.fps);
};

export const exportProject = async (
  p: Project,
  opts: ExportOptions,
  progress: Progress,
  signal: AbortSignal,
): Promise<ExportResult> => {
  const times = frameTimes(p, opts);
  return withRenderer(p, opts, times, async (canvas, draw) => {
    if (opts.still) {
      await draw(times[0]);
      const webp = opts.format === 'webp';
      const blob = await (webp ? toWebp(canvas, opts.quality) : canvas.convertToBlob({ type: 'image/png' }));
      progress(1);
      return { blob, extension: webp ? 'webp' : 'png', note: null };
    }
    const job: Job = { p, opts, times, canvas, draw, signal, progress };
    return opts.format === 'gif' ? exportGif(job) : opts.format === 'webp' ? exportWebp(job) : exportVideo(job);
  });
};

/** 소리의 초당 바이트. AAC와 Opus 모두 'high'는 128kbps */
const AUDIO_RATE = 16_000;
const KEY_EVERY = 2;

/**
 * 결과물의 예상 크기(바이트). 군데군데 몇 프레임만 실제로 인코딩해 보고 전체로 늘려 계산한다.
 * 짧으면 전부 인코딩하므로 거의 정확하다.
 */
export const estimateSize = async (p: Project, opts: ExportOptions, signal: AbortSignal): Promise<number> => {
  if (opts.still) return (await exportProject(p, opts, () => {}, signal)).blob.size;
  const all = frameTimes(p, opts);
  const scenes = all.map((t) => scenesAt(p, t).map((s) => s.clip.id).join());
  const { full, delta, cuts } = isVideo(opts.format) ? sampleFrames(scenes, 6, 8, false) : sampleFrames(scenes, 4, 5, true);
  const wanted = [...new Set([...full, ...delta, ...delta.map((i) => i - 1)])].sort((a, b) => a - b);
  const times = wanted.map((i) => all[i]);
  const breathe = makeBreather();
  const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

  return withRenderer(p, opts, times, async (canvas, draw) => {
    if (isVideo(opts.format)) {
      const sizes: number[] = [];
      const output = new Output({ format: new MkvOutputFormat(), target: new NullTarget() });
      const video = new CanvasSource(canvas, {
        codec: await pickVideoCodec(opts, canvas),
        quality: new Quality(opts.quality),
        keyFrameInterval: 1e6,
        onEncodedPacket: (packet) => void sizes.push(packet.byteLength),
      });
      output.addVideoTrack(video, { frameRate: opts.fps });
      try {
        await output.start();
        for (let n = 0; n < times.length; n++) {
          throwIfAborted(signal);
          await draw(times[n]);
          await video.add(n / opts.fps, 1 / opts.fps, { keyFrame: full.includes(wanted[n]) });
          await breathe();
        }
        await output.finalize();
      } catch (e) {
        if (output.state !== 'finalized') await output.cancel().catch(() => {});
        throw e;
      }
      const key = mean(sizes.filter((_, n) => full.includes(wanted[n])));
      const rest = mean(sizes.filter((_, n) => !full.includes(wanted[n])));
      // 다 재어 봤으면 장면이 바뀐 프레임은 이미 rest에 들어 있다. 아니면 키 프레임만큼 크다고 본다.
      const big = Math.ceil(all.length / (KEY_EVERY * opts.fps)) + (times.length < all.length ? cuts.length : 0);
      const audio = p.clips.some((c) => isAudible(p, c)) ? AUDIO_RATE * projectDuration(p) : 0;
      return big * key + Math.max(0, all.length - big) * rest + audio;
    }

    const ctx = canvas.getContext('2d')!;
    const { width, height } = canvas;
    const clear = p.background === null;
    const measure = async (rgba: Uint8ClampedArray, before: Uint8ClampedArray | null): Promise<number> => {
      if (opts.format === 'webp') {
        const f = await webpDelta(canvas, rgba, before, opts.quality, 0);
        return f ? frameBytes(f) : 0;
      }
      const f = gifDelta(rgba, before, clear, 0);
      if (!f) return 0;
      const enc = GIFEncoder();
      writeGif(enc, f, width, height, clear);
      return enc.bytes().length;
    };
    const cut = new Set(cuts);
    const usual: number[] = [];
    const changed: number[] = [];
    let first = 0;
    let prev: { i: number; rgba: Uint8ClampedArray } | null = null;
    for (const i of wanted) {
      throwIfAborted(signal);
      await draw(all[i]);
      const rgba = ctx.getImageData(0, 0, width, height).data;
      if (i === 0) first = await measure(rgba, null);
      else if (delta.includes(i) && prev?.i === i - 1) (cut.has(i) ? changed : usual).push(await measure(rgba, prev.rgba));
      prev = { i, rgba };
      await breathe();
    }
    return first + mean(changed) * cuts.length + mean(usual) * (all.length - 1 - cuts.length);
  });
};

declare global {
  interface Window {
    /** 다운로드를 직접 처리하는 환경(샌드박스 iframe 등)에 앱을 넣을 때 쓴다. */
    cutlyHost?: { save(blob: Blob, filename: string): Promise<void> };
  }
}

export const saveBlob = async (blob: Blob, filename: string): Promise<void> => {
  if (window.cutlyHost) return window.cutlyHost.save(blob, filename);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
