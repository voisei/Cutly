import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, Menu, net, protocol } from 'electron';

const DIST = path.join(import.meta.dirname, app.isPackaged ? 'dist' : '../dist');
const ORIGIN = 'cutly://app';

// file://로 열면 모듈·저장소·영상 인코더가 막힌다. https처럼 취급되는 전용 주소로 앱 파일을 보여 준다.
// 자동 저장된 작업이 이 주소에 묶여 있으므로 바꾸면 안 된다.
protocol.registerSchemesAsPrivileged([
  { scheme: 'cutly', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// 설치된 앱은 인터넷을 쓰지 않는다.
const CSP = [
  "default-src 'self'",
  "script-src 'self' blob: 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
].join('; ');

const serve = async (request) => {
  const { pathname } = new URL(request.url);
  const file = path.join(DIST, decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(DIST + path.sep)) return new Response(null, { status: 403 });
  try {
    const res = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(res.headers);
    headers.set('Content-Security-Policy', CSP);
    return new Response(res.body, { status: res.status, headers });
  } catch {
    return new Response(null, { status: 404 });
  }
};

let win = null;

const createWindow = () => {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 560,
    show: false,
    backgroundColor: '#1b1a19',
    webPreferences: {
      // 창을 내려 두어도 내보내기가 느려지지 않게 한다.
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => {
    if (!e.url.startsWith(`${ORIGIN}/`)) e.preventDefault();
  });
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadURL(`${ORIGIN}/`);
};

// 두 개를 켜면 자동 저장이 서로를 덮어쓰므로 이미 열린 창을 앞으로 가져온다.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  // 기본 메뉴의 새로고침 단축키가 작업 화면을 날리지 않도록 메뉴를 없앤다.
  Menu.setApplicationMenu(null);
  // 켜 두면 맞춤법 사전을 인터넷에서 내려받는다. 세션이 생긴 뒤에 끄면 이미 요청이 나간 뒤다.
  app.on('session-created', (session) => {
    session.setSpellCheckerLanguages([]);
    session.setSpellCheckerEnabled(false);
  });
  void app.whenReady().then(() => {
    protocol.handle('cutly', serve);
    createWindow();
  });
}
