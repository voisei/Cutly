import { GIFEncoder } from 'gifenc';
import { gifFrame } from '../engine/gif-frame';
import { importFiles } from '../store/actions';
import { currentProject } from '../store/editor';

/** 파일이 없어도 바로 만져 볼 수 있게, 밤하늘 이미지와 고양이 GIF를 그 자리에서 그린다. */
const scene = async (): Promise<File> => {
  const W = 1280;
  const H = 720;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#2b2d5b');
  sky.addColorStop(0.55, '#c65d6c');
  sky.addColorStop(0.8, '#f6b26b');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#ffe9b8';
  g.beginPath();
  g.arc(940, 430, 92, 0, 7);
  g.fill();
  for (let i = 0; i < 60; i++) {
    g.globalAlpha = 0.3 + ((i * 37) % 60) / 100;
    g.fillRect((i * 211) % W, (i * 97) % 260, 2.5, 2.5);
  }
  g.globalAlpha = 1;
  const hills: [string, number, number, number][] = [
    ['#8d4b6e', 500, 60, 0.004],
    ['#5b355f', 560, 46, 0.0062],
    ['#2f2347', 625, 28, 0.009],
  ];
  hills.forEach(([color, base, amp, freq], k) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) g.lineTo(x, base + Math.sin(x * freq + k * 2) * amp + Math.sin(x * freq * 2.7) * amp * 0.3);
    g.lineTo(W, H);
    g.fill();
  });
  return new File([await c.convertToBlob({ type: 'image/png' })], '노을 언덕.png', { type: 'image/png' });
};

const cat = (): File => {
  const S = 260;
  const N = 16;
  const c = new OffscreenCanvas(S, S);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const enc = GIFEncoder();
  const ball = (x: number, y: number, rx: number, ry: number, color: string, rot = 0) => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, rx, ry, rot, 0, 7);
    g.fill();
  };
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const hop = Math.abs(Math.sin(a)) * 22;
    g.clearRect(0, 0, S, S);
    g.save();
    g.translate(0, -hop);
    g.lineCap = 'round';
    g.strokeStyle = '#f3f0ea';
    g.lineWidth = 18;
    g.beginPath();
    g.moveTo(178, 214);
    g.quadraticCurveTo(226, 206, 218 + Math.sin(a * 2) * 16, 150);
    g.stroke();
    ball(130, 196, 56, 46, '#f3f0ea');
    ball(130, 122, 66, 56, '#f3f0ea');
    for (const s of [-1, 1]) {
      g.fillStyle = '#f3f0ea';
      g.beginPath();
      g.moveTo(130 + s * 62, 108);
      g.lineTo(130 + s * 56, 44);
      g.lineTo(130 + s * 14, 74);
      g.fill();
      g.fillStyle = '#f2a0a0';
      g.beginPath();
      g.moveTo(130 + s * 53, 88);
      g.lineTo(130 + s * 50, 58);
      g.lineTo(130 + s * 28, 74);
      g.fill();
      ball(130 + s * 26, 120, 8, i === 6 || i === 7 ? 1.5 : 10, '#2a2230');
      ball(130 + s * 44, 142, 11, 7, '#f7c4bd');
      ball(130 + s * 26, 232, 17, 11, '#e4ddd2');
    }
    ball(130, 138, 6, 4.5, '#e0777a');
    g.strokeStyle = '#2a2230';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(123, 144, 7, 0.1, 2.8);
    g.moveTo(144, 145);
    g.arc(137, 144, 7, 0.3, 3);
    g.stroke();
    g.restore();
    const f = gifFrame(g.getImageData(0, 0, S, S).data, null, 6)!;
    enc.writeFrame(f.index, S, S, {
      palette: f.palette,
      transparent: true,
      transparentIndex: f.transparentIndex,
      delay: f.delay * 10,
      dispose: 2,
    });
  }
  enc.finish();
  return new File([enc.bytes()], '폴짝 고양이.gif', { type: 'image/gif' });
};

export const loadSample = async (): Promise<void> => {
  await importFiles([await scene()], { start: 0 });
  const { width, height } = currentProject();
  await importFiles([cat()], { start: 0, at: { x: width * 0.36, y: height * 0.68 } });
};
