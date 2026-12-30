import { create } from 'zustand';
import { loadFontFiles } from '../font-files';
import { FONT_GROUPS } from '../font-list';

const BUILT_IN = new Map(FONT_GROUPS.flatMap((g) => g.fonts).map((f) => [f.family, f]));

/** 직접 넣은 글꼴의 이름 앞에 붙여 다른 글꼴과 섞이지 않게 한다. */
const OWN = 'user-';
export const isOwnFont = (id: string): boolean => id.startsWith(OWN);
export const fontLabel = (id: string): string =>
  id === 'system' ? '기본 고딕' : id === 'serif' ? '기본 명조' : isOwnFont(id) ? id.slice(OWN.length) : (BUILT_IN.get(id)?.label ?? id);

const own = new Map<string, Blob>();
export const ownFontFile = (id: string): Blob | undefined => own.get(id);

export const useFonts = create<{ own: string[]; computer: string[] | null }>(() => ({ own: [], computer: null }));

const listeners = new Set<() => void>();
/** 글꼴이 늦게 도착하면 대체 글꼴로 그린 것을 다시 그려야 한다. */
export const onFontsChanged = (fn: () => void): void => void listeners.add(fn);
export const fontsChanged = (): void => listeners.forEach((fn) => fn());
document.fonts.addEventListener('loadingdone', fontsChanged);

const asked = new Map<string, Promise<boolean>>();

/** 글꼴 파일의 목록(CSS)을 한 번만 불러온다. 컴퓨터 글꼴이나 직접 넣은 글꼴은 할 일이 없다. 실패하면 false */
export const ensureFont = (id: string): Promise<boolean> => {
  const known = asked.get(id);
  if (known) return known;
  const font = BUILT_IN.get(id);
  if (!font) return Promise.resolve(true);
  const job = loadFontFiles(id, font.weights).then(
    () => {
      fontsChanged();
      return true;
    },
    (e) => {
      console.warn(`[${id}] 글꼴을 불러오지 못했습니다.`, e);
      asked.delete(id);
      return false;
    },
  );
  asked.set(id, job);
  return job;
};

export const registerFont = async (id: string, file: Blob): Promise<void> => {
  const face = new FontFace(id, await file.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  own.set(id, file);
  useFonts.setState((s) => ({ own: [...s.own.filter((f) => f !== id), id].sort() }));
  fontsChanged();
};

export const isFontFile = (name: string): boolean => /\.(ttf|otf|woff2?|ttc)$/i.test(name);

export const fontIdFor = (name: string): string => OWN + name.replace(/\.[^.]+$/, '').replace(/["\\]/g, '').trim();

/** 컴퓨터 글꼴 목록을 못 읽는 환경에서는 흔한 글꼴이 깔려 있는지 하나씩 확인한다. */
const COMMON = [
  '맑은 고딕', '굴림', '굴림체', '돋움', '돋움체', '바탕', '바탕체', '궁서', '궁서체', '새굴림', '함초롬바탕', '함초롬돋움',
  '한컴 고딕', '한컴 바탕', 'HY견고딕', 'HY견명조', 'HY헤드라인M', 'HY엽서M', '휴먼매직체', '휴먼편지체', '휴먼둥근헤드라인',
  'Pretendard', 'SUIT', 'S-Core Dream', 'Gmarket Sans', 'GmarketSansBold', '배달의민족 한나체 Pro', '배달의민족 을지로체', '카페24 써라운드',
  '카페24 당당해', '여기어때 잘난체', 'Cafe24Ssurround', 'KoPubWorld돋움체', 'KoPubWorld바탕체', 'Apple SD Gothic Neo', 'AppleMyungjo',
  'Arial', 'Arial Black', 'Impact', 'Comic Sans MS', 'Georgia', 'Times New Roman', 'Verdana', 'Trebuchet MS', 'Courier New',
  'Segoe UI', 'Segoe Script', 'Segoe Print', 'Calibri', 'Cambria', 'Consolas', 'Tahoma', 'Palatino Linotype', 'Century Gothic',
  'Helvetica Neue', 'Futura', 'Didot', 'Brush Script MT', 'Papyrus', 'Chalkboard',
];

const installed = (family: string): boolean => {
  const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
  const width = (font: string) => {
    ctx.font = `72px ${font}`;
    return ctx.measureText('가나다라 mmmWWWiii 0123').width;
  };
  return ['monospace', 'serif'].some((base) => width(`"${family}", ${base}`) !== width(base));
};

export const findComputerFonts = async (): Promise<void> => {
  let found: string[] = [];
  try {
    const list = await (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts?.();
    found = [...new Set((list ?? []).map((f) => f.family))];
  } catch (e) {
    console.warn('컴퓨터 글꼴 목록을 읽을 수 없어 흔한 글꼴만 찾아봅니다.', e);
  }
  if (!found.length) found = COMMON.filter(installed);
  useFonts.setState({ computer: found.sort((a, b) => a.localeCompare(b, 'ko')) });
};
