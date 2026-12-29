import { create } from 'zustand';
import { clipEnd, fadeFactor, isActiveAt, isAudible, projectDuration, sourceTime } from '../model/timeline';
import type { Clip, Project } from '../model/types';
import { getMedia, subscribeLibrary } from '../media/library';
import { currentProject, useEditor } from '../store/editor';
import { renderFrame, type Drawable } from './render';
import { onFontsLoaded } from './text';

export const usePlayer = create<{ time: number; playing: boolean; loop: boolean }>(() => ({
  time: 0,
  playing: false,
  loop: false,
}));

const getP = usePlayer.getState;
const setP = usePlayer.setState;

/** 이만큼 어긋나면 <video>를 다시 맞춘다. 더 작게 잡으면 재생 중 끊긴다. */
const DRIFT = 0.15;
/** 곧 시작할 클립은 미리 불러 둔다. */
const PRELOAD = 1.5;

interface Player {
  el: HTMLVideoElement | HTMLAudioElement;
  /** 탐색 중 깜빡임을 막기 위한 마지막 프레임 */
  last: OffscreenCanvas | null;
  want: number | null;
}

const players = new Map<string, Player>();
let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let dirty = true;
let raf = 0;
let originWall = 0;
let originTime = 0;

const invalidate = (): void => {
  dirty = true;
  if (!raf) raf = requestAnimationFrame(tick);
};

const keepFrame = (p: Player): void => {
  if (!(p.el instanceof HTMLVideoElement) || p.el.readyState < 2 || p.el.seeking) return;
  const { videoWidth: w, videoHeight: h } = p.el;
  if (!w || !h) return;
  if (!p.last || p.last.width !== w || p.last.height !== h) p.last = new OffscreenCanvas(w, h);
  p.last.getContext('2d')!.drawImage(p.el, 0, 0);
};

const seekTo = (p: Player, t: number): void => {
  if (p.el.seeking) {
    p.want = t;
    return;
  }
  if (Math.abs(p.el.currentTime - t) < 1e-3) return;
  keepFrame(p);
  p.want = null;
  p.el.currentTime = t;
};

const playerFor = (c: Clip): Player | null => {
  const hit = players.get(c.id);
  if (hit) return hit;
  const media = getMedia(c.assetId);
  if (!media) return null;
  const el = document.createElement(c.type === 'video' ? 'video' : 'audio');
  el.preload = 'auto';
  el.src = media.url;
  // 내보내기(OfflineAudioContext)와 똑같이, 속도를 바꾸면 음높이도 바뀐다.
  el.preservesPitch = false;
  if (el instanceof HTMLVideoElement) el.playsInline = true;
  const p: Player = { el, last: null, want: null };
  el.addEventListener('seeked', () => {
    if (p.want !== null) {
      const t = p.want;
      p.want = null;
      seekTo(p, t);
    }
    invalidate();
  });
  el.addEventListener('loadeddata', invalidate);
  players.set(c.id, p);
  return p;
};

const drop = (id: string): void => {
  const p = players.get(id);
  if (!p) return;
  p.el.pause();
  p.el.removeAttribute('src');
  p.el.load();
  players.delete(id);
};

const syncMedia = (project: Project, t: number, playing: boolean): void => {
  const keep = new Set<string>();
  for (const c of project.clips) {
    if (c.type !== 'video' && c.type !== 'audio') continue;
    if (t < c.start - PRELOAD || t > clipEnd(c) + PRELOAD) continue;
    const p = playerFor(c);
    if (!p) continue;
    keep.add(c.id);
    const active = isActiveAt(c, t);
    const want = Math.max(0, active ? sourceTime(c, t) : t < c.start ? c.offset : sourceTime(c, clipEnd(c) - 0.02));
    const audible = isAudible(project, c);
    p.el.muted = !audible;
    p.el.volume = audible ? Math.min(1, c.volume * fadeFactor(c, t)) : 0;
    if (playing && active) {
      if (p.el.playbackRate !== c.speed) p.el.playbackRate = c.speed;
      if (p.el.paused) {
        seekTo(p, want);
        // 재생이 막히면(자동 재생 정책 등) 다음 틱에서 위치만 맞춘다.
        p.el.play().catch(() => {});
      } else if (!p.el.seeking && Math.abs(p.el.currentTime - want) > DRIFT * Math.max(1, c.speed)) {
        seekTo(p, want);
      }
    } else {
      if (!p.el.paused) p.el.pause();
      seekTo(p, want);
    }
  }
  for (const id of [...players.keys()]) if (!keep.has(id)) drop(id);
};

const videoFrame = (c: Clip): Drawable | null => {
  const p = players.get(c.id);
  if (!p || !(p.el instanceof HTMLVideoElement)) return null;
  if (p.el.readyState >= 2 && !p.el.seeking) return { image: p.el, w: p.el.videoWidth, h: p.el.videoHeight };
  return p.last ? { image: p.last, w: p.last.width, h: p.last.height } : null;
};

const tick = (now: number): void => {
  raf = 0;
  const project = currentProject();
  const state = getP();
  let { time, playing } = state;
  if (playing) {
    const end = projectDuration(project);
    time = originTime + (now - originWall) / 1000;
    if (time >= end) {
      if (state.loop && end > 0) {
        time = 0;
        originTime = 0;
        originWall = now;
      } else {
        time = end;
        playing = false;
      }
    }
    time = Math.max(0, time);
    setP({ time, playing });
  }
  if (playing || dirty) {
    dirty = false;
    syncMedia(project, time, playing);
    if (canvas && ctx) {
      // 끝에 멈춰 있을 때는 빈 화면 대신 마지막 프레임을 보여준다.
      const end = projectDuration(project);
      const shown = end > 0 && time >= end - 1e-4 ? Math.max(0, end - 0.5 / project.fps) : time;
      renderFrame(ctx, project, shown, videoFrame, canvas.width / project.width);
    }
  }
  if (playing) raf = requestAnimationFrame(tick);
};

export const attachCanvas = (el: HTMLCanvasElement | null): void => {
  canvas = el;
  ctx = el?.getContext('2d') ?? null;
  invalidate();
};

/** 화면에 보이는 크기에 맞춰 렌더 해상도를 조절한다. */
export const resizeCanvas = (w: number, h: number): void => {
  if (!canvas || (canvas.width === w && canvas.height === h)) return;
  canvas.width = w;
  canvas.height = h;
  invalidate();
};

export const seek = (t: number): void => {
  const time = Math.max(0, t);
  originTime = time;
  originWall = performance.now();
  setP({ time });
  invalidate();
};

export const play = (): void => {
  const end = projectDuration(currentProject());
  if (end <= 0) return;
  let { time } = getP();
  if (time >= end - 1e-3) time = 0;
  originTime = time;
  originWall = performance.now();
  setP({ playing: true, time });
  invalidate();
};

export const pause = (): void => {
  setP({ playing: false });
  invalidate();
};

export const togglePlay = (): void => (getP().playing ? pause() : play());

export const stepFrames = (n: number): void => {
  pause();
  const { fps } = currentProject();
  seek((Math.round(getP().time * fps) + n) / fps);
};

useEditor.subscribe((s, prev) => {
  if (s.project !== prev.project) invalidate();
});
subscribeLibrary(invalidate);
onFontsLoaded(invalidate);
