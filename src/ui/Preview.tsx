import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from 'react';
import { attachCanvas, pause, resizeCanvas, seek, stepFrames, togglePlay, usePlayer } from '../engine/player';
import { boxAt } from '../engine/render';
import { angleTo, hitBox, isRatio, normalizeAngle, RATIOS, resizeBox, rotate, snapMove, type Box, type Vec } from '../model/geometry';
import { applyTransform, transformAt } from '../model/keyframes';
import { isPlaced } from '../model/factory';
import { formatTime, isActiveAt, projectDuration, visibleClips } from '../model/timeline';
import { addAsset, importFiles, setRatio } from '../store/actions';
import { currentProject, endGesture, patchClip, select, toggleSelect, useEditor } from '../store/editor';
import { ASSET_MIME, trackPointer } from './drag';
import { Icon } from './Icon';

const HANDLES: [number, number][] = [
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
];
const ROTATE_GAP = 26;
const SNAP_PX = 7;

const cursorFor = (hx: number, hy: number, rot: number): string => {
  const deg = (((Math.atan2(hy, hx) * 180) / Math.PI + rot) % 180 + 180) % 180;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(deg / 45) % 4];
};

export const Preview = () => {
  const project = useEditor((s) => s.project);
  const selection = useEditor((s) => s.selection);
  const time = usePlayer((s) => s.time);
  const playing = usePlayer((s) => s.playing);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [hover, setHover] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    attachCanvas(canvas.current);
    return () => attachCanvas(null);
  }, []);

  useLayoutEffect(() => {
    const el = stage.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const margin = size.w < 560 ? 18 : Math.min(40, Math.max(20, size.h * 0.09));
  const view = Math.max(
    0.01,
    Math.min((size.w - margin * 2) / project.width, (size.h - margin * 2) / project.height),
  );
  const shown = { w: project.width * view, h: project.height * view };
  const origin = { x: (size.w - shown.w) / 2, y: (size.h - shown.h) / 2 };

  useLayoutEffect(() => {
    // 결과물보다 선명하게 보여 주면 오해가 생기므로 프로젝트 해상도를 넘지 않는다.
    const k = Math.min(1, view * (window.devicePixelRatio || 1));
    resizeCanvas(Math.max(1, Math.round(project.width * k)), Math.max(1, Math.round(project.height * k)));
  }, [project.width, project.height, view]);

  const toCanvas = (e: { clientX: number; clientY: number }): Vec => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - origin.x) / view, y: (e.clientY - r.top - origin.y) / view };
  };
  const toStage = (v: Vec): Vec => ({ x: origin.x + v.x * view, y: origin.y + v.y * view });

  const isLocked = (trackId: string) => project.tracks.find((t) => t.id === trackId)?.locked ?? false;
  const pick = (p: Vec) =>
    visibleClips(project, time)
      .reverse()
      .find((c) => isPlaced(c.type) && !isLocked(c.trackId) && hitBox(boxAt(project, c, time), p));

  const startMove = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    pause();
    const from = toCanvas(e);
    const hit = pick(from);
    if (!hit) return select([]);
    if (e.shiftKey) return toggleSelect(hit.id);
    select([hit.id]);
    const box = boxAt(project, hit, time);
    const canvasSize = { w: project.width, h: project.height };
    trackPointer(
      e,
      (ev) => {
        const p = toCanvas(ev);
        let dx = p.x - from.x;
        let dy = p.y - from.y;
        if (ev.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const next = { ...box, cx: box.cx + dx, cy: box.cy + dy };
        if (useEditor.getState().snapping && !ev.ctrlKey && !ev.metaKey) {
          const s = snapMove(next, canvasSize, SNAP_PX / view);
          next.cx += s.dx;
          next.cy += s.dy;
          setGuides({ x: s.guideX, y: s.guideY });
        } else setGuides({ x: null, y: null });
        patchClip(hit.id, (c) => applyTransform(c, { position: [next.cx, next.cy] }, time), 'stage');
      },
      () => {
        setGuides({ x: null, y: null });
        endGesture();
      },
    );
  };

  const active = project.clips.filter(
    (c) => selection.includes(c.id) && isPlaced(c.type) && isActiveAt(c, time) && !isLocked(c.trackId),
  );
  const single = !playing && active.length === 1 ? active[0] : null;

  const startResize = (e: RPointerEvent, hx: number, hy: number) => {
    if (!single) return;
    e.stopPropagation();
    const c0 = single;
    const box = boxAt(project, c0, time);
    const tr = transformAt(c0, time);
    trackPointer(
      e,
      (ev) => {
        const b = resizeBox(box, hx, hy, toCanvas(ev), ev.shiftKey, ev.altKey);
        const patch = {
          position: [b.cx, b.cy],
          scale: [(tr.scale[0] * b.w) / box.w, (tr.scale[1] * b.h) / box.h],
        };
        patchClip(c0.id, (c) => applyTransform(c, patch, time), 'stage');
      },
      endGesture,
    );
  };

  const startRotate = (e: RPointerEvent) => {
    if (!single) return;
    e.stopPropagation();
    const c0 = single;
    const box = boxAt(project, c0, time);
    const base = transformAt(c0, time).rotation[0];
    const from = angleTo(box, toCanvas(e));
    trackPointer(
      e,
      (ev) => {
        // 한 바퀴 넘게 돌리는 키프레임도 만들 수 있게, 기존 각도에 변화량을 더한다.
        let deg = base + normalizeAngle(angleTo(box, toCanvas(ev)) - from);
        const near = Math.round(deg / 90) * 90;
        if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        else if (Math.abs(deg - near) < 3) deg = near;
        patchClip(c0.id, (c) => applyTransform(c, { rotation: [deg] }, time), 'stage');
      },
      endGesture,
    );
  };

  const corners = (b: Box): Vec[] =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
      const r = rotate({ x: (x * b.w) / 2, y: (y * b.h) / 2 }, b.rot);
      return toStage({ x: b.cx + r.x, y: b.cy + r.y });
    });
  const outline = (b: Box) => corners(b).map((v) => `${v.x},${v.y}`).join(' ');

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDropping(false);
    const at = toCanvas(e);
    const id = e.dataTransfer.getData(ASSET_MIME);
    if (id) addAsset(id, { at });
    else if (e.dataTransfer.files.length) void importFiles([...e.dataTransfer.files], { at });
  };

  const hovered = !playing && hover && !selection.includes(hover) ? project.clips.find((c) => c.id === hover) : null;
  const box = single ? boxAt(project, single, time) : null;

  return (
    <section className="preview" aria-label="미리보기">
      <div
        ref={stage}
        className={`stage${dropping ? ' dropping' : ''}`}
        onPointerDown={startMove}
        onPointerMove={(e) => {
          if (e.buttons === 0 && !playing) setHover(pick(toCanvas(e))?.id ?? null);
        }}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={(e) => {
          if (pick(toCanvas(e))?.type === 'text') document.getElementById('text-content')?.focus();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={onDrop}
      >
        <canvas
          ref={canvas}
          className={project.background === null ? 'checker' : ''}
          style={{ left: origin.x, top: origin.y, width: shown.w, height: shown.h }}
        />
        <svg className="overlay" width={size.w} height={size.h}>
          {hovered && isActiveAt(hovered, time) && <polygon className="hover" points={outline(boxAt(project, hovered, time))} />}
          {!playing && active.map((c) => <polygon key={c.id} className="outline" points={outline(boxAt(project, c, time))} />)}
          {guides.x !== null && (
            <line className="guide" x1={toStage({ x: guides.x, y: 0 }).x} x2={toStage({ x: guides.x, y: 0 }).x} y1={0} y2={size.h} />
          )}
          {guides.y !== null && (
            <line className="guide" y1={toStage({ x: 0, y: guides.y }).y} y2={toStage({ x: 0, y: guides.y }).y} x1={0} x2={size.w} />
          )}
          {box && (
            <g transform={`translate(${toStage({ x: box.cx, y: box.cy }).x} ${toStage({ x: box.cx, y: box.cy }).y}) rotate(${box.rot})`}>
              <line className="stem" y1={(-box.h * view) / 2} y2={(-box.h * view) / 2 - ROTATE_GAP} />
              <g
                className="rotate"
                data-handle="rotate"
                transform={`translate(0 ${(-box.h * view) / 2 - ROTATE_GAP})`}
                onPointerDown={startRotate}
              >
                <circle className="grab" r={16} />
                <circle r={6} />
              </g>
              {HANDLES.map(([hx, hy]) => (
                <g
                  key={`${hx}${hy}`}
                  className="handle"
                  data-handle={`${hx},${hy}`}
                  style={{ cursor: cursorFor(hx, hy, box.rot) }}
                  transform={`translate(${(hx * box.w * view) / 2} ${(hy * box.h * view) / 2})`}
                  onPointerDown={(e) => startResize(e, hx, hy)}
                >
                  <circle className="grab" r={13} />
                  {hx && hy ? <rect x={-5} y={-5} width={10} height={10} rx={2} /> : (
                    <rect x={hx ? -3 : -8} y={hx ? -8 : -3} width={hx ? 6 : 16} height={hx ? 16 : 6} rx={3} />
                  )}
                </g>
              ))}
            </g>
          )}
        </svg>
      </div>
      <Transport />
    </section>
  );
};

const Transport = () => {
  const time = usePlayer((s) => s.time);
  const playing = usePlayer((s) => s.playing);
  const loop = usePlayer((s) => s.loop);
  const fps = useEditor((s) => s.project.fps);
  const duration = useEditor((s) => projectDuration(s.project));
  return (
    <div className="transport">
      <output className="timecode" aria-label="현재 시각" title="지금 위치 / 전체 길이 (분:초:프레임)">
        {formatTime(time, fps)} <span>/ {formatTime(duration, fps)}</span>
      </output>
      <div className="keys">
        <button className="icon" title="처음으로 (Home)" aria-label="처음으로" onClick={() => seek(0)}>
          <Icon name="prev" />
        </button>
        <button className="icon" title="이전 프레임 (←)" aria-label="이전 프레임" onClick={() => stepFrames(-1)}>
          <Icon name="left" />
        </button>
        <button className="play" title="재생 / 정지 (Space)" aria-label={playing ? '정지' : '재생'} onClick={togglePlay}>
          <Icon name={playing ? 'pause' : 'play'} size={20} />
        </button>
        <button className="icon" title="다음 프레임 (→)" aria-label="다음 프레임" onClick={() => stepFrames(1)}>
          <Icon name="right" />
        </button>
        <button className="icon" title="끝으로 (End)" aria-label="끝으로" onClick={() => seek(projectDuration(currentProject()))}>
          <Icon name="next" />
        </button>
      </div>
      <div className="end">
        <RatioPicker />
        <button
          className={`icon loop${loop ? ' on' : ''}`}
          title="반복 재생"
          aria-label="반복 재생"
          aria-pressed={loop}
          onClick={() => usePlayer.setState({ loop: !loop })}
        >
          <Icon name="loop" />
        </button>
      </div>
    </div>
  );
};

const RatioPicker = () => {
  const w = useEditor((s) => s.project.width);
  const h = useEditor((s) => s.project.height);
  const current = RATIOS.find((r) => isRatio({ w, h }, r));
  return (
    <label className="ratio" title="화면 비율">
      <span>비율</span>
      <select
        aria-label="화면 비율"
        value={current?.join(':') ?? ''}
        onChange={(e) => {
          const [a, b] = e.target.value.split(':').map(Number);
          setRatio(a, b);
          // 바로 스페이스로 재생할 수 있게 한다.
          e.target.blur();
        }}
      >
        {!current && <option value="" disabled>자유</option>}
        {RATIOS.map((r) => <option key={r.join(':')}>{r.join(':')}</option>)}
      </select>
    </label>
  );
};
