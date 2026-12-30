import { NO_FILTERS, NO_FX } from './catalog';
import type { Asset, Clip, ClipType, Project, TextStyle, Track, TrackKind } from './types';

export const uid = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const DEFAULT_STILL_DURATION = 5;

export const makeTrack = (kind: TrackKind): Track => ({
  id: uid(),
  kind,
  hidden: false,
  muted: false,
  locked: false,
});

export const makeProject = (): Project => ({
  version: 1,
  name: '새 프로젝트',
  width: 1280,
  height: 720,
  fps: 30,
  background: '#000000',
  autoCanvas: true,
  assets: [],
  tracks: [makeTrack('visual'), makeTrack('visual'), makeTrack('audio')],
  clips: [],
});

export const defaultText = (): TextStyle => ({
  content: '텍스트를 입력하세요',
  font: 'Jua',
  size: 72,
  bold: false,
  italic: false,
  align: 'center',
  color: '#ffffff',
  strokeColor: '#000000',
  strokeWidth: 0,
  background: null,
  shadow: true,
  letterSpacing: 0,
  lineHeight: 1.25,
  color2: null,
  glow: null,
});

export const makeClip = (
  type: ClipType,
  trackId: string,
  start: number,
  duration: number,
  extra: Partial<Clip> = {},
): Clip => ({
  id: uid(),
  trackId,
  type,
  assetId: null,
  start,
  duration,
  offset: 0,
  speed: 1,
  transform: { position: [0, 0], scale: [1, 1], rotation: [0], opacity: [1] },
  keyframes: {},
  flipX: false,
  flipY: false,
  crop: { l: 0, t: 0, r: 0, b: 0 },
  filters: { ...NO_FILTERS },
  blend: 'source-over',
  fadeIn: 0,
  fadeOut: 0,
  volume: 1,
  gifMode: 'loop',
  gifReverse: false,
  text: null,
  fill: null,
  fx: { ...NO_FX },
  frame: { shape: 'rect', radius: 0, border: 0, borderColor: '#ffffff', shadow: 0 },
  transition: null,
  animIn: null,
  animOut: null,
  animLoop: null,
  ...extra,
});

/** 예전 버전으로 저장한 프로젝트에 새로 생긴 속성을 채운다. */
export const upgradeProject = (p: Project): Project => ({
  ...p,
  clips: p.clips.map((c) => {
    const base = makeClip(c.type, c.trackId, c.start, c.duration);
    return {
      ...base,
      ...c,
      filters: { ...base.filters, ...c.filters },
      fx: { ...base.fx, ...c.fx },
      frame: { ...base.frame, ...c.frame },
      text: c.text && { ...defaultText(), ...c.text },
    };
  }),
});

export const trackKindFor = (type: ClipType): TrackKind => (type === 'audio' ? 'audio' : 'visual');

/** 길이가 정해진 소스(영상/음악)인지. 이미지·GIF·텍스트는 원하는 만큼 늘릴 수 있다. */
export const isBounded = (type: ClipType): boolean => type === 'video' || type === 'audio';

/** 클립 안에서 시간이 흐르는 소스인지. 아니면 offset이 의미가 없다. */
export const hasClock = (type: ClipType): boolean => type === 'gif' || isBounded(type);

/** 화면 위에서 옮기고 크기를 바꿀 수 있는 클립인지 */
export const isPlaced = (type: ClipType): boolean => type !== 'audio' && type !== 'adjust';

export const initialDuration = (asset: Asset): number =>
  isBounded(asset.kind) ? asset.duration : DEFAULT_STILL_DURATION;
