import { useRef, useState, type ReactNode } from 'react';
import { seek } from '../engine/player';
import { saveBlob } from '../engine/export';
import { clearLibrary } from '../media/library';
import { packProject, unpackProject } from '../media/storage';
import { makeProject } from '../model/factory';
import { commit, loadProject, redo, toast, undo, useEditor } from '../store/editor';
import { Modal } from './fields';
import { Icon } from './Icon';

const SHORTCUTS: [string, string][] = [
  ['Space', '재생 / 정지'],
  ['S', '재생헤드에서 자르기'],
  ['Delete', '삭제'],
  ['Shift + Delete', '삭제하고 뒤 클립 당기기'],
  ['Ctrl + Z / Ctrl + Shift + Z', '실행 취소 / 다시 실행'],
  ['Ctrl + C / Ctrl + V', '복사 / 붙여넣기 (이미지 파일도 가능)'],
  ['Ctrl + Shift + V', '복사한 클립의 효과·움직임만 붙여넣기'],
  ['Ctrl + D', '복제'],
  ['← / →', '한 프레임씩 이동 (Shift: 10프레임)'],
  ['↑ / ↓', '이전 / 다음 클립 경계로'],
  ['Alt + 방향키', '선택한 클립을 1px 이동 (Shift: 10px)'],
  ['N', '스냅 켜기 / 끄기'],
  ['Ctrl + 휠', '타임라인 확대 / 축소'],
  ['Shift + 드래그', '한 방향 이동, 비율 무시, 15° 단위 회전'],
  ['Alt + 모서리 드래그', '중심을 고정하고 크기 조절'],
];

const Tool = ({ label, children, ...rest }: { label: string; children: ReactNode; onClick: () => void; disabled?: boolean }) => (
  <button className="icon" title={label} aria-label={label} {...rest}>
    {children}
  </button>
);

export const TopBar = ({ saved, onExport }: { saved: string; onExport: () => void }) => {
  const name = useEditor((s) => s.project.name);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const empty = useEditor((s) => s.project.clips.length === 0);
  const [dialog, setDialog] = useState<'new' | 'keys' | null>(null);
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLInputElement>(null);

  const save = async () => {
    setBusy(true);
    try {
      const p = useEditor.getState().project;
      await saveBlob(await packProject(p), `${p.name.trim() || 'cutly'}.cutly`);
    } catch (e) {
      console.error(e);
      toast('프로젝트 파일을 저장하지 못했습니다.', true);
    } finally {
      setBusy(false);
    }
  };
  const open = async (file: File) => {
    setBusy(true);
    try {
      loadProject(await unpackProject(file));
      seek(0);
    } catch (e) {
      console.error(e);
      toast('Cutly 프로젝트 파일(.cutly)이 아니거나 손상된 파일입니다.', true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <header className="top">
      <h1>Cutly</h1>
      <input
        id="project-name"
        aria-label="프로젝트 이름"
        value={name}
        onChange={(e) => commit((p) => ({ ...p, name: e.target.value }), 'name')}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <span className="saved" role="status">{saved}</span>
      <nav>
        <Tool label="실행 취소 (Ctrl+Z)" onClick={undo} disabled={!canUndo}><Icon name="undo" /></Tool>
        <Tool label="다시 실행 (Ctrl+Shift+Z)" onClick={redo} disabled={!canRedo}><Icon name="redo" /></Tool>
        <i />
        <Tool label="새 프로젝트" onClick={() => setDialog('new')}><Icon name="file" /></Tool>
        <Tool label="프로젝트 파일 열기" onClick={() => opener.current?.click()} disabled={busy}><Icon name="folder" /></Tool>
        <Tool label="프로젝트 파일로 저장" onClick={() => void save()} disabled={busy}><Icon name="save" /></Tool>
        <Tool label="단축키" onClick={() => setDialog('keys')}><Icon name="keyboard" /></Tool>
        <button className="primary" onClick={onExport} disabled={empty}>
          <Icon name="export" size={16} />
          내보내기
        </button>
      </nav>
      <input
        ref={opener}
        id="open-input"
        type="file"
        accept=".cutly,.zip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void open(f);
        }}
      />
      {dialog === 'new' && (
        <Modal title="새 프로젝트를 만들까요?" onClose={() => setDialog(null)}>
          <p>지금 작업 중인 내용과 가져온 파일이 이 브라우저에서 지워집니다. 남겨 두려면 먼저 프로젝트 파일로 저장하세요.</p>
          <div className="actions">
            <button onClick={() => setDialog(null)}>취소</button>
            <button onClick={() => void save()} disabled={busy}>파일로 저장</button>
            <button
              className="primary"
              onClick={() => {
                loadProject(makeProject());
                clearLibrary();
                seek(0);
                setDialog(null);
              }}
            >
              지우고 새로 만들기
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'keys' && (
        <Modal title="단축키" onClose={() => setDialog(null)}>
          <dl className="keys-list">
            {SHORTCUTS.map(([k, d]) => (
              <div key={k}><dt>{k}</dt><dd>{d}</dd></div>
            ))}
          </dl>
          <div className="actions"><button onClick={() => setDialog(null)}>닫기</button></div>
        </Modal>
      )}
    </header>
  );
};
