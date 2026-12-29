import { seek, stepFrames, togglePlay } from '../engine/player';
import { projectDuration } from '../model/timeline';
import {
  copySelection,
  deleteSelection,
  duplicateSelection,
  importFiles,
  jumpToEdge,
  nudge,
  pasteClips,
  splitAtPlayhead,
} from '../store/actions';
import { currentProject, endGesture, redo, select, undo, useEditor } from '../store/editor';

const isTyping = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    el.matches('textarea, select, input:not([type=range]):not([type=checkbox]):not([type=color])'));

const blocked = (e: Event): boolean => isTyping(e.target) || !!document.querySelector('dialog[open]');

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const onKeyDown = (e: KeyboardEvent): void => {
  if (blocked(e)) return;
  const mod = e.ctrlKey || e.metaKey;
  // 한글 입력 상태에서도 단축키가 먹도록 글자가 아니라 키 위치로 판단한다.
  const run = (fn: () => void) => {
    e.preventDefault();
    fn();
  };
  if (mod) {
    if (e.code === 'KeyZ') return run(e.shiftKey ? redo : undo);
    if (e.code === 'KeyY') return run(redo);
    if (e.code === 'KeyD') return run(duplicateSelection);
    if (e.code === 'KeyC') return copySelection();
    if (e.code === 'KeyA') return run(() => select(currentProject().clips.map((c) => c.id)));
    if (e.code === 'KeyB') return run(splitAtPlayhead);
    return;
  }
  const arrow = ARROWS[e.code];
  if (arrow) {
    const k = e.shiftKey ? 10 : 1;
    if (e.altKey) return run(() => nudge(arrow[0] * k, arrow[1] * k));
    if (arrow[0]) {
      // 슬라이더를 조작 중일 때는 방향키를 슬라이더에 맡긴다.
      if (e.target instanceof HTMLInputElement) return;
      return run(() => stepFrames(arrow[0] * k));
    }
    if (e.target instanceof HTMLInputElement) return;
    return run(() => jumpToEdge(arrow[1] as -1 | 1));
  }
  switch (e.code) {
    case 'Space':
      return run(togglePlay);
    case 'KeyS':
      return run(splitAtPlayhead);
    case 'KeyN':
      return run(() => useEditor.setState((s) => ({ snapping: !s.snapping })));
    case 'Delete':
    case 'Backspace':
      return run(() => deleteSelection(e.shiftKey));
    case 'Home':
      return run(() => seek(0));
    case 'End':
      return run(() => seek(projectDuration(currentProject())));
    case 'Escape':
      return run(() => select([]));
  }
};

const onPaste = (e: ClipboardEvent): void => {
  if (blocked(e)) return;
  const files = [...(e.clipboardData?.files ?? [])];
  if (files.length) {
    e.preventDefault();
    const p = currentProject();
    void importFiles(files, { at: { x: p.width / 2, y: p.height / 2 } });
  } else if (pasteClips()) e.preventDefault();
};

export const bindShortcuts = (): (() => void) => {
  const onKeyUp = (e: KeyboardEvent) => {
    if (ARROWS[e.code]) endGesture();
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('paste', onPaste);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('paste', onPaste);
  };
};
