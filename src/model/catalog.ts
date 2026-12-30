import type { AnimType, Filters, FrameShape, Fx, LoopType, TextStyle, TransitionType } from './types';

/** 화면에 보여 줄 순서와 이름. 그리는 방법은 engine/에 있다. */
export const TRANSITIONS: { group: string; items: [TransitionType, string][] }[] = [
  {
    group: '기본',
    items: [
      ['dissolve', '디졸브'],
      ['black', '검정 페이드'],
      ['white', '하얀 번쩍'],
      ['blur', '흐림'],
    ],
  },
  {
    group: '밀기',
    items: [
      ['pushLeft', '밀기 ←'],
      ['pushRight', '밀기 →'],
      ['pushUp', '밀기 ↑'],
      ['pushDown', '밀기 ↓'],
      ['whip', '휙 넘기기'],
      ['slices', '조각 밀기'],
    ],
  },
  {
    group: '덮기',
    items: [
      ['coverLeft', '덮기 ←'],
      ['coverRight', '덮기 →'],
      ['coverUp', '덮기 ↑'],
      ['coverDown', '덮기 ↓'],
    ],
  },
  {
    group: '닦아내기',
    items: [
      ['wipeLeft', '닦기 ←'],
      ['wipeRight', '닦기 →'],
      ['wipeUp', '닦기 ↑'],
      ['wipeDown', '닦기 ↓'],
      ['diagonal', '대각선'],
      ['clock', '시계'],
      ['doors', '문 열기'],
      ['blinds', '블라인드'],
      ['checker', '체커보드'],
    ],
  },
  {
    group: '모양',
    items: [
      ['circle', '원'],
      ['heart', '하트'],
      ['star', '별'],
      ['diamond', '마름모'],
    ],
  },
  {
    group: '화려하게',
    items: [
      ['zoom', '확대'],
      ['zoomOut', '축소'],
      ['spin', '회전'],
      ['flip', '뒤집기'],
      ['shake', '흔들림'],
      ['glitch', '글리치'],
      ['pixel', '모자이크'],
      ['stretch', '늘이기'],
    ],
  },
];

export const transitionName = (type: TransitionType): string =>
  TRANSITIONS.flatMap((g) => g.items).find(([id]) => id === type)?.[1] ?? '디졸브';

export const ANIMS: [AnimType, string][] = [
  ['fade', '서서히'],
  ['pop', '통통'],
  ['zoom', '확대'],
  ['left', '왼쪽에서'],
  ['right', '오른쪽에서'],
  ['up', '위에서'],
  ['down', '아래에서'],
  ['drop', '떨어지기'],
  ['spin', '돌면서'],
  ['flip', '뒤집기'],
  ['blur', '흐리게'],
  ['wipe', '닦아내기'],
  ['type', '타자기'],
];

export const LOOPS: [LoopType, string][] = [
  ['shake', '흔들흔들'],
  ['pulse', '두근두근'],
  ['float', '둥둥'],
  ['swing', '갸우뚱'],
  ['rotate', '빙글빙글'],
  ['blink', '깜빡깜빡'],
];

export const SHAPES: [FrameShape, string][] = [
  ['rect', '사각형'],
  ['circle', '원'],
  ['heart', '하트'],
  ['star', '별'],
  ['diamond', '마름모'],
  ['triangle', '삼각형'],
  ['hexagon', '육각형'],
  ['bubble', '말풍선'],
  ['arrow', '화살표'],
];

export const NO_FILTERS: Filters = { brightness: 1, contrast: 1, saturate: 1, hue: 0, blur: 0 };
export const NO_FX: Fx = {
  temperature: 0,
  tint: 0,
  sepia: 0,
  teal: 0,
  fade: 0,
  sharpen: 0,
  glow: 0,
  vignette: 0,
  grain: 0,
  rgb: 0,
  mosaic: 0,
  key: null,
};

/** 한 번에 여러 값을 맞춰 주는 필터. 고른 뒤 하나씩 조절할 수 있다. */
export const LOOKS: { id: string; label: string; filters?: Partial<Filters>; fx?: Partial<Fx> }[] = [
  { id: 'none', label: '원본' },
  { id: 'vivid', label: '선명하게', filters: { contrast: 1.12, saturate: 1.35 }, fx: { sharpen: 0.35 } },
  { id: 'warm', label: '따뜻하게', filters: { brightness: 1.04, saturate: 1.1 }, fx: { temperature: 0.45 } },
  { id: 'cool', label: '차갑게', filters: { contrast: 1.05 }, fx: { temperature: -0.45 } },
  { id: 'cinema', label: '영화처럼', filters: { contrast: 1.15, saturate: 0.95 }, fx: { teal: 0.8, vignette: 0.35 } },
  { id: 'dreamy', label: '몽환', filters: { brightness: 1.05, saturate: 1.1 }, fx: { glow: 0.6, fade: 0.25, tint: 0.2 } },
  { id: 'vintage', label: '빈티지', filters: { contrast: 0.95, saturate: 0.75 }, fx: { sepia: 0.35, fade: 0.4, vignette: 0.4, grain: 0.3 } },
  { id: 'film', label: '필름', filters: { contrast: 1.08, saturate: 0.9 }, fx: { temperature: 0.15, fade: 0.3, grain: 0.45 } },
  { id: 'sepia', label: '세피아', fx: { sepia: 1 } },
  { id: 'mono', label: '흑백', filters: { saturate: 0 } },
  { id: 'noir', label: '누아르', filters: { saturate: 0, contrast: 1.45, brightness: 0.92 }, fx: { vignette: 0.6, grain: 0.25 } },
  { id: 'vhs', label: '비디오테이프', filters: { saturate: 1.25 }, fx: { rgb: 6, grain: 0.5, fade: 0.2, vignette: 0.3 } },
  { id: 'night', label: '네온 밤', filters: { contrast: 1.2, saturate: 1.4, brightness: 0.9 }, fx: { temperature: -0.3, tint: 0.5, glow: 0.4 } },
  { id: 'soft', label: '뽀얗게', filters: { brightness: 1.08, contrast: 0.92 }, fx: { glow: 0.35, fade: 0.15 } },
];

/** 글자 꾸밈 모음. strokeWidth는 글자 크기에 대한 비율이고, 넣을 때 실제 크기로 바꾼다. */
export const TEXT_STYLES: { label: string; style: Partial<TextStyle> }[] = [
  { label: '기본', style: { font: 'Jua' } },
  { label: '자막', style: { font: 'Noto Sans KR', bold: true, strokeWidth: 0.07, shadow: false } },
  { label: '자막 상자', style: { font: 'Noto Sans KR', background: '#000000', shadow: false } },
  { label: '예능', style: { font: 'Black Han Sans', color: '#ffe14d', strokeColor: '#1b1a19', strokeWidth: 0.09 } },
  { label: '팝', style: { font: 'Jua', strokeColor: '#ff3d7f', strokeWidth: 0.1 } },
  { label: '불꽃', style: { font: 'Bagel Fat One', color: '#ffe14d', color2: '#ff4d2e', strokeColor: '#5c1300', strokeWidth: 0.05 } },
  { label: '네온 분홍', style: { font: 'Gugi', glow: '#ff2bd6', shadow: false } },
  { label: '네온 파랑', style: { font: 'Do Hyeon', color: '#e8fbff', glow: '#12b5ff', shadow: false } },
  { label: '레트로', style: { font: 'Black Han Sans', color: '#7af7d4', color2: '#ff7ad9', strokeColor: '#2b1055', strokeWidth: 0.07 } },
  { label: '손글씨', style: { font: 'Nanum Pen Script' } },
  { label: '붓글씨', style: { font: 'East Sea Dokdo' } },
  { label: '감성', style: { font: 'Gowun Batang', letterSpacing: 0.06 } },
  { label: '영화 제목', style: { font: 'Noto Serif KR', bold: true, letterSpacing: 0.22 } },
  { label: '스티커', style: { font: 'Jua', color: '#1b1a19', background: '#ffffff', shadow: false } },
];

export const BACKDROPS: [string, string | null][] = [
  ['#000000', null],
  ['#ffffff', null],
  ['#ff6b4a', null],
  ['#ffd84d', null],
  ['#2f9e6e', null],
  ['#2b6cb0', null],
  ['#ff9a8b', '#ff6a88'],
  ['#4facfe', '#1b2a6b'],
  ['#f6d365', '#fda085'],
  ['#0f2027', '#2c7744'],
  ['#654ea3', '#eaafc8'],
  ['#232526', '#5b5f66'],
];
