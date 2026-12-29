import { strFromU8, strToU8, unzip, zip } from 'fflate';
import { openDB, type IDBPDatabase } from 'idb';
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

export const saveProject = async (p: Project): Promise<boolean> => {
  const d = await open();
  if (!d) return false;
  await d.put('project', p, 'current');
  return true;
};

/** 저장된 프로젝트를 되살린다. 쓰이지 않는 미디어는 이때 정리한다. */
export const restoreProject = async (): Promise<Project | null> => {
  const d = await open();
  const p = (await d?.get('project', 'current')) as Project | undefined;
  if (!d || !p) return null;
  const used = new Set(p.assets.map((a) => a.id));
  for (const key of await d.getAllKeys('media')) if (!used.has(String(key))) await d.delete('media', key);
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
  const p = JSON.parse(strFromU8(files['project.json'])) as Project;
  if (p.version !== 1 || !Array.isArray(p.clips) || !Array.isArray(p.tracks) || !Array.isArray(p.assets)) {
    throw new Error('읽을 수 없는 프로젝트 버전입니다.');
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
