'use strict';
const $ = (id) => document.getElementById(id);
const tasksEl = $('tasks');

// ── 상태 ──
let taskList = [];      // {id,url,mode,status,count,bytes,thumb,tool}
let els = {};           // id -> 카드 li (render마다 다시 채움)

const LABELS = ['', '#e5484d', '#f2820c', '#f5c518', '#46a758', '#00b0c7', '#3b82f6', '#d6409f', '#9aa1ab'];
let activeLabel = null; // 하단 색점 필터(null=전체)
const fmtSize = (b) => !b ? '' : b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const siteOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const toFileUrl = (p) => encodeURI('file:///' + p.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/&/g, '%26'); // #·&는 encodeURI가 안 바꿔서 직접
const IMG_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const STATUS_TEXT = { downloading: '받는 중…', queued: '대기 중', done: '완료', partial: '일부 받음', fail: '실패', canceled: '취소됨', paused: '멈춤', saved: '담아 둠' };
const VID_RE = /\.(mp4|webm|mov|m4v|mkv)$/i;
// 작은 창으로 볼 수 있는가: 받은 영상 파일이 있거나, 공식 퍼 가기 플레이어가 있는 링크(YouTube·TikTok·Vimeo·영상 파일 주소)
const canPlay = (t) => !!((t.file && VID_RE.test(t.file)) || (window.VideoSource && (VideoSource.videoSource(t.playUrl) || VideoSource.videoSource(t.url))));

// 선 아이콘(이모지 대신). 디자인 시스템: 1.6~1.8px 선, 둥근 끝.
const ICON = {
  x: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m5.5 5.5 9 9m0-9-9 9"/></svg>',
  folder: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M2.8 5.5c0-.8.6-1.4 1.4-1.4h3.4l1.6 1.8h6.6c.8 0 1.4.6 1.4 1.4v7.3c0 .8-.6 1.4-1.4 1.4H4.2c-.8 0-1.4-.6-1.4-1.4z"/></svg>',
  retry: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 10a5.5 5.5 0 1 1-1.7-4M15.5 3.5v3h-3"/></svg>',
  trash: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h12M8 6V4.5h4V6M5.5 6l.7 9.6c.1.8.7 1.4 1.5 1.4h4.6c.8 0 1.4-.6 1.5-1.4L14.5 6"/></svg>',
  key: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="12" r="3.3"/><path d="M9.4 9.6 16 3M13.5 5.5l2 2"/></svg>',
  alert: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="M10 6.5v4M10 13.4v.1"/></svg>',
  video: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M7 5.5v9l7.5-4.5z"/></svg>',
  down: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5v10M5.5 9.5 10 14l4.5-4.5M4 16.5h12"/></svg>',
  image: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="4" width="14" height="12" rx="2"/><path d="m3.5 14 4-4 3 3 2-2 4 4"/></svg>',
  link: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8.5 11.5a3.2 3.2 0 0 0 4.6 0l2.6-2.6a3.2 3.2 0 0 0-4.6-4.6l-.9.9"/><path d="M11.5 8.5a3.2 3.2 0 0 0-4.6 0l-2.6 2.6a3.2 3.2 0 0 0 4.6 4.6l.9-.9"/></svg>',
  text: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 5.5h10M5 9h10M5 12.5h6"/></svg>',
  check: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 10.5 3.5 3.5 7.5-8"/></svg>',
  note: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12.8 3.8 16.2 7.2 7.6 15.8H4.2v-3.4z"/><path d="m10.9 5.7 3.4 3.4"/></svg>',
  pause: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M7.2 5v10M12.8 5v10"/></svg>',
  undo: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 4.5 4 8l3.5 3.5"/><path d="M4.5 8h7a4 4 0 0 1 0 8H9"/></svg>',
};
// 카드 제목: 담을 때 읽어 온 페이지 제목 → 받은 파일 이름(확장자 뺀) → 주소 순으로 보여 준다.
const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const titleOf = (t) => t.title || (t.file ? baseName(t.file).replace(/\.[^.]+$/, '') : '') || String(t.url || '').replace(/^https?:\/\/(www\.)?/, '');

// ── 설정 표시(쿠키) ──
async function refreshOutDir() { /* 하단 상태용 여지 */ }
async function refreshCookie() {
  const f = await window.api.getCookieFile();
  $('cookiename').textContent = f ? '쿠키: ' + f.split(/[\\/]/).pop() : '쿠키 없음';
}
refreshCookie();

// 체크박스 상태 기억 (재시작해도 유지 — 특히 '로그인 쿠키'가 꺼지면 인스타가 매번 실패했음)
for (const id of ['usecookie', 'thumb']) {
  $(id).checked = localStorage.getItem('chk:' + id) === '1';
  $(id).addEventListener('change', () => localStorage.setItem('chk:' + id, $(id).checked ? '1' : '0'));
}

$('opensettings').onclick = () => window.api.openSettings();
$('instalogin').onclick = async () => {
  // 입력칸에 URL이 있으면 그 사이트로, 없으면 인스타 로그인 페이지로 연다.
  const first = ($('url').value.trim().split(/\s+/)[0]) || taskList.find(t => t.needsLogin)?.url || '';
  let start = 'https://www.instagram.com/accounts/login/';
  try { if (first) start = new URL(first).origin + '/'; } catch {}
  const button = $('instalogin');
  if (button.disabled) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = '로그인 창 열림…';
  let r = null;
  try {
    r = await window.api.openLogin(start); // 창을 닫으면 resolve
    if (r.ok) {
      if (r.external && confirm('직접 고른 쿠키 파일을 쓰는 중이에요.\n방금 로그인한 앱 쿠키로 바꿀까요?')) {
        await window.api.setSettings({ cookieFile: r.file });
      }
      $('usecookie').checked = true; localStorage.setItem('chk:usecookie', '1'); await refreshCookie();
    }
  } catch {
    alert('로그인을 완료하지 못했습니다. 받냥이 앱에서 다시 시도해 주세요. 계속되면 앱을 다시 실행해 주세요.');
  } finally {
    button.textContent = label;
    button.disabled = false;
  }
  return r; // "로그인하고 다시"가 로그인이 실제로 됐는지 보는 데 쓴다
};

// ── 탭 ──
function showTab(which) {
  const dl = which === 'dl';
  $('dlview').hidden = !dl; $('galleryview').hidden = dl;
  $('tab-dl').classList.toggle('on', dl); $('tab-gallery').classList.toggle('on', !dl);
  if (!dl) renderGallery();
}
$('tab-dl').onclick = () => showTab('dl');
$('tab-gallery').onclick = () => showTab('gallery');
$('refresh').onclick = renderGallery;
// 지금 보이는 색의 반대로 바꾼다. 컴퓨터 설정 따라가기로 돌아가는 것은 설정 창에서 고른다.
$('theme').onclick = () => window.api.setSettings({ theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark' });

// 본문 열기는 클릭할 때 실행한다. 누락되거나 실패한 브리지 호출은 안내한다.
async function openPostText(filePath) {
  try {
    if (typeof window.api.openPostText !== 'function') throw new Error('앱을 다시 실행한 뒤 시도해 주세요.');
    const result = await window.api.openPostText(filePath);
    if (result?.ok === false) throw new Error(result.error || '파일을 열 수 없습니다.');
  } catch (error) {
    alert('본문을 열지 못했습니다. ' + (error?.message || '파일이 있는지 확인한 뒤 다시 시도해 주세요.'));
  }
}
function fileCountText(t) {
  if (t.textCount != null) return `미디어 ${t.mediaCount ?? Math.max(0, (t.count || 0) - t.textCount)} · 본문 ${t.textCount}`;
  return t.count ? `${t.count}개` : '';
}

// ── 갤러리 ──
// 모음: 받은 파일을 담긴 폴더(채널·작성자) 이름으로 골라 볼 수 있다.
let galleryAlbum = null;
const albumOf = (p) => { const parts = String(p || '').split(/[\\/]/); return parts.length > 1 ? parts[parts.length - 2] : ''; };
function buildAlbums(items) {
  const bar = $('albums'); if (!bar) return;
  bar.innerHTML = '';
  const counts = {};
  for (const it of items) { const a = albumOf(it.path); if (a) counts[a] = (counts[a] || 0) + 1; }
  const names = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 12);
  if (galleryAlbum != null && !counts[galleryAlbum]) galleryAlbum = null; // 고른 폴더가 사라지면 전체로
  if (names.length < 2) return; // 폴더가 하나뿐이면 고를 게 없다
  for (const name of [null, ...names]) {
    const b = document.createElement('button');
    b.textContent = name == null ? '전체' : `${name} ${counts[name]}`;
    b.className = galleryAlbum === name ? 'on' : '';
    b.onclick = () => { galleryAlbum = name; renderGallery(); };
    bar.appendChild(b);
  }
}
// 화면에 들어온 타일만 그림을 부른다. 영상이 수백 개여도 한꺼번에 만들지 않는다.
let tilePreview = null;
function watchTiles() {
  tilePreview?.disconnect();
  tilePreview = typeof IntersectionObserver !== 'function' ? null : new IntersectionObserver((entries, seen) => {
    for (const en of entries) if (en.isIntersecting) { seen.unobserve(en.target); fillTile(en.target); }
  }, { rootMargin: '200px' });
}
async function fillTile(tile) {
  let r = null;
  try { r = await window.api.galleryPreview(tile.dataset.path); } catch {}
  const box = tile.querySelector('.vthumb');
  if (!r || !box) return; // 못 만들면 원래 아이콘을 그대로 둔다
  if (r.text && r.text.trim()) { box.textContent = r.text.trim(); box.classList.add('text'); return; }
  if (!r.thumb) return;
  const img = document.createElement('img');
  img.alt = ''; img.dataset.on = 'img';
  img.onload = () => { box.className = 'kind'; };
  img.src = toFileUrl(r.thumb);
  tile.prepend(img);
}
// 그림 없이 저장된 예전 기록에도 영상 한 장면을 붙인다. 하나씩 천천히 만들고, 한 번 만든 것은 다시 쓴다.
async function fillOldThumbs() {
  if (typeof window.api.galleryPreview !== 'function') return;
  for (const t of taskList.filter(t => !t.thumb && !t.deletedAt && /\.(mp4|webm|mkv|mov|avi|m4v)$/i.test(t.file || ''))) {
    const r = await window.api.galleryPreview(t.file).catch(() => null);
    if (r?.thumb && !t.thumb) { t.thumb = r.thumb; render(); }
  }
}
let gallerySeq = 0;
async function renderGallery() {
  const my = ++gallerySeq;
  const all = await window.api.listGallery();
  if (my !== gallerySeq) return; // 그새 폴더를 바꿨거나 새로 고쳤다. 늦게 온 결과로 덮지 않는다
  buildAlbums(all);
  const items = galleryAlbum == null ? all : all.filter(it => albumOf(it.path) === galleryAlbum);
  $('gallery-count').textContent = `${items.length}개`;
  const grid = $('grid'); grid.innerHTML = '';
  watchTiles();
  for (const it of items) {
    const tile = document.createElement('div');
    tile.className = 'tile'; tile.title = it.name;
    tile.innerHTML = it.isText ? `<div class="vthumb">본문</div><div class="cap"></div>` : it.isVideo ? `<div class="vthumb">${ICON.video}</div><div class="cap"></div>`
      : `<img loading="lazy" src="${toFileUrl(it.path)}" data-on="img" /><div class="cap"></div>`;
    tile.querySelector('.cap').textContent = it.name;
    tile.onclick = async () => {
      if (it.isText) return openPostText(it.path);
      if (it.isVideo && typeof window.api.openPip === 'function') { // 모음의 영상은 작은 창으로 넘겨 본다(없으면 예전처럼 폴더)
        const vids = items.filter(x => x.isVideo);
        const ok = await openPipAt(vids.map(x => ({ file: x.path, title: x.name.replace(/\.[^.]+$/, '') })), vids.indexOf(it));
        if (ok) return;
      }
      window.api.showItem(it.path);
    };
    grid.appendChild(tile);
    if (tilePreview && (it.isVideo || it.isText)) { tile.dataset.path = it.path; tilePreview.observe(tile); }
  }
}

// ── 작업 카드 ──
// 썸네일 대체 순서: 받은 그림 → 담을 때 읽어 온 그림 → 영상 주소로 만든 그림(YouTube) → 본문 표시 → 사이트 첫 글자.
// 그림 밑에 첫 글자를 깔아 둬서, 그림을 못 불러와도 회색 빈칸이 남지 않는다.
const HTTPS_IMG = /^https:\/\/[^\s"<>]+$/;
function monogram(t) {
  const site = siteOf(t.url);
  const name = site.split('.').slice(-2, -1)[0] || site; // m.youtube.com → youtube
  const letter = (name.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
  let h = 0; for (const c of name) h = (h * 31 + c.codePointAt(0)) % 360; // 같은 사이트는 늘 같은 색
  return `<span class="mono" style="--h:${h}">${letter}</span>`;
}
// 사이트 아이콘은 그 사이트에서 바로 가져온다(다른 회사 서버를 거치지 않는다). 큰 아이콘(apple-touch-icon) → favicon.ico 순서.
// 그림이 있으면 오른쪽 아래 구석에 작은 표시(badge)로만 붙여 그림을 가리지 않고,
// 그림이 없으면 가운데에 작게 두고 첫 글자를 감춘다. 아이콘도 없으면 첫 글자만 남는다.
function siteIcon(t, badge) {
  let host = '';
  try { const u = new URL(t.url); if (u.protocol === 'https:') host = u.host; } catch {}
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return ''; // 따옴표 등이 든 호스트로 HTML이 깨지지 않게
  return `<img class="fav${badge ? ' badge' : ''}" alt="" src="https://${host}/apple-touch-icon.png" referrerpolicy="no-referrer" data-on="${badge ? 'badge' : 'icon'}" />`;
}
// 그림을 불러왔거나 못 불러왔을 때. 태그 안 onload·onerror는 화면 보안 정책(CSP)이 막아서 문서 한 곳에서 받는다.
document.addEventListener('error', (e) => {
  const i = e.target, on = i && i.dataset && i.dataset.on;
  if (!on) return;
  if (on === 'img' || i.dataset.f) { i.remove(); return; }
  i.dataset.f = '1'; i.src = new URL('/favicon.ico', i.src).href; // 큰 아이콘이 없으면 작은 아이콘을 한 번 더
}, true);
document.addEventListener('load', (e) => {
  const i = e.target;
  if (i && i.dataset && i.dataset.on === 'icon') i.parentNode.classList.add('hasfav');
}, true);
function thumbHtml(t) {
  const live = isLive(t) && (HTTPS_IMG.test(t._item?.thumb || '') ? t._item.thumb : t._last && IMG_RE.test(t._last) ? toFileUrl(t._last) : null); // 받는 동안엔 지금 받는 것의 그림
  const V = window.VideoSource;
  const vs = V && (V.videoSource(t.playUrl) || V.videoSource(t.url));
  // 옛 기록에 영상 경로가 thumb으로 들어간 경우가 있어 이미지 파일일 때만 <img>로
  const src = live || (t.thumb && IMG_RE.test(t.thumb) ? toFileUrl(t.thumb)
    : HTTPS_IMG.test(t.thumbUrl || '') ? t.thumbUrl
    : vs && HTTPS_IMG.test(vs.thumb || '') ? vs.thumb : null);
  if (src) return monogram(t) + `<img src="${src}" referrerpolicy="no-referrer" data-on="img" />` + siteIcon(t, true);
  if (t.documentFile) return ICON.text;
  return monogram(t) + siteIcon(t);
}
function cardHtml(t) {
  const thumb = thumbHtml(t);
  return `
    <div class="thumb">${thumb}<span class="play" hidden>${ICON.video}</span></div>
    <div class="info">
      <div class="title"></div>
      <div class="now" hidden></div>
      <div class="sub">
        <span class="badge">${siteOf(t.url)}</span>
        <span class="statusText"></span>
        <span class="stat profileCount"></span>
        <span class="stat cnt"></span>
        <span class="stat sz"></span>
      </div>
      <div class="note" hidden></div>
    </div>
    <div class="right"></div>
    <span class="labeldot" title="색 라벨(클릭해서 바꾸기)"></span>
    <div class="track"><div class="bar"></div></div>`;
}
// 프로필의 게시물 수와 실제 받은 파일 수는 서로 다른 값이다.
function profileCountText(t) {
  const p = t._profile;
  if (!p || t.status !== 'downloading') return '';
  if (p.phase === 'downloading' && p.total != null) return `게시물 ${p.current ?? 0}/${p.total}개`;
  return `게시물 ${p.discovered ?? 0}개 확인`;
}
// 받는 중이거나 멈춘 카드: 지금 받는 영상의 제목·그림·용량을 보여 준다. 카드를 통째로 다시 그리지 않아 누르던 버튼이 바뀌지 않는다.
const isLive = (t) => t.status === 'downloading' || t.status === 'paused';
const inList = (t) => isLive(t) && t._item?.total > 1;
function paintLive(li, t) {
  const now = li.querySelector('.now'), it = isLive(t) ? t._item : null;
  now.textContent = it && it.list && it.title ? it.title : '';
  now.hidden = !now.textContent;
  li.querySelector('.cnt').textContent = inList(t) ? '' : fileCountText(t); // 목록은 '2 / 161'이 대신한다
  li.querySelector('.sz').textContent = t.bytes ? fmtSize(t.bytes) : '';
}
function showItem(li, t) { // 다음 영상으로 넘어갔다
  markText(li.querySelector('.title'), titleOf(t), $('filter')?.value);
  li.querySelector('.thumb').innerHTML = thumbHtml(t) + `<span class="play" hidden>${ICON.video}</span>`;
  li.querySelector('.statusText').textContent = progressText(t);
  paintLive(li, t);
}
function fillCard(li, t) { paintCard(li, t); refreshSide(); }
// 카드 한 장을 그림까지 새로 그린다(제목·썸네일을 새로 알게 됐을 때)
function redrawCard(t) {
  const li = els[t.id];
  if (li) keepNote(() => { stopHover(); li.innerHTML = cardHtml(t); fillCard(li, t); });
}
// 카드만 그린다. 목록 전체를 그릴 때는 탭 줄·팝업 요약을 마지막에 한 번만 고친다(카드마다 하면 기록 수의 제곱으로 느려진다).
function paintCard(li, t) {
  if (li._raf) { globalThis.cancelAnimationFrame?.(li._raf); li._raf = 0; li._shownPct = undefined; } // 남은 % 애니메이션이 새 상태를 덮지 않게
  li.className = 'task ' + t.status;
  li.title = t.url;
  markText(li.querySelector('.title'), titleOf(t), $('filter')?.value);
  const showErr = t.error && (t.status === 'fail' || (t.status === 'partial' && t.needsLogin));
  // 수집 안내와 결과 요약은 HTML이 아닌 글자로 보여 준다. 복원한 기록도 같은 표시를 쓴다.
  const status = t.status === 'downloading' && t._profile?.message
    ? t._profile.message : t.status === 'downloading' ? progressText(t)
    : (STATUS_TEXT[t.status] || '') + (inList(t) ? ' · ' + listText(t) : '');
  const summary = ['done', 'partial', 'fail', 'canceled'].includes(t.status) && typeof t.summary === 'string' ? t.summary : '';
  li.querySelector('.statusText').textContent = status + (summary ? ' · ' + summary : '') + (showErr ? ' · ' + t.error : '');
  li.querySelector('.profileCount').textContent = profileCountText(t);
  paintLive(li, t);
  const note = li.querySelector('.note');
  if (noteEdit?.t === t) mountNote(note); // 쓰는 중인 메모 칸은 카드를 다시 그려도 그대로 옮겨 단다
  else { note.textContent = t.note || ''; note.hidden = !t.note; }
  const bar = li.querySelector('.bar');
  bar.classList.toggle('indet', t.status === 'downloading' && !t._pct);
  if (t.status === 'done') bar.style.width = '100%';
  else if (!isLive(t)) bar.style.width = t.count ? '100%' : '0';
  else bar.style.width = (t._pct || 0) + '%'; // 검색/필터로 다시 그려도 진행바 유지
  // 오른쪽 버튼: 진행중=취소, 끝=폴더/다시받기
  const right = li.querySelector('.right'); right.innerHTML = '';
  // 썸네일을 누르면 작은 창으로 본다(받지 않은 링크도)
  const playable = canPlay(t) && !t.deletedAt && t.status !== 'downloading' && t.status !== 'queued'; // 휴지통 카드는 재생하지 않는다
  li.querySelector('.play').hidden = !playable;
  const th = li.querySelector('.thumb');
  th.classList.toggle('playable', playable);
  th.title = playable ? '작은 창으로 보기' : '';
  th.onclick = playable ? (ev) => { ev.stopPropagation(); stopHover(); openPreview(t); } : null;
  th.onmouseenter = playable ? () => armHover(th, t) : null;
  th.onmouseleave = playable ? stopHover : null;
  li.classList?.toggle('trashed', !!t.deletedAt);
  if (t._justDone) { // 방금 다 받았다: 막대가 초록으로 차고 체크가 튀어 오른 뒤 사라진다
    delete t._justDone; li.classList?.add('justdone');
    globalThis.setTimeout?.(() => li.classList?.remove('justdone'), 1600); // 시험 환경엔 타이머가 없을 수 있다
  }
  if (t.deletedAt) { // 휴지통: 되살리거나 영구히 지운다
    li.querySelector('.statusText').textContent = `휴지통 · ${trashLeft(t)}`;
    right.appendChild(mkBtn('undo', '되살리기', () => restoreCard(t)));
    right.appendChild(mkBtn('x', '영구히 지우기 (받은 파일은 남음)', () => { if (confirm('이 기록을 영구히 지울까요?\n받은 파일은 지우지 않아요.')) purgeCards([t]); }));
  } else if (t.status === 'saved') {
    if (playable) right.appendChild(mkBtn('video', '작은 창으로 보기', () => openPreview(t)));
    right.appendChild(mkBtn('down', '받기', () => startOne(t)));
    right.appendChild(copyBtn(t));
    right.appendChild(noteBtn(li, t));
    right.appendChild(mkBtn('trash', '휴지통으로', () => removeCard(t)));
  } else if (t.status === 'downloading') {
    if (canPause(t)) right.appendChild(mkBtn('pause', '잠시 멈추기', () => window.api.pauseJob(t.id)));
    right.appendChild(mkBtn('folder', '폴더 열기', () => (t._last ? window.api.showItem(t._last) : window.api.openFolder())));
    right.appendChild(copyBtn(t));
    right.appendChild(mkBtn('x', '취소 (받은 파일은 남음)', () => window.api.cancelJob(t.id)));
  } else if (t.status === 'paused') {
    right.appendChild(mkBtn('video', '이어 받기', () => startOne(t)));
    if (t.file) right.appendChild(mkBtn('folder', '폴더 열기', () => window.api.showItem(t.file)));
    right.appendChild(copyBtn(t));
    right.appendChild(noteBtn(li, t));
    right.appendChild(mkBtn('trash', '휴지통으로 (받은 파일은 남음)', () => removeCard(t)));
  } else if (t.status === 'queued') {
    right.appendChild(mkBtn('x', '대기 취소', () => cancelTask(t)));
  } else {
    // 못 받은 카드에는 폴더 버튼을 두지 않는다(열어도 빈 폴더라 헷갈림)
    const f = t.status === 'fail' ? null : (t.file || t.thumb || t.documentFile);
    if (playable && t.status !== 'fail') right.appendChild(mkBtn('video', '작은 창으로 보기', () => openPreview(t)));
    if (f) right.appendChild(mkBtn('folder', '폴더 열기', () => window.api.showItem(f)));
    if (t.documentFile && ['done', 'partial', 'canceled'].includes(t.status)) {
      right.appendChild(mkBtn('본문', t.textCount > 1 ? '첫 번째 본문 열기 (다른 본문은 폴더에서 확인)' : '본문 열기', () => openPostText(t.documentFile)));
    }
    // 예전 "확인이 필요해요" 구역의 해결 버튼을 카드에 직접 단다
    if (t.needsLogin) right.appendChild(mkBtn('key', '로그인하고 다시', () => loginThenRetry(t)));
    right.appendChild(copyBtn(t));
    right.appendChild(noteBtn(li, t));
    if (t.status !== 'done') right.appendChild(mkBtn('retry', t.status === 'partial' ? '빠진 것 다시' : '다시 받기', () => startOne(t)));
    right.appendChild(mkBtn('trash', '휴지통으로 (받은 파일은 남음)', () => removeCard(t)));
  }
  // 색 라벨 점
  const ld = li.querySelector('.labeldot');
  const paintLabel = () => { // 색이 없으면 카드에 마우스를 올렸을 때만 빈 점이 보인다
    ld.style.background = t.label || 'transparent';
    ld.style.boxShadow = t.label ? '0 0 0 1px rgba(0,0,0,.2)' : 'inset 0 0 0 1px rgba(127,127,127,.35)';
    ld.classList?.toggle('nolabel', !t.label);
  };
  paintLabel();
  ld.onclick = (ev) => {
    ev.stopPropagation();
    const i = LABELS.indexOf(t.label || '');
    t.label = LABELS[(i + 1) % LABELS.length];
    window.api.setTaskLabel(t.id, t.label);
    paintLabel();
    if (activeLabel != null) render();
  };
  li.classList?.toggle('picked', picked.has(t.id));
  li.onclick = picking ? () => togglePick(li, t) : null;
  if (picking) th.onclick = null;
}

// ── 보기 방식: 목록(한 줄씩) · 썸네일(큰 그림 격자) · 카드(그림 + 버튼 줄). 카드 내용은 같고 모양만 CSS가 바꾼다 ──
// 고르기 모드(여러 개를 골라 한 번에 받기·휴지통)
let picking = false;
const picked = new Set();
const VIEWS = [
  { key: 'list', name: '목록으로 보기', icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9"/><path d="M3.5 5.5h.1M3.5 10h.1M3.5 14.5h.1" stroke-width="2.4"/></svg>' },
  { key: 'grid', name: '썸네일로 보기', icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1.2"/><rect x="11" y="3.5" width="5.5" height="5.5" rx="1.2"/><rect x="3.5" y="11" width="5.5" height="5.5" rx="1.2"/><rect x="11" y="11" width="5.5" height="5.5" rx="1.2"/></svg>' },
  { key: 'card', name: '카드로 보기', icon: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><rect x="3.5" y="3.5" width="13" height="8" rx="1.5"/><path d="M3.5 14.5h9M3.5 17h6"/></svg>' },
];
let view = VIEWS.some(v => v.key === localStorage.getItem('view')) ? localStorage.getItem('view') : 'list';
function setView(key) {
  view = key; localStorage.setItem('view', key);
  tasksEl.className = 'tasks view-' + key + (picking ? ' picking' : '');
  const seg = $('viewseg'); if (!seg) return;
  seg.innerHTML = '';
  for (const v of VIEWS) {
    const b = document.createElement('button');
    b.className = 'vbtn' + (view === v.key ? ' on' : '');
    b.innerHTML = v.icon; b.title = v.name;
    b.setAttribute?.('aria-label', v.name); b.setAttribute?.('aria-pressed', String(view === v.key));
    b.onclick = () => setView(v.key);
    seg.appendChild(b);
  }
}
setView(view);

// ── 휴지통: 지운 카드는 30일 동안 되살릴 수 있다(받은 파일은 처음부터 지우지 않는다) ──
const TRASH_DAYS = 30;
function trashLeft(t) {
  const days = Math.max(0, TRASH_DAYS - Math.floor((Date.now() - t.deletedAt) / 86400000));
  return days ? `${days}일 뒤 사라져요` : '오늘 사라져요';
}
function removeCard(t, quiet) {
  const from = els[t.id]?.querySelector?.('.thumb'); // 다시 그리기 전에 카드 그림 자리를 잡아 둔다
  const rect = from?.getBoundingClientRect?.();
  const ghost = rect && from.cloneNode?.(true);
  ghost?.querySelectorAll?.('video, img.fav').forEach(e => e.remove());
  t.deletedAt = Date.now();
  window.api.trashTask(t.id, true); render();
  flyToTrash(ghost, rect);
  if (!quiet) toast('휴지통으로 옮겼어요', { label: '되돌리기', run: () => restoreCard(t) });
}
// 여러 개를 한 번에 휴지통으로. 받는 중인 작업은 건드리지 않는다.
function trashMany(list) {
  list = list.filter(t => !t.deletedAt && !isActive(t));
  if (!list.length) return;
  const now = Date.now();
  for (const t of list) t.deletedAt = now;
  window.api.trashTask(list.map(t => t.id), true); // 한 번에 보내 파일도 한 번만 쓴다
  picked.clear(); render();
  toast(`${list.length}개를 휴지통으로 옮겼어요`, { label: '되돌리기', run: () => restoreMany(list) });
}
function restoreMany(list) {
  list = list.filter(t => t.deletedAt);
  if (!list.length) return;
  for (const t of list) delete t.deletedAt;
  window.api.trashTask(list.map(t => t.id), false);
  render();
}
// 지운 카드의 그림이 '휴지통' 탭으로 날아가고, 닿으면 탭이 톡 튄다.
function flyToTrash(ghost, rect) {
  const bin = document.querySelector?.('.stab.k-trash');
  if (!ghost || !rect || !bin || !ghost.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const to = bin.getBoundingClientRect();
  Object.assign(ghost.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px', margin: 0, zIndex: 50, pointerEvents: 'none' });
  ghost.classList.add('flying');
  document.body.appendChild(ghost);
  const dx = to.left + to.width / 2 - (rect.left + rect.width / 2), dy = to.top + to.height / 2 - (rect.top + rect.height / 2);
  const a = ghost.animate([
    { transform: 'translate(0,0) scale(1) rotate(0)', opacity: 1 },
    { transform: `translate(${dx * .55}px,${dy * .55 - 40}px) scale(.55) rotate(-8deg)`, opacity: 1, offset: .6 },
    { transform: `translate(${dx}px,${dy}px) scale(.12) rotate(-14deg)`, opacity: .3 },
  ], { duration: 520, easing: 'cubic-bezier(.45,0,.2,1)' });
  a.onfinish = () => { ghost.remove(); bin.classList.remove('bump'); void bin.offsetWidth; bin.classList.add('bump'); };
}
function restoreCard(t) {
  delete t.deletedAt;
  window.api.trashTask(t.id, false); render();
}
function purgeCards(list) {
  list = list.filter(t => t.deletedAt && !isActive(t)); // 휴지통에 있는 것만 영구히 지운다
  if (!list.length) return;
  const ids = new Set(list.map(t => t.id));
  taskList = taskList.filter(x => !ids.has(x.id));
  for (const id of ids) delete els[id];
  window.api.removeTask([...ids]);
  render();
}

// 하단 색점: 그 색 라벨만 보기(다시 누르면 해제)
function buildLabels() {
  const bar = $('labels'); bar.innerHTML = '';
  for (const c of LABELS.slice(1)) {
    const d = document.createElement('span');
    d.className = 'dot'; d.style.background = c; d.title = '이 색만 보기';
    if (activeLabel === c) d.style.outline = '2px solid var(--ink)';
    d.onclick = () => { activeLabel = activeLabel === c ? null : c; buildLabels(); render(); };
    bar.appendChild(d);
  }
}
buildLabels();
function mkBtn(icon, title, onclick) { // icon: ICON 이름이면 선 아이콘, 아니면 글자 버튼(예: '본문')
  const b = document.createElement('button');
  b.className = 'act';
  if (ICON[icon]) b.innerHTML = ICON[icon]; else b.textContent = icon;
  b.title = title; b.onclick = onclick;
  if (b.setAttribute) b.setAttribute('aria-label', title);
  return b;
}
// ── 마우스를 올리면 미리 재생: 썸네일에 0.4초 머물면 소리 없이 반복 재생하고, 떼면 멈추고 그림으로 돌아간다 ──
// 받은 영상 파일만 내 컴퓨터에서 튼다. 담아 둔 링크는 사이트 플레이어가 처음 몇 초 제목·로고를 덮어 미리보기로 맞지 않아 뺐다
// (눌러서 작은 창으로 보면 된다). 한 번에 하나만 틀고, 설정에서 끌 수 있으며, '애니메이션 줄이기'를 켜 두면 틀지 않는다.
const HOVER_DELAY = 400;
const HOVER_FILE = /\.(mp4|webm|mov|m4v)$/i;
let hoverTimer = 0, hoverEl = null, hoverSeq = 0;
const hoverSrc = (t) => (t.file && HOVER_FILE.test(t.file) ? toFileUrl(t.file) : null);
function stopHover() {
  hoverSeq++; // 기다리던 재생도 취소된다
  globalThis.clearTimeout?.(hoverTimer);
  if (hoverEl) { hoverEl.remove?.(); hoverEl = null; }
}
function armHover(th, t) {
  stopHover();
  if (picking || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const src = hoverSrc(t); if (!src) return;
  const my = hoverSeq;
  hoverTimer = globalThis.setTimeout?.(async () => {
    const s = await window.api.getSettings().catch(() => ({}));
    if (my !== hoverSeq || s.hoverPlay === false) return; // 그새 마우스를 뗐거나 설정에서 껐다
    const el = document.createElement('video');
    el.className = 'hoverplay';
    el.muted = true; el.loop = true; el.autoplay = true; el.playsInline = true;
    el.addEventListener('playing', () => el.classList?.add('on')); // 첫 장면이 나오면 서서히 드러낸다
    el.addEventListener('error', stopHover); // 이 컴퓨터에서 못 트는 형식이면 그림 그대로
    el.src = src;
    th.appendChild(el); hoverEl = el;
  }, HOVER_DELAY);
}

// ── 알림 한 줄: 화면 아래에 잠깐 떴다가 사라진다. 버튼 하나(되돌리기 등)를 달 수 있다 ──
let toastTimer = 0;
function toast(msg, action, ms = 5000) {
  const el = $('toast'); if (!el) return;
  el.innerHTML = '';
  const span = document.createElement('span'); span.textContent = msg; el.appendChild(span);
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { hideToast(); action.run(); };
    el.appendChild(b);
  }
  el.hidden = false;
  el.classList?.remove('show'); void el.offsetWidth; el.classList?.add('show');
  globalThis.clearTimeout?.(toastTimer);
  toastTimer = globalThis.setTimeout?.(hideToast, ms);
}
function hideToast() { const el = $('toast'); if (el) el.hidden = true; }

// ── 메모: 카드 아래 한 줄. 연필을 누르면 그 자리에서 고치고 Enter로 저장, Esc로 취소 ──
let noteEdit = null; // 지금 고치는 메모 { t, input, finish, hold, composing, redraw }
function mountNote(box) {
  box.hidden = false;
  if (noteEdit.input.parentNode === box) return; // 이미 그 자리에 있으면 떼지 않는다(한글 조합이 끊긴다)
  if (box.replaceChildren) box.replaceChildren(noteEdit.input); else box.appendChild(noteEdit.input);
}
// 카드를 다시 그리는 동안 쓰던 메모를 지킨다: 칸이 잠깐 떨어지며 나는 blur는 무시하고, 다 그린 뒤 커서를 되돌린다.
function keepNote(draw) {
  const ed = noteEdit;
  if (!ed || ed.hold) return draw();
  if (ed.composing) { ed.redraw = true; return; } // 한글을 조합하는 중에 칸을 옮기면 글자가 갈라진다. 조합이 끝나면 그린다
  const { selectionStart: a, selectionEnd: b } = ed.input, focused = document.activeElement === ed.input;
  ed.hold = true;
  try { draw(); } finally { ed.hold = false; }
  if (!els[ed.t.id]) ed.finish(true); // 탭·검색 때문에 카드가 안 보이게 됐으면 쓰던 데까지 저장한다
  else if (focused) { ed.input.focus?.(); ed.input.setSelectionRange?.(a, b); }
}
function noteBtn(li, t) { return mkBtn('note', t.note ? '메모 고치기' : '메모 달기', () => editNote(li, t)); }
function editNote(li, t) {
  noteEdit?.finish(true); // 다른 카드의 메모를 쓰던 중이면 먼저 저장
  const box = li.querySelector('.note');
  const input = document.createElement('input');
  input.className = 'noteedit'; input.value = t.note || ''; input.maxLength = 200;
  input.placeholder = '메모 · Enter로 저장 · Esc로 취소';
  let done = false;
  const ed = { t, input, hold: false, composing: false, redraw: false };
  const finish = (save, light) => {
    if (done) return; done = true;
    noteEdit = null;
    if (save) { t.note = input.value.trim(); window.api.setTaskNote(t.id, t.note); }
    if (ed.redraw) return render();
    const card = els[t.id] || li;
    if (!light) return fillCard(card, t);
    // 다른 버튼을 누르느라 칸을 벗어났다. 버튼을 새로 만들면 그 클릭이 사라지므로 메모 글자만 바꾼다
    const n = card.querySelector('.note'); n.textContent = t.note || ''; n.hidden = !t.note;
  };
  ed.finish = finish;
  input.addEventListener('compositionstart', () => { ed.composing = true; });
  input.addEventListener('compositionend', () => { ed.composing = false; if (ed.redraw && !done) { ed.redraw = false; render(); } });
  input.onkeydown = (e) => { e.stopPropagation?.(); if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
  input.onblur = () => { if (!ed.hold) finish(true, true); };
  input.onclick = (e) => e.stopPropagation?.();
  noteEdit = ed;
  mountNote(box);
  input.focus?.();
  return { finish, input };
}

// ── 고르기: 카드를 눌러 여러 개 고른 뒤 아래 막대에서 한 번에 받거나 휴지통에 넣는다 ──
function setPicking(on) {
  picking = !!on; stopHover();
  if (!picking) picked.clear();
  setView(view); render();
}
function togglePick(li, t) {
  if (picked.has(t.id)) picked.delete(t.id); else picked.add(t.id);
  li.classList?.toggle('picked', picked.has(t.id));
  renderBulk();
}
function renderBulk() {
  const btn = $('pickbtn');
  if (btn) { btn.textContent = picking ? '고르기 끝' : '고르기'; btn.classList?.toggle('on', picking); }
  const bar = $('bulkbar'); if (!bar) return;
  bar.hidden = !picking;
  if (!picking) return;
  bar.innerHTML = '';
  const sel = taskList.filter(t => picked.has(t.id) && els[t.id]); // 지금 화면에 보이는 것만(다른 탭·검색에 가려진 건 빼고)
  const info = document.createElement('span');
  info.className = 'bulkinfo';
  info.textContent = sel.length ? `${sel.length}개 고름` : '카드를 눌러 고르세요';
  bar.appendChild(info);
  const add = (label, run, cls, off) => {
    const b = document.createElement('button');
    b.className = 'bulkbtn' + (cls ? ' ' + cls : ''); b.textContent = label;
    b.disabled = !!off; b.onclick = run; bar.appendChild(b); return b;
  };
  const shown = Object.keys(els);
  add(shown.length && shown.every(id => picked.has(id)) ? '모두 풀기' : '보이는 것 모두', () => {
    if (shown.every(id => picked.has(id))) picked.clear(); else for (const id of shown) picked.add(id);
    render();
  }, '', !shown.length);
  if (stab === 'trash') {
    add('되살리기', () => restoreMany(sel), '', !sel.length);
    add('영구히 지우기', () => {
      if (confirm(`고른 기록 ${sel.length}개를 영구히 지울까요?\n받은 파일은 지우지 않아요.`)) { picked.clear(); purgeCards(sel); }
    }, 'danger', !sel.length);
  } else {
    const can = sel.filter(t => !t.deletedAt && !isActive(t) && t.status !== 'done');
    add(can.length ? `받기 ${can.length}` : '받기', () => { picked.clear(); startMany(can); render(); }, 'primary', !can.length);
    const bin = sel.filter(t => !isActive(t));
    add('휴지통으로', () => trashMany(bin), 'danger', !bin.length);
  }
}

// ── 정리하기: 오래 둔 기록부터 한 장씩 크게 보며 그대로 둘지, 받을지, 휴지통에 넣을지 고른다 ──
const when = (t) => Date.parse(t.at || '') || 0;
let tidyList = [], tidyAt = 0, tidyTrashed = [], tidyOpen = false;
function tidyCandidates() {
  const tab = STABS.find(s => s.key === stab) || STABS[0];
  if (!tab.has) return [];
  return live().filter(t => tab.has(t) && !isActive(t)).sort((a, b) => when(a) - when(b));
}
function openTidy(list, title) {
  if (!list.length) { toast('정리할 기록이 없어요'); return; }
  tidyList = list.slice(); tidyAt = 0; tidyTrashed = []; tidyOpen = true; // 열 때의 순서를 그대로 쓴다(지워도 흔들리지 않게)
  $('tidy-title').textContent = title || '정리하기';
  showTidy();
  const d = $('tidy');
  if (!d.open) d.showModal?.();
}
function agoText(t) {
  const w = when(t); if (!w) return '';
  const d = Math.floor((Date.now() - w) / 86400000);
  return d >= 1 ? `${d}일 전에 넣음` : '오늘 넣음';
}
function showTidy() {
  const t = tidyList[tidyAt];
  if (!t) { closeTidy(); return; }
  $('tidy-step').textContent = `${tidyAt + 1} / ${tidyList.length}`;
  const box = $('tidy-card');
  box.innerHTML = `<div class="thumb">${thumbHtml(t)}</div><div class="tt"></div><div class="meta"></div><div class="note" hidden></div>`;
  box.querySelector('.tt').textContent = titleOf(t);
  box.querySelector('.meta').textContent = [siteOf(t.url), STATUS_TEXT[t.status] || '', agoText(t)].filter(Boolean).join(' · ');
  const n = box.querySelector('.note'); n.textContent = t.note || ''; n.hidden = !t.note;
  $('tidy-get').hidden = !(t.status === 'saved' || t.status === 'canceled' || t.status === 'paused' || isNeed(t));
}
function tidyNext() { tidyAt++; showTidy(); }
function tidyTrash() {
  const t = tidyList[tidyAt]; if (!t) return;
  if (isActive(t) || t.deletedAt) return tidyNext(); // 정리하는 사이 받기 시작한 작업은 건드리지 않는다
  t.deletedAt = Date.now(); window.api.trashTask(t.id, true); tidyTrashed.push(t);
  tidyNext();
}
function tidyGet() { const t = tidyList[tidyAt]; if (t) startOne(t); tidyNext(); }
function finishTidy() {
  if (!tidyOpen) return;
  tidyOpen = false; render();
  const list = tidyTrashed; tidyTrashed = [];
  if (list.length) toast(`${list.length}개를 휴지통으로 옮겼어요`, { label: '되돌리기', run: () => restoreMany(list) });
}
function closeTidy() { const d = $('tidy'); if (d.open) d.close?.(); finishTidy(); }

// ── 다시 알림: 담아 두고 일주일 넘게 안 받은 링크가 있으면 하루 한 번 알려 준다 ──
const REVISIT_DAYS = 7;
function revisitCheck() {
  const today = new Date().toLocaleDateString('sv'); // 내 컴퓨터 날짜(YYYY-MM-DD)
  if (localStorage.getItem('revisitDay') === today) return false;
  const old = live().filter(t => t.status === 'saved' && when(t) && Date.now() - when(t) > REVISIT_DAYS * 86400000);
  if (!old.length) return false;
  localStorage.setItem('revisitDay', today);
  old.sort((a, b) => when(a) - when(b));
  toast(`담아 두고 ${REVISIT_DAYS}일 넘게 안 받은 링크가 ${old.length}개 있어요`, { label: '하나씩 보기', run: () => openTidy(old, '다시 보기') }, 9000);
  return true;
}

// ── 새 버전 소식: 업데이트하면 한 번 알려 주고, 위쪽 버전 글자를 누르면 언제든 다시 본다 ──
const NEWS = [
  { v: '0.8.5', items: [
    '유튜브 긴 영상을 여러 조각으로 나눠 훨씬 빨리 받아요',
    '받는 중 카드에 채널 이름과 지금 받는 영상, 몇 번째인지, 받은 용량이 보여요',
    '받다가 잠시 멈추고 나중에 이어 받을 수 있어요',
    '받는 중에도 폴더를 열고 링크를 복사할 수 있어요',
  ] },
  { v: '0.8.4', items: [
    '유튜브가 받기를 막으면 다른 방법으로 알아서 다시 받아요',
    '모음에서 영상 장면과 본문 앞부분이 미리 보여요',
    'Threads·X·텔레그램 영상 카드에도 썸네일이 붙어요',
    '다크모드: 위쪽 달 버튼이나 설정의 [화면 색]에서 바꿔요',
  ] },
  { v: '0.8.3', items: [
    '새로 바뀐 X 화면에서도 로그인 없이 공개 글을 받아요',
    'Threads 프로필 받기가 멈추던 문제를 고쳤어요',
    'Threads 글에 붙은 인스타그램 릴스도 받아요',
    '받는 중에 취소하면 바로 멈춰요',
    '큰 파일이 끊기면 받은 데서부터 이어 받아요',
    '저장한 로그인이 지워질 수 있던 문제를 고쳤어요',
    '메모를 쓰다가 다른 버튼을 눌러도 한 번에 눌려요',
  ] },
  { v: '0.8.2', items: [
    '받는 중이거나 대기 중에 앱을 꺼도 다시 켜면 이어서 받아요',
    '여러 기록을 휴지통에 넣거나 지울 때 훨씬 빨라졌어요',
    '메모를 쓰는 중에 목록이 바뀌어도 쓰던 글이 남아요',
    '앱을 며칠씩 켜 두어도 새 버전을 하루 한 번 확인해요',
    'Threads에서 사진을 크게 본 주소(/media)도 받아요',
  ] },
  { v: '0.8.1', items: [
    '특수한 링크로 앱 안에서 스크립트가 실행될 수 있던 문제를 막았어요',
    '고르기에서 안 보이는 기록까지 지워질 수 있던 문제를 고쳤어요',
    '기록 파일을 잠깐 못 읽었을 때 기록이 비워질 수 있던 문제를 고쳤어요',
  ] },
  { v: '0.8.0', items: [
    '받은 영상의 썸네일에 마우스를 올리면 소리 없이 미리 재생돼요(설정에서 끌 수 있어요)',
    '기록을 지우면 아래 알림의 [되돌리기]로 바로 되살려요',
    '[고르기]로 여러 기록을 골라 한 번에 받거나 휴지통에 넣어요',
    '[정리하기]로 오래된 기록부터 한 장씩 크게 보며 정리해요',
    '담아 두고 일주일 넘게 안 받은 링크를 하루 한 번 알려 줘요',
    '기록마다 메모를 달 수 있고, 메모로도 찾아요',
    '그림이 없는 기록에는 사이트 아이콘을 보여 줘요',
    '위쪽 버전 글자를 누르면 바뀐 점을 다시 볼 수 있어요',
  ] },
  { v: '0.7.0', items: [
    '상태 탭(전체·담아 둠·받는 중·확인 필요·받음)과 30일 휴지통',
    '목록·썸네일·카드 세 가지 보기',
    '받는 중 막대, 다 받으면 체크, 지우면 휴지통으로 날아가기',
    '링크 복사와 검색 형광펜',
  ] },
];
const verParts = (v) => String(v || '').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
function verCmp(a, b) {
  const x = verParts(a), y = verParts(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}
const appVersion = () => String($('app-version')?.textContent || '').trim().replace(/^v/, '');
function openNews() {
  const box = $('news-list'); box.innerHTML = '';
  for (const n of NEWS.filter(n => verCmp(n.v, appVersion()) <= 0)) {
    const sec = document.createElement('section');
    const h = document.createElement('h4'); h.textContent = 'v' + n.v; sec.appendChild(h);
    const ul = document.createElement('ul');
    for (const it of n.items) { const li = document.createElement('li'); li.textContent = it; ul.appendChild(li); }
    sec.appendChild(ul); box.appendChild(sec);
  }
  localStorage.setItem('seenVersion', appVersion());
  $('news').showModal?.();
}
function newsCheck(hasHistory) {
  const cur = appVersion(), seen = localStorage.getItem('seenVersion');
  if (!cur || seen === cur) return false;
  localStorage.setItem('seenVersion', cur);
  if (!seen && !hasHistory) return false; // 처음 설치: 알릴 '바뀐 점'이 없다
  if (!NEWS.some(n => n.v === cur)) return false;
  // 버전 끝 숫자에 따라 "로/으로"가 달라지므로(0.8.0은 "영"이라 "으로") 조사 없는 문장으로 쓴다
  toast(`v${cur} 업데이트를 마쳤어요`, { label: '바뀐 점 보기', run: openNews }, 9000);
  return true;
}

// 링크 복사: 누른 자리에서 아이콘이 체크로 돌고 '복사됨'으로 바뀐다(따로 알림을 띄우지 않는다).
function copyBtn(t) {
  const b = mkBtn('link', '링크 복사', async () => {
    try { await navigator.clipboard.writeText(t.url); } catch { return; } // 실제로 복사됐을 때만 바뀐다
    b.innerHTML = ICON.check; b.title = '복사됨'; b.classList.add('copied');
    globalThis.clearTimeout?.(b._t);
    b._t = setTimeout(() => { b.innerHTML = ICON.link; b.title = '링크 복사'; b.classList.remove('copied'); }, 1400);
  });
  return b;
}
// 찾는 말에 형광펜을 칠한다. 글자는 늘 글자로만 넣는다(주소·제목에 HTML이 섞여도 안전).
function markText(el, text, q) {
  el.textContent = text;
  q = String(q || '').trim();
  if (!q || !el.replaceChildren) return;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return;
  const m = document.createElement('mark'); m.textContent = text.slice(i, i + q.length);
  el.replaceChildren(text.slice(0, i), m, text.slice(i + q.length));
}
// 받는 % 숫자를 한 번에 건너뛰지 않고 부드럽게 올린다.
function tweenPct(li, to, extra) {
  const el = li.querySelector('.statusText');
  const from = li._shownPct ?? to;
  const show = (p) => { li._shownPct = p; el.textContent = `받는 중 ${Math.round(p)}%` + (extra ? ' · ' + extra : ''); };
  if (typeof requestAnimationFrame !== 'function' || to <= from) return show(to);
  cancelAnimationFrame(li._raf);
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 400);
    show(from + (to - from) * (1 - (1 - k) ** 3));
    if (k < 1) li._raf = requestAnimationFrame(step);
  };
  li._raf = requestAnimationFrame(step);
}

// ── 진행 섬 · 확인 필요 · 메뉴바 팝업에 상태 알리기 ──
// 상태는 목록 위 탭(받는 중·확인 필요…)과 메뉴바 팝업이 보여 준다. 휴지통에 넣은 카드는 어디에도 세지 않는다.
const isActive = (t) => t.status === 'downloading' || t.status === 'queued';
const isNeed = (t) => t.status === 'partial' || t.status === 'fail';
// 이어 받을 수 있는 사이트에만 [잠시 멈추기]를 단다. Threads·X·텔레그램은 처음부터 다시 읽어야 해서 뺐다.
const canPause = (t) => !/(^|\.)(threads\.(net|com)|x\.com|twitter\.com|t\.me)$/i.test(siteOf(t.url));
const listText = (t) => `${t._item.group ? t._item.group + ' ' : ''}${t._item.index} / ${t._item.total}`;
function fmtSpeed(s) { // yt-dlp의 1.60MiB/s를 용량과 같은 단위(MB)로
  const m = String(s || '').match(/^([\d.]+)\s*([KMG]?)i?B\/s$/i);
  return m ? fmtSize(m[1] * 1024 ** ' KMG'.indexOf(m[2].toUpperCase() || ' ')) + '/s' : s || '';
}
function progressText(t) {
  if (t.status === 'queued') return '대기 중';
  if (t._profile?.message) return t._profile.message;
  if (t._waiting) return '도구 설치를 기다리는 중';
  if (inList(t)) return [listText(t), t._item.pct ? `이 영상 ${Math.round(t._item.pct)}%` : '', t._speed].filter(Boolean).join(' · ');
  if (t._pct) return `받는 중 ${t._pct}%` + (t._speed ? ' · ' + t._speed : '');
  return t.count ? `받는 중 · ${t.count}개` : t._item ? '받는 중' : '읽는 중…';
}
// ── 상태 탭: 카드는 목록 한 곳에만 있고, 탭은 무엇을 볼지만 정한다 ──
const live = () => taskList.filter(t => !t.deletedAt);
const STABS = [
  { key: 'all', name: '전체', has: () => true },
  { key: 'saved', name: '담아 둠', has: (t) => t.status === 'saved' },
  { key: 'active', name: '받는 중', has: (t) => isActive(t) || t.status === 'paused' },
  { key: 'need', name: '확인 필요', has: isNeed },
  { key: 'done', name: '받음', has: (t) => t.status === 'done' },
  { key: 'trash', name: '휴지통', has: null }, // 휴지통은 지운 카드만
];
let stab = STABS.some(s => s.key === localStorage.getItem('stab')) ? localStorage.getItem('stab') : 'all';
function tabCount(s) { return s.has ? live().filter(s.has).length : taskList.length - live().length; }
function setTab(key) { stab = key; localStorage.setItem('stab', key); picked.clear(); render(); }
function renderTabs() {
  const bar = $('stabs'); if (!bar) return;
  bar.innerHTML = '';
  for (const s of STABS) {
    const n = tabCount(s);
    if (s.key === 'trash' && !n && stab !== 'trash') continue; // 빈 휴지통은 탭도 숨긴다
    const b = document.createElement('button');
    b.className = 'stab k-' + s.key + (stab === s.key ? ' on' : '') + (s.key === 'need' && n ? ' warn' : '');
    b.setAttribute?.('role', 'tab'); b.setAttribute?.('aria-selected', String(stab === s.key));
    b.innerHTML = `<span></span><b class="num">${n}</b>`;
    b.querySelector('span').textContent = s.name;
    b.onclick = () => setTab(s.key);
    bar.appendChild(b);
  }
  const tb = $('tidybtn'); if (tb) tb.hidden = stab === 'trash';
  const empty = $('emptytrash');
  if (empty) {
    empty.hidden = stab !== 'trash' || !tabCount(STABS.at(-1));
    empty.onclick = () => {
      const bin = taskList.filter(t => t.deletedAt);
      if (bin.length && confirm(`휴지통의 기록 ${bin.length}개를 영구히 지울까요?\n받은 파일은 지우지 않아요.`)) purgeCards(bin);
    };
  }
}
// 새로 넣은 작업이 지금 탭에서 안 보이면 볼 수 있는 탭으로 옮긴다.
// 지금은 '전체'로 옮긴다(새 작업과 다른 기록을 함께 볼 수 있게).
function followNew(t) {
  const s = STABS.find(x => x.key === stab);
  if (s && s.has && s.has(t)) return; // 지금 탭에서 보이면 그대로 둔다
  stab = 'all'; localStorage.setItem('stab', stab);
}
function needText(t) {
  if (t.needsLogin) return '로그인이 필요해요';
  if (t.status === 'partial') return '일부만 받았어요' + (t.summary ? ' · ' + t.summary : '');
  return t.error ? String(t.error).split(/\r?\n/)[0].slice(0, 120) : '받지 못했어요';
}
function cancelTask(t) {
  if (t.status === 'downloading') window.api.cancelJob(t.id);
  else if (t.status === 'queued') {
    window.api.cancelJob(t.id); // 화면을 새로 고친 직후엔 화면만 '대기'고 실제로는 받는 중일 수 있다
    t.status = 'canceled'; putTasks([t]); if (els[t.id]) fillCard(els[t.id], t); else refreshSide();
  }
}
async function loginThenRetry(t) {
  const typed = $('url').value;
  $('url').value = t.url; // 그 작업의 사이트 로그인 창을 연다
  const opened = $('instalogin').onclick(); // 주소는 부르는 순간 읽는다
  $('url').value = typed; // 바로 되돌려, 로그인 창이 열린 동안 쓴 글을 덮지 않는다
  const r = await opened;
  if (r && r.ok && $('usecookie').checked) startOne(t); // 로그인이 실제로 됐을 때만 다시 받는다
}
let lastPublish = 0, publishTimer = 0;
function publishState(force) { // 메뉴바 팝업·아이콘이 볼 요약. 자주 오는 진행률은 0.25초에 한 번만.
  const bridge = window.api; // 선택 기능: 없으면(예전 preload) 조용히 넘어간다
  if (typeof bridge.publishState !== 'function') return;
  const now = Date.now();
  if (!force && now - lastPublish < 250) { // 버리지 않고 잠시 뒤 한 번 보낸다(마지막 변화를 놓치면 팝업이 옛 상태로 남는다)
    publishTimer ||= setTimeout(() => { publishTimer = 0; publishState(true); }, 250);
    return;
  }
  lastPublish = now;
  const pick = (t) => ({ id: t.id, url: t.url, title: titleOf(t), site: siteOf(t.url), status: t.status,
    pct: t._pct || 0, text: isActive(t) ? progressText(t) : isNeed(t) ? needText(t) : '', needsLogin: !!t.needsLogin,
    thumb: isLive(t) && HTTPS_IMG.test(t._item?.thumb || '') ? t._item.thumb : t.thumb && IMG_RE.test(t.thumb) ? toFileUrl(t.thumb) : null, file: t.file || t.documentFile || null,
    count: t.count || 0, isText: !!t.documentFile && !t.thumb });
  const weekAgo = now - 7 * 86400000;
  const all = live();
  const recent = all.filter(t => t.status === 'done' || t.status === 'partial')
    .sort((a, b) => (b._seq || 0) - (a._seq || 0));
  // 받는 중인 작업을 앞에 둔다(대기 작업이 많아도 아이콘·팝업이 진행률을 놓치지 않게)
  const act = all.filter(isActive).sort((a, b) => (a.status === 'downloading' ? 0 : 1) - (b.status === 'downloading' ? 0 : 1));
  bridge.publishState({
    active: act.slice(0, 3).map(pick),
    activeCount: act.length,
    needs: all.filter(isNeed).slice(0, 4).map(pick),
    needCount: all.filter(isNeed).length,
    recent: recent.slice(0, 6).map(pick),
    week: recent.filter(t => !t.at || Date.parse(t.at) >= weekAgo).reduce((s, t) => s + (t.count || 1), 0),
  });
}
function refreshSide(force) { renderTabs(); if (picking) renderBulk(); publishState(force); }

// 정렬 + 검색 반영해 목록 전체 다시 그림
function render() { keepNote(drawList); }
function drawList() {
  stopHover(); // 카드를 새로 그리면 재생 중이던 미리보기도 함께 사라진다
  const q = $('filter').value.trim().toLowerCase();
  const sort = $('sort').value;
  const tab = STABS.find(s => s.key === stab) || STABS[0];
  let list = taskList.filter(t => (tab.has ? !t.deletedAt && tab.has(t) : !!t.deletedAt)
    && (!q || t.url.toLowerCase().includes(q) || titleOf(t).toLowerCase().includes(q) || String(t.note || '').toLowerCase().includes(q)) && (activeLabel == null || t.label === activeLabel));
  const rank = { downloading: 0, queued: 1, paused: 1.5, partial: 2, fail: 3, canceled: 4, saved: 5, done: 6 };
  list.sort((a, b) => sort === 'title' ? titleOf(a).localeCompare(titleOf(b), 'ko')
    : sort === 'site' ? siteOf(a.url).localeCompare(siteOf(b.url))
    : sort === 'status' ? (rank[a.status] - rank[b.status])
    : tab.key === 'trash' ? (b.deletedAt - a.deletedAt) // 휴지통은 방금 지운 것부터
    : (b._seq - a._seq)); // recent
  tasksEl.innerHTML = '';
  els = {}; // 화면에 있는 카드만 다시 등록 (지운 카드 참조가 안 쌓이게)
  for (const t of list) {
    const li = document.createElement('li');
    li.innerHTML = cardHtml(t);
    paintCard(li, t);
    tasksEl.appendChild(li);
    els[t.id] = li;
  }
  $('count').textContent = `${live().length}개`;
  const empty = $('tasks-empty');
  if (empty) {
    empty.hidden = !!list.length;
    empty.textContent = !live().length && tab.key === 'all' ? '링크를 붙여넣고 [받기]를 누르면 여기에 쌓여요. 받지 않고 [담기]만 해 두면 작은 창으로 바로 볼 수 있어요.'
      : q || activeLabel != null ? '찾는 기록이 없어요'
      : { saved: '담아 둔 링크가 없어요', active: '받는 중인 작업이 없어요', need: '확인할 게 없어요', done: '아직 받은 게 없어요', trash: '휴지통이 비었어요' }[tab.key] || '기록이 없어요';
  }
  refreshSide(true);
  renderBulk();
}
$('sort').onchange = render;
$('filter').oninput = render;

// ── 다운로드 실행 ──
// 대기열: 동시에 parallel개(설정, 기본 1)만 받고 나머지는 '대기 중'으로 줄 세운다.
let seq = 1;
const queue = []; let running = 0;
async function pump() {
  if (!queue.length) return;
  let max;
  try {
    max = (await window.api.getSettings()).parallel || 1;
  } catch {
    // 설정을 읽지 못하면 시작할 수 없다. 대기 표시로 남기지 않고 다시 시도할 수 있게 마감한다.
    const stuck = queue.splice(0).filter(t => t.status === 'queued');
    for (const t of stuck) {
      t.status = 'fail';
      t.error = '설정을 불러오지 못했습니다. 앱 연결을 확인한 뒤 다시 받기를 눌러 주세요.';
      if (els[t.id]) fillCard(els[t.id], t);
    }
    putTasks(stuck);
    return;
  }
  while (running < max && queue.length) {
    const t = queue.shift();
    if (t.status !== 'queued') continue; // 대기 중에 취소된 작업은 건너뜀
    running++;
    runOne(t).finally(() => { running--; pump(); });
  }
}
// 대기열의 변화를 바로 기록에 남긴다(앱이 꺼져도 다시 켜면 이어서 받게). 못 적어도 받기는 계속한다.
function putTasks(list) {
  window.api.putTasks?.(list.map(t => ({ id: t.id, url: t.url, mode: t.mode, status: t.status, error: t.error, extra: t.extra })))?.catch?.(() => {});
}
function startOne(t) { startMany([t]); } // 새 작업·다시 받기 → 대기열에 넣는다
function startMany(list) { // 여러 개여도 기록은 한 번만 쓴다(하나씩 보내면 개수만큼 기록 파일 전체를 다시 쓴다)
  list = list.filter(t => !isActive(t) && !t.deletedAt);
  if (!list.length) return;
  const resumed = list.filter(t => t.status === 'paused'); // 멈췄던 것은 줄 맨 앞에서 이어 받는다
  for (const t of list) {
    if (t.status !== 'paused') t._item = t._last = null;
    t.status = 'queued'; t.count = 0; t.bytes = 0; t._pct = 0;
    // 다시 받기를 시작하면 지난 작업의 안내를 지운다.
    t.summary = ''; t._profile = null; t.error = ''; t.needsLogin = false;
    t.documentFile = null; t.textCount = null; t.mediaCount = null;
  }
  if (list.length === 1 && els[list[0].id]) fillCard(els[list[0].id], list[0]); else render();
  putTasks(list);
  queue.unshift(...resumed); queue.push(...list.filter(t => !resumed.includes(t))); pump();
}
async function runOne(t) {
  t.status = 'downloading';
  if (els[t.id]) fillCard(els[t.id], t);
  const thumbnail = $('thumb').checked;
  const useCookie = $('usecookie').checked;
  const r = await window.api.download(t.id, t.url, t.mode, useCookie, thumbnail, t.extra)
    .catch(() => ({ ok: false, count: 0, bytes: 0 })); // IPC까지 죽어도 카드는 실패로 마감
  t.status = r.canceled ? (r.paused ? 'paused' : 'canceled') : r.ok ? 'done' : (r.count > 0 ? 'partial' : 'fail');
  if (t.status === 'done') t._justDone = true;
  t._waiting = false; t._speed = '';
  t.at = new Date().toISOString(); // 받은 때로 바꾼다(기록 파일과 같게)
  t.count = r.count; t.bytes = r.bytes; t.error = r.error; t.needsLogin = !!r.needsLogin;
  t.documentFile = r.documentFile || null; t.textCount = r.textCount ?? null; t.mediaCount = r.mediaCount ?? null;
  // 수집이 끝난 이유 등 엔진의 결과 안내를 완료 카드에도 남긴다.
  t.summary = typeof r.summary === 'string' ? r.summary : '';
  if (r.needsLogin) { // 로그인이 필요해 보이면 [🔑 로그인] 버튼을 깜빡여 알려준다
    const lb = $('instalogin'); lb.classList.remove('pulse'); void lb.offsetWidth; lb.classList.add('pulse');
  }
  if (r.thumb) t.thumb = r.thumb; // 새 정보가 없으면 기존 썸네일·파일 유지 ('다시 받기'가 카드를 비우지 않게)
  if (r.file) t.file = r.file;
  redrawCard(t); // 방금 받은 썸네일도 바로 보이게
  refreshSide(true);
  if (t.status === 'done' && (await window.api.getSettings().catch(() => ({}))).autoRemove) removeCard(t, true); // 설정: 완료 자동 제거(알림 없이)
}
function addTasks(urls, mode) {
  const tasks = urls.map((url) => ({ id: crypto.randomUUID(), url, mode, status: 'queued', count: 0, bytes: 0, thumb: null, _pct: 0, _seq: seq++ }));
  taskList.unshift(...tasks);
  putTasks(tasks);
  queue.push(...tasks);
  followNew(tasks[0]);
  render();
  pump();
}
// 야스 계열 목록 페이지 판별: _Action=items(영상)면 아님, 다른 _Action이나 사이트 대문이면 목록.
function isYasListing(url) {
  try {
    const u = new URL(url);
    if (!/^yasyadong\d*\.tv$/i.test(u.hostname.replace(/^www\./, ''))) return false;
    const action = (u.searchParams.get('_Action') || '').toLowerCase();
    if (action === 'items') return false;   // 영상 페이지 자체
    if (action) return true;                // index/hot/best/actors/검색 등 목록
    return u.pathname === '/' && !u.search; // 사이트 대문
  } catch { return false; }
}
async function enqueueUrls(urls, mode) {
  const plain = urls.filter(u => !isYasListing(u));
  if (plain.length) addTasks(plain, mode); // 한꺼번에 넣어 기록 쓰기와 화면 그리기를 한 번씩만 한다
  for (const url of urls) {
    if (isYasListing(url)) {
      const list = await window.api.expandListing(url).catch(() => []);
      if (list.length) { addTasks(list, mode); continue; }
      alert('사이트 연결이 제한되어 목록을 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
    }
  }
}
async function start() {
  const words = $('url').value.split(/\s+/).map(s => s.trim()).filter(Boolean);
  const urls = words.filter(u => /^https?:\/\/\S+$/i.test(u));
  if (!urls.length) { if (words.length) toast('http로 시작하는 링크를 넣어 주세요'); return; }
  const mode = $('mode').value;
  $('url').value = '';
  await enqueueUrls(urls, mode);
}
$('go').onclick = start;

// ── 담기: 받지 않고 링크만 남긴다. 제목·썸네일은 앱이 읽어 온다 ──
function keepLinks() {
  const urls = $('url').value.split(/\s+/).map(s => s.trim()).filter(u => /^https?:\/\/\S+$/i.test(u));
  if (!urls.length) return;
  $('url').value = '';
  for (const url of urls) {
    const old = taskList.find(x => x.url === url && x.status === 'saved');
    if (old) { if (old.deletedAt) restoreCard(old); continue; } // 이미 담아 둔 링크(휴지통에 있었으면 되살린다)
    const t = { id: crypto.randomUUID(), url, mode: 'auto', status: 'saved', count: 0, bytes: 0, thumb: null, _pct: 0, _seq: seq++, at: new Date().toISOString() };
    taskList.unshift(t); followNew(t);
    window.api.saveLink(t.id, url).then((m) => {
      if (!m || !(t.status === 'saved' || isActive(t))) return; // 담자마자 받아도 제목·그림은 붙인다(기록 규칙과 같게)
      Object.assign(t, { title: m.title || null, thumbUrl: m.thumb || null, playUrl: m.playUrl || null });
      redrawCard(t);
    }).catch(() => {});
  }
  render();
}
$('keep').onclick = keepLinks;

// ── 작은 창(PiP)으로 보기: 지금 목록에서 볼 수 있는 것들을 ←/→로 넘겨 본다 ──
// 작은 창은 200개까지만 받는다. 누른 것이 꼭 들어가게 그 앞뒤로 잘라 보낸다.
const PIP_MAX = 200;
function openPipAt(items, i) {
  const from = Math.max(0, Math.min(i - PIP_MAX / 2, items.length - PIP_MAX));
  return window.api.openPip(items.slice(from, from + PIP_MAX), i - from).catch(() => false);
}
function previewItem(t) {
  return { id: t.id, url: t.url, playUrl: t.playUrl || null, file: t.file && VID_RE.test(t.file) ? t.file : null,
    title: titleOf(t), canDownload: t.status === 'saved' };
}
async function openPreview(t) {
  const visible = [...tasksEl.children].map(li => taskList.find(x => els[x.id] === li)).filter(x => x && canPlay(x) && x.status !== 'downloading' && x.status !== 'queued');
  const list = visible.includes(t) ? visible : [t];
  const ok = await openPipAt(list.map(previewItem), list.indexOf(t));
  if (!ok) alert('이 링크는 작은 창에서 재생할 수 없어요.');
}
$('url').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); start(); }
});

// 진행률 이벤트(살아있는 작업 카드 갱신)
// 목록이면 막대는 전체에서 얼마나 왔는지 보여 준다(영상 하나의 %는 글자로)
function overallPct(t, pct) {
  if (!inList(t)) return pct;
  t._item.pct = pct;
  return Math.round((t._item.index - 1 + pct / 100) / t._item.total * 1000) / 10;
}
window.api.onJobEvent((ev) => {
  const li = els[ev.jobId]; const t = taskList.find(x => x.id === ev.jobId);
  if (!t) return;
  if (ev.type === 'profile' && (ev.phase === 'collecting' || ev.phase === 'downloading')) {
    // 검색·필터로 카드가 숨겨져도 진행 안내를 기억해 다시 그릴 때 복원한다.
    t._profile = { phase: ev.phase, discovered: ev.discovered, total: ev.total, current: ev.current,
      message: typeof ev.message === 'string' ? ev.message : '' };
    if (li && t.status === 'downloading') {
      li.querySelector('.statusText').textContent = t._profile.message;
      li.querySelector('.profileCount').textContent = profileCountText(t);
    }
    publishState();
    return;
  }
  if (ev.type === 'item') {
    t._waiting = false; t._item = { ...ev, pct: 0 }; t._speed = '';
    t.title ||= ev.list || ev.title || null; t.thumbUrl ||= ev.thumb || null;
    publishState();
    if (li && t.status === 'downloading') showItem(li, t);
    return;
  }
  if (ev.type === 'waiting') t._waiting = true;
  if (ev.type === 'progress') { t._waiting = false;
    if (ev.bytes) t.bytes = ev.bytes;
    if (ev.file) t._last = ev.file;
    if (ev.percent != null) { t._pct = overallPct(t, ev.percent); t._speed = fmtSpeed(ev.speed); } else if (ev.files != null) t.count = ev.files;
  }
  publishState();
  if (!li) return;
  if (ev.type === 'waiting') { li.querySelector('.statusText').textContent = '도구 설치를 기다리는 중…'; return; }
  if (ev.type === 'progress' && ev.percent != null) {
    li.querySelector('.bar').classList.remove('indet');
    li.querySelector('.bar').style.width = t._pct + '%';
    if (inList(t)) li.querySelector('.statusText').textContent = progressText(t);
    else tweenPct(li, ev.percent, [t._speed, ev.eta && '남은 ' + ev.eta].filter(Boolean).join(' · '));
    paintLive(li, t);
  } else if (ev.type === 'progress' && ev.files != null) {
    li.querySelector('.statusText').textContent = inList(t) ? progressText(t) : `받는 중… ${ev.files}개`;
    if (ev.file && !t._item && IMG_RE.test(ev.file)) showItem(li, t); else paintLive(li, t);
  }
});

// 카드 그림을 살짝 끌었다 놓으면 그 그림 주소가 새 작업으로 들어가던 문제: 앱 안의 그림은 끌지 못하게 한다
document.addEventListener('dragstart', (e) => { if (e.target?.closest?.('img')) e.preventDefault(); });
// 링크를 창에 끌어다 놓으면 바로 추가
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const txt = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  enqueueUrls((txt || '').split(/\s+/).filter(s => /^https?:\/\//.test(s)), $('mode').value);
});

// 클립보드에서 자동 추가
window.api.onClipboardUrl((url) => {
  if (taskList.some(t => t.url === url && (t.status === 'downloading' || t.status === 'queued'))) return;
  enqueueUrls([url], $('mode').value);
});

// 브리지(브라우저 확장)에서 온 작업: URL을 큐에 넣고 referer·UA·쿠키를 함께 실어 보낸다.
window.api.onBridgeJob((job) => {
  if (!job || !job.url) return;
  if (taskList.some(t => t.url === job.url && t.mode === (job.mode || 'auto') && (t.extra?.format || '') === (job.format || '') && isActive(t))) return; // 중복 방지. 같은 영상이라도 화질·음성이 다르면 따로 받는다
  const extra = {};
  if (job.referer) extra.referer = job.referer;
  if (job.userAgent) extra.userAgent = job.userAgent;
  if (job.cookies) extra.cookies = job.cookies;
  if (job.format) extra.format = job.format;
  const t = { id: crypto.randomUUID(), url: job.url, mode: job.mode || 'auto',
    status: 'queued', count: 0, bytes: 0, thumb: null, _pct: 0, _seq: seq++,
    extra: Object.keys(extra).length ? extra : null };
  putTasks([t]);
  taskList.unshift(t); queue.push(t); followNew(t); render(); pump();
});

// 도구 설치 안내 줄: 설치·업데이트 중이거나 실패했을 때만 보인다(누르면 설정 창)
const TOOL_BUSY = { checking: '확인 중', downloading: '받는 중', verifying: '해시 확인 중', installing: '설치 중' };
function renderToolBanner(list) {
  const el = $('toolbanner');
  const busy = list.filter(x => TOOL_BUSY[x.status] && (x.status !== 'checking'));
  const bad = list.filter(x => x.status === 'error' || x.status === 'missing');
  if (busy.length) {
    el.className = 'toolbanner';
    el.textContent = busy.map(x => `${x.label} ${x.version ? '업데이트 ' : ''}${TOOL_BUSY[x.status]}${x.percent != null ? ' ' + x.percent + '%' : ''}`).join(' · ')
      + (busy.some(x => !x.version) ? ' · 그동안 넣은 작업은 설치가 끝나면 시작해요' : ''); // 새 설치일 때만 작업이 기다린다
  } else if (bad.some(x => x.status === 'error')) {
    el.className = 'toolbanner bad';
    el.textContent = '도구 설치 실패: ' + bad.map(x => x.label).join(', ') + ' · 눌러서 설정에서 다시 시도';
  } else { el.hidden = true; return; }
  el.hidden = false;
}
$('toolbanner').onclick = () => window.api.openSettings();
$('pickbtn').onclick = () => setPicking(!picking);
$('tidybtn').onclick = () => {
  const tab = STABS.find(s => s.key === stab) || STABS[0];
  openTidy(tidyCandidates(), tab.key === 'all' ? '정리하기' : '정리하기 · ' + tab.name);
};
$('tidy-keep').onclick = tidyNext;
$('tidy-get').onclick = tidyGet;
$('tidy-trash').onclick = tidyTrash;
$('tidy-close').onclick = closeTidy;
$('tidy').addEventListener('close', finishTidy); // Esc로 닫아도 정리 결과를 반영한다
$('tidy').addEventListener('keydown', (e) => {
  if (e.repeat) return; // 꾹 누르고 있어도 한 장씩만
  if (e.key === 'ArrowRight') { e.preventDefault(); tidyNext(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); tidyTrash(); }
});
$('app-version').onclick = openNews;
$('app-version').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNews(); } };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && picking && !document.querySelector?.('dialog[open]')) setPicking(false);
});
// 새 버전 알림 띠: 누르면 받아서 설치하고 다시 켠다(안 되면 받는 페이지가 열린다)
function showUpdate(u) {
  if (!u) return;
  const el = $('updatebanner');
  const idle = `새 버전이 나왔어요: ${u.latest} · 눌러서 업데이트`; // 끝자리마다 이/가가 달라 조사 없이 쓴다
  el.textContent = idle;
  el.onclick = async () => {
    el.textContent = `새 버전 ${u.latest} 받는 중… 끝나면 받냥이가 다시 켜져요`;
    const installing = await window.api.openAppUpdate?.()?.catch?.(() => false);
    if (!installing) el.textContent = idle; // 받는 페이지를 열었거나(맥) 설치하지 못했다
  };
  el.hidden = false;
}
(window.api.appUpdate?.() ?? Promise.resolve(null)).then(showUpdate).catch(() => {}); // 알림은 덤: 연결이 없어도 화면은 그대로 뜬다
window.api.onAppUpdate?.(showUpdate); // 켜 둔 동안 새 버전이 나왔을 때
window.api.toolsStatus().then(renderToolBanner);
window.api.onToolsChanged(renderToolBanner);

// 메뉴바(트레이) 팝업에서 온 요청: 받기·다시 받기·취소·로그인. 작업 목록은 이 창이 관리한다.
window.api.onPopCommand?.((cmd) => {
  if (!cmd) return;
  const t = cmd.id ? taskList.find(x => x.id === cmd.id) : null;
  if (cmd.type === 'add' && Array.isArray(cmd.urls)) enqueueUrls(cmd.urls.filter(u => /^https?:\/\//i.test(u)), cmd.mode || $('mode').value);
  else if (cmd.type === 'retry' && t) startOne(t);
  else if (cmd.type === 'cancel' && t) cancelTask(t);
  else if (cmd.type === 'login' && t) loginThenRetry(t);
  else if (cmd.type === 'tab') showTab(cmd.tab === 'gallery' ? 'gallery' : 'dl');
  else if (cmd.type === 'sync') publishState(true);
});

// 시작 시 저장된 작업 복원
async function restoreTasks() {
  let saved;
  for (let i = 0; !saved; i++) { // 백신 등이 기록 파일을 잡고 있으면 잠시 뒤 다시 읽는다
    try { saved = await window.api.getTasks(); } catch {
      render();
      if (i >= 3) { toast('기록을 읽지 못했어요. 기록은 지워지지 않았어요', { label: '다시 읽기', run: restoreTasks }, 60000); return; }
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  const seen = new Set(taskList.map(t => t.id)); // 기록을 읽는 사이 확장이 보낸 작업은 이미 목록에 있다
  for (const r of saved) {
    if (seen.has(r.id)) continue; seen.add(r.id);
    taskList.push({ ...r, _seq: -(seq++) }); // 저장 파일은 최신부터라 음수로 내려가야 '최신순'이 맞음 (새 작업은 양수라 항상 위)
  }
  fillOldThumbs();
  // 다 받기 전에 앱이 꺼진 작업을 이어서 받는다. 먼저 넣은 것부터(기록은 최신이 위라 거꾸로).
  const left = taskList.filter(t => seen.has(t.id) && isActive(t) && !t.deletedAt && !queue.includes(t) && t._seq < 0).reverse();
  for (const t of left) t.status = 'queued';
  queue.push(...left);
  render();
  if (left.length) pump();
  if (!newsCheck(taskList.length > 0)) revisitCheck(); // 알림은 한 번에 하나만
}
restoreTasks();
