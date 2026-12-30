import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as RPointerEvent,
} from 'react';
import { pause, seek, usePlayer } from '../engine/player';
import { getMedia } from '../media/library';
import { makeTrack, trackKindFor } from '../model/factory';
import {
  clipEnd,
  findFreeStart,
  formatTime,
  isFree,
  liveOf,
  projectDuration,
  rollEdit,
  snapEdges,
  snapTargets,
  snapToFrame,
  touches,
  trackLabel,
  trimEnd,
  trimStart,
} from '../model/timeline';
import type { AnimProp, Clip, ClipType, Project, Track, TransitionType } from '../model/types';
import {
  addAsset,
  addTrack,
  applyTransition,
  deleteSelection,
  duplicateSelection,
  importFiles,
  patchTrack,
  removeTrack,
  seamsOf,
  setDuration,
  splitAtPlayhead,
} from '../store/actions';
import { transitionName } from '../model/catalog';
import { commit, currentProject, endGesture, select, selectSeam, toggleSelect, useEditor } from '../store/editor';
import { ClipStrip } from './ClipStrip';
import { ASSET_MIME, trackPointer, TRANSITION_MIME } from './drag';
import { animSpans } from './EffectPanels';
import { Num } from './fields';
import { Icon } from './Icon';

const HEAD = 104;
const LANE_H = { visual: 58, audio: 46 } as const;
const SNAP_PX = 8;
export const ZOOM_MIN = 4;
export const ZOOM_MAX = 1200;

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

const TYPE_NAME: Record<ClipType, string> = { image: '이미지', gif: 'GIF', video: '영상', audio: '소리', text: '텍스트', shape: '도형', adjust: '조정 레이어' };

const clipName = (p: Project, c: Clip): string =>
  c.type === 'text' ? c.text!.content.split('\n')[0] : c.type === 'shape' || c.type === 'adjust' ? TYPE_NAME[c.type] : (p.assets.find((a) => a.id === c.assetId)?.name ?? '');

export const Timeline = () => {
  const project = useEditor((s) => s.project);
  const selection = useEditor((s) => s.selection);
  const seam = useEditor((s) => s.seam);
  const zoom = useEditor((s) => s.zoom);
  const snapping = useEditor((s) => s.snapping);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: 0, width: 800 });
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const [drop, setDrop] = useState<{ trackId: string; start: number } | null>(null);

  const duration = projectDuration(project);
  const total = Math.max(view.width - HEAD, (duration + 8) * zoom);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (el) setView({ left: el.scrollLeft, width: el.clientWidth });
  }, []);

  useLayoutEffect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(scroller.current!);
    return () => ro.disconnect();
  }, [measure]);

  const zoomAround = useCallback((next: number, clientX?: number) => {
    const el = scroller.current!;
    const z0 = useEditor.getState().zoom;
    const z1 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
    if (z0 === z1) return;
    // 마우스 위치(없으면 재생헤드)가 화면에서 움직이지 않도록 스크롤을 맞춘다.
    const x = clientX !== undefined
      ? clientX - el.getBoundingClientRect().left - HEAD
      : Math.min(Math.max(usePlayer.getState().time * z0 - el.scrollLeft, 0), el.clientWidth - HEAD);
    const t = (el.scrollLeft + x) / z0;
    useEditor.setState({ zoom: z1 });
    requestAnimationFrame(() => {
      el.scrollLeft = t * z1 - x;
      measure();
    });
  }, [measure]);

  useEffect(() => {
    const el = scroller.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAround(useEditor.getState().zoom * Math.exp(-e.deltaY * 0.004), e.clientX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAround]);

  // 재생 중 재생헤드가 화면을 벗어나면 한 페이지 넘긴다.
  useEffect(
    () =>
      usePlayer.subscribe((s, prev) => {
        const el = scroller.current;
        if (!el || s.time === prev.time || !s.playing) return;
        const x = s.time * useEditor.getState().zoom - el.scrollLeft;
        if (x < 0 || x > el.clientWidth - HEAD - 24) el.scrollLeft = s.time * useEditor.getState().zoom - 40;
      }),
    [],
  );

  // 새로 들어간 클립이 화면 밖에 있으면 보이는 곳까지 스크롤한다.
  const count = useRef(project.clips.length);
  useEffect(() => {
    const added = project.clips.length > count.current;
    count.current = project.clips.length;
    const el = scroller.current!;
    const clip = added && selection.length === 1 && el.querySelector<HTMLElement>(`[data-clip="${selection[0]}"]`);
    if (!clip) return;
    const r = clip.getBoundingClientRect();
    const v = el.getBoundingClientRect();
    if (r.left > v.right - 24 || r.right < v.left + HEAD + 8) el.scrollLeft += r.left - v.left - HEAD - 40;
    if (r.top < v.top + 26) el.scrollTop += r.top - v.top - 32;
    else if (r.bottom > v.bottom) el.scrollTop += r.bottom - v.bottom + 6;
  }, [project.clips.length, selection]);

  const timeAt = (clientX: number) => {
    const el = scroller.current!;
    return Math.max(0, (clientX - el.getBoundingClientRect().left - HEAD + el.scrollLeft) / zoom);
  };

  const scrub = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    pause();
    const go = (x: number) => seek(snapToFrame(timeAt(x), project.fps));
    go(e.clientX);
    trackPointer(e, (ev) => go(ev.clientX));
  };

  const laneUnder = (y: number): { id: string; kind: string } | 'above' | null => {
    const lanes = [...scroller.current!.querySelectorAll<HTMLElement>('[data-lane]')];
    for (const el of lanes) {
      const r = el.getBoundingClientRect();
      if (y >= r.top && y < r.bottom) return { id: el.dataset.lane!, kind: el.dataset.kind! };
    }
    return lanes.length && y < lanes[0].getBoundingClientRect().top ? 'above' : null;
  };

  const snap = (edges: number[], p: Project, ignore: Set<string>, ev: PointerEvent): number => {
    if (!snapping || ev.ctrlKey || ev.metaKey) {
      setSnapAt(null);
      return 0;
    }
    const s = snapEdges(edges, snapTargets(p, ignore, usePlayer.getState().time), SNAP_PX / zoom);
    setSnapAt(s.at);
    return s.delta;
  };
  const finish = () => {
    setSnapAt(null);
    endGesture();
  };

  const startClipDrag = (e: RPointerEvent, clip: Clip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const track = project.tracks.find((t) => t.id === clip.trackId)!;
    if (e.shiftKey) return toggleSelect(clip.id);
    const already = selection.includes(clip.id);
    if (!already) select([clip.id]);
    if (track.locked) return;
    const p0 = currentProject();
    const ids = new Set(already ? selection : [clip.id]);
    const from = timeAt(e.clientX);
    const fresh = makeTrack('visual');
    trackPointer(
      e,
      (ev) => {
        const delta = timeAt(ev.clientX) - from;
        if (ids.size > 1) return moveGroup(p0, ids, delta, ev);
        let start = Math.max(0, snapToFrame(clip.start + delta, p0.fps));
        start += snap([start, start + clip.duration], p0, ids, ev);
        const under = laneUnder(ev.clientY);
        const wantsNew = clip.type !== 'audio' && (under === 'above' || (under !== null && under.id === fresh.id));
        if (wantsNew) {
          return commit(
            () => ({
              ...p0,
              tracks: [fresh, ...p0.tracks],
              clips: p0.clips.map((c) => (c.id === clip.id ? { ...c, trackId: fresh.id, start: Math.max(0, start) } : c)),
            }),
            'timeline',
          );
        }
        const target = under && under !== 'above' ? p0.tracks.find((t) => t.id === under.id) : undefined;
        const trackId = target && !target.locked && target.kind === trackKindFor(clip.type) ? target.id : clip.trackId;
        const free = findFreeStart(p0, trackId, start, clip.duration, ids);
        commit(() => ({ ...p0, clips: p0.clips.map((c) => (c.id === clip.id ? { ...c, trackId, start: free } : c)) }), 'timeline');
      },
      (moved) => {
        finish();
        if (!moved && already && ids.size > 1) select([clip.id]);
      },
    );
  };

  const moveGroup = (p0: Project, ids: Set<string>, wanted: number, ev: PointerEvent) => {
    const locked = new Set(p0.tracks.filter((t) => t.locked).map((t) => t.id));
    const group = p0.clips.filter((c) => ids.has(c.id) && !locked.has(c.trackId));
    let delta = Math.max(snapToFrame(wanted, p0.fps), -Math.min(...group.map((c) => c.start)));
    delta += snap(group.flatMap((c) => [c.start + delta, clipEnd(c) + delta]), p0, ids, ev);
    if (!group.every((c) => c.start + delta >= -1e-6 && isFree(p0, c.trackId, c.start + delta, c.duration, ids))) return;
    const moving = new Set(group.map((c) => c.id));
    commit(
      () => ({ ...p0, clips: p0.clips.map((c) => (moving.has(c.id) ? { ...c, start: Math.max(0, c.start + delta) } : c)) }),
      'timeline',
    );
  };

  const startTrim = (e: RPointerEvent, clip: Clip, side: 'start' | 'end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select([clip.id]);
    const p0 = currentProject();
    if (p0.tracks.find((t) => t.id === clip.trackId)?.locked) return;
    const asset = p0.assets.find((a) => a.id === clip.assetId);
    const edge = side === 'start' ? clip.start : clipEnd(clip);
    const grab = timeAt(e.clientX) - edge;
    const only = new Set([clip.id]);
    trackPointer(
      e,
      (ev) => {
        let to = snapToFrame(timeAt(ev.clientX) - grab, p0.fps);
        to += snap([to], p0, only, ev);
        const patch = side === 'start' ? trimStart(p0, clip, to) : trimEnd(p0, clip, to, asset);
        commit(() => ({ ...p0, clips: p0.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)) }), 'timeline');
      },
      finish,
    );
  };

  /** 이어진 두 클립의 경계를 끌어 양쪽 길이를 함께 바꾼다. */
  const startRoll = (e: RPointerEvent, a: Clip, b: Clip) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p0 = currentProject();
    const asset = p0.assets.find((o) => o.id === a.assetId);
    const grab = timeAt(e.clientX) - b.start;
    const both = new Set([a.id, b.id]);
    trackPointer(
      e,
      (ev) => {
        let to = snapToFrame(timeAt(ev.clientX) - grab, p0.fps);
        to += snap([to], p0, both, ev);
        const [left, right] = rollEdit(p0, a, b, to, asset);
        commit(
          () => ({ ...p0, clips: p0.clips.map((c) => (c.id === a.id ? { ...c, ...left } : c.id === b.id ? { ...c, ...right } : c)) }),
          'timeline',
        );
      },
      (moved) => {
        finish();
        if (!moved) selectSeam(b.id);
      },
    );
  };

  const startKeyDrag = (e: RPointerEvent, clip: Clip, t: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select([clip.id]);
    pause();
    seek(clip.start + t);
    const p0 = currentProject();
    trackPointer(
      e,
      (ev) => {
        const at = Math.min(Math.max(snapToFrame(timeAt(ev.clientX), p0.fps) - clip.start, 0), clip.duration);
        const keyframes = Object.fromEntries(
          Object.entries(clip.keyframes).map(([prop, list]) => {
            const hit = list.some((k) => same(k.t, t));
            if (!hit) return [prop, list];
            // 옮긴 자리에 이미 키프레임이 있으면 덮어쓴다.
            const rest = list.filter((k) => same(k.t, t) || !same(k.t, at));
            return [prop, rest.map((k) => (same(k.t, t) ? { ...k, t: at } : k)).sort((a, b) => a.t - b.t)];
          }),
        ) as Partial<Record<AnimProp, Clip['keyframes'][AnimProp]>>;
        commit(() => ({ ...p0, clips: p0.clips.map((c) => (c.id === clip.id ? { ...c, keyframes } : c)) }), 'timeline');
        seek(clip.start + at);
      },
      finish,
    );
  };

  /** 놓으면 들어갈 자리. 내용이 끝난 뒤에 놓으면 검은 빈틈이 생기지 않게 끝에 붙인다. */
  const dropAt = (e: DragEvent): { trackId: string; start: number } => {
    let start = Math.min(timeAt(e.clientX), duration);
    if (snapping) start += snapEdges([start], snapTargets(project, new Set(), usePlayer.getState().time), SNAP_PX / zoom).delta;
    start = Math.max(0, snapToFrame(start, project.fps));
    const under = laneUnder(e.clientY);
    const id = under && under !== 'above' ? under.id : '';
    return { trackId: id && isFree(project, id, start, 1 / project.fps) ? id : '', start };
  };
  /** 전환을 놓을 경계. 포인터가 있는 줄에서, 없으면 전체에서 가장 가까운 곳 */
  const seamNear = (e: DragEvent): Clip | undefined => {
    const t = timeAt(e.clientX);
    const under = laneUnder(e.clientY);
    const all = seamsOf(project);
    const lane = under && under !== 'above' ? all.filter((c) => c.trackId === under.id) : [];
    return (lane.length ? lane : all).sort((a, b) => Math.abs(a.start - t) - Math.abs(b.start - t))[0];
  };
  const dragOver = (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes(TRANSITION_MIME)) return setSnapAt(seamNear(e)?.start ?? null);
    const at = dropAt(e);
    if (at.trackId !== drop?.trackId || at.start !== drop.start) setDrop(at);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const transition = e.dataTransfer.getData(TRANSITION_MIME) as TransitionType | '';
    if (transition) {
      setSnapAt(null);
      return applyTransition(transition, seamNear(e)?.id);
    }
    const at = dropAt(e);
    setDrop(null);
    const where = { start: at.start, ...(at.trackId && { trackId: at.trackId }) };
    const id = e.dataTransfer.getData(ASSET_MIME);
    if (id) addAsset(id, where);
    else if (e.dataTransfer.files.length) void importFiles([...e.dataTransfer.files], where);
  };

  const fit = () => {
    const el = scroller.current!;
    useEditor.setState({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, (el.clientWidth - HEAD - 40) / Math.max(1, duration))) });
    el.scrollLeft = 0;
  };

  const has = selection.length > 0 || !!seam;
  const single = selection.length === 1 ? project.clips.find((c) => c.id === selection[0]) : undefined;
  return (
    <section
      className={`timeline${drop ? ' dropping' : ''}`}
      aria-label="타임라인"
      onDragOver={dragOver}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDrop(null);
        setSnapAt(null);
      }}
      onDrop={onDrop}
    >
      <div className="tools">
        <button onClick={splitAtPlayhead} title="재생헤드에서 자르기 (S)">
          <Icon name="cut" size={16} />
          <span>자르기</span>
        </button>
        <button onClick={() => duplicateSelection()} disabled={!selection.length} title="복제 (Ctrl+D)">
          <Icon name="copy" size={16} />
          <span>복제</span>
        </button>
        <button onClick={() => deleteSelection()} disabled={!has} title="삭제 (Delete) · 빈틈까지 당기기 (Shift+Delete)">
          <Icon name="trash" size={16} />
          <span>삭제</span>
        </button>
        <button
          className={snapping ? 'on' : ''}
          aria-pressed={snapping}
          onClick={() => useEditor.setState({ snapping: !snapping })}
          title="가장자리에 자석처럼 붙이기 (N) · 드래그 중 Ctrl을 누르면 잠시 해제"
        >
          <Icon name="magnet" size={16} />
          <span>스냅</span>
        </button>
        <i />
        <button onClick={() => addTrack('visual')} title="영상 트랙 추가">
          <Icon name="plus" size={16} />
          <span>영상 트랙</span>
        </button>
        <button onClick={() => addTrack('audio')} title="소리 트랙 추가">
          <Icon name="plus" size={16} />
          <span>소리 트랙</span>
        </button>
        <i />
        {single && (
          <div className="length" title="이 클립이 차지하는 시간 · 숫자를 입력하고 Enter">
            <Num
              key={single.id}
              id="clip-length"
              label="클립 길이"
              unit="초"
              digits={2}
              step={0.05}
              min={0.05}
              value={single.duration}
              onChange={(d) => setDuration(single.id, d)}
            />
          </div>
        )}
        <button onClick={fit} title="전체 보기">전체 보기</button>
        <input
          type="range"
          aria-label="타임라인 확대"
          min={Math.log(ZOOM_MIN)}
          max={Math.log(ZOOM_MAX)}
          step={0.01}
          value={Math.log(zoom)}
          onChange={(e) => zoomAround(Math.exp(+e.target.value))}
        />
      </div>
      <div
        className="lanes"
        ref={scroller}
        onScroll={measure}
        onPointerDown={(e) => {
          if (e.button === 0 && (e.target as HTMLElement).closest('[data-lane]')) select([]);
        }}
      >
        <div className="canvas" style={{ width: HEAD + total }}>
          <Ruler zoom={zoom} view={view} fps={project.fps} onScrub={scrub} />
          {project.tracks.map((track) => {
            const clips = project.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
            const joined = clips.map((c, i) => i > 0 && touches(project, clips[i - 1], c));
            return (
              <div className={`track ${track.kind}`} key={track.id} style={{ height: LANE_H[track.kind] }}>
                <TrackHead project={project} track={track} />
                <div
                  className={`lane${track.hidden ? ' off' : ''}${track.locked ? ' locked' : ''}`}
                  data-lane={track.id}
                  data-kind={track.kind}
                >
                  {drop?.trackId === track.id && <div className="drop" style={{ left: drop.start * zoom }} />}
                  {clips.map((c, i) => (
                    <ClipView
                      key={c.id}
                      clip={c}
                      name={clipName(project, c)}
                      loop={c.type === 'gif' ? (getMedia(c.assetId)?.animated?.duration ?? 0) : 0}
                      selected={selection.includes(c.id)}
                      zoom={zoom}
                      height={LANE_H[track.kind] - 6}
                      viewLeft={view.left}
                      viewRight={view.left + view.width}
                      onDrag={startClipDrag}
                      onTrim={startTrim}
                      onKey={startKeyDrag}
                      joinedStart={joined[i]}
                      joinedEnd={!!joined[i + 1]}
                    />
                  ))}
                  {clips.map((c) => {
                    const { head } = liveOf(project, c);
                    return head ? (
                      <button
                        key={`${c.id}-mix`}
                        className={`mix${seam === c.id ? ' on' : ''}`}
                        style={{ left: head.from * zoom, width: (head.to - head.from) * zoom }}
                        title={`전환: ${transitionName(head.type)}`}
                        aria-label={`전환 ${transitionName(head.type)}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => selectSeam(c.id)}
                      />
                    ) : null;
                  })}
                  {!track.locked &&
                    clips.map((c, i) =>
                      joined[i] ? (
                        <span
                          key={`${c.id}-seam`}
                          className={`seam${seam === c.id ? ' on' : ''}`}
                          style={{ left: c.start * zoom }}
                          title="누르면 전환 효과 · 끌면 두 클립의 길이를 함께 조절"
                          onPointerDown={(e) => startRoll(e, clips[i - 1], c)}
                        />
                      ) : null,
                    )}
                </div>
              </div>
            );
          })}
          {drop?.trackId === '' && <div className="snapline drop-at" style={{ left: HEAD + drop.start * zoom }} />}
          {snapAt !== null && <div className="snapline" style={{ left: HEAD + snapAt * zoom }} />}
          <Playhead zoom={zoom} viewLeft={view.left} onScrub={scrub} />
        </div>
      </div>
    </section>
  );
};

const same = (a: number, b: number) => Math.abs(a - b) < 1e-3;

const Ruler = ({ zoom, view, fps, onScrub }: {
  zoom: number;
  view: { left: number; width: number };
  fps: number;
  onScrub: (e: RPointerEvent) => void;
}) => {
  const step = STEPS.find((s) => s * zoom >= 76) ?? STEPS[STEPS.length - 1];
  const first = Math.floor(view.left / zoom / step);
  const last = Math.ceil((view.left + view.width) / zoom / step);
  const ticks = [];
  for (let i = first; i <= last; i++) {
    ticks.push(
      <span key={i} style={{ left: i * step * zoom, width: step * zoom }}>
        {step < 1 ? formatTime(i * step, fps) : formatTime(i * step, fps).slice(0, 5)}
      </span>,
    );
  }
  return (
    <div className="ruler" onPointerDown={onScrub}>
      <div className="corner" />
      <div className="ticks">{ticks}</div>
    </div>
  );
};

const Playhead = ({ zoom, viewLeft, onScrub }: { zoom: number; viewLeft: number; onScrub: (e: RPointerEvent) => void }) => {
  const time = usePlayer((s) => s.time);
  // 왼쪽으로 스크롤되어 나가면 고정된 트랙 이름 위로 지나가지 않게 숨긴다.
  if (time * zoom < viewLeft - 1) return null;
  return (
    <div className="playhead" style={{ transform: `translateX(${HEAD + time * zoom}px)` }}>
      <b onPointerDown={onScrub} />
    </div>
  );
};

const TrackHead = ({ project, track }: { project: Project; track: Track }) => {
  const label = trackLabel(project, track);
  const visual = track.kind === 'visual';
  const only = project.tracks.filter((t) => t.kind === track.kind).length <= 1;
  return (
    <div className="head">
      <strong>{label}</strong>
      {visual && (
        <button
          className={track.hidden ? 'warn' : ''}
          title={track.hidden ? '트랙 보이기' : '트랙 숨기기'}
          aria-label={`${label} ${track.hidden ? '보이기' : '숨기기'}`}
          onClick={() => patchTrack(track.id, { hidden: !track.hidden })}
        >
          <Icon name={track.hidden ? 'eyeOff' : 'eye'} size={15} />
        </button>
      )}
      <button
        className={track.muted ? 'warn' : ''}
        title={track.muted ? '소리 켜기' : '소리 끄기'}
        aria-label={`${label} ${track.muted ? '소리 켜기' : '소리 끄기'}`}
        onClick={() => patchTrack(track.id, { muted: !track.muted })}
      >
        <Icon name={track.muted ? 'mute' : 'sound'} size={15} />
      </button>
      <button
        className={track.locked ? 'warn' : ''}
        title={track.locked ? '잠금 풀기' : '잠그기'}
        aria-label={`${label} ${track.locked ? '잠금 풀기' : '잠그기'}`}
        onClick={() => patchTrack(track.id, { locked: !track.locked })}
      >
        <Icon name={track.locked ? 'lock' : 'unlock'} size={15} />
      </button>
      {!only && !project.clips.some((c) => c.trackId === track.id) && (
        <button title="빈 트랙 삭제" aria-label={`${label} 삭제`} onClick={() => removeTrack(track.id)}>
          <Icon name="close" size={13} />
        </button>
      )}
    </div>
  );
};

interface ClipProps {
  clip: Clip;
  name: string;
  loop: number;
  selected: boolean;
  zoom: number;
  height: number;
  viewLeft: number;
  viewRight: number;
  onDrag: (e: RPointerEvent, c: Clip) => void;
  onTrim: (e: RPointerEvent, c: Clip, side: 'start' | 'end') => void;
  onKey: (e: RPointerEvent, c: Clip, t: number) => void;
  /** 앞뒤 클립과 붙어 있는지 */
  joinedStart: boolean;
  joinedEnd: boolean;
}

const ClipView = ({ clip, name, loop, selected, zoom, height, viewLeft, viewRight, onDrag, onTrim, onKey, joinedStart, joinedEnd }: ClipProps) => {
  const spans = animSpans(clip);
  const left = clip.start * zoom;
  const width = Math.max(3, clip.duration * zoom);
  const from = Math.max(0, viewLeft - left);
  const to = Math.min(width, viewRight - left);
  const keys = [...new Set(Object.values(clip.keyframes).flatMap((l) => l.map((k) => Math.round(k.t * 1000) / 1000)))].filter(
    (t) => t >= 0 && t <= clip.duration + 1e-3,
  );
  return (
    <div
      className={`clip ${clip.type}${selected ? ' selected' : ''}`}
      data-clip={clip.id}
      style={{ left, width, height }}
      title={`${TYPE_NAME[clip.type]} · ${name}`}
      onPointerDown={(e) => onDrag(e, clip)}
    >
      <div className="body">
        {clip.assetId && to > from && <ClipStrip clip={clip} zoom={zoom} from={from} to={to} height={height} />}
        {loop > 0 && <LoopMarks clip={clip} loop={loop} zoom={zoom} from={from} to={to} />}
        {clip.fadeIn > 0 && <span className="fade in" style={{ width: clip.fadeIn * zoom }} />}
        {clip.fadeOut > 0 && <span className="fade out" style={{ width: clip.fadeOut * zoom }} />}
        {spans.in > 0 && <span className="motion in" style={{ width: spans.in * zoom }} />}
        {spans.out > 0 && <span className="motion out" style={{ width: spans.out * zoom }} />}
        <label style={{ marginLeft: from }}>
          {clip.type === 'gif' && <em>GIF</em>}
          {name}
          {clip.speed !== 1 && <small>{clip.speed}×</small>}
        </label>
      </div>
      {to - from > (joinedEnd ? 64 : 48) && (
        <span className="len" style={{ right: width - to + (joinedEnd ? 20 : 5) }}>
          {Number(clip.duration.toFixed(2))}초
        </span>
      )}
      <span className={`trim start${joinedStart ? ' joined' : ''}`} onPointerDown={(e) => onTrim(e, clip, 'start')} />
      <span className={`trim end${joinedEnd ? ' joined' : ''}`} onPointerDown={(e) => onTrim(e, clip, 'end')} />
      {keys.map((t) => (
        <span key={t} className="key" style={{ left: t * zoom }} title="키프레임" onPointerDown={(e) => onKey(e, clip, t)} />
      ))}
    </div>
  );
};

/** GIF가 처음으로 되돌아가는 지점. 반복 단위에 맞춰 자르기 쉽게 표시한다. */
const LoopMarks = memo(({ clip, loop, zoom, from, to }: { clip: Clip; loop: number; zoom: number; from: number; to: number }) => {
  if (clip.gifMode === 'once') return null;
  const every = (loop / clip.speed) * zoom;
  if (every < 14) return null;
  const phase = ((((-clip.offset / clip.speed) * zoom) % every) + every) % every;
  const marks = [];
  for (let x = phase + Math.max(0, Math.floor((from - phase) / every)) * every; x < to; x += every) {
    if (x > 1) marks.push(<span key={x} className="loopmark" style={{ left: x }} />);
  }
  return <>{marks}</>;
});
