import type { ReactNode } from 'react';
import { seek, usePlayer } from '../engine/player';
import { naturalSize, supportsFilters } from '../engine/render';
import { loadFont } from '../engine/text';
import { NO_FILTERS, NO_FX } from '../model/catalog';
import { isBounded, isPlaced } from '../model/factory';
import { applyCrop, isRatio, RATIOS, type AlignEdge } from '../model/geometry';
import { applyTransform, keyframeIndexAt, transformAt, upsertKeyframe } from '../model/keyframes';
import { findFreeStart, isActiveAt, withSpeed } from '../model/timeline';
import type { AnimProp, BlendMode, Clip, Crop, Ease, Fill, Filters, Project, TextStyle, Transform } from '../model/types';
import { alignSelection, deleteSelection, fitClip, freezeFrame, moveLayer, resizeProject, setDuration, setRatio, stretchToProject } from '../store/actions';
import { commit, patchClip, useEditor } from '../store/editor';
import { AnimSection, FrameSection, FxSliders, KeySection, SeamPanel } from './EffectPanels';
import { Choice, Color, Num, Section, Slider } from './fields';
import { FontPicker } from './FontPicker';
import { Icon, type IconName } from './Icon';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const sec = (v: number) => `${v.toFixed(1)}초`;

export const Inspector = () => {
  const project = useEditor((s) => s.project);
  const selection = useEditor((s) => s.selection);
  const seam = useEditor((s) => s.project.clips.find((c) => c.id === s.seam));
  const clips = project.clips.filter((c) => selection.includes(c.id));
  if (seam) {
    return (
      <div className="inspector">
        <SeamPanel key={seam.id} project={project} clip={seam} />
      </div>
    );
  }
  if (clips.length > 1) {
    return (
      <div className="inspector">
        <p className="hint">{clips.length}개 클립을 선택했습니다. 함께 옮기거나 복제, 삭제할 수 있습니다.</p>
        {clips.filter((c) => isPlaced(c.type)).length > 1 && (
          <>
            <Section title="서로 맞춰 정렬">
              <AlignButtons />
            </Section>
            <AnimSection clip={clips.find((c) => isPlaced(c.type))!} />
            <FrameSection clip={clips.find((c) => isPlaced(c.type))!} />
          </>
        )}
        <button className="wide" onClick={() => deleteSelection()}>모두 삭제</button>
      </div>
    );
  }
  return (
    <div className="inspector">
      {clips[0] ? <ClipPanel key={clips[0].id} project={project} clip={clips[0]} /> : <ProjectPanel project={project} />}
    </div>
  );
};

const ALIGNS: [AlignEdge, IconName, string][] = [
  ['left', 'alignLeft', '왼쪽 정렬'],
  ['centerX', 'alignCenterX', '가로 가운데 정렬'],
  ['right', 'alignRight', '오른쪽 정렬'],
  ['top', 'alignTop', '위 정렬'],
  ['centerY', 'alignCenterY', '세로 가운데 정렬'],
  ['bottom', 'alignBottom', '아래 정렬'],
];

const AlignButtons = () => (
  <div className="row align" role="group" aria-label="정렬">
    {ALIGNS.map(([edge, icon, label]) => (
      <button key={edge} title={label} aria-label={label} onClick={() => alignSelection(edge)}>
        <Icon name={icon} />
      </button>
    ))}
  </div>
);

const ProjectPanel = ({ project }: { project: Project }) => {
  const set = (patch: Partial<Project>, key: string | null = null) => commit((p) => ({ ...p, ...patch }), key);
  return (
    <>
      <Section title="화면 비율">
        <div className="presets">
          {RATIOS.map(([a, b]) => {
            const on = isRatio({ w: project.width, h: project.height }, [a, b]);
            const k = 24 / Math.sqrt(a * b);
            return (
              <button key={`${a}:${b}`} className={on ? 'on' : ''} aria-pressed={on} onClick={() => setRatio(a, b)}>
                <i style={{ width: a * k, height: b * k }} />
                {a}:{b}
              </button>
            );
          })}
        </div>
        <div className="pair">
          <Num label="너비" value={project.width} digits={0} min={16} max={4096} step={2} onChange={(w) => resizeProject(w, project.height)} />
          <Num label="높이" value={project.height} digits={0} min={16} max={4096} step={2} onChange={(h) => resizeProject(project.width, h)} />
        </div>
        {project.autoCanvas && !project.clips.length && (
          <p className="hint">처음 넣는 이미지나 영상의 크기에 자동으로 맞춰집니다.</p>
        )}
        <Choice
          label="프레임 속도"
          value={String(project.fps)}
          options={[['24', '24fps'], ['30', '30fps'], ['60', '60fps']]}
          onChange={(v) => set({ fps: +v })}
        />
      </Section>
      <Section title="배경">
        <Choice
          label="배경"
          value={project.background === null ? 'clear' : 'color'}
          options={[['color', '색상'], ['clear', '투명']]}
          onChange={(v) => set({ background: v === 'clear' ? null : '#000000' })}
        />
        {project.background !== null ? (
          <Color label="배경색" value={project.background} onChange={(background) => set({ background }, 'bg')} />
        ) : (
          <p className="hint">GIF와 PNG로 내보내면 배경이 투명하게 저장됩니다. 영상은 검은 배경이 됩니다.</p>
        )}
      </Section>
      <p className="hint">타임라인이나 미리보기에서 클립을 선택하면 여기에서 세부 속성을 바꿀 수 있습니다.</p>
    </>
  );
};

const BLENDS: [BlendMode, string][] = [
  ['source-over', '일반'],
  ['multiply', '곱하기 (흰 배경 지우기)'],
  ['screen', '스크린 (검은 배경 지우기)'],
  ['overlay', '오버레이'],
  ['lighten', '밝게'],
  ['darken', '어둡게'],
  ['lighter', '더하기'],
  ['difference', '차이'],
];

const ClipPanel = ({ project, clip }: { project: Project; clip: Clip }) => {
  const visual = clip.type !== 'audio';
  const placed = isPlaced(clip.type);
  const asset = project.assets.find((a) => a.id === clip.assetId);
  const set = (patch: Partial<Clip>, key: string | null = null) => patchClip(clip.id, () => patch, key);
  const crop = (patch: Partial<Crop>) =>
    patchClip(
      clip.id,
      (c, p) => {
        const next = { ...c.crop, ...patch };
        // 완전히 사라지지 않게 최소 5%는 남긴다.
        if (next.l + next.r > 0.95 || next.t + next.b > 0.95) return {};
        return applyCrop(c, next, naturalSize(p, c), transformAt(c, usePlayer.getState().time));
      },
      'crop',
    );
  const filter = (patch: Partial<Filters>) => set({ filters: { ...clip.filters, ...patch } }, 'filter');
  const cropped = clip.crop.l || clip.crop.t || clip.crop.r || clip.crop.b;

  return (
    <>
      {clip.text && <TextPanel clip={clip} text={clip.text} />}
      {clip.fill && <FillPanel clip={clip} fill={clip.fill} />}
      {clip.type === 'adjust' && <p className="hint">아래에 있는 모든 장면에 효과를 겁니다. 왼쪽 ‘필터’에서 고르거나 아래 ‘색과 효과’를 조절하세요.</p>}
      {clip.type === 'gif' && (
        <Section title="GIF 재생">
          <Choice
            label="반복 방식"
            value={clip.gifMode}
            options={[['loop', '반복'], ['pingpong', '왕복'], ['once', '한 번만']]}
            onChange={(gifMode) => set({ gifMode })}
          />
          <Slider label="속도" value={clip.speed} min={0.1} max={4} step={0.05} reset={1} format={(v) => `${v.toFixed(2)}×`} onChange={(speed) => set({ speed }, 'speed')} />
          <label className="check">
            <input type="checkbox" checked={clip.gifReverse} onChange={(e) => set({ gifReverse: e.target.checked })} />
            거꾸로 재생
          </label>
          <button className="wide" onClick={() => stretchToProject(clip.id)}>전체 길이에 맞추기</button>
        </Section>
      )}
      {placed && <Placement clip={clip} />}
      {placed && <AnimSection clip={clip} />}
      <Section title="시간">
        <div className="pair">
          <Num
            label="시작"
            unit="초"
            digits={2}
            step={0.05}
            min={0}
            value={clip.start}
            onChange={(start) => patchClip(clip.id, (c, p) => ({ start: findFreeStart(p, c.trackId, start, c.duration, new Set([c.id])) }), 'time')}
          />
          <Num
            label="길이"
            unit="초"
            digits={2}
            step={0.05}
            min={0.05}
            value={clip.duration}
            onChange={(d) => setDuration(clip.id, d)}
          />
        </div>
        {isBounded(clip.type) && (
          <Slider label="속도" value={clip.speed} min={0.25} max={4} step={0.05} reset={1} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => patchClip(clip.id, (c, p) => withSpeed(p, c, v), 'speed')} />
        )}
        <Slider label="페이드 인" value={clip.fadeIn} min={0} max={Math.min(5, clip.duration)} step={0.1} reset={0} format={sec} onChange={(fadeIn) => set({ fadeIn }, 'fade')} />
        <Slider label="페이드 아웃" value={clip.fadeOut} min={0} max={Math.min(5, clip.duration)} step={0.1} reset={0} format={sec} onChange={(fadeOut) => set({ fadeOut }, 'fade')} />
        {(clip.type === 'video' || clip.type === 'gif') && (
          <button className="wide" onClick={() => void freezeFrame(clip.id)} title="재생헤드가 있는 장면을 2초 동안 멈춥니다">
            이 장면에서 멈추기 (정지 화면)
          </button>
        )}
        {asset?.hasAudio && (
          <Slider label="음량" value={clip.volume} min={0} max={1} step={0.01} reset={1} format={pct} onChange={(volume) => set({ volume }, 'volume')} />
        )}
      </Section>
      {visual && (
        <Section title="합성" open={clip.type !== 'text'}>
          <label className="field">
            혼합 모드
            <select value={clip.blend} onChange={(e) => set({ blend: e.target.value as BlendMode })}>
              {BLENDS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
            </select>
          </label>
          <div className="row">
            <button onClick={() => moveLayer(clip.id, -1)}><Icon name="up" size={15} />앞으로</button>
            <button onClick={() => moveLayer(clip.id, 1)}><Icon name="down" size={15} />뒤로</button>
          </div>
        </Section>
      )}
      {placed && <FrameSection clip={clip} />}
      {asset && placed && <KeySection clip={clip} />}
      {asset && placed && (
        <Section title="자르기" open={!!cropped}>
          {([['l', '왼쪽'], ['r', '오른쪽'], ['t', '위'], ['b', '아래']] as const).map(([k, name]) => (
            <Slider key={k} label={name} value={clip.crop[k]} min={0} max={0.9} step={0.005} reset={0} format={pct} onChange={(v) => crop({ [k]: v })} />
          ))}
        </Section>
      )}
      {visual && (
        <Section title="색과 효과" open={clip.type === 'adjust'}>
          {supportsFilters ? (
            <>
              <Slider label="밝기" value={clip.filters.brightness} min={0} max={2} step={0.01} reset={1} format={pct} onChange={(brightness) => filter({ brightness })} />
              <Slider label="대비" value={clip.filters.contrast} min={0} max={2} step={0.01} reset={1} format={pct} onChange={(contrast) => filter({ contrast })} />
              <Slider label="채도" value={clip.filters.saturate} min={0} max={3} step={0.01} reset={1} format={pct} onChange={(saturate) => filter({ saturate })} />
              <Slider label="색조" value={clip.filters.hue} min={-180} max={180} step={1} reset={0} format={(v) => `${v}°`} onChange={(hue) => filter({ hue })} />
              <Slider label="흐림" value={clip.filters.blur} min={0} max={40} step={0.5} reset={0} format={(v) => `${v}px`} onChange={(blur) => filter({ blur })} />
            </>
          ) : (
            <p className="hint">이 브라우저는 색 보정을 지원하지 않습니다. Chrome, Edge, Firefox에서 쓸 수 있습니다.</p>
          )}
          <FxSliders clip={clip} />
          <button className="wide" onClick={() => patchClip(clip.id, (c) => ({ filters: { ...NO_FILTERS }, fx: { ...NO_FX, key: c.fx.key } }))}>효과 모두 지우기</button>
        </Section>
      )}
    </>
  );
};

const PROP_NAME: Record<AnimProp, string> = { position: '위치', scale: '크기', rotation: '회전', opacity: '불투명도' };

const Placement = ({ clip }: { clip: Clip }) => {
  const animated = Object.values(clip.keyframes).some((l) => l.length);
  // 키프레임이 있을 때만 재생 시각을 따라 값을 갱신한다.
  const time = usePlayer((s) => (animated ? s.time : 0));
  const tr = transformAt(clip, animated ? time : clip.start);
  const set = (patch: Partial<Transform>, key: string) =>
    patchClip(clip.id, (c) => applyTransform(c, patch, usePlayer.getState().time), key);
  const [sx, sy] = tr.scale;
  const uneven = Math.abs(sx - sy) > 1e-3;
  return (
    <Section title="위치와 크기">
      <div className="row four">
        <button onClick={() => fitClip(clip.id, 'contain')}>맞춤</button>
        <button onClick={() => fitClip(clip.id, 'cover')}>채우기</button>
        <button onClick={() => fitClip(clip.id, 'actual')}>원본</button>
        <button onClick={() => fitClip(clip.id, 'center')}>가운데</button>
      </div>
      <AlignButtons />
      <PropRow clip={clip} prop="position">
        <Num label="X" value={tr.position[0]} onChange={(x) => set({ position: [x, tr.position[1]] }, 'pos')} />
        <Num label="Y" value={tr.position[1]} onChange={(y) => set({ position: [tr.position[0], y] }, 'pos')} />
      </PropRow>
      <PropRow clip={clip} prop="scale">
        {uneven ? (
          <>
            <Num label="W" unit="%" min={0.1} value={sx * 100} onChange={(v) => set({ scale: [v / 100, sy] }, 'scale')} />
            <Num label="H" unit="%" min={0.1} value={sy * 100} onChange={(v) => set({ scale: [sx, v / 100] }, 'scale')} />
          </>
        ) : (
          <Num label="크기" unit="%" min={0.1} value={sx * 100} onChange={(v) => set({ scale: [v / 100, v / 100] }, 'scale')} />
        )}
      </PropRow>
      {uneven && (
        <button className="link" onClick={() => set({ scale: [Math.sqrt(sx * sy), Math.sqrt(sx * sy)] }, 'ratio')}>
          원래 비율로 되돌리기
        </button>
      )}
      <PropRow clip={clip} prop="rotation">
        <Num label="각도" unit="°" value={tr.rotation[0]} onChange={(r) => set({ rotation: [r] }, 'rot')} />
      </PropRow>
      <PropRow clip={clip} prop="opacity">
        <Num label="불투명도" unit="%" digits={0} min={0} max={100} value={tr.opacity[0] * 100} onChange={(o) => set({ opacity: [o / 100] }, 'opacity')} />
      </PropRow>
      <div className="row">
        <button className={clip.flipX ? 'on' : ''} aria-pressed={clip.flipX} onClick={() => patchClip(clip.id, (c) => ({ flipX: !c.flipX }))}>
          <Icon name="flipX" size={15} />좌우 반전
        </button>
        <button className={clip.flipY ? 'on' : ''} aria-pressed={clip.flipY} onClick={() => patchClip(clip.id, (c) => ({ flipY: !c.flipY }))}>
          <Icon name="flipY" size={15} />상하 반전
        </button>
      </div>
      {animated && <KeyEase clip={clip} time={time} />}
      {!animated && (
        <p className="hint">
          <Icon name="diamond" size={12} /> 를 누르면 키프레임이 켜집니다. 재생헤드를 옮기고 값을 바꾸면 그 사이가 움직입니다.
        </p>
      )}
    </Section>
  );
};

const PropRow = ({ clip, prop, children }: { clip: Clip; prop: AnimProp; children: ReactNode }) => {
  const list = clip.keyframes[prop];
  const on = !!list?.length;
  const time = usePlayer((s) => s.time);
  const local = time - clip.start;
  const here = keyframeIndexAt(list, local) >= 0;
  const name = PROP_NAME[prop];

  const toggle = () =>
    patchClip(clip.id, (c) => {
      const cur = c.keyframes[prop] ?? [];
      const value = transformAt(c, time)[prop];
      const at = Math.min(Math.max(local, 0), c.duration);
      const i = keyframeIndexAt(cur, at);
      const next = i >= 0 ? cur.filter((_, n) => n !== i) : upsertKeyframe(cur, at, value);
      return {
        keyframes: { ...c.keyframes, [prop]: next },
        // 마지막 키프레임을 지우면 지금 보이는 값으로 고정한다.
        ...(next.length === 0 && { transform: { ...c.transform, [prop]: value } }),
      };
    });
  const prev = list?.findLast((k) => k.t < local - 1e-3);
  const next = list?.find((k) => k.t > local + 1e-3);

  return (
    <div className="prop">
      <div className="values">{children}</div>
      <div className="keynav">
        {on && (
          <button disabled={!prev} aria-label={`${name} 이전 키프레임`} onClick={() => prev && seek(clip.start + prev.t)}>
            <Icon name="left" size={13} />
          </button>
        )}
        <button
          className={`dia${on ? ' on' : ''}`}
          aria-pressed={here}
          title={here ? `${name} 키프레임 지우기` : `${name} 키프레임 찍기`}
          aria-label={here ? `${name} 키프레임 지우기` : `${name} 키프레임 찍기`}
          onClick={toggle}
        >
          <Icon name="diamond" size={15} solid={here} />
        </button>
        {on && (
          <button disabled={!next} aria-label={`${name} 다음 키프레임`} onClick={() => next && seek(clip.start + next.t)}>
            <Icon name="right" size={13} />
          </button>
        )}
      </div>
    </div>
  );
};

/** 재생헤드가 속한 구간의 움직임 방식 */
const KeyEase = ({ clip, time }: { clip: Clip; time: number }) => {
  const local = time - clip.start;
  const lists = Object.entries(clip.keyframes) as [AnimProp, NonNullable<Clip['keyframes'][AnimProp]>][];
  const segment = (l: { t: number; ease: Ease }[]) => l.findLast((k) => k.t <= local + 1e-3) ?? l[0];
  const current = lists.map(([, l]) => segment(l)).find(Boolean);
  if (!current) return null;
  const set = (ease: Ease) =>
    patchClip(clip.id, (c) => ({
      keyframes: Object.fromEntries(
        Object.entries(c.keyframes).map(([p, l]) => {
          const target = segment(l);
          return [p, l.map((k) => (k === target ? { ...k, ease } : k))];
        }),
      ),
    }));
  return (
    <>
      <span className="caption">이 구간의 움직임</span>
      <Choice
        label="키프레임 움직임"
        value={current.ease}
        options={[['smooth', '부드럽게'], ['linear', '일정하게'], ['hold', '순간 이동']]}
        onChange={set}
      />
    </>
  );
};

const TextPanel = ({ clip, text }: { clip: Clip; text: TextStyle }) => {
  const set = (patch: Partial<TextStyle>, key: string | null = null) => {
    const next = { ...text, ...patch };
    if (patch.font || patch.content !== undefined || patch.bold !== undefined) void loadFont(next);
    patchClip(clip.id, () => ({ text: next }), key);
  };
  return (
    <Section title="텍스트">
      <textarea
        id="text-content"
        aria-label="텍스트 내용"
        rows={3}
        value={text.content}
        onFocus={() => !isActiveAt(clip, usePlayer.getState().time) && seek(clip.start)}
        onChange={(e) => set({ content: e.target.value }, 'text')}
      />
      <FontPicker value={text.font} onChange={(font) => set({ font })} />
      <Slider label="글자 크기" value={text.size} min={8} max={400} step={1} reset={72} format={(v) => `${v}px`} onChange={(size) => set({ size }, 'text-size')} />
      <Slider label="자간" value={text.letterSpacing} min={-0.1} max={0.8} step={0.01} reset={0} format={pct} onChange={(letterSpacing) => set({ letterSpacing }, 'text-size')} />
      {text.content.includes('\n') && (
        <Slider label="줄 간격" value={text.lineHeight} min={0.8} max={2.5} step={0.05} reset={1.25} format={(v) => v.toFixed(2)} onChange={(lineHeight) => set({ lineHeight }, 'text-size')} />
      )}
      <div className="row">
        <Choice label="정렬" value={text.align} options={[['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']]} onChange={(align) => set({ align })} />
      </div>
      <Color label="글자색" value={text.color} onChange={(color) => set({ color }, 'text-color')} />
      <Slider label="외곽선" value={text.strokeWidth} min={0} max={30} step={0.5} reset={0} format={(v) => `${v}px`} onChange={(strokeWidth) => set({ strokeWidth }, 'stroke')} />
      {text.strokeWidth > 0 && <Color label="외곽선 색" value={text.strokeColor} onChange={(strokeColor) => set({ strokeColor }, 'stroke-color')} />}
      <div className="checks">
        <label className="check">
          <input type="checkbox" checked={text.bold} onChange={(e) => set({ bold: e.target.checked })} />굵게
        </label>
        <label className="check">
          <input type="checkbox" checked={text.italic} onChange={(e) => set({ italic: e.target.checked })} />기울임
        </label>
        <label className="check">
          <input type="checkbox" checked={text.shadow} onChange={(e) => set({ shadow: e.target.checked })} />그림자
        </label>
        <label className="check">
          <input type="checkbox" checked={text.background !== null} onChange={(e) => set({ background: e.target.checked ? '#000000' : null })} />배경
        </label>
        <label className="check">
          <input type="checkbox" checked={text.color2 !== null} onChange={(e) => set({ color2: e.target.checked ? '#ff6b4a' : null })} />그라데이션
        </label>
        <label className="check">
          <input type="checkbox" checked={text.glow !== null} onChange={(e) => set({ glow: e.target.checked ? '#ff2bd6' : null })} />네온
        </label>
      </div>
      {text.color2 !== null && <Color label="아래쪽 글자색" value={text.color2} onChange={(color2) => set({ color2 }, 'text-color')} />}
      {text.glow !== null && <Color label="네온 색" value={text.glow} onChange={(glow) => set({ glow }, 'text-color')} />}
      {text.background !== null && <Color label="상자 색" value={text.background} onChange={(background) => set({ background }, 'text-bg')} />}
    </Section>
  );
};

const FillPanel = ({ clip, fill }: { clip: Clip; fill: Fill }) => {
  const set = (patch: Partial<Fill>, key: string | null = 'fill') => patchClip(clip.id, () => ({ fill: { ...fill, ...patch } }), key);
  return (
    <Section title="색">
      <Color label="색" value={fill.color} onChange={(color) => set({ color })} />
      <label className="check">
        <input type="checkbox" checked={fill.color2 !== null} onChange={(e) => set({ color2: e.target.checked ? '#ffe3a3' : null }, null)} />그라데이션
      </label>
      {fill.color2 !== null && <Color label="아래쪽 색" value={fill.color2} onChange={(color2) => set({ color2 })} />}
      <div className="pair">
        <Num label="너비" digits={0} min={1} max={8000} value={fill.w} onChange={(w) => set({ w })} />
        <Num label="높이" digits={0} min={1} max={8000} value={fill.h} onChange={(h) => set({ h })} />
      </div>
    </Section>
  );
};
