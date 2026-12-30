import type { PointerEvent as ReactPointerEvent } from 'react';

export const ASSET_MIME = 'application/x-cutly-asset';
export const TRANSITION_MIME = 'application/x-cutly-transition';

/** 포인터를 누른 뒤 window에서 이동/종료를 추적한다. 요소가 다시 그려져도 드래그가 끊기지 않는다. */
export const trackPointer = (
  e: ReactPointerEvent | PointerEvent,
  onMove: (ev: PointerEvent) => void,
  onEnd?: (moved: boolean) => void,
): void => {
  const { clientX, clientY, pointerId } = e;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    // 클릭하려다 손이 살짝 떨린 것은 드래그로 보지 않는다.
    if (!moved && Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < 3) return;
    moved = true;
    onMove(ev);
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    onEnd?.(moved);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
};
