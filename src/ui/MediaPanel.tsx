import { useRef, useState, type DragEvent } from 'react';
import { getMedia } from '../media/library';
import type { Asset } from '../model/types';
import { addAsset, addText, importFiles, removeAsset } from '../store/actions';
import { useEditor } from '../store/editor';
import { ASSET_MIME } from './drag';
import { Icon } from './Icon';
import { loadSample } from './sample';

export const ACCEPT = 'image/*,video/*,audio/*,.gif,.webp,.mkv,.mov,.m4a,.flac';

const KIND: Record<Asset['kind'], string> = { image: '이미지', gif: 'GIF', video: '영상', audio: '소리' };

const lengthText = (a: Asset): string =>
  a.kind === 'image' ? `${a.width}×${a.height}` : `${a.duration.toFixed(1)}초`;

export const MediaPanel = () => {
  const assets = useEditor((s) => s.project.assets);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    if (e.dataTransfer.files.length) void importFiles([...e.dataTransfer.files]);
  };
  return (
    <div
      className={`media${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes('Files')) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <div className="row">
        <button className="primary" onClick={() => input.current?.click()}>
          <Icon name="plus" size={16} />
          파일 가져오기
        </button>
        <button onClick={addText}>
          <Icon name="text" size={16} />
          텍스트
        </button>
      </div>
      <input
        ref={input}
        id="file-input"
        type="file"
        multiple
        hidden
        accept={ACCEPT}
        onChange={(e) => {
          void importFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {assets.length === 0 ? (
        <div className="empty">
          <p>이미지, GIF, 영상, 음악을 여기로 끌어다 놓으세요.</p>
          <p>이미지를 먼저 넣고 GIF를 미리보기 위에 놓으면 바로 얹힙니다.</p>
          <button onClick={() => void loadSample()}>예제로 시작하기</button>
        </div>
      ) : (
        <ul className="assets">
          {assets.map((a) => (
            <AssetCard key={a.id} asset={a} />
          ))}
        </ul>
      )}
    </div>
  );
};

const AssetCard = ({ asset }: { asset: Asset }) => {
  const url = getMedia(asset.id)?.url;
  return (
    <li
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(ASSET_MIME, asset.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onDoubleClick={() => addAsset(asset.id)}
      title={`${asset.name}\n끌어다 놓거나 두 번 눌러 추가`}
    >
      <div className={`thumb ${asset.kind}`}>
        {(asset.kind === 'image' || asset.kind === 'gif') && <img src={url} alt="" draggable={false} />}
        {asset.kind === 'video' && <video src={`${url}#t=0.1`} muted preload="metadata" />}
        {asset.kind === 'audio' && <Icon name="music" size={26} />}
        <em>{KIND[asset.kind]}</em>
      </div>
      <span className="name">{asset.name}</span>
      <small>{lengthText(asset)}</small>
      <div className="acts">
        <button aria-label={`${asset.name} 삭제`} title="목록과 타임라인에서 삭제" onClick={() => removeAsset(asset.id)}>
          <Icon name="trash" size={14} />
        </button>
        <button aria-label={`${asset.name} 타임라인에 추가`} title="재생헤드 위치에 추가" onClick={() => addAsset(asset.id)}>
          <Icon name="plus" size={15} />
        </button>
      </div>
    </li>
  );
};
