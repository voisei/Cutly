import { useRef, useState } from 'react';
import { exportProject, outputSize, saveBlob, type ExportFormat, type ExportOptions } from '../engine/export';
import { pause, usePlayer } from '../engine/player';
import { projectDuration } from '../model/timeline';
import { toast, useEditor } from '../store/editor';
import { Choice, Modal } from './fields';

const SIZES: Record<'video' | 'gif', number[]> = { video: [640, 1280, 1920, 3840], gif: [320, 480, 640, 960] };

const HELP: Record<ExportFormat, string> = {
  mp4: '어디서나 열리는 영상 파일입니다. 소리가 함께 저장됩니다.',
  gif: '메신저나 웹에 바로 올릴 수 있는 움직이는 이미지입니다. 소리는 빠집니다.',
  webm: '웹에 넣기 좋은, 용량이 작은 영상 파일입니다.',
  png: '재생헤드가 있는 장면 한 장을 이미지로 저장합니다.',
};

const fileSize = (n: number): string => (n > 1e6 ? `${(n / 1e6).toFixed(1)}MB` : `${Math.ceil(n / 1e3)}KB`);

export const ExportDialog = ({ onClose }: { onClose: () => void }) => {
  const project = useEditor((s) => s.project);
  const [format, setFormat] = useState<ExportFormat>('mp4');
  const native = Math.max(project.width, project.height);
  const [longSide, setLongSide] = useState<number | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const [quality, setQuality] = useState<ExportOptions['quality']>('high');
  const [progress, setProgress] = useState<number | null>(null);
  const [done, setDone] = useState<{ blob: Blob; name: string; note: string | null; w: number; h: number } | null>(null);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);

  const gif = format === 'gif';
  const still = format === 'png';
  const sizes = [...new Set([native, ...SIZES[gif ? 'gif' : 'video']])].sort((a, b) => a - b);
  const side = longSide && sizes.includes(longSide) ? longSide : gif ? Math.min(native, 640) : native;
  const rates = gif ? [10, 15, 20, 25] : [24, 30, 60];
  const rate = fps && rates.includes(fps) ? fps : gif ? 20 : project.fps;
  const out = outputSize(project, side, !gif && !still);

  const save = async (blob: Blob, name: string) => {
    try {
      await saveBlob(blob, name);
    } catch (e) {
      console.warn(e);
      toast('저장하지 못했습니다. 다시 시도해 주세요.', true);
    }
  };

  const run = async () => {
    pause();
    setError('');
    setDone(null);
    setProgress(0);
    useEditor.setState({ exporting: true });
    const ctl = new AbortController();
    abort.current = ctl;
    let shown = 0;
    try {
      const r = await exportProject(
        project,
        { format, longSide: side, fps: rate, quality, at: usePlayer.getState().time },
        (v) => {
          if (v - shown < 0.005 && v < 1) return;
          shown = v;
          setProgress(v);
        },
        ctl.signal,
      );
      const name = `${project.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'cutly'}.${r.extension}`;
      setDone({ blob: r.blob, name, note: r.note, ...out });
      await save(r.blob, name);
    } catch (e) {
      if (!ctl.signal.aborted) {
        console.error(e);
        setError(e instanceof Error ? e.message : '내보내는 중 오류가 났습니다.');
      }
    } finally {
      useEditor.setState({ exporting: false });
      abort.current = null;
      setProgress(null);
    }
  };

  const close = () => {
    abort.current?.abort();
    onClose();
  };
  const busy = progress !== null;
  const pick = (f: ExportFormat) => {
    setFormat(f);
    setDone(null);
  };

  return (
    <Modal title="내보내기" locked={busy} onClose={close}>
      <fieldset disabled={busy}>
        <Choice label="형식" value={format} options={[['mp4', 'MP4 영상'], ['gif', 'GIF'], ['webm', 'WebM'], ['png', 'PNG 한 장']]} onChange={pick} />
        <p className="hint">{HELP[format]}</p>
        <label className="field">
          크기
          <select value={side} onChange={(e) => setLongSide(+e.target.value)}>
            {sizes.map((s) => {
              const o = outputSize(project, s, !gif && !still);
              return <option key={s} value={s}>{o.w} × {o.h}{s === native ? ' (원본)' : ''}</option>;
            })}
          </select>
        </label>
        {!still && (
          <label className="field">
            프레임 속도
            <select value={rate} onChange={(e) => setFps(+e.target.value)}>
              {rates.map((r) => <option key={r} value={r}>초당 {r}장</option>)}
            </select>
          </label>
        )}
        {!still && !gif && (
          <label className="field">
            화질
            <select value={quality} onChange={(e) => setQuality(e.target.value as ExportOptions['quality'])}>
              <option value="medium">보통 (용량 작음)</option>
              <option value="high">높음</option>
              <option value="very-high">최고 (용량 큼)</option>
            </select>
          </label>
        )}
      </fieldset>
      {!still && <p className="hint">길이 {projectDuration(project).toFixed(1)}초 · 이 기기에서 처리하며 파일을 서버로 보내지 않습니다.</p>}
      {busy && (
        <div className="progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${progress * 100}%` }} />
          <span>{Math.round(progress * 100)}%</span>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {done && (
        <div className="done">
          <p><strong>{done.name}</strong> 완성 · {done.w}×{done.h} · {fileSize(done.blob.size)}</p>
          {done.note && <p className="hint">{done.note}</p>}
          <button onClick={() => void save(done.blob, done.name)}>다시 저장</button>
        </div>
      )}
      <div className="actions">
        {busy ? (
          <button onClick={() => abort.current?.abort()}>취소</button>
        ) : (
          <>
            <button onClick={close}>닫기</button>
            <button className="primary" onClick={() => void run()}>{still ? '이미지 저장' : '내보내기'}</button>
          </>
        )}
      </div>
    </Modal>
  );
};
