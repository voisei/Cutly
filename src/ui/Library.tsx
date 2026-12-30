import { useEffect, useState } from 'react';
import { shapePath } from '../engine/shapes';
import { drawLook, stillFrame, supportsFilters, type Drawable } from '../engine/render';
import { supportsFx } from '../engine/fx';
import { loadFont, textImage } from '../engine/text';
import { usePlayer } from '../engine/player';
import { BACKDROPS, LOOKS, NO_FILTERS, NO_FX, SHAPES, TEXT_STYLES } from '../model/catalog';
import { defaultText } from '../model/factory';
import type { TextStyle } from '../model/types';
import { addAdjustment, addBackdrop, addShape, addText, applyLook } from '../store/actions';
import { useEditor } from '../store/editor';
import { Icon } from './Icon';
import { MediaPanel } from './MediaPanel';
import { Tile } from './Tile';
import { TransitionGrid } from './TransitionGrid';

const TABS = [
  ['media', '미디어'],
  ['text', '텍스트'],
  ['transition', '전환'],
  ['look', '필터'],
  ['element', '요소'],
] as const;

export const Library = () => {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('media');
  return (
    <div className="library">
      <div className="subtabs" role="tablist" aria-label="넣을 것">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'media' && <MediaPanel />}
      {tab === 'text' && <TextStyles />}
      {tab === 'transition' && (
        <div className="shelf">
          <p className="hint">붙어 있는 두 클립 사이로 끌어다 놓거나, 경계의 노란 손잡이를 누르고 고르세요.</p>
          <TransitionGrid />
        </div>
      )}
      {tab === 'look' && <Looks />}
      {tab === 'element' && <Elements />}
    </div>
  );
};

const SAMPLE_SIZE = 40;

const TextStyles = () => {
  // 글꼴은 처음 볼 때 받아 오므로 도착하면 다시 그린다.
  const [, redraw] = useState(0);
  const styles = TEXT_STYLES.map(({ label, style }) => {
    const text: TextStyle = { ...defaultText(), ...style, content: '가나다', size: SAMPLE_SIZE };
    text.strokeWidth = (style.strokeWidth ?? 0) * SAMPLE_SIZE;
    return { label, style, text };
  });
  useEffect(() => {
    let alive = true;
    for (const { text } of styles) void loadFont(text).then(() => alive && redraw((n) => n + 1));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="shelf">
      <button className="primary wide" onClick={() => addText()}>
        <Icon name="text" size={16} />
        글자 넣기
      </button>
      <div className="tiles two">
        {styles.map(({ label, style, text }) => (
          <Tile
            key={label}
            label={label}
            w={200}
            h={110}
            onClick={() => addText(style)}
            paint={(ctx) => {
              const d = textImage(text, 1.4);
              const k = Math.min(1, 184 / d.w, 100 / d.h);
              ctx.drawImage(d.image, (200 - d.w * k) / 2, (110 - d.h * k) / 2, d.w * k, d.h * k);
            }}
          />
        ))}
      </div>
      <p className="hint">자막 파일(.srt, .vtt)을 끌어다 놓으면 문장마다 글자 클립이 만들어집니다.</p>
    </div>
  );
};

let scenery: Drawable | null = null;
/** 고른 클립이 없을 때 필터를 보여 줄 그림 */
const sampleScene = (): Drawable => {
  if (scenery) return scenery;
  const c = new OffscreenCanvas(192, 120);
  const ctx = c.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 90);
  sky.addColorStop(0, '#5aa7d8');
  sky.addColorStop(1, '#f7c59a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 192, 120);
  ctx.fillStyle = '#fff3c9';
  ctx.beginPath();
  ctx.arc(136, 46, 15, 0, 7);
  ctx.fill();
  ctx.fillStyle = '#4d7f5b';
  ctx.beginPath();
  ctx.ellipse(50, 130, 120, 56, 0, 0, 7);
  ctx.fill();
  ctx.fillStyle = '#2c4b3c';
  ctx.beginPath();
  ctx.ellipse(170, 134, 90, 44, 0, 0, 7);
  ctx.fill();
  ctx.fillStyle = '#d9532f';
  ctx.fillRect(58, 62, 26, 18);
  scenery = { image: c, w: 192, h: 120 };
  return scenery;
};

const Looks = () => {
  const clip = useEditor((s) => s.project.clips.find((c) => s.selection.includes(c.id) && (c.type === 'image' || c.type === 'gif')));
  const source = (clip && stillFrame(clip, Math.max(clip.start, usePlayer.getState().time), 1)) || sampleScene();
  if (!supportsFilters && !supportsFx()) return <div className="shelf"><p className="hint">이 브라우저에서는 필터를 쓸 수 없습니다. Chrome이나 Edge에서 열어 주세요.</p></div>;
  return (
    <div className="shelf">
      <p className="hint">클립을 고르고 누르면 적용됩니다. 여러 개를 골라도 됩니다. 세밀한 조절은 속성의 ‘색과 효과’에 있습니다.</p>
      <div className="tiles">
        {LOOKS.map((l) => (
          <Tile
            key={l.id}
            label={l.label}
            w={96}
            h={60}
            onClick={() => applyLook(l.id)}
            paint={(ctx) => drawLook(ctx, source, { ...NO_FILTERS, ...l.filters }, { ...NO_FX, ...l.fx })}
          />
        ))}
      </div>
      <button className="wide" onClick={addAdjustment}>
        <Icon name="plus" size={15} />
        조정 레이어 넣기
      </button>
      <p className="hint">조정 레이어를 고른 채 필터를 누르면 아래에 있는 모든 장면에 한꺼번에 걸립니다.</p>
    </div>
  );
};

const Elements = () => (
  <div className="shelf">
    <div className="tilegroup">
      <h3>도형</h3>
      <div className="tiles">
        {SHAPES.map(([shape, label]) => (
          <Tile
            key={shape}
            label={label}
            w={96}
            h={60}
            onClick={() => addShape(shape)}
            paint={(ctx) => {
              const w = shape === 'rect' || shape === 'bubble' || shape === 'arrow' ? 60 : 42;
              ctx.translate((96 - w) / 2, 9);
              ctx.fillStyle = '#ff6b4a';
              ctx.fill(shapePath(shape, w, 42));
            }}
          />
        ))}
      </div>
    </div>
    <div className="tilegroup">
      <h3>색 배경</h3>
      <div className="swatches">
        {BACKDROPS.map(([a, b]) => (
          <button
            key={a + b}
            aria-label={b ? `배경 ${a}에서 ${b}` : `배경 ${a}`}
            title="색 배경 넣기"
            style={{ background: b ? `linear-gradient(${a}, ${b})` : a }}
            onClick={() => addBackdrop(a, b)}
          />
        ))}
      </div>
    </div>
  </div>
);
