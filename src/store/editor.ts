import { create } from 'zustand';
import { makeProject } from '../model/factory';
import type { Clip, Project } from '../model/types';

const HISTORY = 200;

interface Editor {
  project: Project;
  past: Project[];
  future: Project[];
  /** 같은 key로 이어지는 변경(드래그, 슬라이더)은 실행 취소 한 번으로 묶는다. */
  gesture: string | null;
  selection: string[];
  /** 고른 경계. 경계 바로 뒤 클립의 id */
  seam: string | null;
  snapping: boolean;
  /** 타임라인 1초의 폭(px) */
  zoom: number;
  toast: { id: number; text: string; bad: boolean } | null;
  exporting: boolean;
}

export const useEditor = create<Editor>(() => ({
  project: makeProject(),
  past: [],
  future: [],
  gesture: null,
  selection: [],
  seam: null,
  snapping: true,
  zoom: 90,
  toast: null,
  exporting: false,
}));

const get = useEditor.getState;
const set = useEditor.setState;

export const currentProject = (): Project => get().project;

export const commit = (fn: (p: Project) => Project, key: string | null = null): void => {
  const s = get();
  const next = fn(s.project);
  if (next === s.project) return;
  if (key && key === s.gesture) set({ project: next });
  else set({ project: next, past: [...s.past.slice(-HISTORY), s.project], future: [], gesture: key });
};

export const endGesture = (): void => set({ gesture: null });

const prune = (p: Project, ids: string[]): string[] => ids.filter((id) => p.clips.some((c) => c.id === id));

export const undo = (): void => {
  const { past, future, project, selection } = get();
  const prev = past[past.length - 1];
  if (!prev) return;
  set({
    project: prev,
    past: past.slice(0, -1),
    future: [project, ...future],
    gesture: null,
    selection: prune(prev, selection),
  });
};

export const redo = (): void => {
  const { past, future, project, selection } = get();
  const next = future[0];
  if (!next) return;
  set({
    project: next,
    past: [...past, project],
    future: future.slice(1),
    gesture: null,
    selection: prune(next, selection),
  });
};

/** 프로젝트를 통째로 바꾼다(새로 만들기, 열기). 되돌리기 기록도 비운다. */
export const loadProject = (project: Project): void =>
  set({ project, past: [], future: [], gesture: null, selection: [], seam: null });

export const select = (ids: string[]): void => set({ selection: ids, seam: null });
export const selectSeam = (id: string): void => set({ selection: [], seam: id });
export const toggleSelect = (id: string): void => {
  const { selection } = get();
  select(selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id]);
};

export const patchClip = (id: string, patch: (c: Clip, p: Project) => Partial<Clip>, key: string | null = null): void =>
  commit((p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch(c, p) } : c)) }), key);

let toastId = 0;
export const toast = (text: string, bad = false): void => {
  const id = ++toastId;
  set({ toast: { id, text, bad } });
  setTimeout(() => {
    if (get().toast?.id === id) set({ toast: null });
  }, bad ? 6000 : 2800);
};
