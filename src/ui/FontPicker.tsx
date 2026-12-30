import { useEffect, useRef, useState } from 'react';
import { ensureFont, findComputerFonts, fontLabel, useFonts } from '../engine/fonts';
import { FONT_GROUPS } from '../font-list';
import { addFont } from '../store/actions';
import { Icon } from './Icon';

const css = (id: string): string => (id === 'system' ? 'inherit' : id === 'serif' ? 'serif' : `"${id}", sans-serif`);

/** 이름을 그 글꼴로 보여 준다. 글꼴이 많아 화면에 보일 때만 불러온다. */
const FontRow = ({ id, label, on, onPick }: { id: string; label: string; on: boolean; onPick: (id: string) => void }) => {
  const el = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      void ensureFont(id);
    });
    io.observe(el.current!);
    return () => io.disconnect();
  }, [id]);
  return (
    <button ref={el} role="option" aria-selected={on} className={on ? 'on' : ''} style={{ fontFamily: css(id) }} onClick={() => onPick(id)}>
      {label}
    </button>
  );
};

export const FontPicker = ({ value, onChange }: { value: string; onChange: (id: string) => void }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { own, computer } = useFonts();
  const file = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'center' });
  }, [open]);

  const q = query.trim().toLowerCase();
  const groups: { group: string; fonts: { family: string; label: string }[] }[] = [
    { group: '내가 넣은 글꼴', fonts: own.map((family) => ({ family, label: fontLabel(family) })) },
    { group: '기본', fonts: [{ family: 'system', label: '기본 고딕' }, { family: 'serif', label: '기본 명조' }] },
    ...FONT_GROUPS,
    { group: '내 컴퓨터 글꼴', fonts: (computer ?? []).map((family) => ({ family, label: family })) },
  ];
  const shown = groups
    .map((g) => ({ ...g, fonts: g.fonts.filter((f) => !q || f.label.toLowerCase().includes(q) || f.family.toLowerCase().includes(q)) }))
    .filter((g) => g.fonts.length);

  return (
    <div className="fontpicker">
      <button className="current" aria-expanded={open} onClick={() => setOpen(!open)}>
        <small>글꼴</small>
        <span style={{ fontFamily: css(value) }}>{fontLabel(value)}</span>
        <Icon name="down" size={14} />
      </button>
      {open && (
        <>
          <div className="row">
            <button onClick={() => file.current?.click()} title="ttf, otf, woff 파일">
              <Icon name="plus" size={14} />
              글꼴 파일 넣기
            </button>
            <button onClick={() => void findComputerFonts()}>내 컴퓨터 글꼴</button>
          </div>
          <input
            ref={file}
            type="file"
            hidden
            multiple
            accept=".ttf,.otf,.ttc,.woff,.woff2"
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              for (const f of files) await addFont(f);
            }}
          />
          <input aria-label="글꼴 찾기" placeholder="글꼴 찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="fonts" role="listbox" aria-label="글꼴" ref={list}>
            {shown.map((g) => (
              <div key={g.group} role="group" aria-label={g.group}>
                <h3>{g.group}</h3>
                {g.fonts.map((f) => (
                  <FontRow key={f.family} id={f.family} label={f.label} on={f.family === value} onPick={onChange} />
                ))}
              </div>
            ))}
            {!shown.length && <p className="hint">찾는 글꼴이 없습니다. 글꼴 파일이 있으면 위에서 넣을 수 있습니다.</p>}
          </div>
        </>
      )}
    </div>
  );
};
