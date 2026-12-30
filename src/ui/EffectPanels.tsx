import { useEditor } from '../store/editor';
import { ANIMS, LOOPS, NO_FX, SHAPES, transitionName } from '../model/catalog';
import { canMix, clipEnd, liveOf } from '../model/timeline';
import type { Anim, AnimType, Clip, Fx, LoopType, Project } from '../model/types';
import { applyTransition, patchTransition, removeTransition, setAnim, setFrame, spreadTransition } from '../store/actions';
import { patchClip } from '../store/editor';
import { supportsFx } from '../engine/fx';
import { supportsFilters } from '../engine/render';
import { Choice, Color, Num, Section, Slider } from './fields';
import { TransitionGrid } from './TransitionGrid';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const sec = (v: number) => `${v.toFixed(1)}초`;

/** 고른 경계의 전환 */
export const SeamPanel = ({ project, clip }: { project: Project; clip: Clip }) => {
  const before = project.clips.find((a) => canMix(project, a, clip));
  const tr = clip.transition;
  const { head } = liveOf(project, clip);
  const max = before ? Math.min(before.duration, clip.duration) : 5;
  return (
    <>
      <Section title={tr ? `전환: ${transitionName(tr.type)}` : '전환 고르기'}>
        {tr ? (
          <>
            <Num
              label="전환 길이"
              unit="초"
              digits={2}
              step={0.05}
              min={0.1}
              max={Math.max(0.1, max)}
              value={head ? head.to - head.from : tr.duration}
              onChange={(duration) => patchTransition(clip.id, { duration })}
            />
            <div className="row">
              <button onClick={() => spreadTransition(clip.id)}>모든 경계에 넣기</button>
              <button onClick={() => removeTransition(clip.id)}>전환 빼기</button>
            </div>
          </>
        ) : (
          <p className="hint">고르면 바로 들어가고 그 부분이 재생됩니다. 경계를 끌면 두 클립의 길이가 함께 바뀝니다.</p>
        )}
        <TransitionGrid current={tr?.type} onPick={(type) => applyTransition(type, clip.id)} />
      </Section>
    </>
  );
};

const Chips = <T extends string>({ label, value, items, onPick }: {
  label: string;
  value: T | null;
  items: readonly (readonly [T, string])[];
  onPick: (v: T | null) => void;
}) => (
  <div className="chips" role="radiogroup" aria-label={label}>
    <button role="radio" aria-checked={value === null} className={value === null ? 'on' : ''} onClick={() => onPick(null)}>없음</button>
    {items.map(([v, name]) => (
      <button key={v} role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => onPick(v)}>
        {name}
      </button>
    ))}
  </div>
);

export const AnimSection = ({ clip }: { clip: Clip }) => {
  const kinds = clip.type === 'text' ? ANIMS : ANIMS.filter(([id]) => id !== 'type');
  const side = (which: 'animIn' | 'animOut', title: string) => {
    const anim: Anim | null = clip[which];
    const pick = (type: AnimType | null) =>
      setAnim(which, type && { type, duration: anim?.duration ?? Math.min(type === 'type' ? 1.5 : 0.6, clip.duration) });
    return (
      <>
        <span className="caption">{title}</span>
        <Chips label={title} value={anim?.type ?? null} items={which === 'animIn' ? kinds : kinds.map(([id, n]) => [id, OUT_NAME[id] ?? n] as const)} onPick={pick} />
        {anim && (
          <Slider
            label="걸리는 시간"
            value={Math.min(anim.duration, clip.duration)}
            min={0.1}
            max={Math.max(0.2, Math.min(5, clip.duration))}
            step={0.1}
            reset={0.6}
            format={sec}
            onChange={(duration) => setAnim(which, { ...anim, duration }, false)}
          />
        )}
      </>
    );
  };
  const loop = clip.animLoop;
  const setLoop = (animLoop: Clip['animLoop'], key: string | null = null) => {
    for (const id of useEditor.getState().selection) patchClip(id, () => ({ animLoop }), key);
  };
  return (
    <Section title="움직임 효과" open={!!(clip.animIn || clip.animOut || loop) || clip.type === 'gif' || clip.type === 'text'}>
      {side('animIn', '나타날 때')}
      {side('animOut', '사라질 때')}
      <span className="caption">보이는 동안 계속</span>
      <Chips<LoopType> label="반복 움직임" value={loop?.type ?? null} items={LOOPS} onPick={(type) => setLoop(type && { type, speed: loop?.speed ?? 1 })} />
      {loop && (
        <Slider label="빠르기" value={loop.speed} min={0.2} max={3} step={0.1} reset={1} format={(v) => `${v.toFixed(1)}×`} onChange={(speed) => setLoop({ ...loop, speed }, 'loop-speed')} />
      )}
    </Section>
  );
};

const OUT_NAME: Partial<Record<AnimType, string>> = {
  zoom: '축소',
  left: '왼쪽으로',
  right: '오른쪽으로',
  up: '위로',
  down: '아래로',
  drop: '튀어 오르기',
  type: '글자 지우기',
};

export const FrameSection = ({ clip }: { clip: Clip }) => {
  const f = clip.frame;
  const touched = f.shape !== 'rect' || f.radius || f.border || f.shadow;
  return (
    <Section title="모양과 테두리" open={!!touched || clip.type === 'shape'}>
      <Chips label="모양" value={f.shape} items={SHAPES} onPick={(shape) => setFrame({ shape: shape ?? 'rect' })} />
      {f.shape === 'rect' && (
        <Slider label="둥근 모서리" value={f.radius} min={0} max={1} step={0.01} reset={0} format={pct} onChange={(radius) => setFrame({ radius }, 'frame')} />
      )}
      <Slider label="테두리" value={f.border} min={0} max={60} step={1} reset={0} format={(v) => `${v}px`} onChange={(border) => setFrame({ border }, 'frame')} />
      {f.border > 0 && <Color label="테두리 색" value={f.borderColor} onChange={(borderColor) => setFrame({ borderColor }, 'frame')} />}
      <Slider label="그림자" value={f.shadow} min={0} max={1} step={0.01} reset={0} format={pct} onChange={(shadow) => setFrame({ shadow }, 'frame')} />
    </Section>
  );
};

const FX: [keyof Omit<Fx, 'key'>, string, number, number, number, (v: number) => string][] = [
  ['temperature', '색온도', -1, 1, 0.01, pct],
  ['tint', '자홍·초록', -1, 1, 0.01, pct],
  ['teal', '청록·주황', 0, 1, 0.01, pct],
  ['sepia', '세피아', 0, 1, 0.01, pct],
  ['fade', '바램', 0, 1, 0.01, pct],
  ['sharpen', '선명도', 0, 1, 0.01, pct],
  ['glow', '빛 번짐', 0, 1, 0.01, pct],
  ['vignette', '비네트', 0, 1, 0.01, pct],
  ['grain', '필름 입자', 0, 1, 0.01, pct],
  ['rgb', '색 어긋남', 0, 40, 1, (v) => `${v}px`],
  ['mosaic', '모자이크', 0, 80, 1, (v) => `${v}px`],
];

export const FxSliders = ({ clip }: { clip: Clip }) => {
  if (!supportsFx()) return <p className="hint">이 기기에서는 아래 효과를 쓸 수 없습니다.</p>;
  return (
    <>
      {FX.filter(([k]) => k !== 'glow' || supportsFilters).map(([k, name, min, max, step, format]) => (
        <Slider
          key={k}
          label={name}
          value={clip.fx[k]}
          min={min}
          max={max}
          step={step}
          reset={NO_FX[k]}
          format={format}
          onChange={(v) => patchClip(clip.id, (c) => ({ fx: { ...c.fx, [k]: v } }), 'fx')}
        />
      ))}
    </>
  );
};

export const KeySection = ({ clip }: { clip: Clip }) => {
  const key = clip.fx.key;
  const set = (next: Fx['key'], undoKey: string | null = null) => patchClip(clip.id, (c) => ({ fx: { ...c.fx, key: next } }), undoKey);
  if (!supportsFx()) return null;
  return (
    <Section title="배경색 지우기 (크로마키)" open={!!key}>
      <Choice
        label="지울 색"
        value={!key ? 'off' : key.color === '#00d639' ? 'green' : key.color === '#0047ff' ? 'blue' : 'pick'}
        options={[['off', '끄기'], ['green', '초록'], ['blue', '파랑'], ['pick', '직접']]}
        onChange={(v) =>
          set(v === 'off' ? null : { range: 0.3, soft: 0.2, ...key, color: v === 'green' ? '#00d639' : v === 'blue' ? '#0047ff' : '#ffffff' })
        }
      />
      {key ? (
        <>
          <Color label="지울 색" value={key.color} onChange={(color) => set({ ...key, color }, 'key')} />
          <Slider label="지우는 범위" value={key.range} min={0} max={1} step={0.01} reset={0.3} format={pct} onChange={(range) => set({ ...key, range }, 'key')} />
          <Slider label="경계 부드럽게" value={key.soft} min={0} max={1} step={0.01} reset={0.2} format={pct} onChange={(soft) => set({ ...key, soft }, 'key')} />
        </>
      ) : (
        <p className="hint">초록 배경에서 찍은 영상이나 GIF의 배경을 투명하게 만듭니다.</p>
      )}
    </Section>
  );
};

/** 등장·퇴장 구간의 재생 시간을 타임라인에 표시할 때 쓴다. */
export const animSpans = (c: Clip): { in: number; out: number } => ({
  in: c.animIn ? Math.min(c.animIn.duration, c.duration) : 0,
  out: c.animOut ? Math.min(c.animOut.duration, clipEnd(c) - c.start) : 0,
});
