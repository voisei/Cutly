import { useEffect, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { ensureFont } from './engine/fonts';
import { pause } from './engine/player';
import { restoreFonts, restoreProject, saveProject } from './media/storage';
import { loadProject, useEditor } from './store/editor';
import { trackPointer } from './ui/drag';
import { ExportDialog } from './ui/ExportDialog';
import { Inspector } from './ui/Inspector';
import { Library } from './ui/Library';
import { Preview } from './ui/Preview';
import { bindShortcuts } from './ui/shortcuts';
import { Timeline } from './ui/Timeline';
import { TopBar } from './ui/TopBar';

const AUTOSAVE_MS = 500;

/** 이전 작업을 되살린 다음부터 변경 사항을 자동 저장한다. */
const useAutosave = (): { ready: boolean; status: string } => {
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    let timer = 0;
    let stop = () => {};
    let alive = true;
    const flush = async () => {
      timer = 0;
      try {
        setStatus((await saveProject(useEditor.getState().project)) ? '자동 저장됨' : '자동 저장 꺼짐');
      } catch (e) {
        console.warn(e);
        setStatus('자동 저장 실패');
      }
    };
    restoreFonts()
      .catch((e) => console.warn(e))
      .then(restoreProject)
      .then((p) => alive && p && loadProject(p))
      .catch((e) => console.warn('이전 작업을 불러오지 못했습니다.', e))
      .finally(() => {
        if (!alive) return;
        setReady(true);
        stop = useEditor.subscribe((s, prev) => {
          if (s.project === prev.project) return;
          clearTimeout(timer);
          timer = window.setTimeout(() => void flush(), AUTOSAVE_MS);
        });
      });
    const onHide = () => {
      if (timer && document.visibilityState === 'hidden') {
        clearTimeout(timer);
        void flush();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      alive = false;
      clearTimeout(timer);
      stop();
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);
  return { ready, status };
};

export const App = () => {
  const { ready, status } = useAutosave();
  const [exporting, setExporting] = useState(false);
  const [timelineH, setTimelineH] = useState(() => Math.round(Math.min(300, window.innerHeight * 0.36)));
  const [tab, setTab] = useState<'media' | 'props'>('media');
  const toast = useEditor((s) => s.toast);

  useEffect(bindShortcuts, []);
  // 왼쪽 위 이름에 쓰는 글꼴
  useEffect(() => void ensureFont('Jua'), []);

  const resize = (e: RPointerEvent) => {
    const y0 = e.clientY;
    const h0 = timelineH;
    trackPointer(e, (ev) => setTimelineH(Math.min(window.innerHeight - 300, Math.max(150, h0 + y0 - ev.clientY))));
  };

  return (
    <div className="app" data-tab={tab} style={{ '--timeline': `${timelineH}px` } as CSSProperties} aria-busy={!ready}>
      <TopBar
        saved={status}
        onExport={() => {
          pause();
          setExporting(true);
        }}
      />
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'media'} onClick={() => setTab('media')}>넣기</button>
        <button role="tab" aria-selected={tab === 'props'} onClick={() => setTab('props')}>속성</button>
      </div>
      <aside className="left" aria-label="넣기">
        <Library />
      </aside>
      <Preview />
      <aside className="right" aria-label="속성">
        <Inspector />
      </aside>
      <div className="splitter" role="separator" aria-orientation="horizontal" aria-label="타임라인 높이 조절" onPointerDown={resize} />
      <Timeline />
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {toast && (
        <div key={toast.id} className={`toast${toast.bad ? ' bad' : ''}`} role={toast.bad ? 'alert' : 'status'}>
          {toast.text}
        </div>
      )}
    </div>
  );
};
