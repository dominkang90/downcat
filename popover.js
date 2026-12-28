'use strict';
// 📌 이 코드가 하는 일: 메뉴바(트레이) 팝업 화면.
// 받는 일은 큰 창(renderer.js)이 한다. 팝업은 링크를 넘겨주고, 큰 창이 올려 준 요약(state)만 그린다.
const $ = (id) => document.getElementById(id);
const bridge = window.api; // 'api'는 window.api와 이름이 겹쳐 쓰지 않는다
const ICON = {
  x: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m5.5 5.5 9 9m0-9-9 9"/></svg>',
  retry: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 10a5.5 5.5 0 1 1-1.7-4M15.5 3.5v3h-3"/></svg>',
  key: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="12" r="3.3"/><path d="M9.4 9.6 16 3M13.5 5.5l2 2"/></svg>',
  alert: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="M10 6.5v4M10 13.4v.1"/></svg>',
  video: '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M7 5.5v9l7.5-4.5z"/></svg>',
  text: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 5.5h10M5 9h10M5 12.5h6"/></svg>',
};
document.body.classList.add(navigator.platform.startsWith('Mac') ? 'mac' : 'win');
let state = { active: [], needs: [], recent: [], week: 0, activeCount: 0, needCount: 0 };
let suggestion = null; // 복사해 둔 링크(팝업이 열릴 때 메인이 알려 준다)
let showNeeds = false;

function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
const text = (e, s) => { e.textContent = s; return e; };

function renderSugg() {
  const on = !!suggestion && !$('url').value;
  $('sugg').hidden = !on;
  $('url').placeholder = on ? '' : '링크 붙여넣기';
  if (on) $('sugg-text').textContent = suggestion.replace(/^https?:\/\/(www\.)?/, '');
}
// 상태는 0.25초마다 온다. 그때마다 버튼을 새로 만들면 누르는 도중 버튼이 바뀌어 클릭이 사라지므로, 보이는 내용이 달라졌을 때만 다시 그린다.
const drawn = {};
function changed(key, value) { const v = JSON.stringify(value); if (drawn[key] === v) return false; drawn[key] = v; return true; }
function renderIsland() {
  const box = $('island');
  const t = state.active.find(x => x.status === 'downloading') || state.active[0];
  if (!t) { box.hidden = true; if (changed('island', null)) box.innerHTML = ''; return; }
  box.hidden = false;
  if (changed('island', [t.id, t.thumb])) box.innerHTML = `<div class="th">${t.thumb ? `<img src="${t.thumb}" alt="">` : ICON.video}</div><div class="tt"><div class="t1"></div><div class="prog"><i></i></div><div class="t2 num"></div></div><button class="x" title="취소" aria-label="취소">${ICON.x}</button>`;
  const bar = box.querySelector('.prog i');
  bar.className = t.pct ? '' : 'indet'; bar.style.width = (t.pct || 0) + '%';
  text(box.querySelector('.t1'), t.title);
  text(box.querySelector('.t2'), t.text + (state.activeCount > 1 ? ` · 뒤에 ${state.activeCount - 1}개 더` : ''));
  box.querySelector('.x').onclick = () => bridge.popCommand({ type: 'cancel', id: t.id });
}
function renderNeeds() {
  const link = $('needlink'), box = $('needs');
  link.hidden = !state.needCount;
  link.textContent = showNeeds ? '접기' : `확인 필요 ${state.needCount}`;
  box.hidden = !(showNeeds && state.needs.length);
  if (!changed('needs', [box.hidden, state.needs])) return;
  box.innerHTML = '';
  if (box.hidden) return;
  for (const t of state.needs) {
    const d = el('div', 'need ' + t.status, `<div class="ic">${ICON.alert}</div><div class="tt"><div class="t1"></div><div class="t2"></div></div>`);
    text(d.querySelector('.t1'), t.title); text(d.querySelector('.t2'), t.text);
    const b = el('button', 'fix', t.needsLogin ? ICON.key + '로그인' : ICON.retry + '다시');
    b.onclick = () => bridge.popCommand({ type: t.needsLogin ? 'login' : 'retry', id: t.id });
    d.appendChild(b); box.appendChild(d);
  }
}
function renderGrid() {
  if (!changed('grid', state.recent)) return;
  const grid = $('grid'); grid.innerHTML = '';
  if (!state.recent.length) {
    grid.appendChild(text(el('div', 'none'), '아직 받은 게 없어요. 링크를 붙여넣거나, 링크를 복사한 뒤 이 창을 열어 보세요.'));
    return;
  }
  for (const t of state.recent) {
    const c = el('button', 'cell', t.thumb ? `<img src="${t.thumb}" alt="">` : (t.isText ? ICON.text : ICON.video));
    if (t.count > 1) c.appendChild(text(el('span', 'cnt num'), String(t.count)));
    if (t.status === 'partial') c.appendChild(text(el('span', 'flag'), '일부'));
    c.appendChild(text(el('span', 'ov'), t.title));
    c.title = t.title;
    c.onclick = () => bridge.popOpenMain('gallery');
    grid.appendChild(c);
  }
}
function render() {
  renderIsland(); renderNeeds(); renderGrid(); renderSugg();
  $('week').innerHTML = `이번 주 <b class="num" style="color:var(--ink)">${state.week || 0}</b>개 모음`;
  requestAnimationFrame(() => bridge.popResize(document.getElementById('pop').offsetHeight));
}

function submit() {
  const raw = $('url').value.trim() || suggestion || '';
  const urls = raw.split(/\s+/).filter(u => /^https?:\/\//i.test(u));
  if (!urls.length) { $('url').focus(); return; }
  bridge.popCommand({ type: 'add', urls });
  $('url').value = ''; suggestion = null; renderSugg();
}
$('go').onclick = submit;
$('url').addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && suggestion && !$('url').value) { e.preventDefault(); $('url').value = suggestion; suggestion = null; renderSugg(); }
  else if (e.key === 'Enter') { e.preventDefault(); submit(); }
  else if (e.key === 'Escape') bridge.popHide();
});
$('url').addEventListener('input', renderSugg);
$('url').addEventListener('paste', () => setTimeout(() => { if (/^https?:\/\/\S+$/.test($('url').value.trim())) submit(); }, 0)); // 붙여넣으면 바로 받기
$('needlink').onclick = () => { showNeeds = !showNeeds; render(); };
$('opengallery').onclick = () => bridge.popOpenMain('gallery');
$('openmain').onclick = () => bridge.popOpenMain('dl');
$('settings').onclick = () => bridge.openSettings();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') bridge.popHide(); });

bridge.onPopState((s) => { state = s || state; render(); });
bridge.onPopShown((info) => {
  suggestion = info && info.clip ? info.clip : null;
  const pop = $('pop'); pop.style.animation = 'none'; void pop.offsetWidth; pop.style.animation = ''; // 열 때마다 펼침 효과
  render();
  $('url').focus();
});
bridge.popGetState().then((s) => { if (s) state = s; render(); });
