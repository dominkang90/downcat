'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, session, clipboard, Notification, net, Tray, Menu, nativeImage, nativeTheme, screen } = require('electron');
const IS_MAC = process.platform === 'darwin';
const fs = require('fs');
const path = require('path');

// ── 실행 기록(logs/main.log): 켜지다 꺼지는 등 문제가 생기면 이유를 파일로 남긴다 ──
// 사용자 데이터를 둘 곳. 설치판(설치 프로그램)은 업데이트·제거 때 설치 폴더가 통째로 지워지므로
// %APPDATA%\downcat에 두고, 받은 파일 기본 위치는 "다운로드\받냥이"로 한다.
// 소스에서 받냥이.bat으로 켤 때는 예전처럼 이 폴더 안에 둔다.
// 시험용: DOWNCAT_USER_DATA를 주면 그 폴더를 사용자 데이터로 쓴다(실제 설치본 설정·기록을 건드리지 않게).
if (process.env.DOWNCAT_USER_DATA) app.setPath('userData', process.env.DOWNCAT_USER_DATA);
const DATA_DIR = app.isPackaged || process.env.DOWNCAT_USER_DATA ? app.getPath('userData') : __dirname;
const LOG_FILE = path.join(DATA_DIR, 'logs', 'main.log');
function log(...parts) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    try { if (fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch {}
    const line = parts.map(p => (p instanceof Error ? (p.stack || p.message) : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`);
  } catch {}
}
// 메인 프로세스 오류: 앱을 죽이지 않고 기록 + 한 번 알린다(예전엔 창이 그냥 사라질 수 있었음)
let errorShown = false;
function onFatal(kind, err) {
  log(kind, err);
  if (errorShown) return;
  errorShown = true;
  // showErrorBox는 창을 닫을 때까지 앱 전체를 멈추므로, 멈추지 않는 알림창을 쓴다(준비 전이면 준비된 뒤에)
  const show = () => dialog.showMessageBox({ type: 'error', title: '받냥이 오류',
    message: `${(err && err.message) || err}`, detail: `자세한 내용: ${LOG_FILE}` }).catch(() => {});
  if (app.isReady()) show(); else app.whenReady().then(show);
}
process.on('uncaughtException', (e) => onFatal('uncaughtException', e));
process.on('unhandledRejection', (e) => onFatal('unhandledRejection', e));
log('시작', { version: app.getVersion(), electron: process.versions.electron, os: `${process.platform} ${require('os').release()}`, mode: process.env.DOWNCAT_LAUNCH_MODE || '직접', dir: __dirname });
// 실행기(scripts/launch.js)에게 "창이 떴다"를 알리는 표시 파일
function markReady(extra) {
  try { fs.writeFileSync(path.join(DATA_DIR, 'logs', 'ready.json'), JSON.stringify({ mode: process.env.DOWNCAT_LAUNCH_MODE || null, at: new Date().toISOString(), ...extra })); } catch {}
}

const engine = require('./engine');
const { createToolManager, toolsFor, platformTools } = require('./tools');

const CONFIG = path.join(DATA_DIR, 'config.json');
const TASKS = path.join(DATA_DIR, 'tasks.json');
const COOKIES_TXT = path.join(DATA_DIR, 'cookies', 'cookies.txt');

// 백신·OneDrive·검색 색인이 파일을 잠깐 잡고 있으면 읽기·바꿔치기가 실패한다. 짧게 기다렸다 다시 해 본다.
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// strict면 "파일 없음" 말고는 읽기 실패를 오류로 던진다. 빈 값으로 이어 쓰면 진짜 기록을 덮어쓰기 때문.
function loadJson(file, fallback, strict) {
  let text;
  for (let i = 0; ; i++) {
    try { text = fs.readFileSync(file, 'utf8'); break; } catch (e) {
      if (e.code === 'ENOENT') return fallback;
      if (BUSY.has(e.code) && i < 4) { sleepSync(60); continue; }
      log('설정/기록 파일을 읽지 못함', file, e.code);
      if (strict) throw e;
      return fallback;
    }
  }
  // 메모장으로 고치면 붙는 BOM 때문에 파싱이 실패해 설정·기록이 빈 값으로 덮어써지던 문제
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) {
    // 깨진 파일은 지우지 않고 옆에 옮겨 둔다(다음 저장이 덮어써도 원본은 남게)
    try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); log('설정/기록 파일이 깨져 옮겨 둠', file, e.message); } catch {}
    return fallback;
  }
}
function saveJson(file, data) { // 임시파일에 쓰고 바꿔치기 — 쓰다 죽어도 원본이 안 깨짐
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (BUSY.has(e.code) && i < 4) { sleepSync(60); continue; }
      throw e;
    }
  }
}
// 작업 기록: 읽기 실패면 오류(덮어쓰기 방지), 배열이 아니거나 이상한 항목이 섞여 있으면 걸러 낸다
function loadTasks() {
  const x = loadJson(TASKS, [], true);
  return Array.isArray(x) ? x.filter(t => t && typeof t.id === 'string') : [];
}

const proc = require('./proc');
const store = require('./task-store'); // 기록 목록 규칙(대기 작업 저장·복구·휴지통)

// 설정 한 덩어리로 관리(기본값 + 저장된 값 병합).
const DEFAULTS = {
  outDir: app.isPackaged ? path.join(app.getPath('downloads'), '받냥이') : path.join(__dirname, 'downloads'),
  cookieFile: null,
  ytHeight: 0,        // 0=최고화질, 1080/2160/4320
  stories: false,     // 인스타 스토리 포함
  threadsProfileLimit: 50, // 프로필 목록에서 모을 게시물 수. 0은 공개 목록 끝까지
  autoClip: false,    // 클립보드에서 자동 추가
  parallel: 1,        // 안전한 기본값. 설정에서 늘릴 수 있음
  rateLimit: '',      // 최대 다운로드 속도 (''=무제한, '5M' 등)
  autoRemove: false,  // 완료된 작업 카드 자동 제거
  alwaysOnTop: false,
  notify: true,       // 작업 완료 알림
  hoverPlay: true,    // 썸네일에 마우스를 올리면 소리 없이 미리 재생
  theme: 'system',    // 화면 색: system=컴퓨터 설정 따라가기, light, dark
};
let cfgUnreadable = false;
let settings = Object.assign({}, DEFAULTS, (() => { try { return loadJson(CONFIG, {}, true); } catch { cfgUnreadable = true; return {}; } })());
// 화면 색. themeSource를 바꾸면 모든 창의 prefers-color-scheme이 함께 바뀐다. 창을 만들기 전에 정해야 처음에 하얗게 번쩍이지 않는다.
function applyTheme() { nativeTheme.themeSource = ['light', 'dark'].includes(settings.theme) ? settings.theme : 'system'; }
applyTheme();
nativeTheme.on('updated', () => { // 창 바탕색은 만들 때 한 번 정해져서, 바뀌면 직접 다시 칠한다(창 크기를 바꿀 때 가장자리에 보인다)
  const dark = nativeTheme.shouldUseDarkColors;
  for (const w of [mainWin, settingsWin]) if (w && !w.isDestroyed()) w.setBackgroundColor(dark ? '#161618' : '#f5f5f7');
  if (!IS_MAC && popWin && !popWin.isDestroyed()) popWin.setBackgroundColor(dark ? '#1f1f22' : '#ffffff');
});
// 브리지 토큰: 설치별 비밀. 첫 실행 때 만들어 config.json에 저장(gitignore됨). 확장 옵션에 붙여넣어 짝을 맞춘다.
if (!settings.bridgeToken) { settings.bridgeToken = require('crypto').randomBytes(24).toString('hex'); saveCfg(); }
let bridgeServer = null;
function saveCfg() {
  if (cfgUnreadable) { log('설정 파일을 못 읽은 채 켜져 이번 실행에서는 설정을 저장하지 않음'); return; }
  saveJson(CONFIG, settings);
}
let mainWin = null;
const jobs = {}; // jobId -> AbortController (실행 중인 다운로드, 취소용)
const jobEnds = {}; // jobId -> 끝나면 풀리는 약속(화면을 새로 고쳐 같은 작업이 다시 오면 앞의 것이 끝난 뒤 시작)
const userCanceled = new Map(); // 사용자가 직접 취소하거나 멈춘 작업 id -> 'canceled'|'paused'(앱이 꺼지며 멈춘 것과 구분)

// 도구 관리자: yt-dlp·gallery-dl·ffmpeg·aria2 자동 설치/업데이트(해시 확인 후). Windows에서만 켜진다.
// net.fetch = 크롬과 같은 네트워크(시스템 프록시 설정을 따름).
const BIN_DIR = path.join(DATA_DIR, 'bin');
engine.setBinDir(BIN_DIR);
engine.setThumbsDir(path.join(DATA_DIR, 'thumbs'));
const tools = createToolManager({ binDir: BIN_DIR, fetch: (u, o) => net.fetch(u, o), ...platformTools() }); // Windows·맥은 각자 맞는 도구 파일을 받는다
const lastToolLog = {};
tools.on('change', (snap) => { // 설정 창·메인 창에 진행 상황 전달
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('tools-changed', snap);
  for (const t of snap) { // 도구마다 결과(설치됨/실패)가 바뀔 때만 기록
    if (t.status !== 'ok' && t.status !== 'error') continue;
    const s = t.status + (t.error ? ' ' + t.error : '') + (t.version ? ' ' + t.version : '');
    if (lastToolLog[t.name] !== s) { lastToolLog[t.name] = s; log('도구', t.label, s); }
  }
});

// 창·하위 프로세스가 비정상 종료되면 기록
app.on('render-process-gone', (_e, _wc, d) => log('화면 프로세스 종료', d));
app.on('child-process-gone', (_e, d) => log('하위 프로세스 종료', d));
app.on('will-quit', () => log('종료'));

// 이중 실행 방지: 두 번 켜면 새 창 대신 기존 창을 앞으로 (기록 파일 서로 덮어쓰기 방지)
if (!app.requestSingleInstanceLock()) {
  log('이미 켜진 받냥이가 있어 이번 실행은 닫음(작업 관리자에서 electron.exe 확인)');
  markReady({ alreadyRunning: true });
  app.quit();
} else app.on('second-instance', () => showMain());
// 맥: 확장이 downcat:// 주소로 깨우면 이 이벤트가 온다(주소 내용은 읽지 않는다. Windows의 second-instance와 같은 역할).
app.on('open-url', (e) => { e.preventDefault(); if (app.isReady()) showMain(); });

// 큰 창을 닫아도 받는 중인 작업은 계속돼야 한다(작업 목록은 큰 창 화면이 관리).
// 그래서 [닫기]는 창을 숨기기만 하고, 진짜 종료는 메뉴바/트레이 아이콘의 [종료]나 ⌘Q로 한다.
let quitting = false;
app.on('before-quit', () => { quitting = true; });

// 우리 화면(file://)은 다른 주소로 바뀌면 안 된다. 링크를 설정 창·팝업에 끌어다 놓으면 그 원격 페이지가
// preload의 window.api(설정 바꾸기·다운로드)를 그대로 쓰게 되던 문제. 로그인·숨은 창은 원격 주소라 해당 없다.
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', (ev, url) => {
    // 받은 .html을 창에 끌어다 놓는 경우도 막는다. 지금 화면을 새로 고치는 것만 된다.
    if (wc.getURL().startsWith('file:') && url !== wc.getURL()) ev.preventDefault();
  });
  wc.setWindowOpenHandler(() => (wc.getURL().startsWith('file:') ? { action: 'deny' } : { action: 'allow' }));
});
function showMain(tab) {
  if (!mainWin || mainWin.isDestroyed()) createWindow();
  if (IS_MAC && app.dock) app.dock.show();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show(); mainWin.focus();
  if (IS_MAC) app.focus({ steal: true });
  if (tab) mainWin.webContents.send('pop-command', { type: 'tab', tab });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 880, height: 720, minWidth: 560, minHeight: 460,
    title: '받냥이',
    alwaysOnTop: settings.alwaysOnTop,
    autoHideMenuBar: true,
    titleBarStyle: IS_MAC ? 'hiddenInset' : 'default', // 맥: 신호등 버튼이 위쪽 줄 안에 들어온다
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161618' : '#f5f5f7',
    icon: IS_MAC ? undefined : path.join(__dirname, 'assets', 'brand', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  mainWin = win;
  win.on('close', (e) => {
    if (quitting || !tray) return; // 트레이를 못 만들었으면 예전처럼 닫기 = 종료(다시 찾을 길이 없으므로)
    e.preventDefault();
    win.hide();
    if (IS_MAC && app.dock) app.dock.hide();
    if (!IS_MAC && tray && !settings.trayHintShown) { // 처음 한 번만 어디로 갔는지 알려 준다
      settings.trayHintShown = true; saveCfg();
      tray.displayBalloon({ iconType: 'info', title: '받냥이는 여기 있어요',
        content: '작업 표시줄 오른쪽의 고양이 아이콘을 누르면 다시 열려요. 끄려면 아이콘을 오른쪽 클릭 → 종료.' });
    }
  });
  win.on('closed', () => log('메인 창 닫힘'));
  win.on('session-end', () => pauseJobs()); // Windows를 끄거나 로그아웃할 때는 before-quit이 오지 않는다
  win.webContents.once('did-finish-load', () => { log('창 열림'); markReady(); });
  win.webContents.on('did-fail-load', (_e, code, desc) => log('화면 불러오기 실패', code, desc));
  win.webContents.on('console-message', (e) => { // 화면 쪽 오류도 기록 (Electron 35+는 이벤트 객체에 담겨 온다)
    if (e.level === 'error') log('화면 오류', `${e.message} (${path.basename(e.sourceId || '')}:${e.lineNumber})`);
  });
  win.loadFile('index.html');
  // 스모크 테스트: DOWNCAT_SMOKE=<url> 이면 창→엔진 경로를 실제 버튼 클릭으로 검증한다.
  if (process.env.DOWNCAT_SMOKE) {
    win.webContents.on('did-finish-load', () => {
      const u = process.env.DOWNCAT_SMOKE;
      const js = u === '__gallery__'
        ? `document.getElementById('tab-gallery').click();`
        : u === '__login__'
        ? `document.getElementById('instalogin').click();`
        : u === '__settings__'
        ? `document.getElementById('opensettings').click();`
        : `document.getElementById('url').value=${JSON.stringify(u)};document.getElementById('go').click();`;
      win.webContents.executeJavaScript(js);
      setTimeout(() => app.quit(), 30000); // 스모크: 시간 준 뒤 종료
    });
  }
  return win;
}

app.whenReady().then(() => {
  lockPermissions(session.fromPartition('persist:downcat')); // 쿠키를 쓰는 숨은 창도 로그인 창을 열기 전부터 같은 규칙
  log('준비됨');
  // 확장이 꺼진 받냥이를 downcat:// 주소로 켤 수 있게 등록한다. 주소 내용은 읽지 않는다(켜는 용도뿐).
  if (process.defaultApp) app.setAsDefaultProtocolClient('downcat', process.execPath, [path.resolve(process.argv[1])]);
  else app.setAsDefaultProtocolClient('downcat');
  createWindow();
  createTray();
  startClipboardWatch();
  tools.start().catch((e) => console.error('[tools]', e)); // 없는 도구 설치 + 하루 한 번 업데이트 확인
  // 로컬 브리지: 확장이 던진 URL을 clipboard-url과 같은 방식으로 창에 넣는다.
  bridgeServer = require('./bridge').createBridgeServer({
    token: () => settings.bridgeToken, // 가져오기로 바뀌어도 바로 반영
    extVersion: (() => { try { return require('./extension/manifest.json').version; } catch { return undefined; } })(), // 확장이 낡았는지 팝업이 알 수 있게
    onJob: (job) => {
      if (!mainWin || mainWin.isDestroyed() || mainWin.webContents.isLoading()) return false; // 창이 없거나 아직 뜨는 중이면 503(확장이 다시 보낸다)
      mainWin.webContents.send('bridge-job', job);
      return true;
    },
    // 확장의 [연결하기]: 받냥이 창을 앞으로 띄우고 [예]를 누를 때만 토큰을 건넨다.
    onPair: ({ extensionId, signal }) => askPair(extensionId, signal),
    // 확장 패널이 요청한 영상 포맷 목록을 yt-dlp로 캐서 돌려준다(확장 쿠키가 있으면 임시로 굽는다).
    onProbe: async (job) => {
      await tools.whenReady(); // 도구 설치 중이면 끝날 때까지 기다린다
      let ck = null;
      if (job.cookies && job.cookies.length) {
        try {
          ck = path.join(app.getPath('temp'), `downcat-pk-${require('crypto').randomUUID()}.txt`); // 같은 밀리초 두 요청이 서로 덮어쓰지 않게
          fs.writeFileSync(ck, ['# Netscape HTTP Cookie File', ...job.cookies.map(netscapeLine)].join('\n') + '\n');
        } catch { ck = null; }
      }
      try {
        return await engine.probeFormats(job.url, { referer: job.referer, userAgent: job.userAgent, cookieFile: ck });
      } finally {
        if (ck) { try { fs.rmSync(ck, { force: true }); } catch {} }
      }
    },
  });
  app.on('activate', () => showMain()); // 맥: Dock·Launchpad에서 다시 누르면 큰 창
});

// ── 메뉴바(맥) · 트레이(Windows) ──
// 아이콘을 누르면 작은 팝업이 뜨고, 거기서 바로 링크를 넣어 받는다.
// 맥 아이콘은 템플릿 이미지(검정+투명)라 밝은/어두운 메뉴바에 맞게 맥이 색을 바꾼다.
// 상태(대기·받는 중·완료·오류)는 색이 아니라 머리 안 모양으로 바뀐다.
let tray = null, popWin = null, popState = null;
let trayFlash = null, trayFlashTimer = null, lastNeedCount = null, lastRecentId = null;
const trayImages = {};
function trayImage(state) {
  const key = IS_MAC ? state : 'win';
  if (trayImages[key]) return trayImages[key];
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray', IS_MAC ? `${state}Template.png` : 'win.png'));
  if (IS_MAC) img.setTemplateImage(true);
  return (trayImages[key] = img);
}
function createTray() {
  try {
    tray = new Tray(trayImage('idle'));
  } catch (e) { log('트레이 아이콘 만들기 실패', e); return; }
  tray.setToolTip('받냥이');
  tray.on('click', togglePopover);
  tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate([
    { label: '받냥이 열기', click: () => showMain() },
    { label: '설정', click: () => openSettingsWin() },
    { type: 'separator' },
    { label: '받냥이 종료', click: () => { quitting = true; app.quit(); } },
  ])));
  createPopover();
}
function createPopover() {
  popWin = new BrowserWindow({
    width: 360, height: 480, show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    transparent: IS_MAC, vibrancy: IS_MAC ? 'popover' : undefined, visualEffectState: IS_MAC ? 'active' : undefined,
    backgroundColor: IS_MAC ? '#00000000' : (nativeTheme.shouldUseDarkColors ? '#1f1f22' : '#ffffff'),
    roundedCorners: true, hasShadow: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  if (IS_MAC) popWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  popWin.loadFile('popover.html');
  popWin.webContents.on('console-message', (e) => {
    if (e.level === 'error') log('팝업 오류', `${e.message} (${path.basename(e.sourceId || '')}:${e.lineNumber})`);
  });
  popWin.on('blur', () => { if (!popWin.webContents.isDevToolsOpened()) popWin.hide(); });
  popWin.on('hide', () => { popHiddenAt = Date.now(); });
  popWin.on('closed', () => { popWin = null; });
}
function placePopover() {
  const [w, h] = popWin.getSize();
  const tb = tray.getBounds();
  const hasBounds = tb && (tb.width || tb.height);
  const pt = hasBounds ? { x: Math.round(tb.x + tb.width / 2), y: Math.round(tb.y + tb.height / 2) } : screen.getCursorScreenPoint();
  const wa = screen.getDisplayNearestPoint(pt).workArea;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const x = clamp(Math.round(pt.x - w / 2), wa.x + 8, wa.x + wa.width - w - 8);
  const atTop = IS_MAC || pt.y < wa.y + wa.height / 2; // 맥 메뉴바는 위, Windows 작업 표시줄은 보통 아래
  const y = atTop ? clamp((hasBounds ? tb.y + tb.height : wa.y) + 6, wa.y, wa.y + wa.height - h)
    : clamp((hasBounds ? tb.y : wa.y + wa.height) - h - 8, wa.y, wa.y + wa.height - h);
  popWin.setPosition(x, y, false);
}
let popHiddenAt = 0;
async function togglePopover() {
  if (!popWin || popWin.isDestroyed()) createPopover();
  if (popWin.isVisible()) { popWin.hide(); return; }
  // 열린 팝업에서 아이콘을 다시 누르면, 창 밖 클릭(blur)으로 먼저 닫힌다. 그때 다시 열지 않는다.
  if (Date.now() - popHiddenAt < 300) return;
  placePopover();
  popWin.show(); popWin.focus();
  // 복사해 둔 링크가 있으면 입력창에 흐리게 제안한다(이미 받은 주소는 빼고). 클립보드는 이때 한 번만 읽는다.
  const clip = await readClip();
  const known = new Set([...(popState?.active || []), ...(popState?.recent || [])].map(t => t.url));
  popWin.webContents.send('pop-shown', { clip: /^https?:\/\/\S+$/.test(clip) && !known.has(clip) ? clip : null });
}
function flashTray(state, ms) {
  trayFlash = state; clearTimeout(trayFlashTimer);
  trayFlashTimer = setTimeout(() => { trayFlash = null; updateTray(popState); }, ms);
}
function updateTray(state) {
  if (!tray || !state) return;
  const recentId = state.recent && state.recent[0] ? state.recent[0].id : null;
  if (lastNeedCount != null && state.needCount > lastNeedCount) flashTray('bad', 5000);
  else if (lastRecentId !== null && recentId && recentId !== lastRecentId && state.recent[0].status === 'done') flashTray('done', 2600);
  lastNeedCount = state.needCount; lastRecentId = recentId || '';
  const dl = (state.active || []).find(t => t.status === 'downloading');
  const icon = trayFlash || (dl ? 'dl' : 'idle');
  if (IS_MAC) {
    tray.setImage(trayImage(icon));
    tray.setTitle(dl && !trayFlash && dl.pct ? `${dl.pct}%` : '', { fontType: 'monospacedDigit' });
  }
  tray.setToolTip(dl ? `받냥이 · ${dl.pct ? '받는 중 ' + dl.pct + '%' : '받는 중'}` : state.needCount ? `받냥이 · 확인 필요 ${state.needCount}` : '받냥이');
  if (!IS_MAC && mainWin && !mainWin.isDestroyed()) mainWin.setProgressBar(dl && dl.pct ? dl.pct / 100 : -1);
}
ipcMain.on('pop-state', (e, state) => {
  if (!mainWin || e.sender !== mainWin.webContents) return; // 큰 창만 상태를 올릴 수 있다
  popState = state;
  updateTray(state);
  if (popWin && !popWin.isDestroyed()) popWin.webContents.send('pop-state', state);
});
ipcMain.handle('pop-get-state', (e) => (fromPop(e) ? popState : null));
ipcMain.on('pop-command', (e, cmd) => {
  if (!popWin || e.sender !== popWin.webContents || !cmd) return; // 팝업만 명령을 보낼 수 있다
  if (cmd.type === 'login') { popWin.hide(); showMain(); }
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('pop-command', cmd);
});
const fromPop = (e) => popWin && !popWin.isDestroyed() && e.sender === popWin.webContents; // 팝업에서 온 신호만 받는다
ipcMain.on('pop-open-main', (e, tab) => { if (!fromPop(e)) return; popWin.hide(); showMain(tab === 'gallery' ? 'gallery' : 'dl'); });
ipcMain.on('pop-hide', (e) => { if (fromPop(e)) popWin.hide(); });
ipcMain.on('pop-resize', (e, h) => {
  if (!fromPop(e)) return;
  const height = Math.max(200, Math.min(640, Math.round(Number(h) || 0)));
  if (popWin.getSize()[1] === height) return;
  popWin.setSize(360, height, false);
  if (popWin.isVisible() && tray) placePopover();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// 설치 파일에 들어 있는 공식 확장의 ID (manifest.json의 key로 계산 — 크롬과 같은 방식)
let OFFICIAL_EXT_ID = null;
try { OFFICIAL_EXT_ID = require('./bridge').extensionIdFromKey(require('./extension/manifest.json').key); } catch {}

// 확장 연결 요청 확인창. 브라우저를 보고 있던 사용자에게 받냥이 창을 앞으로 띄워 묻는다.
async function askPair(extensionId, signal) {
  if (!mainWin || mainWin.isDestroyed()) return false;
  showMain(); mainWin.flashFrame(true);
  const official = extensionId === OFFICIAL_EXT_ID;
  const { response } = await dialog.showMessageBox(mainWin, {
    type: official ? 'question' : 'warning',
    title: '확장 연결',
    message: '브라우저 확장이 받냥이와 연결하려고 해요. 연결할까요?',
    detail: (official
      ? '받냥이 공식 확장이에요.'
      : '⚠ 받냥이 공식 확장과 ID가 달라요. 방금 직접 [연결하기]를 누른 게 아니라면 [아니요]를 누르세요.')
      + `\n확장 ID: ${extensionId}\n\n[예]를 누르면 이 확장이 받냥이로 다운로드를 보낼 수 있어요.`,
    buttons: ['예', '아니요'], defaultId: official ? 0 : 1, cancelId: 1, noLink: true, signal,
  });
  if (!mainWin || mainWin.isDestroyed()) return false;
  mainWin.flashFrame(false);
  log('확장 연결 요청', { extensionId, official, approved: response === 0 });
  return response === 0;
}
// 앱을 닫으면 진행 중이던 다운로드 프로세스도 같이 끝낸다 (윈도우는 자식 프로세스가 저절로 안 죽음).
// yt-dlp가 띄운 ffmpeg 같은 하위 프로세스까지 트리째 끝낸다(proc.js).
function pauseJobs() { // 받던 작업은 '대기'로, 방금 취소한 작업은 '취소됨'으로 적는다(취소한 것이 다시 켰을 때 되살아나지 않게)
  flushResults();
  const ids = Object.keys(jobs), stopped = ids.filter(id => userCanceled.has(id));
  if (!ids.length) return;
  try { saveJson(TASKS, store.put(store.pause(loadTasks(), ids), stopped.map(id => ({ id, status: userCanceled.get(id) })))); }
  catch (e) { log('종료 전 대기 기록 실패', e.message); }
}
app.on('before-quit', () => {
  pauseJobs();
  proc.killAllSync(); // 기다렸다가 끝낸다. 앱이 먼저 사라지면 gallery-dl이 뒤에 남아 계속 받는다
  for (const id in jobs) jobs[id].abort(); if (bridgeServer) bridgeServer.close(); tools.stop();
});

// 클립보드 감시: autoClip이 켜져 있으면 새 URL이 복사될 때 창에 알려 자동 추가.
let lastClip = '';
// Electron 44부터 clipboard.readText()가 약속(Promise)을 돌려준다 — 옛 버전(문자열)도 같이 받는다.
async function readClip() {
  try { return String((await clipboard.readText()) || '').trim(); } catch { return ''; }
}
async function startClipboardWatch() {
  lastClip = await readClip(); // 앱 켜기 전에 복사해둔 링크는 무시
  let busy = false;
  setInterval(async () => {
    if (busy || !settings.autoClip || !mainWin || mainWin.isDestroyed()) return;
    busy = true;
    try {
      const t = await readClip();
      if (t && t !== lastClip && /^https?:\/\/\S+$/.test(t)) {
        lastClip = t;
        if (!mainWin.isDestroyed()) mainWin.webContents.send('clipboard-url', t);
      }
    } finally { busy = false; }
  }, 1000);
}

ipcMain.handle('get-outdir', () => settings.outDir);

ipcMain.handle('pick-folder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (!r.canceled && r.filePaths[0]) { settings.outDir = r.filePaths[0]; saveCfg(); }
  return settings.outDir;
});

ipcMain.handle('open-folder', () => shell.openPath(settings.outDir));

// 설정 읽기/쓰기 (설정 창에서 사용)
ipcMain.handle('get-settings', () => settings);
ipcMain.handle('set-settings', (e, patch) => {
  Object.assign(settings, require('./settings-guard').safePatch(patch, COOKIES_TXT));
  saveCfg();
  applyTheme();
  if (mainWin && !mainWin.isDestroyed()) mainWin.setAlwaysOnTop(!!settings.alwaysOnTop);
  return settings;
});

// 새 버전: 하루 한 번 확인해 팝업으로 알리고, [지금 업데이트]를 누르면 받아서 설치한 뒤 다시 켠다.
// 확인이 실패하면 조용히 넘어가고 다음에 켤 때 다시 본다.
const appUpdate = require('./app-update');
const newerVersion = () => { const u = settings.appUpdate; return u && appUpdate.isNewer(u.latest, app.getVersion()) ? u.latest : null; };
async function checkAppUpdate() {
  if (appUpdate.due(settings.appUpdate, Date.now())) {
    try { settings.appUpdate = { ...await appUpdate.check((u, o) => net.fetch(u, o)), checkedAt: Date.now() }; saveCfg(); }
    catch (e) { log('새 버전 확인 실패', String(e.message || e)); }
  }
  const latest = newerVersion();
  if (latest) promptUpdate(latest);
  return latest ? { latest } : null;
}
ipcMain.handle('app-update', () => checkAppUpdate());
// 트레이에 며칠씩 켜 두면 창이 새로 열리지 않아 확인할 기회가 없었다. 한 시간마다 하루가 지났는지 본다(잠자기에서 깬 뒤에도 맞게).
setInterval(async () => {
  if (!appUpdate.due(settings.appUpdate, Date.now())) return;
  const u = await checkAppUpdate();
  if (u && mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('app-update-found', u); // 창 위쪽 알림 띠
}, appUpdate.HOUR);
function promptUpdate(latest) {
  if (updatePrompted === latest || !mainWin || mainWin.isDestroyed()) return; // 버전마다 한 번만 묻는다. [나중에]를 고르면 알림 띠가 남는다.
  updatePrompted = latest;
  if ((!mainWin.isVisible() || mainWin.isMinimized()) && Notification.isSupported()) { // 창을 닫아 둔 동안에는 창을 띄우지 않고 알림만 보낸다
    updateNote = new Notification({ title: '받냥이 업데이트', body: `새 버전이 나왔어요: ${latest}. 눌러서 업데이트하세요.` });
    updateNote.on('click', () => { showMain(); askUpdate(latest); });
    updateNote.show();
    return;
  }
  askUpdate(latest);
}
function askUpdate(latest) {
  dialog.showMessageBox(mainWin, {
    type: 'info', title: '받냥이 업데이트', message: `새 버전이 나왔어요: ${latest}`,
    detail: IS_MAC ? '받는 페이지를 열어 드려요. 새 dmg를 받아 응용 프로그램 폴더에 덮어쓰면 끝나요.'
      : '지금 업데이트하면 새 버전을 받아 설치하고 받냥이를 다시 켭니다.\n받는 중이거나 대기 중인 작업은 다시 켜진 뒤 자동으로 다시 시작해요.',
    buttons: [IS_MAC ? '받는 페이지 열기' : '지금 업데이트', '나중에'], defaultId: 0, cancelId: 1,
  }).then((r) => { if (r.response === 0) installUpdate(latest); });
}
let updatePrompted = null, updateNote = null, updating = false, progressHooked = false;
// 설치를 시작했으면 true, 받는 페이지를 대신 열었으면 false(화면의 알림 띠가 '받는 중'에 멈추지 않게)
async function installUpdate(latest) {
  if (updating) return true;
  // 맥은 코드서명 인증서 없이 배포해서(ad-hoc) 자동 설치가 서명 검사에서 막힌다. 바로 받는 페이지를 연다.
  if (IS_MAC) { shell.openExternal(appUpdate.releaseUrl(latest)); return false; }
  updating = true;
  try {
    const { autoUpdater } = require('electron-updater'); // 설치판에서만 동작한다(소스 실행이면 null을 돌려준다)
    autoUpdater.autoDownload = false;
    autoUpdater.logger = { info: (m) => log('업데이트', m), warn: (m) => log('업데이트', m), error: (m) => log('업데이트 오류', m), debug() {} };
    // 배포 전 시험용. 이 컴퓨터의 시험 서버만 받아들여, 환경변수로 남의 서버에서 업데이트를 받게 하지 못한다.
    if (/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(process.env.DOWNCAT_UPDATE_FEED || '')) autoUpdater.setFeedURL({ provider: 'generic', url: process.env.DOWNCAT_UPDATE_FEED });
    const found = await autoUpdater.checkForUpdates();
    if (!found || !appUpdate.isNewer(found.updateInfo.version, app.getVersion())) throw new Error('업데이트 파일을 찾지 못했어요');
    if (!progressHooked) progressHooked = true, autoUpdater.on('download-progress', (p) => { if (mainWin && !mainWin.isDestroyed()) mainWin.setProgressBar(p.percent / 100); });
    await autoUpdater.downloadUpdate(); // 받은 파일은 latest.yml의 sha512와 맞는지 확인된다
    quitting = true; // 창 닫기(숨기기)가 설치를 막지 않게
    autoUpdater.quitAndInstall(true, true); // 조용히 설치하고 다시 켠다
    return true;
  } catch (e) {
    updating = false; quitting = false; // 앱이 계속 켜져 있으니 받기 결과도 평소처럼 기록한다
    if (mainWin && !mainWin.isDestroyed()) mainWin.setProgressBar(-1);
    log('한 번에 업데이트 실패 - 받는 페이지를 연다', String((e && e.message) || e));
    shell.openExternal(appUpdate.releaseUrl(latest));
    return false;
  }
}
ipcMain.handle('open-app-update', () => { const latest = newerVersion(); return latest ? installUpdate(latest) : false; });

// 예전 받냥이 폴더(ZIP·소스 실행판)에서 설정·기록·로그인 쿠키 가져오기
ipcMain.handle('import-old-data', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { title: '예전 받냥이 폴더 고르기', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  const { response } = await dialog.showMessageBox(win, { type: 'question', buttons: ['가져오기', '취소'], cancelId: 1, defaultId: 0,
    message: '예전 설정으로 바꾸고 작업 기록을 합칠까요?', detail: r.filePaths[0] + '\n\n지금 설정은 예전 값으로 바뀝니다. 받아 둔 파일과 예전 폴더는 그대로 둡니다.' });
  if (response !== 0) return { canceled: true };
  try {
    const out = require('./import-old').importOldData(r.filePaths[0],
      { settings, tasks: loadTasks(), cookiesTxt: COOKIES_TXT, keys: [...Object.keys(DEFAULTS), 'bridgeToken'] });
    Object.assign(settings, out.settings); saveCfg(); saveJson(TASKS, out.tasks);
    return { ok: true, taskCount: out.taskCount, cookie: out.cookie };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
});

// 작업 취소
ipcMain.handle('cancel-job', (e, jobId, pause) => { // pause: 멈춰 두기(이어 받기로 다시 시작). 받던 조각 파일은 어느 쪽이든 남는다
  if (jobs[jobId]) { userCanceled.set(jobId, pause ? 'paused' : 'canceled'); jobs[jobId].abort(); return true; }
  return false;
});

// 저장된 작업 목록(복원용). 휴지통에서 30일 지난 기록은 이때 지운다(받은 파일은 건드리지 않는다).
const TRASH_MS = 30 * 86400000;
let recovered = false; // 받다가 꺼진 작업을 대기로 돌리는 일은 켤 때 한 번만(화면 새로 고침은 꺼진 게 아니다)
ipcMain.handle('get-tasks', () => {
  flushResults();
  const tasks = loadTasks();
  const kept = tasks.filter(t => !(t && t.deletedAt && Date.now() - t.deletedAt > TRASH_MS));
  const changed = !recovered && store.recover(kept).changed;
  recovered = true;
  // 못 적어도 읽은 기록은 화면에 보여 준다(여기서 실패하면 목록이 통째로 비어 보였다)
  if (changed || kept.length !== tasks.length) try { saveJson(TASKS, kept); } catch (e) { log('복구한 기록 저장 실패', e.message); }
  return kept;
});

// 대기열에 넣은 작업을 바로 기록한다. 다 받기 전에 앱이 꺼져도 다시 켜면 이어서 받는다.
ipcMain.handle('put-tasks', (e, list) => { saveJson(TASKS, store.put(loadTasks(), list)); });

// 휴지통에 넣기·되살리기: 기록에 지운 시각만 적거나 지운다. 여러 개면 id 배열로 받아 파일은 한 번만 쓴다.
ipcMain.handle('trash-task', (e, ids, on) => {
  const tasks = loadTasks();
  if (!store.setTrash(tasks, ids, on)) return false;
  saveJson(TASKS, tasks);
  return true;
});

// 작업 기록 삭제 (카드의 🗑 버튼)
ipcMain.handle('remove-task', (e, ids) => { for (const id of [].concat(ids)) unsaved.delete(id); saveJson(TASKS, store.remove(loadTasks(), ids)); });

// 작업에 색 라벨 저장
ipcMain.handle('set-task-label', (e, id, label) => {
  const tasks = loadTasks();
  const t = tasks.find(x => x.id === id);
  if (t) { t.label = label; saveJson(TASKS, tasks); }
});

// 작업에 메모 저장(200자까지, 비우면 지운다)
ipcMain.handle('set-task-note', (e, id, note) => {
  const tasks = loadTasks();
  const t = tasks.find(x => x.id === id);
  if (!t) return false;
  const n = String(note || '').trim().slice(0, 200);
  if (n) t.note = n; else delete t.note;
  saveJson(TASKS, tasks);
  return true;
});

// 도구 상태 / [지금 모두 확인·업데이트]
ipcMain.handle('tools-status', () => tools.snapshot());
// 확장 설치 도우미: 크롬 확장 관리 화면을 열고 확장 폴더 주소를 복사해 주는 bat를 실행
ipcMain.handle('open-ext-installer', async (e) => {
  if (!IS_MAC) return shell.openPath(path.join(__dirname, '받냥이-확장설치.bat'));
  // 맥은 회사 관리(MDM) 없이 확장을 자동 설치할 수 없어 직접 불러오는 방법을 안내한다.
  const dir = path.join(__dirname, 'extension');
  clipboard.writeText(dir);
  shell.showItemInFolder(path.join(dir, 'manifest.json'));
  await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender) || undefined, {
    type: 'info', title: '확장 설치 (맥)', message: '크롬에서 확장을 직접 불러와 주세요',
    detail: '1. 크롬 주소창에 chrome://extensions 를 입력해요.\n2. 오른쪽 위 [개발자 모드]를 켜요.\n3. [압축해제된 확장 프로그램을 로드합니다]를 눌러요.\n4. 방금 열린 extension 폴더를 고르세요. (폴더 주소는 복사해 두었어요)',
    buttons: ['확인'],
  });
  return '';
});
ipcMain.handle('tools-update-all', () => tools.checkAll({ force: true }));

// 설정 창
let settingsWin = null;
function openSettingsWin() {
  if (popWin && !popWin.isDestroyed()) popWin.hide();
  if (IS_MAC) { if (app.dock) app.dock.show(); app.focus({ steal: true }); }
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  const parent = mainWin && !mainWin.isDestroyed() && mainWin.isVisible() ? mainWin : undefined; // 큰 창이 숨어 있으면 따로 띄운다
  settingsWin = new BrowserWindow({
    width: 500, height: 760, title: '설정', parent, resizable: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161618' : '#f5f5f7',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadFile('settings.html');
}
ipcMain.handle('open-settings', () => openSettingsWin());
ipcMain.handle('open-path', (e, p) => shell.showItemInFolder(p));

// ── 링크만 담기: 받지 않고 기록에 남기고, 제목·썸네일만 읽어 온다 ──
ipcMain.handle('save-link', async (e, { id, url } = {}) => {
  if (typeof id !== 'string' || !/^[\w-]{8,64}$/.test(id) || !isWebUrl(url) || url.length > 4000) return null;
  const record = { id, url, mode: 'auto', status: 'saved', count: 0, bytes: 0, at: new Date().toISOString() };
  const put = () => { const tasks = loadTasks(); saveJson(TASKS, store.cap([record, ...tasks.filter(t => t.id !== id)])); };
  put(); // 제목을 못 읽어도 링크는 남는다
  const meta = await linkMeta.fetchMeta(url).catch(() => null);
  if (!meta) return null;
  const tasks = loadTasks();
  const cur = tasks.find(t => t.id === id);
  if (cur && (cur.status === 'saved' || store.isActive(cur))) { // 상태는 그대로 두고 제목·그림만 채운다. 그새 다 받았으면 건드리지 않는다
    Object.assign(cur, { title: meta.title, thumbUrl: meta.thumb, playUrl: meta.playUrl });
    saveJson(TASKS, tasks);
  }
  return meta;
});

// ── 작은 창(PiP): 받지 않은 링크도, 받은 영상 파일도 항상 위에 띄워 본다 ──
let pipWin = null, pipState = { items: [], index: 0 };
const PIP_VIDEO = /\.(mp4|webm|mov|m4v|mkv)$/i;
function pipItem(raw) {
  const url = isWebUrl(raw && raw.url) ? String(raw.url) : null;
  const playUrl = isWebUrl(raw && raw.playUrl) ? String(raw.playUrl) : null;
  const file = raw && typeof raw.file === 'string' && PIP_VIDEO.test(raw.file) && fs.existsSync(raw.file) ? raw.file : null;
  const title = String((raw && raw.title) || '').slice(0, 200);
  const id = raw && typeof raw.id === 'string' ? raw.id.slice(0, 64) : null;
  if (file) return { id, title, url, file, src: require('url').pathToFileURL(file).href, kind: 'file', vertical: false };
  const vs = videoSourceOf(playUrl) || videoSourceOf(url);
  if (vs) return { id, title, url, file: null, src: vs.embed({ mute: false, controls: true }), kind: vs.kind, vertical: vs.vertical, canDownload: !!(raw && raw.canDownload) };
  return { id, title, url, file: null, src: null, kind: null, vertical: false };
}
const videoSourceOf = (u) => (u ? require('./video-source').videoSource(u) : null);
// 앱 화면(file://)에 넣은 YouTube 플레이어는 출처(Referer)가 없으면 "오류 153"으로 막힌다. 출처를 붙여 준다.
function addYoutubeReferer(ses) {
  if (ses.__downcatYt) return;
  ses.__downcatYt = true;
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://www.youtube-nocookie.com/*'] }, (d, cb) => {
    if (!d.requestHeaders.Referer) d.requestHeaders.Referer = 'https://downcat.app/';
    cb({ requestHeaders: d.requestHeaders });
  });
}
function pipSession() {
  const ses = session.fromPartition('pip');
  if (!ses.__downcatReady) {
    ses.__downcatReady = true;
    addYoutubeReferer(ses);
    ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'fullscreen')); // 카메라·알림 등은 거절
  }
  return ses;
}
ipcMain.handle('open-pip', (e, { items, index } = {}) => {
  if (!Array.isArray(items) || !items.length) return false;
  const list = items.slice(0, 200).map(pipItem);
  const i = Math.max(0, Math.min(list.length - 1, Number(index) || 0));
  if (!list[i].src) return false; // 재생할 수 없는 링크면 화면이 원문을 연다
  pipState = { items: list, index: i };
  if (pipWin && !pipWin.isDestroyed()) { pipWin.webContents.send('pip-reload'); pipWin.showInactive(); return true; }
  const area = screen.getPrimaryDisplay().workArea;
  pipWin = new BrowserWindow({
    width: 480, height: 270, minWidth: 220, minHeight: 124,
    x: area.x + area.width - 480 - 24, y: area.y + area.height - 270 - 24, // 오른쪽 아래 모서리
    frame: false, alwaysOnTop: true, skipTaskbar: false, resizable: true, fullscreenable: true,
    backgroundColor: '#000000', title: '받냥이 작은 창',
    webPreferences: { preload: path.join(__dirname, 'pip-preload.js'), session: pipSession() },
  });
  pipWin.setAlwaysOnTop(true, 'floating');
  if (IS_MAC) pipWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // 플레이어 안의 링크(유튜브 로고 등)는 앱 안 새 창 대신 브라우저로 연다
  pipWin.webContents.setWindowOpenHandler(({ url }) => { if (isWebUrl(url)) shell.openExternal(url); return { action: 'deny' }; });
  pipWin.on('closed', () => { pipWin = null; });
  pipWin.loadFile(path.join(__dirname, 'pip.html'));
  return true;
});
const fromPip = (e) => pipWin && !pipWin.isDestroyed() && e.sender === pipWin.webContents;
ipcMain.handle('pip-get', (e) => {
  if (!fromPip(e)) return null;
  return { index: pipState.index, items: pipState.items.map(it => ({ title: it.title, src: it.src, kind: it.kind, vertical: it.vertical,
    canDownload: !!it.canDownload, hasFile: !!it.file, hasUrl: !!it.url })) };
});
ipcMain.on('pip-act', (e, { type, index } = {}) => {
  if (!fromPip(e)) return;
  const it = pipState.items[Number(index)];
  if (type === 'close') return pipWin.close();
  if (!it) return;
  if (type === 'open' && it.url) shell.openExternal(it.url);
  else if (type === 'folder' && it.file) shell.showItemInFolder(it.file);
  else if (type === 'download' && it.url && mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('pop-command', it.id ? { type: 'retry', id: it.id } : { type: 'add', urls: [it.url] }); // 담아 둔 카드면 그 카드로 받는다
});
ipcMain.on('pip-fit', (e, vertical) => { // 세로 영상(쇼츠·틱톡)은 세로 창으로
  if (!fromPip(e) || !vertical) return;
  const b = pipWin.getBounds(); const w = 300, h = 533;
  pipWin.setBounds({ x: b.x + b.width - w, y: b.y + b.height - h, width: w, height: h });
});
const postText=require('./post-text');
ipcMain.handle('open-post-text', (e,p)=>{
  if(!mainWin || e.sender!==mainWin.webContents)throw new Error('앱 본문 화면에서만 열 수 있어요.');
  return postText.openPostText(p,settings.outDir,file=>shell.openPath(file));
});

// 갤러리: 저장폴더 안 이미지/영상을 최신순으로 모아 준다.
const IMG_EXT = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const VID_EXT = /\.(mp4|webm|mkv|mov|avi|m4v)$/i;
function walk(dir, out, budget) {
  if (--budget.n < 0) return; // ponytail: 스캔 상한 — 거대 폴더를 저장폴더로 지정해도 UI가 안 멈추게. 넘치면 일부만 보임
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const ent of entries) {
    if (--budget.n < 0) return;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) { if (ent.name !== '.downcat-part') walk(full, out, budget); } // 받는 중인 임시 폴더는 모음에 안 보인다
    else if (IMG_EXT.test(ent.name) || VID_EXT.test(ent.name) || postText.POST_TEXT_RE.test(ent.name)) {
      let mtime = 0; try { mtime = fs.statSync(full).birthtimeMs; } catch {} // 로컬 생성시각(최신 다운로드순)
      out.push({ path: full, name: ent.name, isVideo: VID_EXT.test(ent.name), isText:postText.POST_TEXT_RE.test(ent.name), mtime });
    }
  }
}
ipcMain.handle('list-gallery', () => {
  const out = [];
  walk(settings.outDir, out, { n: 20000 });
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, 500); // ponytail: 최근 500개면 충분, 넘으면 페이지네이션
});

// 모음 타일 그림: 영상은 한 장면, 본문은 앞부분 글. 저장 폴더 안의 파일만 읽는다.
ipcMain.handle('gallery-preview', async (_e, p) => {
  try {
    const root = fs.realpathSync(settings.outDir), real = fs.realpathSync(String(p || ''));
    const rel = path.relative(root, real);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    if (VID_EXT.test(real)) { const thumb = await engine.galleryThumb(String(p)); return thumb ? { thumb } : null; }
    if (postText.POST_TEXT_RE.test(path.basename(real))) {
      const fd = fs.openSync(real, 'r');
      try {
        const buf = Buffer.alloc(1200), n = fs.readSync(fd, buf, 0, buf.length, 0);
        const all = new TextDecoder('utf-8').decode(buf.subarray(0, n), { stream: true }); // stream: 끝에서 잘린 한글은 버린다
        return { text: postText.previewText(all) };
      } finally { fs.closeSync(fd); }
    }
  } catch {}
  return null;
});

// 범용 로그인: 앱 안 브라우저 창에서 아무 사이트나 로그인하고 창을 닫으면,
// 그 세션의 쿠키 전체를 Netscape cookies.txt로 저장·적용한다. (크롬 ABE 안 거침)
function netscapeLine(c) {
  const inclSub = c.domain.startsWith('.') ? 'TRUE' : 'FALSE';
  const exp = Math.floor(c.expirationDate || (Date.now() / 1000 + 31536000));
  return [c.domain, inclSub, c.path || '/', c.secure ? 'TRUE' : 'FALSE', exp, c.name, c.value].join('\t');
}
async function exportAllCookies(ses) {
  const cookies = (await ses.cookies.get({})).filter(c => c.value);
  fs.mkdirSync(path.dirname(COOKIES_TXT), { recursive: true });
  fs.writeFileSync(COOKIES_TXT, ['# Netscape HTTP Cookie File', ...cookies.map(netscapeLine)].join('\n') + '\n');
  return cookies.length;
}

// 로그인 창을 "PC용 크롬"처럼 보이게 한다. 기본 Electron 이름(…Electron/44…)이나 좁은 창이면
// 인스타가 휴대폰으로 착각해 'intent://' 앱 열기 링크를 띄우고(→ Windows "앱을 다운로드하여…" 창) 로그인이 막힌다.
const DESKTOP_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
let loginSessionReady = false;
function setupLoginSession(ses) {
  if (loginSessionReady) return;
  loginSessionReady = true;
  ses.setUserAgent(DESKTOP_UA);
  lockPermissions(ses);
}
// 로그인 창은 아무 사이트로나 갈 수 있어서 허용 목록만 연다. 앱 열기(intent:, instagram: 같은 외부 프로그램 호출)도 여기서 거절된다.
const ALLOWED_PERMS = new Set(['fullscreen', 'clipboard-sanitized-write']);
function lockPermissions(ses) {
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED_PERMS.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMS.has(permission));
}
engine.setThreadsHandler(require('./threads-browser').createThreadsHandler({ BrowserWindow, session, userAgent: DESKTOP_UA }));
engine.setXHandler(require('./x-browser').createXHandler({ BrowserWindow, session, userAgent: DESKTOP_UA }));
engine.setTelegramHandler(require('./telegram-browser').createTelegramHandler({ BrowserWindow, session, userAgent: DESKTOP_UA }));
const isWebUrl = (u) => /^https?:\/\//i.test(u || '');
const linkMeta = require('./link-meta');

ipcMain.handle('open-login', async (e, startUrl) => {
  const ses = session.fromPartition('persist:downcat');
  setupLoginSession(ses);
  // 로그인 없이 그냥 닫으면 아무것도 안 바꾸도록, 열기 전 쿠키 지문을 기억해 비교한다
  const fingerprint = async () => JSON.stringify((await ses.cookies.get({})).map(c => [c.domain, c.name, c.value]).sort());
  const before = await fingerprint();
  if (mainWin && !mainWin.isDestroyed() && !mainWin.isVisible()) showMain(); // 숨은 창의 자식 창은 안 보일 수 있다
  const win = new BrowserWindow({
    width: 1000, height: 820, title: '로그인 (로그인 후 이 창을 닫으세요)',
    parent: mainWin, webPreferences: { partition: 'persist:downcat' },
  });
  win.webContents.setUserAgent(DESKTOP_UA);
  // http(s)가 아닌 주소로 이동(앱 열기 등)은 막고, 새 창 요청은 같은 창에서 연다
  win.webContents.on('will-navigate', (ev, url) => { if (!isWebUrl(url)) ev.preventDefault(); });
  win.webContents.on('will-redirect', (ev, url) => { if (!isWebUrl(url)) ev.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (isWebUrl(url)) win.loadURL(url); return { action: 'deny' }; });
  win.loadURL(startUrl || 'https://www.instagram.com/accounts/login/');
  return new Promise((resolve) => {
    win.on('closed', async () => {
      if (await fingerprint() === before) { resolve({ ok: false, unchanged: true }); return; } // 쿠키 변화 전혀 없음(즉시 닫음) → 아무것도 안 함
      const n = await exportAllCookies(ses);
      // 사용자가 직접 고른 외부 cookies.txt를 쓰는 중이면 말없이 교체하지 않는다 (renderer가 물어봄)
      const external = !!settings.cookieFile && settings.cookieFile !== COOKIES_TXT;
      if (!external) { settings.cookieFile = COOKIES_TXT; saveCfg(); }
      resolve({ ok: n > 0, count: n, file: COOKIES_TXT, external });
    });
  });
});

ipcMain.handle('get-cookie-file', () => settings.cookieFile);
ipcMain.handle('pick-cookie-file', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'cookies.txt', extensions: ['txt'] }],
  });
  if (!r.canceled && r.filePaths[0]) { settings.cookieFile = r.filePaths[0]; saveCfg(); }
  return settings.cookieFile;
});

// 목록 페이지 → 영상 URL 배열 (야스 계열). 목록이 아니면 빈 배열.
ipcMain.handle('expand-listing', (e, url) => engine.expandListing(url));

// 다운로드: 진행 상황은 'job-event' 채널로, 최종 결과만 반환. jobId로 취소 가능.
// 받은 결과를 기록에 적는다. 백신·동기화 프로그램이 기록 파일을 오래 잡고 있으면 기억해 뒀다가 다시 적는다.
// 못 적은 채 끝나면 디스크에는 '받는 중'이 남아 다시 켰을 때 다 받은 것을 또 받는다.
const unsaved = new Map(); // 작업 id -> 아직 못 적은 결과
function applyResult(tasks, record) {
  const prev = tasks.find(t => t.id === record.id);
  // 화면과 같게: 새 정보가 없으면 예전 값을 둔다(다시 받기가 실패해도 썸네일·[폴더 열기]가 사라지지 않게)
  if (prev) for (const k of ['title', 'thumbUrl']) if (prev[k]) record[k] = prev[k]; // 담을 때 읽은 제목이 먼저
  if (prev) for (const k of ['title', 'thumbUrl', 'playUrl', 'label', 'note', 'thumb', 'file', 'documentFile', 'extra', 'deletedAt']) if (prev[k] != null && record[k] == null) record[k] = prev[k];
  return store.cap([record, ...tasks.filter(t => t.id !== record.id)]); // 다시 받기가 기록을 두 줄로 만들지 않게
}
let flushTimer = null;
function flushResults() {
  if (!unsaved.size) return;
  try {
    let tasks = loadTasks();
    for (const r of unsaved.values()) tasks = applyResult(tasks, r);
    saveJson(TASKS, tasks); unsaved.clear();
  } catch (err) {
    log('기록 저장 실패(잠시 뒤 다시 적는다)', err.message);
    if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flushResults(); }, 3000);
  }
}
ipcMain.handle('download', async (e, { jobId, url, mode, useCookie, thumbnail, extra }) => {
  const about = {}; // 받기 도구가 알려 준 제목·그림. 끝난 카드에도 채널 이름이 남게 기록에 적는다
  const send = (ev) => {
    if (ev.type === 'item') { about.title ||= ev.list || ev.title; if (/^https:\/\/[^\s"<>]+$/.test(ev.thumb || '')) about.thumbUrl ||= ev.thumb; }
    if (!e.sender.isDestroyed()) e.sender.send('job-event', { jobId, ...ev }); // 종료 중 창 사라짐 방어
  };
  if (jobs[jobId]) { jobs[jobId].abort(); await jobEnds[jobId]; } // 화면을 새로 고쳐 같은 작업이 다시 왔다: 두 번 받지 않게 앞의 것을 멈춘다
  const ac = new AbortController();
  jobs[jobId] = ac; unsaved.delete(jobId);
  let ended; jobEnds[jobId] = new Promise(r => { ended = r; });
  try { saveJson(TASKS, store.markDownloading(loadTasks(), { id: jobId, url, mode, extra })); }
  catch (err) { log('받는 중 기록 실패(받기는 계속)', err.message); }
  // 이 작업이 쓸 도구를 설치하는 중이면, 설치가 끝날 때까지 기다렸다가 받는다(그동안 취소도 가능)
  const need = toolsFor(engine.pickTool(url, mode || 'auto'));
  if (IS_MAC && need && need.includes('ffmpeg')) need.push('ffprobe'); // 맥은 ffprobe를 따로 설치한다
  if (!tools.isReady(need)) {
    send({ type: 'waiting', line: '도구 설치가 끝나면 시작해요' });
    await Promise.race([
      tools.whenReady(need),
      new Promise((res) => ac.signal.addEventListener('abort', res, { once: true })),
    ]);
  }
  // 확장이 보낸 브라우저 쿠키가 있으면 이 작업만 쓸 임시 cookies.txt로 굽는다. 민감하므로 끝나면 지운다.
  // 앱 로그인 쿠키도 복사본을 넘긴다. yt-dlp·gallery-dl은 끝날 때 쿠키 파일을 다시 써서, 한 사이트가 로그인을 끊으면 원본에서도 지워졌다.
  let jobCookieFile = null;
  if (extra && Array.isArray(extra.cookies) && extra.cookies.length) {
    try {
      jobCookieFile = path.join(app.getPath('temp'), `downcat-ck-${require('crypto').randomUUID()}.txt`); // 화면이 준 jobId를 파일 이름에 쓰지 않는다(경로 조작 방지)
      fs.writeFileSync(jobCookieFile, ['# Netscape HTTP Cookie File', ...extra.cookies.map(netscapeLine)].join('\n') + '\n');
    } catch { jobCookieFile = null; }
  } else if (useCookie && settings.cookieFile) {
    try {
      jobCookieFile = path.join(app.getPath('temp'), `downcat-ck-${require('crypto').randomUUID()}.txt`);
      fs.copyFileSync(settings.cookieFile, jobCookieFile);
    } catch { jobCookieFile = null; }
  }
  let result;
  try {
    result = await engine.download(url, {
      outDir: settings.outDir, mode, useCookie,
      cookieFile: jobCookieFile || (useCookie ? settings.cookieFile : null), // 확장 쿠키 우선, 없으면 앱 로그인 쿠키
      referer: extra && extra.referer,   // 브리지(확장)가 준 referer — 엔진이 이미 지원
      userAgent: extra && extra.userAgent, // 확장이 준 브라우저 UA
      format: extra && extra.format,     // 확장 패널에서 고른 특정 화질(yt-dlp -f)
      connections: Math.max(2, Math.ceil(8 / (settings.parallel || 1))), // 여러 작업을 함께 받아도 연결이 너무 늘지 않게 나눈다
      thumbnail, ytHeight: settings.ytHeight, stories: settings.stories, rateLimit: settings.rateLimit,
      threadsProfileLimit: settings.threadsProfileLimit ?? 50,
      signal: ac.signal,
    }, send);
  } catch (err) { // 저장폴더 소실(USB 뽑힘 등) — 카드가 '받는 중'에 영원히 멈추지 않게 실패로 처리
    result = { ok: false, tool: null, code: -1, count: 0, bytes: 0, thumb: null, file: null, error: String(err) };
  } finally {
    if (jobCookieFile) { try { fs.rmSync(jobCookieFile, { force: true }); } catch {} } // 민감한 쿠키 파일 즉시 삭제
  }
  // Threads·X·텔레그램은 카드 그림을 만들지 않는다. 영상을 받았으면 한 장면을 뽑아 붙인다
  if (!result.thumb && VID_EXT.test(result.file || '') && !quitting) result.thumb = await engine.galleryThumb(result.file);
  delete jobs[jobId]; delete jobEnds[jobId];
  const byUser = userCanceled.get(jobId); userCanceled.delete(jobId);
  // 앱을 끄거나 업데이트하느라 멈춘 작업: 종료할 때 적은 '대기' 기록을 그대로 둬야 다시 켰을 때 이어서 받는다
  if (quitting && !byUser && !result.ok) { ended(); return result; }

  const status = result.canceled ? (byUser || 'canceled') : result.ok ? 'done' : (result.count > 0 ? 'partial' : 'fail');
  if (result.canceled) result.paused = status === 'paused';
  const record = { id: jobId, url, mode, title: about.title, thumbUrl: about.thumbUrl, tool: result.tool, status,
    count: result.count, bytes: result.bytes, thumb: result.thumb, file: result.file,
    documentFile: result.documentFile, textCount: result.textCount, mediaCount: result.mediaCount,
    error: result.error, needsLogin: !!result.needsLogin, summary: result.summary, reportFile: result.reportFile, at: new Date().toISOString() };
  unsaved.set(jobId, record); flushResults(); // 못 적어도 받은 결과는 그대로 알린다(다 받은 작업이 '실패' 카드가 되지 않게)
  ended();

  if (settings.notify && status !== 'canceled' && status !== 'paused' && Notification.isSupported()) {
    new Notification({ title: status === 'done' ? '다운로드 완료' : '다운로드 끝(일부/실패)',
      body: url }).show();
  }
  return result;
});
