import { isBounded, makeTrack, trackKindFor } from './factory';
import type { Asset, Clip, Project, Track } from './types';

export const EPS = 1e-4;
export const MIN_DURATION = 0.05;

export const clipEnd = (c: Clip): number => c.start + c.duration;

export const projectDuration = (p: Project): number => p.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);

export const isActiveAt = (c: Clip, t: number): boolean => t >= c.start - EPS && t < clipEnd(c) - EPS;

export const snapToFrame = (t: number, fps: number): number => Math.round(t * fps) / fps;

export const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number): boolean =>
  aStart < bEnd - EPS && bStart < aEnd - EPS;

/** 영상/음악 클립의 타임라인 시각 → 소스 시각 */
export const sourceTime = (c: Clip, t: number): number => c.offset + (t - c.start) * c.speed;

/**
 * GIF 한 바퀴 안에서의 재생 위치(초). 왼쪽을 잘라내면 offset이 이동하므로 반복 위상이 유지된다.
 */
export const gifTime = (c: Clip, t: number, loop: number): number => {
  if (loop <= 0) return 0;
  const raw = c.offset + (t - c.start) * c.speed;
  const last = loop - EPS;
  let pos: number;
  if (c.gifMode === 'once') {
    pos = Math.min(Math.max(raw, 0), last);
  } else if (c.gifMode === 'pingpong') {
    const span = loop * 2;
    const m = ((raw % span) + span) % span;
    pos = m < loop ? m : span - m;
    pos = Math.min(pos, last);
  } else {
    pos = ((raw % loop) + loop) % loop;
  }
  return c.gifReverse ? Math.max(0, last - pos) : pos;
};

const others = (p: Project, trackId: string, ignore: ReadonlySet<string>): Clip[] =>
  p.clips.filter((c) => c.trackId === trackId && !ignore.has(c.id)).sort((a, b) => a.start - b.start);

export const isFree = (
  p: Project,
  trackId: string,
  start: number,
  duration: number,
  ignore: ReadonlySet<string> = new Set(),
): boolean => others(p, trackId, ignore).every((c) => !overlaps(start, start + duration, c.start, clipEnd(c)));

/** 원하는 위치에서 가장 가까운, 겹치지 않는 시작점 */
export const findFreeStart = (
  p: Project,
  trackId: string,
  desired: number,
  duration: number,
  ignore: ReadonlySet<string> = new Set(),
): number => {
  const want = Math.max(0, desired);
  let best = Infinity;
  let cursor = 0;
  const consider = (from: number, to: number) => {
    if (to - from < duration - EPS) return;
    const s = Math.min(Math.max(want, from), Math.max(from, to - duration));
    if (Math.abs(s - want) < Math.abs(best - want)) best = s;
  };
  for (const c of others(p, trackId, ignore)) {
    consider(cursor, c.start);
    cursor = Math.max(cursor, clipEnd(c));
  }
  consider(cursor, Infinity);
  return best;
};

/**
 * 새 클립이 들어갈 트랙을 고른다. 영상 계열은 같은 시간대의 모든 클립보다 위에 놓는다.
 * (이미지가 깔려 있으면 GIF는 자동으로 그 위 트랙으로 간다.) 자리가 없으면 트랙을 만든다.
 */
export const pickTrack = (
  p: Project,
  type: Clip['type'],
  start: number,
  duration: number,
): { tracks: Track[]; trackId: string } => {
  const kind = trackKindFor(type);
  const lane = p.tracks.filter((t) => t.kind === kind);
  if (kind === 'audio') {
    const free = lane.find((t) => !t.locked && isFree(p, t.id, start, duration));
    if (free) return { tracks: p.tracks, trackId: free.id };
    const t = makeTrack('audio');
    return { tracks: [...p.tracks, t], trackId: t.id };
  }
  let top = lane.length;
  for (let i = 0; i < lane.length; i++) {
    if (!isFree(p, lane[i].id, start, duration)) {
      top = i;
      break;
    }
  }
  for (let i = top - 1; i >= 0; i--) {
    if (!lane[i].locked) return { tracks: p.tracks, trackId: lane[i].id };
  }
  const t = makeTrack('visual');
  return { tracks: [t, ...p.tracks], trackId: t.id };
};

const neighbourLimits = (p: Project, c: Clip): { min: number; max: number } => {
  let min = 0;
  let max = Infinity;
  for (const o of others(p, c.trackId, new Set([c.id]))) {
    if (clipEnd(o) <= c.start + EPS) min = Math.max(min, clipEnd(o));
    else if (o.start >= clipEnd(c) - EPS) max = Math.min(max, o.start);
  }
  return { min, max };
};

/** 클립 시작점을 to로 옮긴다. 화면에 보이던 내용은 제자리에 남는다. */
export const trimStart = (p: Project, c: Clip, to: number): Partial<Clip> => {
  let min = neighbourLimits(p, c).min;
  if (isBounded(c.type)) min = Math.max(min, c.start - c.offset / c.speed);
  const start = Math.min(Math.max(to, min), clipEnd(c) - MIN_DURATION);
  const d = start - c.start;
  return {
    start,
    duration: c.duration - d,
    offset: c.type === 'image' || c.type === 'text' ? 0 : c.offset + d * c.speed,
    keyframes: shiftKeyframes(c, -d),
  };
};

export const trimEnd = (p: Project, c: Clip, to: number, asset: Asset | undefined): Partial<Clip> => {
  let max = neighbourLimits(p, c).max;
  if (isBounded(c.type) && asset) max = Math.min(max, c.start + (asset.duration - c.offset) / c.speed);
  const end = Math.max(Math.min(to, max), c.start + MIN_DURATION);
  return { duration: end - c.start };
};

/** 두 클립이 빈틈없이 이어져 있는지. 반 프레임까지는 붙은 것으로 본다. */
export const touches = (p: Project, a: Clip, b: Clip): boolean => Math.abs(b.start - clipEnd(a)) < 0.5 / p.fps;

/** 이어진 두 클립의 경계를 to로 옮긴다. 하나가 늘면 하나가 줄어 전체 길이와 다른 클립은 그대로다. */
export const rollEdit = (p: Project, a: Clip, b: Clip, to: number, asset: Asset | undefined): [Partial<Clip>, Partial<Clip>] => {
  const rest = { ...p, clips: p.clips.filter((c) => c.id !== a.id && c.id !== b.id) };
  const reach = (t: number) => a.start + trimEnd(rest, a, t, asset).duration!;
  const at = reach(trimStart(rest, b, reach(to)).start!);
  return [trimEnd(rest, a, at, asset), trimStart(rest, b, at)];
};

/**
 * 클립 길이를 정한다. 뒤에 붙어 있던 클립은 따라 움직여 계속 붙어 있고,
 * 떨어져 있던 클립은 자리가 모자랄 때만 밀린다. 다른 트랙은 건드리지 않는다.
 */
export const withDuration = (p: Project, c: Clip, seconds: number): Project => {
  const asset = p.assets.find((a) => a.id === c.assetId);
  const duration = trimEnd({ ...p, clips: [c] }, c, c.start + seconds, asset).duration!;
  const end = c.start + duration;
  const later = others(p, c.trackId, new Set([c.id])).filter((o) => o.start >= clipEnd(c) - EPS);
  const next = later[0];
  const shift = !next ? 0 : touches(p, c, next) ? end - clipEnd(c) : Math.max(0, end - next.start);
  const moved = new Set(later.map((o) => o.id));
  return {
    ...p,
    clips: p.clips.map((o) => (o.id === c.id ? { ...o, duration } : moved.has(o.id) && shift ? { ...o, start: o.start + shift } : o)),
  };
};

/** 키프레임은 범위 밖으로 나가도 버리지 않는다. 그래야 잘라낸 뒤에도 움직임이 똑같다. */
const shiftKeyframes = (c: Clip, by: number): Clip['keyframes'] =>
  Object.fromEntries(
    Object.entries(c.keyframes).map(([k, list]) => [k, list.map((f) => ({ ...f, t: f.t + by }))]),
  );

export const splitClip = (c: Clip, t: number, newId: string): [Clip, Clip] | null => {
  if (t <= c.start + MIN_DURATION - EPS || t >= clipEnd(c) - MIN_DURATION + EPS) return null;
  const d = t - c.start;
  const left: Clip = { ...c, duration: d, fadeOut: 0, fadeIn: Math.min(c.fadeIn, d) };
  const right: Clip = {
    ...c,
    id: newId,
    start: t,
    duration: c.duration - d,
    offset: c.type === 'image' || c.type === 'text' ? 0 : c.offset + d * c.speed,
    keyframes: shiftKeyframes(c, -d),
    fadeIn: 0,
    fadeOut: Math.min(c.fadeOut, c.duration - d),
  };
  return [left, right];
};

/** 속도를 바꾸면 영상/음악은 같은 구간을 유지한 채 길이가 변하고, GIF는 길이를 유지한 채 빨라진다. */
export const withSpeed = (p: Project, c: Clip, speed: number): Partial<Clip> => {
  if (!isBounded(c.type)) return { speed };
  const wanted = (c.duration * c.speed) / speed;
  const { max } = neighbourLimits(p, c);
  return { speed, duration: Math.max(MIN_DURATION, Math.min(wanted, max - c.start)) };
};

/** 스냅 후보(다른 클립의 양끝, 재생헤드, 0초) 중 가까운 곳으로 붙인다. */
export const snapEdges = (
  edges: number[],
  targets: number[],
  threshold: number,
): { delta: number; at: number | null } => {
  let delta = 0;
  let at: number | null = null;
  let best = threshold;
  for (const e of edges)
    for (const t of targets) {
      const d = Math.abs(t - e);
      if (d < best) {
        best = d;
        delta = t - e;
        at = t;
      }
    }
  return { delta, at };
};

export const snapTargets = (p: Project, ignore: ReadonlySet<string>, playhead: number): number[] => {
  const out = [0, playhead];
  for (const c of p.clips) if (!ignore.has(c.id)) out.push(c.start, clipEnd(c));
  return out;
};

export const trackLabel = (p: Project, track: Track): string => {
  const lane = p.tracks.filter((t) => t.kind === track.kind);
  const i = lane.indexOf(track);
  return track.kind === 'visual' ? `V${lane.length - i}` : `A${i + 1}`;
};

/** 뒤에서 앞으로(먼저 그릴 것부터) 정렬한 활성 영상 클립 */
export const visibleClips = (p: Project, t: number): Clip[] => {
  const order = new Map(p.tracks.map((tr, i) => [tr.id, tr.kind === 'visual' && !tr.hidden ? i : -1]));
  return p.clips
    .filter((c) => (order.get(c.trackId) ?? -1) >= 0 && isActiveAt(c, t))
    .sort((a, b) => order.get(b.trackId)! - order.get(a.trackId)!);
};

export const isAudible = (p: Project, c: Clip): boolean => {
  if (c.volume <= 0) return false;
  if (c.type !== 'audio' && c.type !== 'video') return false;
  if (!p.assets.find((a) => a.id === c.assetId)?.hasAudio) return false;
  return !p.tracks.find((t) => t.id === c.trackId)?.muted;
};

/** 페이드 인/아웃 계수. 화면 불투명도와 음량에 똑같이 쓴다. */
export const fadeFactor = (c: Clip, t: number): number => {
  const local = t - c.start;
  let f = 1;
  if (c.fadeIn > 0) f = Math.min(f, local / c.fadeIn);
  if (c.fadeOut > 0) f = Math.min(f, (c.duration - local) / c.fadeOut);
  return Math.min(1, Math.max(0, f));
};

export const formatTime = (t: number, fps: number): string => {
  const total = Math.max(0, Math.round(t * fps));
  const f = total % fps;
  const s = Math.floor(total / fps);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}:${pad(f)}`;
};
