'use strict';
// 화면에 보이는 영상의 우측 상단에 "받냥이" 버튼을 항상 띄운다(유튜브는 hover를 자체 오버레이가
// 먹어서 고정 방식이 안정적). 누르면 받을 수 있는 포맷(영상/오디오 탭, 화질·용량·썸네일)을 보여준다.

const Z = 2147483647;
let btn, panel, head, tabsEl, listEl, activeVideo;

/* 유틸 */
function el(tag, style, text) { const e = document.createElement(tag); if (style) Object.assign(e.style, style); if (text != null) e.textContent = text; return e; }
function fmtSize(n) { if (!n) return ''; const u = ['B', 'KB', 'MB', 'GB']; let i = 0, v = n; while (v >= 1024 && i < 3) { v /= 1024; i++; } return (v < 10 ? v.toFixed(1) : Math.round(v)) + u[i]; }
// 확장이 새것으로 바뀌면 이미 열린 페이지의 버튼은 연결이 끊긴다. 이때 sendMessage는 거절된 약속이 아니라 그 자리에서 예외를 던져서 try로 잡아야 한다.
async function ask(msg) {
  try { return await chrome.runtime.sendMessage(msg); }
  catch { return { ok: false, error: chrome.runtime?.id ? '확장 오류' : '확장이 새로워졌어요 — 페이지를 새로고침해 주세요' }; }
}
function send(url, mode, format) { return ask({ type: 'send', url, mode, format }); }

/* ---- 버튼: 화면에서 가장 크게 보이는 영상의 우측 상단에 고정 ---- */
function ensureButton() {
  if (btn) return;
  btn = el('button', { position: 'fixed', zIndex: String(Z), display: 'none', cursor: 'pointer',
    background: 'rgba(43,155,163,.95)', color: '#fff', border: 'none', borderRadius: '6px',
    padding: '5px 9px', font: '600 12px system-ui,sans-serif', boxShadow: '0 2px 8px rgba(0,0,0,.45)' }, '⬇ 받냥이');
  btn.addEventListener('click', (e) => { if (!e.isTrusted) return; e.preventDefault(); e.stopPropagation(); togglePanel(); });
  btn.addEventListener('mouseenter', checkApp);
  document.documentElement.appendChild(btn);
}

// 받냥이가 꺼져 있으면 누르기 전에 알 수 있게 버튼 글자를 바꾼다. 버튼이 나타날 때와 마우스를 올릴 때만 확인한다.
let appOff = false;
async function checkApp() {
  appOff = (await ask({ type: 'appOn' })) === false;
  btn.textContent = appOff ? '⬇ 받냥이 켜서 받기' : '⬇ 받냥이';
  reposition(); // 글자 길이가 바뀌었으니 자리를 다시 잡는다
}

// 영상이 실제로 보이는 자리. 영상이 조상 상자 밖에 놓여 통째로 가려져 있으면 그 조상의 자리를 돌려준다
// (유튜브는 재생 전 영상을 플레이어 위쪽 밖에 두고, 플레이어 자리에는 미리보기 그림을 보여 준다).
function shownRect(v) {
  const r = v.getBoundingClientRect();
  for (let p = v.parentElement; p; p = p.parentElement) {
    if (getComputedStyle(p).overflow === 'visible') continue;
    const c = p.getBoundingClientRect();
    if (c.width < 200 || c.height < 120) continue; // 크기 없는 껍데기 상자는 실제로 가리지 않는다
    if (Math.min(r.bottom, c.bottom) - Math.max(r.top, c.top) < 1 || Math.min(r.right, c.right) - Math.max(r.left, c.left) < 1) return c;
  }
  return r;
}

// 화면에 가장 크게 보이는 <video>를 고른다(작은 광고·썸네일 제외).
function pickPrimary() {
  let best = null, area = 0;
  for (const v of document.querySelectorAll('video')) {
    const r = shownRect(v);
    if (r.width < 200 || r.height < 120) continue;
    const vis = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) * Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    if (vis > area) { area = vis; best = v; }
  }
  return area > 0 ? best : null;
}

function reposition() {
  if (document.hidden) return; // 안 보이는 탭에서는 쉰다
  const v = pickPrimary();
  if (!v && !btn) return;      // 영상이 없는 페이지에는 버튼을 만들지 않는다
  ensureButton();
  if (!v) { btn.style.display = 'none'; if (panel) panel.style.display = 'none'; return; }
  activeVideo = v;
  const r = shownRect(v);
  if (btn.style.display === 'none') { btn.style.display = 'block'; checkApp(); }
  const w = btn.offsetWidth;                                          // 글자 길이에 따라 달라진다
  btn.style.left = Math.min(innerWidth - w - 6, r.right - w - 8) + 'px';   // 우측 상단
  btn.style.top = Math.max(6, r.top + 8) + 'px';
  if (panel && panel.style.display === 'block') positionPanel();
}

/* ---- 포맷 패널 ---- */
function ensurePanel() {
  if (panel) return;
  panel = el('div', { position: 'fixed', zIndex: String(Z), display: 'none', width: '320px',
    background: 'rgba(20,20,22,.96)', color: '#fff', borderRadius: '10px',
    font: '13px system-ui,sans-serif', boxShadow: '0 6px 22px rgba(0,0,0,.55)' });
  head = el('div', { display: 'flex', gap: '8px', padding: '8px', alignItems: 'center' });
  tabsEl = el('div', { display: 'flex', gap: '6px', padding: '0 8px 6px' });
  listEl = el('div', { maxHeight: '230px', overflowY: 'auto', padding: '0 6px 8px' });
  panel.append(head, tabsEl, listEl);
  panel.addEventListener('click', (e) => e.stopPropagation());
  document.documentElement.appendChild(panel);
}
function positionPanel() {
  const r = shownRect(activeVideo);
  panel.style.left = Math.min(innerWidth - 332, Math.max(8, r.right - 320)) + 'px';
  panel.style.top = Math.max(8, r.top + 40) + 'px';
}

function togglePanel() {
  ensurePanel();
  if (panel.style.display === 'block') { panel.style.display = 'none'; return; }
  openPanel();
}

let probeSeq = 0; // 늦게 온 앞 영상의 화질 목록이 지금 패널을 덮지 않게
async function openPanel() {
  const seq = ++probeSeq;
  positionPanel();
  head.textContent = ''; tabsEl.textContent = ''; listEl.textContent = '';
  head.append(el('div', { padding: '6px', color: '#9aa' }, appOff ? '받냥이를 켜는 중…' : '받을 수 있는 화질 불러오는 중…'));
  panel.style.display = 'block';
  const url = location.href;
  const res = await ask({ type: 'probe', url });
  if (seq === probeSeq && panel.style.display === 'block') renderPanel(res, url);
}

function makeHeader(thumb, title) {
  head.textContent = '';
  const t = el('div', { width: '86px', height: '48px', flex: 'none', borderRadius: '5px', background: '#333',
    backgroundSize: 'cover', backgroundPosition: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px' });
  if (thumb) t.style.backgroundImage = `url("${thumb}")`; else t.textContent = '🎬';
  const ti = el('div', { fontWeight: '700', lineHeight: '1.25', maxHeight: '48px', overflow: 'hidden' }, title || '받냥이로 받기');
  head.append(t, ti);
}

function row(label, sub, onClick) {
  const r = el('div', { display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center',
    padding: '7px 8px', borderRadius: '6px', cursor: 'pointer' });
  r.addEventListener('mouseenter', () => { r.style.background = 'rgba(255,255,255,.12)'; });
  r.addEventListener('mouseleave', () => { r.style.background = 'transparent'; });
  const L = el('div', { fontWeight: '600' }, label);
  const S = el('div', { fontSize: '12px', color: '#9aa', textAlign: 'right', whiteSpace: 'nowrap' }, sub);
  r.append(L, S);
  r.addEventListener('click', async (e) => {
    if (!e.isTrusted) return; // 페이지 스크립트의 .click()으로 몰래 받기를 넣지 못하게(사람이 누른 것만)
    S.textContent = '보내는 중…';
    const res = await onClick();
    if (res && res.ok) { r.style.background = 'rgba(46,125,50,.55)'; S.textContent = res.via === 'browser' ? '받는 중 ⬇' : '받냥이로 ✅'; }
    else { r.style.background = 'rgba(198,40,40,.5)'; S.textContent = (res && res.error) || '실패'; }
  });
  return r;
}

function renderPanel(res, pageUrl) {
  head.textContent = ''; tabsEl.textContent = ''; listEl.textContent = '';
  if (!res || !res.ok) {
    makeHeader((activeVideo && activeVideo.poster) || null, (res && res.error) || '포맷을 못 읽었어요');
    fallbackList(pageUrl);
    return;
  }
  if (res.bestOnly) { // 화질을 고를 수 없는 사이트(X·Threads·텔레그램)
    makeHeader(activeVideo && activeVideo.poster, res.title);
    listEl.append(row('가장 좋은 화질로 받기', '게시물 전체', () => send(pageUrl, 'auto')));
    return;
  }
  makeHeader(res.thumbnail || (activeVideo && activeVideo.poster), res.title);
  const V = res.video || [], A = res.audio || [];
  const tabV = tabButton('영상 ' + V.length), tabA = tabButton('오디오 ' + A.length);
  tabsEl.append(tabV, tabA);
  tabV.addEventListener('click', (e) => { if (!e.isTrusted) return; setActive(tabV, tabA); fillVideo(V, pageUrl); });
  tabA.addEventListener('click', (e) => { if (!e.isTrusted) return; setActive(tabA, tabV); fillAudio(A, pageUrl); });
  setActive(tabV, tabA); fillVideo(V, pageUrl);
}

function tabButton(text) {
  return el('button', { flex: '1', cursor: 'pointer', border: 'none', borderRadius: '6px',
    padding: '6px', font: '600 12px system-ui', background: '#333', color: '#ccc' }, text);
}
function setActive(on, off) { on.style.background = '#2b9ba3'; on.style.color = '#fff'; off.style.background = '#333'; off.style.color = '#ccc'; }

function fillVideo(V, pageUrl) {
  listEl.textContent = '';
  if (!V.length) { listEl.append(el('div', { padding: '10px', color: '#9aa' }, '영상 포맷 없음')); return; }
  for (const f of V) {
    const q = f.height ? `${f.height}p${f.fps && f.fps > 30 ? f.fps : ''}` : f.ext;
    const sub = [f.ext.toUpperCase(), fmtSize(f.size) + (f.size && f.approx ? '~' : ''), f.both ? '' : '+음성'].filter(Boolean).join(' · ');
    const format = f.both ? f.id : `${f.id}+bestaudio/${f.id}`; // 영상전용은 최고 음성 합쳐 받음(ffmpeg 필요)
    listEl.append(row(q, sub, () => send(pageUrl, 'video', format)));
  }
}
function fillAudio(A, pageUrl) {
  listEl.textContent = '';
  if (!A.length) { listEl.append(el('div', { padding: '10px', color: '#9aa' }, '오디오 포맷 없음')); return; }
  for (const f of A) {
    const q = f.abr ? `${Math.round(f.abr)}kbps` : f.ext;
    const sub = [f.ext.toUpperCase(), fmtSize(f.size) + (f.size && f.approx ? '~' : '')].filter(Boolean).join(' · ');
    listEl.append(row(q, sub, () => send(pageUrl, 'video', f.id)));
  }
}

async function fallbackList(pageUrl) {
  listEl.textContent = '';
  const s = (activeVideo && (activeVideo.currentSrc || activeVideo.src)) || '';
  const direct = /^https?:\/\//i.test(s);
  listEl.append(row(direct ? '이 영상 받기' : '이 페이지 영상 받기', direct ? '직접 링크' : 'yt-dlp',
    () => send(direct ? s : pageUrl, direct ? 'file' : 'video')));
  const streams = await ask({ type: 'getStreams' });
  for (const st of (Array.isArray(streams) ? streams : [])) {
    const isS = /\.(m3u8|mpd|m4s)(\?|$)/i.test(st.url);
    listEl.append(row(isS ? '스트림(HLS)' : '미디어', (st.url.split('/').pop() || '').slice(0, 30), () => send(st.url, isS ? 'video' : 'file')));
  }
}

/* 패널 밖 클릭하면 닫기 */
document.addEventListener('click', (e) => {
  if (!panel || panel.style.display !== 'block') return;
  if (e.target === btn || panel.contains(e.target)) return;
  panel.style.display = 'none';
}, true);

/* 버튼을 영상 따라 계속 재배치 */
reposition();
setInterval(reposition, 800);
window.addEventListener('scroll', reposition, true);
window.addEventListener('resize', reposition);
