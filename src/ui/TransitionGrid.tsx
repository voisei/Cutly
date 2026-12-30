import { useEffect } from 'react';
import { drawTransition } from '../engine/transitions';
import { TRANSITIONS } from '../model/catalog';
import type { TransitionType } from '../model/types';
import { applyTransition } from '../store/actions';
import { TRANSITION_MIME } from './drag';
import { Tile } from './Tile';

const W = 96;
const H = 60;

const card = (ground: string, ink: string, letter: string): OffscreenCanvas => {
  const c = new OffscreenCanvas(W, H);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = ink;
  ctx.font = '800 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(letter, W / 2, H / 2 + 2);
  return c;
};
const A = card('#d9532f', '#ffe3a3', 'A');
const B = card('#3f6f94', '#ffffff', 'B');
const mixed = new OffscreenCanvas(W, H).getContext('2d')!;

const paint = (type: TransitionType) => (ctx: CanvasRenderingContext2D, p: number) => {
  mixed.clearRect(0, 0, W, H);
  drawTransition(mixed, type, A, B, p);
  ctx.drawImage(mixed.canvas, 0, 0);
};

export const TransitionGrid = ({ current, onPick }: { current?: TransitionType; onPick?: (t: TransitionType) => void }) => {
  // 이미 고른 전환이 접힌 아래쪽에 있으면 보이게 한다.
  useEffect(() => {
    if (current) document.querySelector('.inspector .tile.on')?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <>
      {TRANSITIONS.map(({ group, items }) => (
        <div key={group} className="tilegroup">
          <h3>{group}</h3>
          <div className="tiles">
            {items.map(([type, label]) => (
              <Tile
                key={type}
                label={label}
                w={W}
                h={H}
                moving
                rest={0.45}
                paint={paint(type)}
                on={current && type === current}
                draggable={!onPick}
                onDragStart={(e) => {
                  e.dataTransfer.setData(TRANSITION_MIME, type);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => (onPick ?? applyTransition)(type)}
              />
            ))}
          </div>
        </div>
      ))}
    </>
  );
};
