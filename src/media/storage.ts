import { strFromU8, strToU8, unzip, zip } from 'fflate';
import { openDB, type IDBPDatabase } from 'idb';
import { isOwnFont, ownFontFile, registerFont } from '../engine/fonts';
import { upgradeProject } from '../model/factory';
import type { Project } from '../model/types';
import { clearLibrary, getMedia, loadMedia } from './library';

/** 자동 저장. 저장소를 못 쓰는 환경(시크릿 창 등)에서는 조용히 저장만 건너뛴다. */
let db: Promise<IDBPDatabase | null> | null = null;
const open = (): Promise<IDBPDatabase | null> =>
  (db ??= openDB('cutly', 1, {
    upgrade(d) {
      d.createObjectStore('project');
      d.createObjectStore('media');
    },
  }).catch((e) => {
    console.warn('브라우저 저장소를 사용할 수 없어 자동 저장을 끕니다.', e);
    return null;
  }));

export const saveMedia = async (id: string, blob: Blob): Promise<void> => {
  await (await open())?.put('media', blob, id);
};

/** 직접 넣은 글꼴은 프로젝트와 상관없이 이 브라우저에 계속 남는다. */
const FONT = 'font:';
export const saveFont = async (id: string, blob: Blob): Promise<void> => {
  await (await open())?.put('media', blob, FONT + id);
};
export const deleteFont = async (id: string): Promise<void> => {
  await (await open())?.delete('media', FONT + id);
};
export const restoreFonts = async (): Promise<void> => {
  const d = await open();
  for (const key of (await d?.getAllKeys('media')) ?? []) {
    const id = String(key);
    if (!id.startsWith(FONT)) continue;
    await registerFont(id.slice(FONT.length), await d!.get('media', key)).catch((e) => console.warn(`[${id}] 글꼴 복원 실패`, e));
  }
};

export const saveProject = async (p: Project): Promise<boolean> => {
  const d = await open();
  if (!d) return false;
  await d.put('project', p, 'current');
  return true;
};

/** 저장된 프로젝트를 되살린다. 쓰이지 않는 미디어는 이때 정리한다. */
export const restoreProject = async (): Promise<Project | null> => {
  const d = await open();
  const saved = (await d?.get('project', 'current')) as Project | undefined;
  if (!d || !saved) return null;
  const p = upgradeProject(saved);
  const used = new Set(p.assets.map((a) => a.id));
  for (const key of await d.getAllKeys('media')) if (!used.has(String(key)) && !String(key).startsWith(FONT)) await d.delete('media', key);
  return hydrate(p, (id) => d.get('media', id));
};

/** 미디어를 하나씩 불러오고, 읽지 못한 것은 프로젝트에서 뺀다. */
const hydrate = async (p: Project, load: (id: string) => Promise<Blob | undefined>): Promise<Project> => {
  const lost = new Set<string>();
  await Promise.all(
    p.assets.map(async (a) => {
      try {
        const blob = await load(a.id);
        if (!blob) throw new Error('파일 없음');
        await loadMedia(blob, a.name, a.id);
      } catch (e) {
        console.warn(`[${a.name}] 복원 실패`, e);
        lost.add(a.id);
      }
    }),
  );
  if (!lost.size) return p;
  return {
    ...p,
    assets: p.assets.filter((a) => !lost.has(a.id)),
    clips: p.clips.filter((c) => !c.assetId || !lost.has(c.assetId)),
  };
};

/** 미디어까지 담은 .cutly 파일(zip). 이미 압축된 파일들이라 압축 없이 묶기만 한다. */
export const packProject = async (p: Project): Promise<Blob> => {
  const files: Record<string, Uint8Array> = { 'project.json': strToU8(JSON.stringify(p)) };
  for (const a of p.assets) {
    const m = getMedia(a.id);
    if (m) files[`media/${a.id}`] = new Uint8Array(await m.blob.arrayBuffer());
  }
  // 다른 컴퓨터에서 열어도 글자가 똑같이 보이도록 직접 넣은 글꼴도 담는다.
  for (const id of new Set(p.clips.flatMap((c) => (c.text && isOwnFont(c.text.font) ? [c.text.font] : [])))) {
    const file = ownFontFile(id);
    if (file) files[`fonts/${id}`] = new Uint8Array(await file.arrayBuffer());
  }
  const out = await new Promise<Uint8Array>((ok, fail) =>
    zip(files, { level: 0 }, (e, data) => (e ? fail(e) : ok(data))),
  );
  return new Blob([out as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
};

export const unpackProject = async (file: Blob): Promise<Project> => {
  const data = new Uint8Array(await file.arrayBuffer());
  const files = await new Promise<Record<string, Uint8Array>>((ok, fail) =>
    unzip(data, (e, r) => (e ? fail(e) : ok(r))),
  );
  if (!files['project.json']) throw new Error('Cutly 프로젝트 파일이 아닙니다.');
  const raw = JSON.parse(strFromU8(files['project.json'])) as Project;
  if (raw.version !== 1 || !Array.isArray(raw.clips) || !Array.isArray(raw.tracks) || !Array.isArray(raw.assets)) {
    throw new Error('읽을 수 없는 프로젝트 버전입니다.');
  }
  const p = upgradeProject(raw);
  for (const [path, bytes] of Object.entries(files)) {
    if (!path.startsWith('fonts/')) continue;
    const id = path.slice(6);
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
    await registerFont(id, blob).then(() => saveFont(id, blob)).catch((e) => console.warn(`[${id}] 글꼴을 열지 못했습니다.`, e));
  }
  clearLibrary();
  return hydrate(p, async (id) => {
    const bytes = files[`media/${id}`];
    const mime = p.assets.find((a) => a.id === id)?.mime ?? '';
    if (!bytes) return undefined;
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
    // 자동 저장에 실패해도(용량 부족 등) 열기는 계속한다.
    await saveMedia(id, blob).catch((e) => console.warn(e));
    return blob;
  });
};
