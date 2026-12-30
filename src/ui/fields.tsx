import { useEffect, useId, useState, type ReactNode } from 'react';
import { endGesture } from '../store/editor';
import { trackPointer } from './drag';

const round = (v: number, digits: number): number => Number(v.toFixed(digits));

interface NumProps {
  label: ReactNode;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  digits?: number;
  unit?: string;
  id?: string;
}

/** 숫자 입력. 이름표를 좌우로 끌면 값이 바뀐다. */
export const Num = ({ label, value, onChange, step = 1, min = -Infinity, max = Infinity, digits = 1, unit, id: given }: NumProps) => {
  const auto = useId();
  const id = given ?? auto;
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const apply = () => {
    if (draft === null) return;
    const v = Number.parseFloat(draft);
    setDraft(null);
    if (Number.isFinite(v)) onChange(clamp(v));
    endGesture();
  };
  return (
    <div className="num">
      <label
        htmlFor={id}
        onPointerDown={(e) => {
          const from = value;
          const x0 = e.clientX;
          trackPointer(e, (ev) => onChange(clamp(round(from + (ev.clientX - x0) * step, digits))), endGesture);
        }}
      >
        {label}
      </label>
      <input
        id={id}
        inputMode="decimal"
        value={draft ?? String(round(value, digits))}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            setDraft(null);
            onChange(clamp(round(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1), digits)));
          }
        }}
      />
      {unit && <span>{unit}</span>}
    </div>
  );
};

export const Slider = ({ label, value, onChange, min, max, step, format, reset }: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  /** 이름표를 두 번 누르면 돌아갈 값 */
  reset: number;
}) => {
  const id = useId();
  return (
    <div className="slider">
      <label htmlFor={id} title="두 번 누르면 초기화" onDoubleClick={() => { onChange(reset); endGesture(); }}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        onPointerUp={endGesture}
        onKeyUp={endGesture}
      />
      <output>{format(value)}</output>
    </div>
  );
};

export const Color = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => {
  const id = useId();
  return (
    <div className="color">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="color" value={value} onChange={(e) => onChange(e.target.value)} onBlur={endGesture} />
      <code>{value}</code>
    </div>
  );
};

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: [T, ReactNode][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="choice" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export const Section = ({ title, open = true, children }: { title: string; open?: boolean; children: ReactNode }) => (
  <details className="section" open={open}>
    <summary>{title}</summary>
    <div>{children}</div>
  </details>
);

/** 열릴 때 포커스를 옮기고 Esc와 바깥 클릭으로 닫히는 대화상자 */
export const Modal = ({ title, locked = false, onClose, children }: {
  title: string;
  /** 작업 중이라 실수로 닫히면 안 될 때 */
  locked?: boolean;
  onClose: () => void;
  children: ReactNode;
}) => {
  const id = useId();
  useEffect(() => {
    const el = document.getElementById(id) as HTMLDialogElement;
    el.showModal();
    return () => el.close();
  }, [id]);
  return (
    <dialog
      id={id}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) onClose();
      }}
      // Esc를 연달아 누르면 브라우저가 취소를 무시하고 닫으므로, 그때도 상태를 맞춘다.
      onClose={onClose}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !locked) onClose();
      }}
    >
      <div className="sheet">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
};
