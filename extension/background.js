'use strict';
// 받냥이 확장 서비스워커: 우클릭 "받냥이로 받기" → URL + 그 사이트 쿠키 + referer + UA를
// 받냥이 로컬 브리지(127.0.0.1:47653)로 POST 한다. 토큰은 확장 옵션에서 저장한 값을 쓴다.

importScripts('shared.js'); // browserDownloadable, siteFolder

// 받냥이 앱이 업데이트되면 설치 폴더의 확장 파일도 새것으로 바뀐다. 디스크의 버전이 지난번과 달라졌으면 스스로 새로 고친다.
// 새로 고치면 스크립트·화면은 새 파일로 바뀌고 저장해 둔 연결(토큰)은 남는다(시험용 크로미움에서 확인).
// shortcut: manifest.json의 변화(권한·버전 표시)는 이 방법으로 안 바뀌고 브라우저를 다시 켜야 적용된다. 권한을 바꾸는 판에서는 안내가 필요하다.
const diskVersion = async () => (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version;
// 보내는 중에 새로 고치면 앱에는 도착했는데 화면에는 '확장 오류'가 뜬다. 하던 일이 끝나고 답을 전할 틈을 준 뒤에 한다.
let working = 0, reloadTo = null;
async function busy(job) {
  working++;
  try { return await job; } finally { working--; if (reloadTo) setTimeout(reloadIfIdle, 1500); }
}
async function reloadIfIdle() {
  if (!reloadTo || working) return;
  await chrome.storage.local.set({ codeVersion: reloadTo }); // 먼저 적어 둬서 되풀이하지 않는다
  if (!working) chrome.runtime.reload();
}
async function selfUpdate() {
  try {
    const disk = await diskVersion();
    const { codeVersion } = await chrome.storage.local.get('codeVersion');
    if (codeVersion === disk) return;
    if (!codeVersion) { await chrome.storage.local.set({ codeVersion: disk }); return; } // 처음 불러왔을 때는 적기만 한다
    reloadTo = disk;
    await reloadIfIdle();
  } catch { /* 다음에 다시 본다 */ }
}
selfUpdate();

const BRIDGE = 'http://127.0.0.1:47653';
const MENU_ID = 'downcat-send';

// 설치/업데이트 때 우클릭 메뉴를 만든다(링크·이미지·영상·오디오에서 보임).
chrome.runtime.onInstalled.addListener(async (details) => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: '받냥이로 받기',
    contexts: ['link', 'image', 'video', 'audio'],
  });
  // 처음 설치했는데 아직 받냥이와 연결 안 됐으면 → 연결 설정([연결하기]) 페이지를 바로 띄운다
  if (details && details.reason === 'install' && !(await getToken())) chrome.runtime.openOptionsPage();
});

// ---- 동영상/미디어 스트림 감지: 탭마다 오간 미디어 요청 URL을 모은다(팝업 "리소스 수집기"용) ----
// ponytail: 서비스워커가 잠들면 목록이 비워짐(메모리 Map). 페이지가 재생되면 다시 잡히니 감수.
const streamsByTab = new Map(); // tabId -> Map<url, {url, kind}>
const STREAM_RE = /\.(m3u8|mpd)(\?|$)/i;                     // HLS/DASH 목록 파일 → yt-dlp
const VIDEO_RE = /\.(mp4|webm|mkv|mov|m4v|avi)(\?|$)/i;      // 몇 초짜리 조각(.ts·.m4s)은 모으지 않는다. 영상 하나에 수백 개가 쌓인다
const MAX_STREAMS = 200;                                    // 탭 하나에서 모으는 개수
const AUDIO_RE = /\.(mp3|m4a|aac|flac|wav|ogg|opus)(\?|$)/i;

function classifyUrl(url) {
  if (STREAM_RE.test(url)) return 'stream';
  if (VIDEO_RE.test(url)) return 'video';
  if (AUDIO_RE.test(url)) return 'audio';
  return null;
}

chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0 || !/^https?:/i.test(d.url)) return;
    const kind = classifyUrl(d.url);
    if (!kind) return;
    let m = streamsByTab.get(d.tabId);
    if (!m) { m = new Map(); streamsByTab.set(d.tabId, m); }
    if (!m.has(d.url) && m.size < MAX_STREAMS) m.set(d.url, { url: d.url, kind });
  },
  { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other'] }
);

// 새 페이지로 이동하면 그 탭의 목록을 비운다(옛 페이지 미디어가 안 섞이게)
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && info.url) streamsByTab.delete(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => streamsByTab.delete(tabId));

// 팝업의 "이 페이지 보내기"·"리소스 수집기"가 배경과 대화한다(토큰·쿠키·referer 로직 재사용).
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'send' && msg.url) { busy(sendToDowncat(msg.url, msg.mode || 'auto', msg.tab || sender.tab, msg.format)).then(sendResponse); return true; } // async 응답
  if (msg.type === 'probe' && msg.url) { busy(probeViaBridge(msg.url, sender.tab)).then(sendResponse); return true; } // 포맷 목록 조회
  if (msg.type === 'appOn') { fetch(`${BRIDGE}/ping`).then((r) => r.ok, () => false).then(sendResponse); return true; } // 페이지 버튼 글자용
  if (msg.type === 'getStreams') {
    // 팝업은 tabId를 주고, content script는 안 주니 보낸 탭(sender)으로 대체
    const tabId = (msg.tabId != null) ? msg.tabId : (sender.tab && sender.tab.id);
    const m = streamsByTab.get(tabId);
    sendResponse(m ? [...m.values()] : []); // 동기 응답
    return;
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) return;
  const target = menuTarget(info);
  if (!target) { flash('보낼 주소를 못 찾음'); return; }
  busy(sendToDowncat(target.url, target.mode, tab));
});

// 토큰: [연결하기]로 받아 옵션에 저장한 값
async function getToken() {
  const { token } = await chrome.storage.local.get('token');
  return token || '';
}

// 확장이 혼자 받는 파일은 다운로드 폴더의 "받냥이/사이트이름" 아래에 둔다. 파일 이름은 브라우저가 정한 것을 그대로 쓴다.
// shortcut: 주소→폴더 표가 메모리에만 있어, 그 사이 서비스워커가 잠들면 그 파일은 기본 다운로드 폴더로 간다. 자주 보이면 chrome.storage.session으로 옮긴다.
const standaloneFolders = new Map(); // 받을 주소 -> 폴더
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (item.byExtensionId !== chrome.runtime.id) return; // 사용자가 직접 받는 파일은 건드리지 않는다
  const folder = standaloneFolders.get(item.url);
  if (!folder) return;
  standaloneFolders.delete(item.url);
  suggest({ filename: folder + '/' + item.filename, conflictAction: 'uniquify' });
});

// 꺼진 받냥이를 downcat:// 주소로 켜고(main.js가 등록) 브리지가 대답할 때까지 기다린다. 켜졌으면 true.
// 여러 건이 한꺼번에 와도 한 번만 켠다.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let waking = null;
function wakeApp() {
  return waking || (waking = (async () => {
    try {
      // 지금 보고 있는 탭에서만 연다. 그래야 보던 페이지가 그대로 남는다.
      // 뒤에 가려진 탭에서 열면 브라우저가 앱을 못 띄우고 그 탭을 빈 화면으로 바꿔 버린다(시험용 크로미움에서 확인).
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!active) return false;
      await chrome.tabs.update(active.id, { url: 'downcat://open' });
      for (let i = 0; i < 30; i++) {
        await sleep(1000);
        try { if ((await fetch(`${BRIDGE}/ping`)).ok) return true; } catch { /* 아직 안 켜짐 */ }
      }
    } catch { /* 못 켬 */ }
    return false;
  })().finally(() => { waking = null; }));
}

// 브리지에 POST. wake가 참이면 꺼진 앱을 켜고, 창이 준비될 때까지(503) 다시 보낸다. 끝내 못 닿으면 null.
// 503은 앱을 누가 켰든 다시 보낸다(사용자가 방금 손으로 켠 직후에도 창은 아직 뜨는 중이다).
async function bridgePost(path, token, body, wake) {
  const post = () => fetch(BRIDGE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Downcat-Token': token },
    body,
  }).catch(() => null);
  let res = await post();
  if (!wake || (!res && !(await wakeApp()))) return res;
  for (let i = 0; i < 20 && (!res || res.status === 503); i++) {
    if (i) await sleep(500);
    res = await post();
  }
  return res;
}

// 영상 포맷 목록을 받냥이 앱(yt-dlp)에 물어본다. 앱이 꺼져 있으면 켜서 묻는다(확장 혼자선 못 캠).
async function probeViaBridge(url, tab) {
  const token = await getToken();
  if (!token) return { ok: false, error: '받냥이와 연결 안 됨 — 확장 옵션에서 [연결하기]' };
  const referer = tab && tab.url && /^https?:/i.test(tab.url) ? tab.url : undefined;
  try {
    // 쿠키는 안 보낸다 — 유튜브는 로그인 쿠키가 있으면 인증 클라이언트로 붙어 "포맷 없음"이 난다.
    const res = await bridgePost('/formats', token, JSON.stringify({ url, referer, userAgent: navigator.userAgent }), true);
    if (!res) return { ok: false, error: '받냥이를 못 켰어요 — 직접 실행해 주세요' };
    if (res.status === 403) return { ok: false, error: '토큰 불일치 — 확장 옵션에서 [연결하기]' };
    if (res.status === 503) return { ok: false, error: '받냥이 창을 켜주세요' };
    if (!res.ok) return { ok: false, error: '조회 실패(' + res.status + ')' };
    return await res.json();
  } catch { return { ok: false, error: '화질 조회 실패' }; }
}

// 받는다. 1순위 받냥이 앱(가속·정리·동영상), 앱이 없으면 직링은 브라우저로 폴백.
// {ok, via:'app'|'browser'} 또는 {ok:false, error}.
async function sendToDowncat(url, mode, tab, format) {
  const token = await getToken();
  // 1) 받냥이 앱(브리지)에 먼저 시도 — 토큰 있을 때만
  if (token) {
    // yt-dlp(동영상/포맷) 경로엔 쿠키를 안 보낸다 — 유튜브 로그인 쿠키가 포맷을 못 받게 만들고,
    // probe(쿠키X)와 포맷 id도 어긋난다. 쿠키는 직링 파일(mode file/image/auto)에만 필요.
    const ytPath = mode === 'video' || !!format || /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(url);
    let cookies = [];
    if (!ytPath) { try { cookies = await chrome.cookies.getAll({ url }); } catch { /* 쿠키 못 읽어도 진행 */ } }
    const referer = tab && tab.url && /^https?:/i.test(tab.url) ? tab.url : undefined;
    const body = (ck) => JSON.stringify({ url, mode, referer, userAgent: navigator.userAgent, cookies: ck, format });
    const wake = !browserDownloadable(url, mode);
    // 브라우저가 혼자 못 받는 것(유튜브 등 스트리밍·페이지)만 꺼진 앱을 켜서 보낸다. 직링 파일은 앱을 깨우지 않고 아래 폴백으로.
    let res = await bridgePost('/add', token, body(cookies), wake);
    if (res && res.status === 413 && cookies.length) res = await bridgePost('/add', token, body([]), wake); // 쿠키가 너무 크면 빼고 다시
    if (res && res.ok) { flash('받냥이에 보냈어요 ✅', '✓'); return { ok: true, via: 'app' }; }
    if (res && res.status === 403) { flash('연결이 끊겼어요 — 옵션에서 [연결하기]'); return { ok: false, error: '토큰 불일치 — 확장 옵션에서 [연결하기]를 다시 눌러 주세요' }; }
    if (res && res.status === 400) { // 앱은 켜져 있는데 받을 수 없는 요청이다. '못 켰어요'라고 하지 않는다
      const why = (await res.json().catch(() => ({}))).error || '받을 수 없는 주소예요';
      flash(why); return { ok: false, error: why };
    }
    // 앱 꺼짐·503(창 준비 안 됨) 등은 아래 브라우저 폴백으로
  }
  // 2) 앱이 없으면: 직링 파일은 브라우저 내장 다운로더로 단독 처리(쿠키는 브라우저가 자동 첨부)
  if (browserDownloadable(url, mode)) {
    try {
      standaloneFolders.set(url, siteFolder(tab && tab.url, url));
      await chrome.downloads.download({ url });
      flash('브라우저로 받는 중 ⬇', '✓');
      return { ok: true, via: 'browser' };
    } catch (e) {
      standaloneFolders.delete(url);
      flash('다운로드 실패');
      return { ok: false, error: '다운로드 실패: ' + (e && e.message || e) };
    }
  }
  // 3) 동영상/스트림/갤러리는 앱이 꼭 필요 — 여기까지 왔으면 앱을 못 켰거나 아직 연결 전이다
  const why = token ? '받냥이를 못 켰어요 — 직접 실행해 주세요' : '받냥이와 연결 안 됨 — 확장 옵션에서 [연결하기]';
  flash(why);
  return { ok: false, error: why };
}

// ponytail: notifications 권한 대신 툴바 배지+툴팁으로 가볍게 알린다(4초 뒤 지움).
function flash(msg, badge) {
  chrome.action.setBadgeText({ text: badge || '!' });
  chrome.action.setBadgeBackgroundColor({ color: badge ? '#2e7d32' : '#c62828' });
  chrome.action.setTitle({ title: '받냥이: ' + msg });
  setTimeout(() => { chrome.action.setBadgeText({ text: '' }); chrome.action.setTitle({ title: '받냥이' }); }, 4000);
}
