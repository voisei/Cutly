export type AssetKind = 'image' | 'gif' | 'video' | 'audio';
/** shape는 색으로 채운 도형, adjust는 아래 화면 전체에 효과를 거는 조정 레이어 */
export type ClipType = AssetKind | 'text' | 'shape' | 'adjust';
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

/** WebGL로 처리하는 효과(glow만 2D). 0이면 꺼진 상태다. */
export interface Fx {
  /** -1(차갑게)..1(따뜻하게) */
  temperature: number;
  /** -1(초록)..1(자홍) */
  tint: number;
  sepia: number;
  /** 어두운 곳은 청록, 밝은 곳은 주황 */
  teal: number;
  /** 검정이 뜨는 바랜 느낌 */
  fade: number;
  sharpen: number;
  glow: number;
  vignette: number;
  grain: number;
  /** 색 번짐 거리(프로젝트 px) */
  rgb: number;
  /** 모자이크 한 칸(프로젝트 px) */
  mosaic: number;
  /** 크로마키. 고른 색을 투명하게 */
  key: { color: string; range: number; soft: number } | null;
}

export type FrameShape = 'rect' | 'circle' | 'heart' | 'star' | 'diamond' | 'triangle' | 'hexagon' | 'bubble' | 'arrow';

/** 클립을 오려 내는 모양과 테두리 */
export interface Frame {
  shape: FrameShape;
  /** 0..1. 사각형 모서리를 둥글게. 1이면 짧은 변이 반원 */
  radius: number;
  border: number;
  borderColor: string;
  shadow: number;
}

export type TransitionType =
  | 'dissolve' | 'black' | 'white' | 'blur'
  | 'pushLeft' | 'pushRight' | 'pushUp' | 'pushDown' | 'whip' | 'slices'
  | 'coverLeft' | 'coverRight' | 'coverUp' | 'coverDown'
  | 'wipeLeft' | 'wipeRight' | 'wipeUp' | 'wipeDown' | 'diagonal' | 'clock' | 'doors' | 'blinds' | 'checker'
  | 'circle' | 'heart' | 'star' | 'diamond'
  | 'zoom' | 'zoomOut' | 'spin' | 'flip' | 'shake' | 'glitch' | 'pixel' | 'stretch';

export interface Transition {
  type: TransitionType;
  duration: number;
}

export type AnimType =
  | 'fade' | 'pop' | 'zoom' | 'left' | 'right' | 'up' | 'down' | 'drop' | 'spin' | 'flip' | 'blur' | 'wipe' | 'type';
export type LoopType = 'shake' | 'pulse' | 'float' | 'swing' | 'rotate' | 'blink';

export interface Anim {
  type: AnimType;
  duration: number;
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
  /** 글자 크기에 대한 비율 */
  letterSpacing: number;
  lineHeight: number;
  /** 있으면 위에서 아래로 color → color2 */
  color2: string | null;
  /** 네온 빛 색 */
  glow: string | null;
}

/** 도형 클립을 채우는 색. 모양은 frame이 정한다. */
export interface Fill {
  w: number;
  h: number;
  color: string;
  color2: string | null;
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
  fill: Fill | null;
  fx: Fx;
  frame: Frame;
  /** 바로 앞에 붙어 있는 클립에서 이 클립으로 넘어오는 효과. 떨어져 있으면 쉰다. */
  transition: Transition | null;
  animIn: Anim | null;
  animOut: Anim | null;
  /** 보이는 동안 되풀이하는 움직임 */
  animLoop: { type: LoopType; speed: number } | null;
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
