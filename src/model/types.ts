export type AssetKind = 'image' | 'gif' | 'video' | 'audio';
export type ClipType = AssetKind | 'text';
export type TrackKind = 'visual' | 'audio';

/** 미디어 파일의 메타데이터. 실제 픽셀/바이트는 media/library.ts가 들고 있다. */
export interface Asset {
  id: string;
  kind: AssetKind;
  name: string;
  mime: string;
  width: number;
  height: number;
  /** 초. 정지 이미지는 0, GIF는 한 바퀴 길이. */
  duration: number;
  hasAudio: boolean;
}

export interface Track {
  id: string;
  kind: TrackKind;
  hidden: boolean;
  muted: boolean;
  locked: boolean;
}

export type Ease = 'linear' | 'smooth' | 'hold';

export interface Keyframe {
  /** 클립 시작점 기준 초 */
  t: number;
  v: number[];
  ease: Ease;
}

/** position=[x,y] scale=[sx,sy] rotation=[deg] opacity=[0..1] */
export type AnimProp = 'position' | 'scale' | 'rotation' | 'opacity';

export interface Transform {
  /** 보이는 영역(크롭 후)의 중심, 캔버스 픽셀 좌표 */
  position: number[];
  scale: number[];
  rotation: number[];
  opacity: number[];
}

export interface Crop {
  l: number;
  t: number;
  r: number;
  b: number;
}

export interface Filters {
  brightness: number;
  contrast: number;
  saturate: number;
  hue: number;
  blur: number;
}

export type GifMode = 'loop' | 'once' | 'pingpong';

export type BlendMode =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'lighten'
  | 'darken'
  | 'lighter'
  | 'difference';

export interface TextStyle {
  content: string;
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  color: string;
  strokeColor: string;
  strokeWidth: number;
  /** null이면 배경 없음 */
  background: string | null;
  shadow: boolean;
}

export interface Clip {
  id: string;
  trackId: string;
  type: ClipType;
  assetId: string | null;
  start: number;
  duration: number;
  /** 소스에서 재생을 시작하는 지점(초). GIF는 음수도 가능하다. */
  offset: number;
  speed: number;
  transform: Transform;
  keyframes: Partial<Record<AnimProp, Keyframe[]>>;
  flipX: boolean;
  flipY: boolean;
  crop: Crop;
  filters: Filters;
  blend: BlendMode;
  fadeIn: number;
  fadeOut: number;
  volume: number;
  gifMode: GifMode;
  gifReverse: boolean;
  text: TextStyle | null;
}

export interface Project {
  version: 1;
  name: string;
  width: number;
  height: number;
  fps: number;
  /** null이면 투명 배경 */
  background: string | null;
  /** true면 첫 이미지/영상의 크기를 캔버스 크기로 쓴다. 크기를 직접 고르면 꺼진다. */
  autoCanvas: boolean;
  assets: Asset[];
  /** 화면에 보이는 순서대로. 위에 있는 영상 트랙이 앞에 그려진다. */
  tracks: Track[];
  clips: Clip[];
}
