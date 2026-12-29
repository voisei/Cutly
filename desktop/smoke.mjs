// 설치된 앱을 켜서 창이 뜨고, 예제가 열리고, MP4로 내보내지는지 확인한다.
// 사용법: node smoke.mjs <Cutly 실행 파일> [추가 인자...]
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9333;
const [exe, ...args] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = (msg) => console.log(process.env.GITHUB_ACTIONS ? `::notice::${msg}` : msg);
const check = (ok, msg) => {
  if (!ok) throw new Error(`실패: ${msg}`);
  report(`확인: ${msg}`);
};

const app = spawn(exe, [`--remote-debugging-port=${PORT}`, ...args], { stdio: 'inherit' });

const findPage = async () => {
  for (let i = 0; i < 60; i++) {
    const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).catch(() => []);
    const page = list.find((t) => t.type === 'page' && t.url.startsWith('cutly://'));
    if (page) return page;
    await sleep(1000);
  }
  throw new Error('실패: 60초 안에 창이 뜨지 않음');
};

const connect = async (url) => {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('실패: 창에 연결할 수 없음'));
  });
  const waiting = new Map();
  let id = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  const run = async (body) => {
    const r = await send('Runtime.evaluate', {
      expression: `(async () => {
        const until = async (f, s) => { for (let i = 0; i < s * 10; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } };
        const button = (t) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === t);
        ${body}
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, run };
};

const main = async () => {
  const { send, run } = await connect((await findPage()).webSocketDebuggerUrl);
  check(await run(`return !!(await until(() => button('예제로 시작하기'), 20))`), '첫 화면이 그려짐');
  if (process.platform === 'win32') {
    const title = execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      '(Get-Process Cutly | Where-Object MainWindowHandle -ne 0).MainWindowTitle',
    ]);
    check(title.toString().trim() !== '', '윈도우에 창이 떠 있음');
  }
  await run(`button('예제로 시작하기').click()`);
  check(await run(`return !!(await until(() => document.querySelectorAll('.clip').length === 2, 20))`), '예제가 타임라인에 열림');
  await sleep(1000);
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(import.meta.dirname, 'smoke.png'), Buffer.from(data, 'base64'));

  const mp4 = await run(`
    let saved;
    window.cutlyHost = { save: async (blob) => { saved = blob; } };
    button('내보내기').click();
    (await until(() => document.querySelector('dialog .actions .primary'), 5)).click();
    await until(() => document.querySelector('dialog .done, dialog .error'), 180);
    if (!saved) return { error: document.querySelector('dialog')?.innerText ?? '내보내기 창이 없음' };
    const video = document.createElement('video');
    video.src = URL.createObjectURL(saved);
    await new Promise((r) => { video.onloadeddata = video.onerror = r; });
    return { size: saved.size, seconds: video.duration, width: video.videoWidth };
  `);
  check(mp4.size > 0 && mp4.seconds > 0 && mp4.width > 0, `MP4 내보내기 ${JSON.stringify(mp4)}`);
};

let failed = false;
try {
  await main();
} catch (e) {
  failed = true;
  console.log(process.env.GITHUB_ACTIONS ? `::error::${e.message}` : e.message);
}
app.kill();
process.exit(failed ? 1 : 0);
