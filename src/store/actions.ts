import { loadFont } from '../engine/text';
import { boxAt, naturalSize } from '../engine/render';
import { pause, playRange, seek, usePlayer } from '../engine/player';
import { fontIdFor, fontLabel, isFontFile, registerFont } from '../engine/fonts';
import { grabFrame, ImportError, loadMedia } from '../media/library';
import { saveFont, saveMedia } from '../media/storage';
import { LOOKS, NO_FILTERS, NO_FX } from '../model/catalog';
import { defaultText, initialDuration, isPlaced, makeClip, makeTrack, trackKindFor, uid } from '../model/factory';
import { alignShift, bounds, containScale, coverScale, ratioSize, reframe, unionBounds, type AlignEdge } from '../model/geometry';
import { applyTransform, transformAt } from '../model/keyframes';
import { parseSubtitles } from '../model/subtitles';
import {
  canMix,
  clipEnd,
  findFreeStart,
  isActiveAt,
  isFree,
  liveOf,
  overlaps,
  pickTrack,
  projectDuration,
  snapToFrame,
  sourceTime,
  splitClip,
  touches,
  withDuration,
} from '../model/timeline';
import type {
  Anim,
  Asset,
  Clip,
  Frame,
  FrameShape,
  Project,
  TextStyle,
  Track,
  TrackKind,
  Transform,
  Transition,
  TransitionType,
} from '../model/types';
import { commit, currentProject, patchClip, select, selectSeam, toast, useEditor } from './editor';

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
    if (isFontFile(file.name)) {
      await addFont(file);
      continue;
    }
    if (/\.(srt|vtt)$/i.test(file.name)) {
      addSubtitles(await file.text(), file.name);
      continue;
    }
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

/** 글꼴 파일을 등록하고, 고른 글자가 있으면 바로 적용한다. */
export const addFont = async (file: File): Promise<string | null> => {
  const id = fontIdFor(file.name);
  try {
    await registerFont(id, file);
  } catch (e) {
    console.error(e);
    toast(`${file.name}: 글꼴 파일을 읽을 수 없습니다.`, true);
    return null;
  }
  await saveFont(id, file).catch((e) => console.warn(e));
  const texts = new Set(selected(currentProject()).filter((c) => c.text).map((c) => c.id));
  if (texts.size) commit((p) => ({ ...p, clips: p.clips.map((c) => (texts.has(c.id) ? { ...c, text: { ...c.text!, font: id } } : c)) }));
  toast(`'${fontLabel(id)}' 글꼴을 넣었습니다.`);
  return id;
};

/** 자막 파일의 문장마다 글자 클립을 만들어 새 트랙에 놓는다. */
const addSubtitles = (source: string, name: string): void => {
  const cues = parseSubtitles(source);
  if (!cues.length) return toast(`${name}: 자막을 찾을 수 없습니다.`, true);
  const p = currentProject();
  const track = makeTrack('visual');
  const size = Math.round(Math.min(p.width, p.height) / 15);
  let end = 0;
  const clips = cues.flatMap((cue) => {
    const start = Math.max(end, cue.start);
    if (cue.end - start < 0.05) return [];
    end = cue.end;
    return makeClip('text', track.id, start, cue.end - start, {
      text: { ...defaultText(), content: cue.text, font: 'Noto Sans KR', bold: true, size, strokeWidth: size * 0.07 },
      transform: { position: [p.width / 2, p.height * 0.88], scale: [1, 1], rotation: [0], opacity: [1] },
    });
  });
  commit(() => ({ ...p, tracks: [track, ...p.tracks], clips: [...p.clips, ...clips] }));
  select(clips.map((c) => c.id));
  toast(`자막 ${clips.length}개를 넣었습니다.`);
};

/** 재생헤드 자리에 새로 만든 클립을 얹는다. */
const addMade = (make: (p: Project, start: number, duration: number) => Clip): Clip => {
  const p = currentProject();
  const start = snapToFrame(now(), p.fps);
  const done = place(p, make(p, start, overlayDuration(p, start, 5)), {});
  commit(() => done.project);
  select([done.clip.id]);
  return done.clip;
};

export const addText = (style: Partial<TextStyle> = {}): void => {
  const clip = addMade((p, start, duration) => {
    const unit = Math.min(p.width, p.height) / 9;
    const text = { ...defaultText(), ...style, size: Math.round(unit) };
    text.strokeWidth = Math.round((style.strokeWidth ?? 0) * unit);
    return makeClip('text', '', start, duration, {
      text,
      transform: { position: [p.width / 2, p.height * 0.8], scale: [1, 1], rotation: [0], opacity: [1] },
    });
  });
  void loadFont(clip.text!);
};

export const addShape = (shape: FrameShape): void =>
  void addMade((p, start, duration) => {
    const side = Math.round(Math.min(p.width, p.height) * 0.4);
    return makeClip('shape', '', start, duration, {
      fill: { w: shape === 'rect' || shape === 'bubble' || shape === 'arrow' ? Math.round(side * 1.5) : side, h: side, color: '#ff6b4a', color2: null },
      frame: { ...makeClip('shape', '', 0, 1).frame, shape },
      transform: { position: [p.width / 2, p.height / 2], scale: [1, 1], rotation: [0], opacity: [1] },
    });
  });

/** 화면을 가득 채우는 색 배경 */
export const addBackdrop = (color: string, color2: string | null): void =>
  void addMade((p, start, duration) =>
    makeClip('shape', '', start, duration, {
      fill: { w: p.width, h: p.height, color, color2 },
      transform: { position: [p.width / 2, p.height / 2], scale: [1, 1], rotation: [0], opacity: [1] },
    }),
  );

/** 아래에 있는 모든 화면에 한꺼번에 효과를 거는 레이어 */
export const addAdjustment = (): void => {
  const p = currentProject();
  const end = projectDuration(p);
  if (end <= 0) return toast('먼저 이미지나 영상을 넣어 주세요.');
  const track = makeTrack('visual');
  const clip = makeClip('adjust', track.id, 0, end);
  commit(() => ({ ...p, tracks: [track, ...p.tracks], clips: [...p.clips, clip] }));
  select([clip.id]);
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

const patchSelected = (patch: (c: Clip, p: Project) => Partial<Clip>, key: string | null = null): number => {
  const p = currentProject();
  const locked = lockedIds(p);
  const ids = new Set(selected(p).filter((c) => !locked.has(c.trackId)).map((c) => c.id));
  if (ids.size) commit(() => ({ ...p, clips: p.clips.map((c) => (ids.has(c.id) ? { ...c, ...patch(c, p) } : c)) }), key);
  return ids.size;
};

/** 필터를 고른 클립 모두에 적용한다. 고른 것이 없으면 재생헤드 아래의 맨 밑 장면에. */
export const applyLook = (id: string): void => {
  const look = LOOKS.find((l) => l.id === id)!;
  if (!selected(currentProject()).some((c) => c.type !== 'audio')) {
    const p = currentProject();
    const scene = p.clips
      .filter((c) => c.type !== 'audio' && isActiveAt(c, now()))
      .sort((a, b) => p.tracks.findIndex((t) => t.id === b.trackId) - p.tracks.findIndex((t) => t.id === a.trackId))[0];
    if (!scene) return toast('필터를 적용할 클립을 먼저 선택해 주세요.');
    select([scene.id]);
  }
  patchSelected((c) => (c.type === 'audio' ? {} : { filters: { ...NO_FILTERS, ...look.filters }, fx: { ...NO_FX, key: c.fx.key, ...look.fx } }));
};

export const setFrame = (patch: Partial<Frame>, key: string | null = null): void =>
  void patchSelected((c) => ({ frame: { ...c.frame, ...patch } }), key);

/** 등장·퇴장·반복 움직임을 바꾸고 그 부분을 재생해 보여 준다. */
export const setAnim = (which: 'animIn' | 'animOut', anim: Anim | null, show = true): void => {
  if (!patchSelected(() => ({ [which]: anim }), show ? null : which) || !anim || !show) return;
  const c = selected(currentProject())[0];
  if (which === 'animIn') playRange(c.start, c.start + anim.duration + 0.4);
  else playRange(Math.max(c.start, clipEnd(c) - anim.duration - 0.4), clipEnd(c));
};

/** 앞뒤가 붙어 있어 전환을 넣을 수 있는 경계들(뒤쪽 클립) */
export const seamsOf = (p: Project): Clip[] => {
  const locked = lockedIds(p);
  return p.clips.filter((b) => !locked.has(b.trackId) && p.clips.some((a) => canMix(p, a, b)));
};

/** 고른 경계, 고른 클립의 가장 가까운 경계, 재생헤드에서 가장 가까운 경계 순으로 고른다. */
const targetSeams = (p: Project): Clip[] => {
  const all = seamsOf(p);
  const { seam } = useEditor.getState();
  const chosen = all.find((c) => c.id === seam);
  if (chosen) return [chosen];
  const picked = selected(p);
  const near = (list: Clip[]) => [...list].sort((a, b) => Math.abs(a.start - now()) - Math.abs(b.start - now())).slice(0, 1);
  if (picked.length > 1) return all.filter((b) => picked.includes(b) && picked.some((a) => canMix(p, a, b)));
  if (picked.length === 1) return near(all.filter((b) => b === picked[0] || canMix(p, picked[0], b)));
  return near(all.filter((c) => c.type !== 'audio'));
};

const DEFAULT_TRANSITION = 0.8;

const showSeam = (id: string): void => {
  const p = currentProject();
  const { head } = liveOf(p, p.clips.find((c) => c.id === id)!);
  if (head) playRange(Math.max(0, head.from - 0.25), head.to + 0.25);
};

export const applyTransition = (type: TransitionType, seamId?: string): void => {
  const p = currentProject();
  const seams = seamId ? seamsOf(p).filter((c) => c.id === seamId) : targetSeams(p);
  if (!seams.length) return toast('전환은 같은 줄에 붙어 있는 두 클립 사이에 들어갑니다. 하나뿐이면 속성의 등장·퇴장을 써 보세요.');
  const ids = new Set(seams.map((c) => c.id));
  commit(() => ({
    ...p,
    clips: p.clips.map((c) => (ids.has(c.id) ? { ...c, transition: { type, duration: c.transition?.duration ?? DEFAULT_TRANSITION } } : c)),
  }));
  if (seams.length === 1) selectSeam(seams[0].id);
  showSeam(seams[0].id);
};

export const patchTransition = (id: string, patch: Partial<Transition>): void =>
  patchClip(id, (c) => (c.transition ? { transition: { ...c.transition, ...patch } } : {}), 'transition');

export const removeTransition = (id: string): void => patchClip(id, () => ({ transition: null }));

/** 이 전환을 이어진 모든 경계에 똑같이 넣는다. */
export const spreadTransition = (id: string): void => {
  const p = currentProject();
  const from = p.clips.find((c) => c.id === id);
  if (!from?.transition) return;
  const ids = new Set(seamsOf(p).filter((c) => (c.type === 'audio') === (from.type === 'audio')).map((c) => c.id));
  commit(() => ({ ...p, clips: p.clips.map((c) => (ids.has(c.id) ? { ...c, transition: { ...from.transition! } } : c)) }));
  toast(`경계 ${ids.size}곳에 넣었습니다.`);
};

const FREEZE = 2;

/** 재생헤드의 장면을 멈춘 그림으로 끼워 넣고 뒤를 그만큼 민다. */
export const freezeFrame = async (id: string): Promise<void> => {
  const c = currentProject().clips.find((x) => x.id === id);
  const t = snapToFrame(now(), currentProject().fps);
  if (!c || !isActiveAt(c, t)) return toast('재생헤드를 클립 안에 놓아 주세요.');
  const name = currentProject().assets.find((a) => a.id === c.assetId)?.name ?? '';
  let asset: Asset;
  try {
    const blob = await grabFrame(c, sourceTime(c, t));
    asset = await loadMedia(blob, `정지 화면 ${name.replace(/\.[^.]+$/, '')}.png`);
    saveMedia(asset.id, blob).catch((e) => console.warn(e));
  } catch (e) {
    console.error(e);
    return toast('이 장면을 그림으로 가져오지 못했습니다.', true);
  }
  const parts = splitClip(c, t, uid());
  const still = makeClip('image', c.trackId, t, FREEZE, {
    ...structuredClone({ crop: c.crop, filters: c.filters, fx: c.fx, frame: c.frame, blend: c.blend }),
    assetId: asset.id,
    flipX: c.flipX,
    flipY: c.flipY,
    transform: transformAt(c, t),
  });
  commit((p) => ({
    ...p,
    assets: [...p.assets, asset],
    clips: [
      ...p.clips.flatMap((x) => {
        if (x.trackId !== c.trackId) return [x];
        if (x.id === c.id) return parts ? [parts[0], { ...parts[1], start: t + FREEZE }] : [t - c.start < c.duration / 2 ? { ...x, start: x.start + FREEZE } : x];
        return [x.start >= clipEnd(c) - 1e-4 ? { ...x, start: x.start + FREEZE } : x];
      }),
      parts ? still : { ...still, start: t - c.start < c.duration / 2 ? c.start : clipEnd(c) },
    ],
  }));
  select([still.id]);
};

export const deleteSelection = (ripple = false): void => {
  const p = currentProject();
  const { seam } = useEditor.getState();
  if (seam) return removeTransition(seam);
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
    // 앞 클립도 함께 복사한 경우에만 전환을 가져간다.
    const joined = source.some((o) => o.trackId === c.trackId && o.start < c.start && touches(p, o, c));
    const sameTrack = p.tracks.some((t) => t.id === c.trackId && !t.locked) && isFree(p, c.trackId, start, c.duration);
    const done = place(p, { ...c, id: uid(), start, transition: joined ? c.transition : null }, sameTrack ? { trackId: c.trackId } : {});
    p = done.project;
    ids.push(done.clip.id);
  }
  if (!ids.length) return;
  commit(() => p);
  select(ids);
};

/** 복사한 클립의 색·효과·모양·움직임만 고른 클립들에 입힌다. */
export const pasteLook = (): void => {
  const from = clipboard[0];
  if (!from) return toast('먼저 효과를 가져올 클립을 Ctrl+C로 복사해 주세요.');
  const { filters, fx, frame, animIn, animOut, animLoop, blend } = from;
  patchSelected(() => ({ filters, fx, frame, animIn, animOut, animLoop, blend }));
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
  const clips = selected(p).filter((c) => isPlaced(c.type) && !locked.has(c.trackId));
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
        if (!isPlaced(c.type)) return c;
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
    if (!isPlaced(c.type)) continue;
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
