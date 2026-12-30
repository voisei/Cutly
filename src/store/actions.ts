import { loadFont } from '../engine/text';
import { boxAt, naturalSize } from '../engine/render';
import { pause, seek, usePlayer } from '../engine/player';
import { ImportError, loadMedia } from '../media/library';
import { saveMedia } from '../media/storage';
import { defaultText, initialDuration, makeClip, makeTrack, trackKindFor, uid } from '../model/factory';
import { alignShift, bounds, containScale, coverScale, ratioSize, reframe, unionBounds, type AlignEdge } from '../model/geometry';
import { applyTransform, transformAt } from '../model/keyframes';
import {
  clipEnd,
  findFreeStart,
  isActiveAt,
  isFree,
  overlaps,
  pickTrack,
  projectDuration,
  snapToFrame,
  splitClip,
  withDuration,
} from '../model/timeline';
import type { Asset, Clip, Project, Track, TrackKind, Transform } from '../model/types';
import { commit, currentProject, patchClip, select, toast, useEditor } from './editor';

const now = (): number => usePlayer.getState().time;
const selected = (p: Project): Clip[] => {
  const ids = new Set(useEditor.getState().selection);
  return p.clips.filter((c) => ids.has(c.id));
};

export interface Placement {
  /** 캔버스 좌표. 미리보기에 끌어다 놓은 위치 */
  at?: { x: number; y: number };
  /** 타임라인에 끌어다 놓은 위치 */
  trackId?: string;
  start?: number;
}

const MAX_CANVAS = 1920;
const evenDim = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

export const canvasSizeFor = (w: number, h: number): { width: number; height: number } => {
  const k = Math.min(1, MAX_CANVAS / Math.max(w, h));
  return { width: evenDim(w * k), height: evenDim(h * k) };
};

/** 트랙을 지정했으면 그 트랙의 빈자리에, 아니면 알맞은 트랙에 넣는다. */
const place = (p: Project, clip: Clip, where: Placement): { project: Project; clip: Clip } => {
  const target = p.tracks.find((t) => t.id === where.trackId);
  if (target && !target.locked && target.kind === trackKindFor(clip.type)) {
    const start = findFreeStart(p, target.id, clip.start, clip.duration);
    const placed = { ...clip, trackId: target.id, start };
    return { project: { ...p, clips: [...p.clips, placed] }, clip: placed };
  }
  const { tracks, trackId } = pickTrack(p, clip.type, clip.start, clip.duration);
  const placed = { ...clip, trackId };
  return { project: { ...p, tracks, clips: [...p.clips, placed] }, clip: placed };
};

/** 얹는 클립은 이미 있는 내용보다 길어지지 않게 맞춘다. (5초 이미지 위의 GIF가 6초가 되지 않도록) */
const overlayDuration = (p: Project, start: number, wanted: number): number => {
  const left = projectDuration(p) - start;
  return left > 0.5 ? Math.min(wanted, left) : wanted;
};

/** 다음 클립 앞의 빈틈에 들어가면 빈틈만큼만 채운다. */
const gapDuration = (p: Project, trackId: string, start: number, wanted: number): number => {
  const next = Math.min(...p.clips.filter((c) => c.trackId === trackId && c.start >= start).map((c) => c.start));
  return next - start > 0.3 ? Math.min(wanted, next - start) : wanted;
};

export const addAsset = (assetId: string, wanted: Placement = {}): Clip | undefined => {
  const p0 = currentProject();
  const asset = p0.assets.find((a) => a.id === assetId);
  if (!asset) return;
  const visual = asset.kind !== 'audio';
  let p = p0;
  const first = visual && !p.clips.some((c) => c.type !== 'audio');
  const adopt = first && p.autoCanvas;
  if (adopt) p = { ...p, ...canvasSizeFor(asset.width, asset.height) };

  const start = snapToFrame(wanted.start ?? now(), p.fps);
  // 이미 다른 클립이 있는 자리에 놓으면 멀리 밀어내지 않고, 놓은 시각 그대로 위 트랙에 얹는다.
  const where = wanted.trackId && !isFree(p, wanted.trackId, start, 1 / p.fps) ? { ...wanted, trackId: undefined } : wanted;
  const still = asset.kind === 'image' || asset.kind === 'gif';
  let duration = initialDuration(asset);
  if (still) duration = where.trackId ? gapDuration(p, where.trackId, start, duration) : overlayDuration(p, start, duration);
  const canvas = { w: p.width, h: p.height };
  const natural = { w: asset.width, h: asset.height };
  let scale = 1;
  if (visual) {
    const onTop = p.clips.some((c) => c.type !== 'audio' && overlaps(start, start + duration, c.start, clipEnd(c)));
    const fit = containScale(natural, canvas);
    if (adopt) scale = coverScale(natural, canvas);
    else if (onTop) scale = Math.min(1, fit * 0.5);
    // 비율을 직접 골랐으면 사진과 영상은 그 화면을 꽉 채운다.
    else scale = p.autoCanvas || asset.kind === 'gif' ? fit : coverScale(natural, canvas);
  }
  const clip = makeClip(asset.kind, '', start, duration, {
    assetId,
    transform: {
      position: where.at ? [where.at.x, where.at.y] : [p.width / 2, p.height / 2],
      scale: [scale, scale],
      rotation: [0],
      opacity: [1],
    },
  });
  // 첫 장면은 놓은 위치와 상관없이 화면을 가득 채운다.
  if (first) clip.transform.position = [p.width / 2, p.height / 2];
  const done = place(p, clip, where);
  commit(() => done.project);
  select([done.clip.id]);
  if (!isActiveAt(done.clip, now())) seek(done.clip.start);
  return done.clip;
};

const isGifFile = (f: File): boolean => f.type === 'image/gif';

/**
 * where가 없으면 미디어 목록에만 넣는다. 여러 개를 타임라인에 놓으면 사진과 영상은 순서대로 이어 붙이고,
 * GIF는 그 위에, 소리는 그 아래에 놓는다.
 */
export const importFiles = async (files: Iterable<File>, where?: Placement): Promise<void> => {
  let placement = where && { start: now(), ...where };
  const after = new Map<string, Placement>();
  // 배경이 될 사진과 영상을 먼저 놓아야 GIF가 그 위에 올라간다.
  const ordered = [...files].sort((a, b) => Number(isGifFile(a)) - Number(isGifFile(b)));
  for (const file of ordered) {
    let asset: Asset;
    const slow = setTimeout(() => toast(`${file.name} 불러오는 중…`), 400);
    try {
      asset = await loadMedia(file, file.name);
    } catch (e) {
      console.error(e);
      toast(`${file.name}: ${e instanceof ImportError ? e.message : '파일을 읽는 중 오류가 났습니다.'}`, true);
      continue;
    } finally {
      clearTimeout(slow);
    }
    commit((p) => ({ ...p, assets: [...p.assets, asset] }));
    saveMedia(asset.id, file).catch((e) => {
      console.warn(e);
      toast('저장 공간이 부족해 자동 저장되지 않습니다. 프로젝트 파일로 저장해 주세요.', true);
    });
    if (!placement) continue;
    if (placement.at) {
      addAsset(asset.id, placement);
      // 여러 개를 한꺼번에 놓으면 조금씩 어긋나게 놓아 서로 가리지 않게 한다.
      placement = { ...placement, at: { x: placement.at.x + 32, y: placement.at.y + 32 } };
      continue;
    }
    const group = asset.kind === 'video' ? 'image' : asset.kind;
    const clip = addAsset(asset.id, after.get(group) ?? placement);
    if (clip) after.set(group, { trackId: clip.trackId, start: clipEnd(clip) });
  }
};

export const removeAsset = (id: string): void => {
  commit((p) => ({
    ...p,
    assets: p.assets.filter((a) => a.id !== id),
    clips: p.clips.filter((c) => c.assetId !== id),
  }));
  const p = currentProject();
  select(useEditor.getState().selection.filter((s) => p.clips.some((c) => c.id === s)));
};

export const addText = (): void => {
  const p = currentProject();
  const start = snapToFrame(now(), p.fps);
  const text = { ...defaultText(), size: Math.round(Math.min(p.width, p.height) / 9) };
  const clip = makeClip('text', '', start, overlayDuration(p, start, 5), {
    text,
    transform: { position: [p.width / 2, p.height * 0.8], scale: [1, 1], rotation: [0], opacity: [1] },
  });
  const done = place(p, clip, {});
  commit(() => done.project);
  select([done.clip.id]);
  void loadFont(text);
};

const lockedIds = (p: Project): Set<string> => new Set(p.tracks.filter((t) => t.locked).map((t) => t.id));

export const setDuration = (id: string, seconds: number): void => {
  const p = currentProject();
  const c = p.clips.find((o) => o.id === id);
  if (!c) return;
  if (lockedIds(p).has(c.trackId)) return toast('잠긴 트랙의 클립은 바꿀 수 없습니다.');
  const next = withDuration(p, c, seconds);
  commit(() => next, 'time');
  const got = next.clips.find((o) => o.id === id)!.duration;
  if (seconds > got + 0.01) toast(`원본이 짧아서 ${Number(got.toFixed(2))}초까지만 늘릴 수 있습니다.`);
};

/** 선택한 클립을(없으면 재생헤드 아래 전부를) 자른다. */
export const splitAtPlayhead = (): void => {
  const p = currentProject();
  const t = snapToFrame(now(), p.fps);
  const locked = lockedIds(p);
  const picked = selected(p);
  const targets = new Set((picked.length ? picked : p.clips).filter((c) => !locked.has(c.trackId)).map((c) => c.id));
  const made: string[] = [];
  const clips = p.clips.flatMap((c) => {
    if (!targets.has(c.id)) return [c];
    const parts = splitClip(c, t, uid());
    if (!parts) return [c];
    made.push(parts[1].id);
    return parts;
  });
  if (!made.length) return toast('재생헤드를 자를 클립 위에 놓아 주세요.');
  commit(() => ({ ...p, clips }));
  select(made);
};

export const deleteSelection = (ripple = false): void => {
  const p = currentProject();
  const locked = lockedIds(p);
  const gone = selected(p).filter((c) => !locked.has(c.trackId));
  if (!gone.length) return;
  const ids = new Set(gone.map((c) => c.id));
  const clips = p.clips
    .filter((c) => !ids.has(c.id))
    .map((c) => {
      if (!ripple) return c;
      const shift = gone
        .filter((g) => g.trackId === c.trackId && g.start < c.start)
        .reduce((sum, g) => sum + g.duration, 0);
      return shift ? { ...c, start: c.start - shift } : c;
    });
  commit(() => ({ ...p, clips }));
  select([]);
};

let clipboard: Clip[] = [];
export const copySelection = (): void => {
  clipboard = selected(currentProject());
};

const insertCopies = (source: Clip[], shift: number): void => {
  let p = currentProject();
  const ids: string[] = [];
  for (const c of source) {
    if (c.assetId && !p.assets.some((a) => a.id === c.assetId)) continue;
    const start = Math.max(0, c.start + shift);
    const sameTrack = p.tracks.some((t) => t.id === c.trackId && !t.locked) && isFree(p, c.trackId, start, c.duration);
    const done = place(p, { ...c, id: uid(), start }, sameTrack ? { trackId: c.trackId } : {});
    p = done.project;
    ids.push(done.clip.id);
  }
  if (!ids.length) return;
  commit(() => p);
  select(ids);
};

export const pasteClips = (): boolean => {
  if (!clipboard.length) return false;
  insertCopies(clipboard, snapToFrame(now(), currentProject().fps) - Math.min(...clipboard.map((c) => c.start)));
  return true;
};

export const duplicateSelection = (): void => {
  const clips = selected(currentProject());
  if (!clips.length) return;
  insertCopies(clips, Math.max(...clips.map(clipEnd)) - Math.min(...clips.map((c) => c.start)));
};

/** 겹친 순서를 한 칸 앞(-1)이나 뒤(+1)로. 옆 트랙이 차 있으면 사이에 트랙을 새로 끼운다. */
export const moveLayer = (id: string, dir: -1 | 1): void =>
  commit((p) => {
    const c = p.clips.find((x) => x.id === id);
    if (!c) return p;
    const lane = p.tracks.filter((t) => t.kind === 'visual');
    const i = lane.findIndex((t) => t.id === c.trackId);
    // 시간이 겹치는 클립이 있는 다음 트랙을 넘어가야 실제로 순서가 바뀐다.
    let j = i + dir;
    while (lane[j] && isFree(p, lane[j].id, c.start, c.duration)) j += dir;
    if (!lane[j]) return p;
    const beyond = lane[j + dir];
    if (beyond && !beyond.locked && isFree(p, beyond.id, c.start, c.duration)) {
      return { ...p, clips: p.clips.map((x) => (x.id === id ? { ...x, trackId: beyond.id } : x)) };
    }
    const fresh = makeTrack('visual');
    const at = p.tracks.indexOf(lane[j]) + (dir === 1 ? 1 : 0);
    return {
      ...p,
      tracks: [...p.tracks.slice(0, at), fresh, ...p.tracks.slice(at)],
      clips: p.clips.map((x) => (x.id === id ? { ...x, trackId: fresh.id } : x)),
    };
  });

export const addTrack = (kind: TrackKind): void =>
  commit((p) => ({
    ...p,
    tracks: kind === 'visual' ? [makeTrack(kind), ...p.tracks] : [...p.tracks, makeTrack(kind)],
  }));

export const removeTrack = (id: string): void =>
  commit((p) => {
    const kind = p.tracks.find((t) => t.id === id)?.kind;
    if (p.tracks.filter((t) => t.kind === kind).length <= 1) return p;
    return { ...p, tracks: p.tracks.filter((t) => t.id !== id), clips: p.clips.filter((c) => c.trackId !== id) };
  });

export const patchTrack = (id: string, patch: Partial<Track>): void =>
  commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));

export const setTransform = (id: string, patch: Partial<Transform>, key: string | null = null): void =>
  patchClip(id, (c) => applyTransform(c, patch, now()), key);

export type FitMode = 'contain' | 'cover' | 'actual' | 'center';
export const fitClip = (id: string, mode: FitMode): void =>
  patchClip(id, (c, p) => {
    const n = naturalSize(p, c);
    const size = { w: n.w * (1 - c.crop.l - c.crop.r), h: n.h * (1 - c.crop.t - c.crop.b) };
    const canvas = { w: p.width, h: p.height };
    const position = [p.width / 2, p.height / 2];
    if (mode === 'center') return applyTransform(c, { position }, now());
    const k = mode === 'contain' ? containScale(size, canvas) : mode === 'cover' ? coverScale(size, canvas) : 1;
    return applyTransform(c, { position, scale: [k, k] }, now());
  });

/** 하나만 골랐으면 화면에, 여러 개면 고른 것들끼리 맞춘다. 회전한 클립은 보이는 바깥 경계가 기준이다. */
export const alignSelection = (edge: AlignEdge): void => {
  const p = currentProject();
  const locked = lockedIds(p);
  const clips = selected(p).filter((c) => c.type !== 'audio' && !locked.has(c.trackId));
  if (!clips.length) return toast('잠긴 트랙의 클립은 옮길 수 없습니다.');
  const boxes = new Map(clips.map((c) => [c.id, bounds(boxAt(p, c, now()))]));
  const area = clips.length > 1 ? unionBounds([...boxes.values()]) : { l: 0, t: 0, r: p.width, b: p.height };
  commit(() => ({
    ...p,
    clips: p.clips.map((c) => {
      const box = boxes.get(c.id);
      if (!box) return c;
      const d = alignShift(box, area, edge);
      const [x, y] = transformAt(c, now()).position;
      return { ...c, ...applyTransform(c, { position: [x + d.x, y + d.y] }, now()) };
    }),
  }));
};

/** 클립을 프로젝트 전체 길이로 늘린다. */
export const stretchToProject = (id: string): void => {
  const p = currentProject();
  const c = p.clips.find((x) => x.id === id);
  if (!c) return;
  const end = projectDuration(p);
  if (!isFree(p, c.trackId, 0, end, new Set([id]))) return toast('같은 트랙에 다른 클립이 있어 늘릴 수 없습니다.');
  patchClip(id, () => ({
    start: 0,
    duration: end,
    offset: c.type === 'gif' ? c.offset - c.start * c.speed : 0,
    keyframes: Object.fromEntries(
      Object.entries(c.keyframes).map(([k, l]) => [k, l.map((f) => ({ ...f, t: f.t + c.start }))]),
    ),
  }));
};

/** 캔버스 크기를 바꾸고, 모든 클립을 화면에서 차지하던 비율대로 옮긴다. */
export const resizeProject = (width: number, height: number): void =>
  commit((p) => {
    const w = evenDim(Math.min(4096, Math.max(16, width)));
    const h = evenDim(Math.min(4096, Math.max(16, height)));
    if (w === p.width && h === p.height) return p.autoCanvas ? { ...p, autoCanvas: false } : p;
    return {
      ...p,
      width: w,
      height: h,
      autoCanvas: false,
      clips: p.clips.map((c) => {
        if (c.type === 'audio') return c;
        const { k, place } = reframe(boxAt(p, c, c.start), { w: p.width, h: p.height }, { w, h });
        const pos = ([x, y]: number[]) => {
          const v = place({ x, y });
          return [v.x, v.y];
        };
        const size = (v: number[]) => v.map((n) => n * k);
        return {
          ...c,
          transform: { ...c.transform, position: pos(c.transform.position), scale: size(c.transform.scale) },
          keyframes: {
            ...c.keyframes,
            ...(c.keyframes.position && { position: c.keyframes.position.map((f) => ({ ...f, v: pos(f.v) })) }),
            ...(c.keyframes.scale && { scale: c.keyframes.scale.map((f) => ({ ...f, v: size(f.v) })) }),
          },
        };
      }),
    };
  });

export const setRatio = (a: number, b: number): void => {
  const { w, h } = ratioSize(a, b);
  resizeProject(w, h);
};

export const nudge = (dx: number, dy: number): void => {
  for (const c of selected(currentProject())) {
    if (c.type === 'audio') continue;
    const [x, y] = transformAt(c, now()).position;
    setTransform(c.id, { position: [x + dx, y + dy] }, 'nudge');
  }
};

export const jumpToEdge = (dir: -1 | 1): void => {
  const p = currentProject();
  const t = now();
  const edges = [0, ...p.clips.flatMap((c) => [c.start, clipEnd(c)])];
  const next =
    dir === 1 ? Math.min(...edges.filter((e) => e > t + 1e-3)) : Math.max(...edges.filter((e) => e < t - 1e-3));
  pause();
  if (Number.isFinite(next)) seek(next);
};
