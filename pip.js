'use strict';
// 작은 창: 목록의 영상 하나를 띄우고 ←/→로 넘긴다. 재생 주소는 메인 프로세스가 검사해서 준다.
const $ = (id) => document.getElementById(id);
let items = [], index = 0, firstFit = true;

function show(i) {
  if (!items.length) return;
  index = (i + items.length) % items.length;
  const it = items[index];
  const stage = $('stage'); stage.innerHTML = '';
  $('title').textContent = it.title || '';
  document.title = it.title || '받냥이 작은 창';
  $('pos').textContent = items.length > 1 ? `${index + 1}/${items.length}` : '';
  $('prev').hidden = $('next').hidden = items.length < 2;
  $('dl').hidden = !it.canDownload;
  $('folder').hidden = !it.hasFile;
  $('open').hidden = !it.hasUrl;
  $('empty').hidden = !!it.src;
  if (it.src && it.kind === 'file') {
    const v = document.createElement('video');
    v.src = it.src; v.controls = true; v.autoplay = true; v.loop = true; v.playsInline = true;
    stage.appendChild(v);
  } else if (it.src) {
    const f = document.createElement('iframe');
    f.src = it.src; f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    stage.appendChild(f);
  }
  if (firstFit) { firstFit = false; window.pip.fit(it.vertical); }
  // 처음 열면 막대를 잠깐 보여 줘서 닫기·넘기기 자리를 알린다
  document.body.classList.add('show'); clearTimeout(show.t); show.t = setTimeout(() => document.body.classList.remove('show'), 1800);
}

async function load() {
  const s = await window.pip.get();
  items = (s && s.items) || []; firstFit = true;
  show((s && s.index) || 0);
}
$('prev').onclick = () => show(index - 1);
$('next').onclick = () => show(index + 1);
$('close').onclick = () => window.pip.act('close', index);
$('open').onclick = () => window.pip.act('open', index);
$('dl').onclick = () => { window.pip.act('download', index); items[index].canDownload = false; $('dl').hidden = true; };
$('folder').onclick = () => window.pip.act('folder', index);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.pip.act('close', index);
  else if (e.key === 'ArrowLeft' && items.length > 1) show(index - 1);
  else if (e.key === 'ArrowRight' && items.length > 1) show(index + 1);
});
window.pip.onReload(load);
load();
