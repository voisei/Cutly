import { useEffect, useRef, useSyncExternalStore } from 'react';
import { frameIndexAt } from '../media/animated';
import { getMedia, libraryVersion, PEAKS_PER_SEC, subscribeLibrary } from '../media/library';
import { gifTime, sourceTime } from '../model/timeline';
import type { Clip } from '../model/types';

/**
 * 클립 안에 까는 그림: 이미지·GIF·영상은 그 시각의 프레임, 소리는 파형.
 * 화면에 보이는 구간(from~to px)만 그려서 아무리 확대해도 가볍다.
 */
export const ClipStrip = ({ clip, zoom, from, to, height }: {
  clip: Clip;
  zoom: number;
  from: number;
  to: number;
  height: number;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const version = useSyncExternalStore(subscribeLibrary, libraryVersion);
  const width = Math.max(0, Math.ceil(to - from));

  useEffect(() => {
    const el = ref.current;
    const media = getMedia(clip.assetId);
    if (!el || !media || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = width * dpr;
    el.height = height * dpr;
    const ctx = el.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const timeAt = (x: number) => clip.start + (from + x) / zoom;

    if (media.peaks) {
      const band = clip.type === 'audio' ? height : height * 0.42;
      const base = clip.type === 'audio' ? height / 2 : height;
      if (clip.type === 'video') drawTiles();
      ctx.fillStyle = clip.type === 'audio' ? 'rgba(255,255,255,.62)' : 'rgba(255,255,255,.75)';
      for (let x = 0; x < width; x += 2) {
        const a = Math.floor(sourceTime(clip, timeAt(x)) * PEAKS_PER_SEC);
        const b = Math.max(a + 1, Math.ceil(sourceTime(clip, timeAt(x + 2)) * PEAKS_PER_SEC));
        let v = 0;
        for (let i = a; i < b; i++) v = Math.max(v, media.peaks[i] ?? 0);
        const h = Math.max(1, v * clip.volume * band * 0.9);
        if (clip.type === 'audio') ctx.fillRect(x, base - h / 2, 1.4, h);
        else ctx.fillRect(x, base - h, 1.4, h);
      }
    } else drawTiles();

    function drawTiles() {
      const first = media!.bitmap ?? media!.animated?.frames[0] ?? media!.thumbs?.[0];
      if (!first) return;
      const w0 = 'w' in first ? first.w : first.width;
      const h0 = 'h' in first ? first.h : first.height;
      const tile = Math.max(12, (height * w0) / h0);
      for (let i = Math.floor(from / tile); i * tile < to; i++) {
        const t = clip.start + (i * tile) / zoom;
        let img: CanvasImageSource | undefined = media!.bitmap;
        if (media!.animated) {
          const a = media!.animated;
          img = a.frames[frameIndexAt(a.starts, gifTime(clip, t, a.duration))];
        } else if (media!.thumbs) {
          const s = sourceTime(clip, t);
          img = (media!.thumbs.findLast((x) => x.t <= s + 1e-3) ?? media!.thumbs[0]).image;
        }
        if (img) ctx.drawImage(img, i * tile - from, 0, tile, height);
      }
    }
  }, [clip, zoom, from, to, width, height, version]);

  return <canvas ref={ref} className="strip" style={{ left: from, width, height }} />;
};
