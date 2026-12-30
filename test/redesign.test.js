'use strict';
// 0.6.0 리디자인·맥 호환 시험: 맥 도구 설정, GitHub 밖 배포처(ffmpeg) 설치, 맥 파일 링크 분배,
// 큰 창의 상태 탭·휴지통·메뉴바 팝업 상태 보내기.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('node:vm');
const { createToolManager, platformTools, TOOL_SPECS } = require('../tools');
const { makeZip, sha256 } = require('./helpers');
const root = path.join(__dirname, '..');

test('맥 도구 설정: 맥용 파일 이름을 고르고 aria2는 설치하지 않는다', () => {
  const arm = platformTools('darwin', 'arm64');
  assert.equal(arm.enabled, true);
  assert.deepEqual(arm.order, ['ytdlp', 'deno', 'gallerydl', 'ffmpeg', 'ffprobe']);
  assert.ok(arm.specs.ytdlp.asset.test('yt-dlp_macos'));
  assert.ok(!arm.specs.ytdlp.asset.test('yt-dlp.exe'));
  assert.ok(arm.specs.deno.asset.test('deno-aarch64-apple-darwin.zip'));
  assert.equal(arm.specs.deno.sums, 'deno-aarch64-apple-darwin.zip.sha256sum');
  assert.ok(arm.specs.gallerydl.asset.test('gallery-dl_macos'));
  assert.match(arm.specs.ffmpeg.direct, /macos\/arm64\/release\/ffmpeg\.zip$/);
  assert.equal(arm.specs.aria2, undefined);
  const intel = platformTools('darwin', 'x64');
  assert.ok(intel.specs.deno.asset.test('deno-x86_64-apple-darwin.zip'));
  assert.match(intel.specs.ffprobe.direct, /macos\/amd64\/release\/ffprobe\.zip$/);
  const win = platformTools('win32', 'x64');
  assert.equal(win.specs, TOOL_SPECS);
  assert.equal(win.enabled, true);
  assert.equal(platformTools('linux', 'x64').enabled, false);
});

function fakeFetch(routes) {
  return async (url) => {
    const r = routes[url];
    if (!r) return new Response('not found', { status: 404 });
    const res = new Response(r.body, { status: r.status || 200, headers: { 'content-length': String(Buffer.byteLength(r.body)) } });
    if (r.finalUrl) Object.defineProperty(res, 'url', { value: r.finalUrl });
    return res;
  };
}

test('GitHub 밖 배포처: 실제 버전 주소의 .sha256으로 확인한 뒤에만 설치한다', async () => {
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'downcat-mac-'));
  const zip = makeZip({ ffmpeg: Buffer.from('fake mac ffmpeg') });
  const latest = 'https://ff.example/redirect/latest/macos/arm64/release/ffmpeg.zip';
  const real = 'https://ff.example/download/macos/arm64/1795207104_9.1/ffmpeg.zip';
  const spec = { label: 'ffmpeg', direct: latest, files: { ffmpeg: /(?:^|\/)ffmpeg$/ }, interval: 30 * 86400000, display: (r) => r.tag_name };
  const routes = {
    [latest]: { body: zip, finalUrl: real },
    [real]: { body: zip },
    [real + '.sha256']: { body: `${sha256(zip)}  ffmpeg.zip\n` },
  };
  const m = createToolManager({ binDir, enabled: true, specs: { ffmpeg: spec }, order: ['ffmpeg'], fetch: fakeFetch(routes), platform: 'linux' });
  assert.equal(await m.checkTool('ffmpeg'), 'installed');
  assert.equal(fs.readFileSync(path.join(binDir, 'ffmpeg'), 'utf8'), 'fake mac ffmpeg');
  assert.equal(m.snapshot()[0].version, '9.1');

  // 해시가 다르면 설치하지 않는다
  const bin2 = fs.mkdtempSync(path.join(os.tmpdir(), 'downcat-mac-'));
  routes[real + '.sha256'] = { body: `${'0'.repeat(64)}  ffmpeg.zip\n` };
  const m2 = createToolManager({ binDir: bin2, enabled: true, specs: { ffmpeg: spec }, order: ['ffmpeg'], fetch: fakeFetch(routes), platform: 'linux' });
  await assert.rejects(m2.checkTool('ffmpeg'), /해시/);
  assert.ok(!fs.existsSync(path.join(bin2, 'ffmpeg')));
});

test('aria2가 없을 때(맥) 기본 다운로드: 서버가 준 한글 이름으로 저장하고 같은 이름은 피한다', async () => {
  const http = require('http');
  const body = Buffer.alloc(200000, 7);
  const srv = http.createServer((req, res) => {
    if (req.url === '/missing') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-length': body.length, 'content-disposition': "attachment; filename*=UTF-8''%ED%95%9C%EA%B8%80%20%ED%8C%8C%EC%9D%BC.zip" });
    res.end(body);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'downcat-http-'));
  const { httpDownload } = require('../aria2');
  try {
    const events = [];
    const r1 = await httpDownload(base + '/f', out, {}, e => events.push(e));
    assert.equal(r1.ok, true);
    assert.equal(path.basename(r1.file), '한글 파일.zip');
    assert.equal(fs.statSync(r1.file).size, body.length);
    assert.ok(events.some(e => e.type === 'progress' && e.percent === 100));
    const r2 = await httpDownload(base + '/f', out, {}, () => {});
    assert.equal(path.basename(r2.file), '한글 파일 (1).zip');
    const r3 = await httpDownload(base + '/missing', out, {}, () => {});
    assert.equal(r3.ok, false); assert.match(r3.error, /404/);
    assert.ok(!fs.readdirSync(out).some(f => f.endsWith('.part')));
  } finally { srv.close(); }
});

// ── 큰 창 화면(renderer.js) ──
class Element {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.parts = {}; this.style = {}; this.value = ''; this.textContent = ''; this.hidden = false; this.classList = { toggle() {}, add() {}, remove() {} }; }
  addEventListener() {}
  appendChild(el) { this.children.push(el); return el; }
  querySelector(s) { return this.parts[s] ||= new Element(); }
  set innerHTML(v) { this.children = []; this.parts = {}; this._html = v; }
  get innerHTML() { return this._html || ''; }
}
function harness(overrides = {}) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const elements = new Map();
  for (const m of html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)) elements.set(m[2], new Element(m[1]));
  elements.get('sort').value = 'recent';
  const published = []; const cb = {}; const calls = []; const timers = [];
  const api = {
    getSettings: async () => ({ parallel: 1 }), setSettings() {}, getCookieFile: async () => '', getTasks: async () => [],
    toolsStatus: async () => [], onToolsChanged() {}, onJobEvent: f => { cb.job = f; }, onClipboardUrl() {}, onBridgeJob() {},
    download: () => new Promise(() => {}), publishState: s => published.push(s), onPopCommand: f => { cb.pop = f; },
    cancelJob: id => calls.push(['cancel', id]), pauseJob: id => calls.push(['pause', id]), openFolder: () => calls.push(['folder']), showItem: p => calls.push(['show', p]), trashTask: (id, on) => calls.push(['trash', id, on]), setTaskNote: (id, n) => calls.push(['note', id, n]), removeTask: ids => calls.push(['remove', ...ids]), ...overrides,
  };
  const context = vm.createContext({ window: { api }, document: { getElementById: id => elements.get(id), createElement: t => new Element(t), addEventListener(n, f) { cb['doc:' + n] = f; } },
    URL, console, setTimeout(f, ms) { timers.push([f, ms]); return timers.length; }, localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) }; })(), crypto: { randomUUID: () => 'new' }, alert() {}, confirm: () => false });
  vm.runInContext(fs.readFileSync(path.join(root, 'renderer.js'), 'utf8'), context);
  return { elements, published, cb, calls, timers, evaluate: s => vm.runInContext(s, context) };
}
const settle = () => new Promise(r => setImmediate(r));

const cardOf = (h, url) => h.elements.get('tasks').children.find(li => li.title === url);
const btnTitles = (li) => li.querySelector('.right').children.map(b => b.title);
const tabsText = (h) => h.elements.get('stabs').children.map(b => b.querySelector('span').textContent + ' ' + b.innerHTML.match(/num">(\d+)/)[1]);

test('상태 탭: 확인 필요 카드에 해결 버튼을 직접 달고, 탭마다 그 상태만 보인다', async () => {
  const h = harness({ getTasks: async () => [
    { id: 'a', url: 'https://www.instagram.com/p/x', status: 'fail', needsLogin: true, error: '로그인 필요' },
    { id: 'b', url: 'https://x.com/u/status/1', status: 'partial', count: 1 },
    { id: 'c', url: 'https://youtu.be/z', status: 'done', count: 1, file: 'C:\\d\\영상 제목.webm' },
    { id: 'd', url: 'https://example.com/a', status: 'saved', title: '담은 글' },
  ] });
  await settle();
  // 빈 휴지통 탭은 숨기고, 나머지 탭에는 개수를 붙인다
  assert.deepEqual(tabsText(h), ['전체 4', '담아 둠 1', '받는 중 0', '확인 필요 2', '받음 1']);
  assert.equal(h.elements.get('tasks').children.length, 4);
  // 예전 "확인이 필요해요" 구역의 해결 버튼이 카드에 붙는다
  assert.ok(btnTitles(cardOf(h, 'https://www.instagram.com/p/x')).includes('로그인하고 다시'));
  assert.ok(btnTitles(cardOf(h, 'https://x.com/u/status/1')).includes('빠진 것 다시'));
  assert.ok(!btnTitles(cardOf(h, 'https://www.instagram.com/p/x')).includes('폴더 열기')); // 실패 카드에는 폴더 버튼이 없다
  h.evaluate("setTab('need')");
  assert.deepEqual(h.elements.get('tasks').children.map(li => li.title), ['https://www.instagram.com/p/x', 'https://x.com/u/status/1']);
  h.evaluate("setTab('saved')");
  assert.equal(h.elements.get('tasks').children[0].querySelector('.title').textContent, '담은 글');
  const last = h.published.at(-1);
  assert.equal(last.needCount, 2);
  assert.ok(last.recent.some(t => t.title === '영상 제목'));
});

test('휴지통: 지우면 30일 동안 되살릴 수 있고, 팝업 개수에서 빠지며, 영구 삭제는 따로 한다', async () => {
  const h = harness({ getTasks: async () => [
    { id: 'a', url: 'https://x.com/u/status/1', status: 'fail' },
    { id: 'b', url: 'https://youtu.be/z', status: 'done', count: 1 },
  ] });
  await settle();
  const fail = cardOf(h, 'https://x.com/u/status/1');
  fail.querySelector('.right').children.find(b => b.title.startsWith('휴지통으로')).onclick();
  assert.deepEqual(h.calls.at(-1), ['trash', 'a', true]);
  assert.equal(h.elements.get('tasks').children.length, 1); // 전체 탭에서 사라진다
  assert.equal(h.elements.get('count').textContent, '1개');
  assert.equal(h.published.at(-1).needCount, 0);
  assert.ok(tabsText(h).includes('휴지통 1'));
  h.evaluate("setTab('trash')");
  const inBin = cardOf(h, 'https://x.com/u/status/1');
  assert.match(inBin.querySelector('.statusText').textContent, /휴지통 · 30일 뒤 사라져요/);
  assert.deepEqual(btnTitles(inBin), ['되살리기', '영구히 지우기 (받은 파일은 남음)']);
  inBin.querySelector('.right').children[0].onclick();
  assert.deepEqual(h.calls.at(-1), ['trash', 'a', false]);
  assert.equal(h.evaluate('taskList.find(t => t.id === "a").deletedAt'), undefined);
  // 다시 지운 뒤 영구 삭제
  h.evaluate("removeCard(taskList.find(t => t.id === 'a')); purgeCards([taskList.find(t => t.id === 'a')])");
  assert.deepEqual(h.calls.at(-1), ['remove', 'a']);
  assert.equal(h.evaluate('taskList.length'), 1);
});

test('썸네일 대체: 그림이 없으면 YouTube는 영상 번호로 만든 그림, 그 밖은 사이트 첫 글자', async () => {
  const h = harness();
  await settle();
  h.evaluate(`window.VideoSource = { videoSource: (u) => /youtu/.test(u || '') ? { thumb: 'https://i.ytimg.com/vi/z/hqdefault.jpg' } : null }`);
  const yt = h.evaluate("thumbHtml({ url: 'https://www.youtube.com/watch?v=z', status: 'downloading' })");
  assert.match(yt, /<img src="https:\/\/i\.ytimg\.com\/vi\/z\/hqdefault\.jpg"/);
  assert.match(yt, /class="mono"[^>]*>Y</); // 그림 밑에 첫 글자를 깔아 둔다
  assert.match(yt, /<img class="fav badge"[^>]*src="https:\/\/www\.youtube\.com\/apple-touch-icon\.png"/); // 그림이 있으면 사이트 표시는 구석에 작게
  assert.match(yt, /fav badge[^>]*data-on="badge"/); // 구석 표시는 첫 글자를 감추지 않는다
  const th = h.evaluate("thumbHtml({ url: 'https://www.threads.com/@a/post/1', status: 'fail' })");
  assert.doesNotMatch(th, /<img (?!class="fav")/); // 썸네일 그림은 없고
  assert.match(th, />T<\/span><img class="fav"[^>]*src="https:\/\/www\.threads\.com\/apple-touch-icon\.png"/); // 첫 글자 위에 그 사이트의 아이콘
  assert.match(th, /data-on="icon"/); // 못 불러왔을 때 favicon.ico로 바꾸는 일은 문서의 error 이벤트가 맡는다(CSP가 태그 안 코드를 막는다)
  assert.doesNotMatch(h.evaluate("thumbHtml({ url: 'http://a.com/x' })"), /<img/); // https가 아니면 아이콘도 부르지 않는다
  // 같은 사이트는 늘 같은 색
  assert.equal(h.evaluate("monogram({ url: 'https://m.threads.com/x' })"), h.evaluate("monogram({ url: 'https://www.threads.com/y' })"));
  // http 그림 주소나 따옴표가 든 주소는 쓰지 않는다
  assert.doesNotMatch(h.evaluate(`thumbHtml({ url: 'https://a.com', thumbUrl: 'http://a.com/x.jpg' })`), /<img (?!class="fav")/);
  assert.doesNotMatch(h.evaluate(`thumbHtml({ url: 'https://a.com', thumbUrl: 'https://a.com/x".jpg' })`), /<img (?!class="fav")/);
  // 제목은 페이지 제목이 파일 이름보다 먼저
  assert.equal(h.evaluate("titleOf({ title: '페이지 제목', file: 'C:\\\\d\\\\abc_01.mp4', url: 'https://a.com' })"), '페이지 제목');
});

test('움직임 다듬기: 링크 복사는 실제로 복사됐을 때만 바뀌고, 진행 숫자·휴지통 탭 표시가 붙는다', async () => {
  const h = harness({ getTasks: async () => [
    { id: 'd', url: 'https://youtu.be/z', status: 'done', count: 1 },
    { id: 's', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', status: 'saved' },
  ] });
  await settle();
  const done = cardOf(h, 'https://youtu.be/z');
  assert.ok(btnTitles(done).includes('링크 복사'));
  assert.ok(btnTitles(cardOf(h, 'https://www.youtube.com/watch?v=jNQXAC9IVRw')).includes('링크 복사'));
  const copy = done.querySelector('.right').children.find(b => b.title === '링크 복사');
  // 클립보드를 못 쓰면 표시가 바뀌지 않는다
  await copy.onclick();
  assert.equal(copy.title, '링크 복사');
  h.evaluate("globalThis.navigator = { clipboard: { writeText: async (u) => { globalThis.__copied = u; } } }");
  await copy.onclick();
  assert.equal(h.evaluate('__copied'), 'https://youtu.be/z');
  assert.equal(copy.title, '복사됨');
  // 받는 중 숫자: 타이머가 없는 곳에서는 바로 그 값으로 보인다
  h.evaluate("const t = taskList.find(x => x.id === 's'); t.status = 'downloading'; render()");
  h.cb.job({ jobId: 's', type: 'progress', percent: 40, speed: '1MB/s' });
  assert.equal(cardOf(h, 'https://www.youtube.com/watch?v=jNQXAC9IVRw').querySelector('.statusText').textContent, '받는 중 40% · 1.0 MB/s');
  // 휴지통 탭은 날아갈 자리를 찾을 수 있게 따로 표시된다
  h.evaluate("removeCard(taskList.find(t => t.id === 'd'))");
  assert.ok(h.elements.get('stabs').children.some(b => b.className.split(' ').includes('k-trash')));
});

test('보기 방식: 목록·썸네일·카드를 고르면 목록 모양이 바뀌고 다음에 켤 때도 유지된다', async () => {
  const h = harness();
  await settle();
  assert.equal(h.elements.get('tasks').className, 'tasks view-list'); // 처음은 목록
  const seg = h.elements.get('viewseg').children;
  assert.deepEqual(seg.map(b => b.title), ['목록으로 보기', '썸네일로 보기', '카드로 보기']);
  h.evaluate("localStorage.setItem = (k, v) => { globalThis.__saved = [k, v]; }");
  seg[2].onclick();
  assert.equal(h.elements.get('tasks').className, 'tasks view-card');
  assert.equal(h.evaluate('__saved.join("=")'), 'view=card');
  assert.equal(h.elements.get('viewseg').children[2].className, 'vbtn on');
});

test('팝업 명령: 팝업에서 넣은 링크가 큰 창 대기열로 들어가고, 안 보이는 탭에 있었으면 전체로 옮긴다', async () => {
  const h = harness();
  await settle();
  h.evaluate("setTab('done')");
  h.cb.pop({ type: 'add', urls: ['https://youtu.be/abc', 'not-a-url'] });
  await settle(); await settle();
  assert.equal(h.evaluate('taskList.length'), 1);
  assert.equal(h.evaluate('taskList[0].status'), 'downloading');
  assert.equal(h.evaluate('stab'), 'all'); // 받음 탭에서는 새 작업이 안 보이니 전체로
  assert.equal(h.elements.get('tasks').children.length, 1);
  assert.ok(tabsText(h).includes('받는 중 1'));
  h.cb.job({ jobId: 'new', type: 'progress', percent: 42, speed: '3MiB/s' });
  assert.equal(h.evaluate('taskList[0]._pct'), 42);
  h.evaluate('publishState(true)');
  const last = h.published.at(-1);
  assert.equal(last.activeCount, 1);
  assert.equal(last.active[0].pct, 42);
});

// ── 0.8.0: 클립포켓에서 가져온 것 ──
const DAY = 86400000;
const ago = (d) => new Date(Date.now() - d * DAY).toISOString();
const toastOf = (h) => { const el = h.elements.get('toast'); return { hidden: el.hidden, text: el.children[0]?.textContent, btn: el.children[1] }; };
const bulkOf = (h) => h.elements.get('bulkbar').children;
const twoOld = () => [
  { id: 'a', url: 'https://example.com/old', status: 'saved', title: '오래 담은 글', at: ago(10) },
  { id: 'b', url: 'https://x.com/u/status/1', status: 'fail', at: ago(3) },
  { id: 'c', url: 'https://youtu.be/z', status: 'done', count: 1, at: ago(1) },
];

test('되돌리기 알림: 휴지통에 넣으면 알림이 뜨고, [되돌리기]로 바로 되살린다', async () => {
  const h = harness({ getTasks: async () => twoOld() });
  await settle();
  h.evaluate("removeCard(taskList.find(t => t.id === 'b'))");
  const t = toastOf(h);
  assert.equal(t.hidden, false);
  assert.equal(t.text, '휴지통으로 옮겼어요');
  assert.equal(t.btn.textContent, '되돌리기');
  t.btn.onclick();
  assert.equal(h.evaluate("taskList.find(t => t.id === 'b').deletedAt"), undefined);
  assert.equal(h.elements.get('toast').hidden, true);
  assert.equal(JSON.stringify(h.calls.slice(-2)), JSON.stringify([['trash', 'b', true], ['trash', 'b', false]]));
  // 설정의 '완료 자동 제거'는 알림 없이 지운다
  h.elements.get('toast').hidden = true;
  h.evaluate("removeCard(taskList.find(t => t.id === 'c'), true)");
  assert.equal(h.elements.get('toast').hidden, true);
});

test('고르기: 카드를 눌러 여러 개 고르고 한 번에 받거나 휴지통에 넣으며, 한꺼번에 되돌린다', async () => {
  const started = [];
  const h = harness({ getTasks: async () => twoOld(), download: (id) => { started.push(id); return new Promise(() => {}); } });
  await settle();
  assert.equal(h.elements.get('bulkbar').hidden, true);
  h.evaluate('setPicking(true)');
  assert.equal(h.elements.get('bulkbar').hidden, false);
  assert.match(h.elements.get('tasks').className, /picking/);
  assert.equal(h.elements.get('pickbtn').textContent, '고르기 끝');
  cardOf(h, 'https://example.com/old').onclick();
  cardOf(h, 'https://x.com/u/status/1').onclick();
  cardOf(h, 'https://youtu.be/z').onclick();
  cardOf(h, 'https://youtu.be/z').onclick(); // 다시 누르면 풀린다
  assert.equal(bulkOf(h)[0].textContent, '2개 고름');
  const get = bulkOf(h).find(b => b.textContent.startsWith('받기'));
  assert.equal(get.textContent, '받기 2'); // 담아 둔 것과 실패한 것은 받을 수 있다
  bulkOf(h).find(b => b.textContent === '휴지통으로').onclick();
  assert.equal(h.evaluate('live().length'), 1);
  assert.equal(toastOf(h).text, '2개를 휴지통으로 옮겼어요');
  toastOf(h).btn.onclick();
  assert.equal(h.evaluate('live().length'), 3);
  // 보이는 것 모두 → 받기
  bulkOf(h).find(b => b.textContent === '보이는 것 모두').onclick();
  assert.equal(bulkOf(h)[0].textContent, '3개 고름');
  bulkOf(h).find(b => b.textContent.startsWith('받기')).onclick();
  await settle(); await settle();
  assert.equal(started.length, 1); // 동시에 1개만 받고 나머지는 대기
  assert.equal(h.evaluate("taskList.filter(t => t.status === 'queued' || t.status === 'downloading').length"), 2); // 받음은 다시 받지 않는다
  h.evaluate('setPicking(false)');
  assert.equal(h.elements.get('bulkbar').hidden, true);
  assert.doesNotMatch(h.elements.get('tasks').className, /picking/);
});

test('메모: 그 자리에서 달고 Esc는 취소하며, 메모로도 찾는다', async () => {
  const h = harness({ getTasks: async () => twoOld() });
  await settle();
  assert.ok(btnTitles(cardOf(h, 'https://youtu.be/z')).includes('메모 달기'));
  const ed = h.evaluate("editNote(els.c, taskList.find(t => t.id === 'c'))");
  ed.input.value = '  편집에 쓸 것  ';
  ed.input.onkeydown({ key: 'Enter' });
  assert.equal(JSON.stringify(h.calls.at(-1)), JSON.stringify(['note', 'c', '편집에 쓸 것']));
  assert.equal(cardOf(h, 'https://youtu.be/z').querySelector('.note').textContent, '편집에 쓸 것');
  assert.ok(btnTitles(cardOf(h, 'https://youtu.be/z')).includes('메모 고치기'));
  const n = h.calls.length;
  const ed2 = h.evaluate("editNote(els.c, taskList.find(t => t.id === 'c'))");
  ed2.input.value = '지울 뻔'; ed2.input.onkeydown({ key: 'Escape' }); ed2.input.onblur();
  assert.equal(h.calls.length, n); // 취소는 저장하지 않는다(뒤따른 blur도)
  h.elements.get('filter').value = '편집';
  h.evaluate('render()');
  assert.equal(h.elements.get('tasks').children.map(li => li.title).join(), 'https://youtu.be/z');
});

test('정리하기: 오래된 것부터 한 장씩 보여 주고, 끝나면 휴지통에 넣은 것을 되돌릴 수 있다', async () => {
  const h = harness({ getTasks: async () => twoOld() });
  await settle();
  h.elements.get('tidybtn').onclick();
  assert.equal(h.elements.get('tidy-step').textContent, '1 / 3');
  assert.equal(h.elements.get('tidy-card').querySelector('.tt').textContent, '오래 담은 글');
  assert.match(h.elements.get('tidy-card').querySelector('.meta').textContent, /example\.com · 담아 둠 · 10일 전에 넣음/);
  assert.equal(h.elements.get('tidy-get').hidden, false); // 담아 둔 링크는 받을 수 있다
  h.elements.get('tidy-trash').onclick();
  assert.equal(h.elements.get('tidy-step').textContent, '2 / 3');
  h.elements.get('tidy-keep').onclick();
  assert.equal(h.elements.get('tidy-get').hidden, true); // 받은 기록에는 받기가 없다
  h.elements.get('tidy-keep').onclick(); // 마지막 장을 넘기면 닫힌다
  assert.equal(toastOf(h).text, '1개를 휴지통으로 옮겼어요');
  assert.equal(h.evaluate('live().length'), 2);
  toastOf(h).btn.onclick();
  assert.equal(h.evaluate('live().length'), 3);
  // 휴지통 탭에서는 정리하기를 감춘다
  h.evaluate("removeCard(taskList[0])"); h.evaluate("setTab('trash')");
  assert.equal(h.elements.get('tidybtn').hidden, true);
});

test('다시 알림·새 버전 소식: 오래 담아 둔 링크는 하루 한 번, 소식은 업데이트한 사람에게만 한 번', async () => {
  const h = harness({ getTasks: async () => twoOld() });
  await settle();
  // 시험 화면에는 버전 글자가 없어 시작할 때 소식은 건너뛰고 다시 알림이 떴다
  assert.equal(toastOf(h).text, '담아 두고 7일 넘게 안 받은 링크가 1개 있어요');
  assert.equal(h.evaluate('revisitCheck()'), false); // 오늘은 이미 알렸다
  toastOf(h).btn.onclick();
  assert.equal(h.elements.get('tidy-title').textContent, '다시 보기');
  assert.equal(h.elements.get('tidy-step').textContent, '1 / 1');
  h.evaluate('closeTidy()');
  // 소식
  h.elements.get('app-version').textContent = 'v0.8.0';
  assert.equal(h.evaluate('newsCheck(true)'), true);
  assert.equal(toastOf(h).text, 'v0.8.0 업데이트를 마쳤어요');
  assert.equal(h.evaluate('newsCheck(true)'), false); // 한 번만
  toastOf(h).btn.onclick();
  assert.equal(h.elements.get('news-list').children.map(s => s.children[0].textContent).join(), 'v0.8.0,v0.7.0');
  h.elements.get('app-version').textContent = 'v0.7.0'; // 아직 안 나온 버전 소식은 보이지 않는다
  h.elements.get('app-version').onclick();
  assert.equal(h.elements.get('news-list').children.map(s => s.children[0].textContent).join(), 'v0.7.0');
  const fresh = harness();
  await settle();
  fresh.elements.get('app-version').textContent = 'v0.8.0';
  assert.equal(fresh.evaluate('newsCheck(false)'), false); // 처음 설치한 사람에게는 '바뀐 점'이 없다
});

test('마우스를 올리면 미리 재생: 받은 영상 파일만 소리 없이 틀고, 링크·mkv·설정 끔·고르기 중에는 안 튼다', async () => {
  let hover = true;
  const h = harness({ getTasks: async () => [
    { id: 'f', url: 'https://x.com/u/status/9', status: 'done', count: 1, file: 'C:\\d\\clip one.mp4' },
    { id: 'y', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', status: 'saved', title: '동물원' },
    { id: 'k', url: 'https://x.com/u/status/8', status: 'done', count: 1, file: 'C:\\d\\clip.mkv' },
  ], getSettings: async () => ({ parallel: 1, hoverPlay: hover }) });
  await settle();
  assert.equal(h.evaluate("hoverSrc(taskList.find(t => t.id === 'f'))"), 'file:///C:/d/clip%20one.mp4');
  assert.equal(h.evaluate("hoverSrc(taskList.find(t => t.id === 'y'))"), null); // 담아 둔 링크는 미리 재생 안 함
  assert.equal(h.evaluate("hoverSrc(taskList.find(t => t.id === 'k'))"), null); // mkv는 이 엔진에서 못 틀 수 있다
  h.evaluate('globalThis.setTimeout = (f) => { f(); return 1; }; globalThis.clearTimeout = () => {};');
  const th = () => cardOf(h, 'https://x.com/u/status/9').querySelector('.thumb');
  th().onmouseenter(); await settle();
  const v = th().children[0];
  assert.equal(v.tagName, 'VIDEO');
  assert.equal(v.className, 'hoverplay');
  assert.equal(v.muted, true); assert.equal(v.loop, true);
  th().onmouseleave();
  assert.equal(h.evaluate('hoverEl'), null);
  // 설정에서 끄면 틀지 않는다
  hover = false;
  const before = th().children.length;
  th().onmouseenter(); await settle();
  assert.equal(th().children.length, before);
  // 고르기 모드에서도 틀지 않는다
  hover = true; h.evaluate('setPicking(true)');
  const pth = th();
  pth.onmouseenter?.(); await settle();
  assert.equal(pth.children.length, 0);
});

test('점검 0.8.0: 따옴표가 든 호스트는 사이트 아이콘을 만들지 않는다(HTML 깨기·스크립트 실행 방지)', async () => {
  const h = harness({ getTasks: async () => [] });
  await settle();
  for (const url of ["https://x';alert(1);'.com/", 'https://a"b.com/', 'https://x%27y.com/']) {
    assert.equal(h.evaluate(`siteIcon({ url: ${JSON.stringify(url)} })`), '', url);
  }
  assert.match(h.evaluate(`siteIcon({ url: 'https://www.youtube.com/watch?v=1' })`), /src="https:\/\/www\.youtube\.com\/apple-touch-icon\.png"/);
});

test('점검 0.8.0: 탭을 바꾸면 고른 것이 풀리고, 영구히 지우기는 휴지통에 있는 것만 지운다', async () => {
  const removed = [];
  const h = harness({ getTasks: async () => [
    { id: 'live1', url: 'https://example.com/a', status: 'done', count: 1 },
    { id: 'run1', url: 'https://example.com/b', status: 'done', count: 1 },
    { id: 'tr1', url: 'https://example.com/c', status: 'done', count: 1, deletedAt: Date.now() },
  ], removeTask: async (ids) => { removed.push(...ids); } });
  await settle();
  h.evaluate("setTab('all'); setPicking(true); picked.add('live1'); picked.add('run1'); setTab('trash')");
  assert.equal(h.evaluate('picked.size'), 0);
  h.evaluate("taskList.find(t => t.id === 'run1').status = 'downloading'; purgeCards(taskList)");
  assert.deepEqual(removed, ['tr1']); // 살아 있는 기록·받는 중인 작업은 남는다
  assert.equal(h.evaluate("taskList.map(t => t.id).sort().join()"), 'live1,run1');
});

test('점검 0.8.0: 받는 중이거나 휴지통에 있는 작업은 다시 대기열에 넣지 않는다', async () => {
  const h = harness({ getTasks: async () => [
    { id: 'a', url: 'https://example.com/a', status: 'downloading', count: 0 },
    { id: 'b', url: 'https://example.com/b', status: 'fail', count: 0, deletedAt: Date.now() },
  ] });
  await settle();
  h.evaluate("startOne(taskList.find(t => t.id === 'a')); startOne(taskList.find(t => t.id === 'b'))");
  assert.equal(h.evaluate('queue.length'), 0);
  assert.equal(h.evaluate("taskList.find(t => t.id === 'b').status"), 'fail');
});

// ── 0.8.2 ──
test('0.8.2: 다시 켜면 받다 만 작업을 먼저 넣은 것부터 이어 받는다', async () => {
  const got = [];
  const h = harness({ getSettings: async () => ({ parallel: 5 }), download: (id) => { got.push(id); return new Promise(() => {}); }, getTasks: async () => [
    { id: 'c', url: 'https://example.com/c', status: 'queued' },
    { id: 'x', url: 'https://example.com/x', status: 'canceled' },
    { id: 'b', url: 'https://example.com/b', status: 'downloading' },
    { id: 'a', url: 'https://example.com/a', status: 'queued' },
  ] });
  await settle(); await settle();
  assert.deepEqual(got, ['a', 'b', 'c']);
  assert.equal(h.evaluate("taskList.find(t => t.id === 'x').status"), 'canceled'); // 사용자가 취소한 것은 다시 받지 않는다
});

test('0.8.2: 대기열에 넣고 취소하는 순간을 바로 기록으로 보낸다', async () => {
  const puts = [];
  const h = harness({ putTasks: async (list) => { puts.push(list.map(t => t.url + ' ' + t.status).join()); } });
  await settle();
  h.evaluate("addTasks(['https://example.com/1', 'https://example.com/2'], 'auto')");
  h.evaluate("cancelTask(taskList.find(t => t.url.endsWith('/2')))");
  assert.deepEqual(puts, ['https://example.com/1 queued,https://example.com/2 queued', 'https://example.com/2 canceled']);
});

test('0.8.2: 여러 기록을 휴지통에 넣고 되살릴 때 요청은 한 번씩만 보낸다', async () => {
  const sent = [];
  const h = harness({ trashTask: (ids, on) => sent.push([].concat(ids).join() + ' ' + on), getTasks: async () =>
    ['a', 'b', 'c'].map(id => ({ id, url: 'https://example.com/' + id, status: 'done', count: 1 })) });
  await settle();
  h.evaluate('trashMany(taskList.slice()); restoreMany(taskList.slice())');
  assert.deepEqual(sent, ['a,b,c true', 'a,b,c false']);
});

test('0.8.2: 메모를 쓰는 중에 목록을 다시 그려도 쓰던 칸과 글자가 남는다', async () => {
  const notes = [];
  const h = harness({ setTaskNote: (id, n) => notes.push(id + ':' + n), getTasks: async () => [
    { id: 'a', url: 'https://example.com/a', status: 'done', count: 1 },
    { id: 'b', url: 'https://example.com/b', status: 'done', count: 1 },
  ] });
  await settle();
  h.evaluate("globalThis.ed = editNote(els.a, taskList.find(t => t.id === 'a')); ed.input.value = '쓰는 중'; render()");
  assert.equal(h.evaluate("els.a.querySelector('.note').children.includes(ed.input)"), true);
  assert.deepEqual(notes, []); // 아직 끝내지 않았다
  h.evaluate("ed.input.onkeydown({ key: 'Enter' })");
  assert.deepEqual(notes, ['a:쓰는 중']);
  // 검색으로 카드가 사라지면 쓰던 데까지 저장한다
  h.evaluate("globalThis.ed = editNote(els.b, taskList.find(t => t.id === 'b')); ed.input.value = '중간까지'; $('filter').value = 'example.com/a'; render()");
  assert.deepEqual(notes, ['a:쓰는 중', 'b:중간까지']);
});

test('0.8.2: 목록을 한 번 그릴 때 탭 줄은 한 번만 그린다', async () => {
  const h = harness({ getTasks: async () => Array.from({ length: 50 }, (_, i) => ({ id: 't' + i, url: 'https://example.com/' + i, status: 'done', count: 1 })) });
  await settle();
  assert.equal(h.evaluate('(() => { let n = 0; const old = renderTabs; renderTabs = () => { n++; old(); }; render(); return n; })()'), 1);
});

test('0.8.2: 모음에서 늦게 도착한 예전 결과가 새 결과를 덮지 않는다', async () => {
  const wait = [];
  const h = harness({ listGallery: () => new Promise(r => wait.push(r)) });
  await settle();
  h.evaluate('renderGallery(); renderGallery()');
  const item = (n) => ({ path: `C:\\d\\${n}.mp4`, name: n + '.mp4', url: 'file:///x', type: 'video' });
  wait[1]([item(1), item(2)]); await settle();
  wait[0]([item(1)]); await settle();
  assert.equal(h.elements.get('gallery-count').textContent, '2개');
});

test('0.8.2: 켜 둔 동안 새 버전이 나오면 알림 띠를 띄운다', async () => {
  let push;
  const h = harness({ onAppUpdate: (f) => { push = f; } });
  await settle();
  push({ latest: 'v9.9.9' });
  assert.match(h.elements.get('updatebanner').textContent, /v9\.9\.9/);
  assert.equal(h.elements.get('updatebanner').hidden, false);
});

// ── 0.8.2 재점검에서 찾은 것 ──
const done = (id, more) => ({ id, url: 'https://example.com/' + id, status: 'done', count: 1, ...more });
test('재점검: 카드에 보이는 제목(파일 이름)으로 찾을 수 있다', async () => {
  const h = harness({ getTasks: async () => [done('a', { file: 'C:\\d\\고양이 영상.mp4' }), done('b')] });
  await settle();
  h.elements.get('filter').value = '고양이'; h.evaluate('render()');
  assert.deepEqual([...h.elements.get('tasks').children].map(li => li.title), ['https://example.com/a']);
});
test('재점검: 여러 개를 붙여넣거나 골라 받아도 기록 쓰기는 한 번이다', async () => {
  const puts = [];
  const h = harness({ putTasks: async (l) => { puts.push(l.length); }, getTasks: async () => ['a', 'b', 'c'].map(id => done(id, { status: 'fail' })) });
  await settle();
  h.evaluate('startMany(taskList.slice())');
  h.evaluate("enqueueUrls(['https://e.com/1', 'https://e.com/2', 'https://e.com/3', 'https://e.com/4'], 'auto')");
  assert.deepEqual(puts, [3, 4]);
});
test('재점검: 0.25초 안에 버린 상태도 잠시 뒤 한 번은 팝업에 보낸다', async () => {
  const h = harness();
  await settle();
  h.evaluate("addTasks(['https://e.com/1'], 'auto')");
  await settle(); await settle();
  for (const [f, ms] of h.timers.splice(0)) if (ms === 250) f();
  assert.equal(h.published.at(-1).active[0].status, 'downloading');
});
test('재점검: 작은 창에는 누른 영상이 꼭 들어가게 200개를 잘라 보낸다', async () => {
  const sent = [];
  const h = harness({ openPip: async (items, i) => { sent.push([items.length, items[i]]); return true; } });
  await settle();
  for (const i of [0, 99, 300, 499]) await h.evaluate('openPipAt(Array.from({ length: 500 }, (_, n) => n), ' + i + ')');
  await h.evaluate('openPipAt([7, 8, 9], 2)');
  assert.deepEqual(sent, [[200, 0], [200, 99], [200, 300], [200, 499], [3, 9]]);
});
test('재점검: 기록을 읽지 못하면 다시 읽고, 끝내 안 되면 알려 준다', async () => {
  let n = 0;
  const h = harness({ getTasks: async () => { if (++n < 3) throw new Error('EBUSY'); return [done('a')]; } });
  for (let i = 0; i < 4; i++) { await settle(); for (const [f, ms] of h.timers.splice(0)) if (ms === 2000) f(); }
  await settle();
  assert.equal(h.evaluate('taskList.length'), 1);
  const bad = harness({ getTasks: async () => { throw new Error('EBUSY'); } });
  for (let i = 0; i < 6; i++) { await settle(); for (const [f, ms] of bad.timers.splice(0)) if (ms === 2000) f(); }
  assert.equal(bad.elements.get('toast').hidden, false);
});
test('재점검: 로그인 창이 열린 동안 링크 칸에 쓴 글을 덮지 않는다', async () => {
  const h = harness({ getTasks: async () => [done('a', { status: 'fail', needsLogin: true })] });
  await settle();
  let close, asked;
  h.elements.get('instalogin').onclick = () => { asked = h.elements.get('url').value; return new Promise(r => { close = r; }); };
  h.elements.get('url').value = 'old';
  const p = h.evaluate('loginThenRetry(taskList[0])');
  assert.equal(h.elements.get('url').value, 'old');
  h.elements.get('url').value = 'https://new.link'; close(null); await p;
  assert.deepEqual([asked, h.elements.get('url').value], ['https://example.com/a', 'https://new.link']);
});
test('재점검: 담자마자 받아도 제목이 붙고, 오래전에 담은 링크는 받은 날로 센다', async () => {
  let meta, finish;
  const h = harness({ saveLink: () => new Promise(r => { meta = r; }), download: () => new Promise(r => { finish = r; }) });
  await settle();
  h.elements.get('url').value = 'https://e.com/1';
  h.evaluate("keepLinks(); taskList[0].at = new Date(Date.now() - 20 * 86400000).toISOString(); startOne(taskList[0])");
  await settle();
  meta({ title: '읽어 온 제목' }); await settle();
  assert.equal(h.evaluate('taskList[0].title'), '읽어 온 제목');
  finish({ ok: true, count: 3, bytes: 1 }); await settle();
  assert.equal(h.published.at(-1).week, 3);
});
test('재점검: 대기 취소도 실제 받기를 멈추라고 알린다(화면을 새로 고친 직후 대비)', async () => {
  const h = harness();
  await settle();
  h.evaluate("addTasks(['https://e.com/1', 'https://e.com/2'], 'auto'); cancelTask(taskList[1])");
  assert.equal(h.calls.filter(c => c[0] === 'cancel').length, 1);
});
test('재점검: 설치하지 못하면 업데이트 띠가 원래 글로 돌아간다', async () => {
  const h = harness({ appUpdate: async () => ({ latest: 'v0.9.2' }), openAppUpdate: async () => false });
  await settle();
  const b = h.elements.get('updatebanner'), idle = b.textContent;
  assert.match(idle, /새 버전이 나왔어요: v0\.9\.2/);
  const p = b.onclick(); assert.match(b.textContent, /받는 중/); await p;
  assert.equal(b.textContent, idle);
});
test('재점검: 카드 그림은 끌리지 않는다', async () => {
  const h = harness(); await settle();
  const drag = (img) => { let stopped = false; h.cb['doc:dragstart']({ target: { closest: s => s === 'img' && img }, preventDefault() { stopped = true; } }); return stopped; };
  assert.deepEqual([drag(true), drag(false)], [true, false]);
});

test('받는 중 카드: 채널 이름과 지금 받는 영상·순서·속도·용량을 보여 주고, 멈췄다가 이어 받는다', async () => {
  let finish; const url = 'https://www.youtube.com/@cat';
  const h = harness({ download: () => new Promise(r => { finish = r; }) });
  await settle();
  h.evaluate(`addTasks(['${url}'], 'auto')`); await settle(); await settle();
  const li = cardOf(h, url), text = (s) => li.querySelector(s).textContent;
  const id = h.evaluate('taskList[0].id'), press = (name, el = li) => el.querySelector('.right').children.find(b => b.title === name).onclick();
  assert.equal(text('.statusText'), '읽는 중…');
  h.cb.job({ jobId: id, type: 'item', title: '첫 영상', list: '[채널] 고양이', group: '동영상', index: 1, total: 4, thumb: 'https://i.ytimg.com/vi/a/mqdefault.jpg' });
  h.cb.job({ jobId: id, type: 'progress', files: 1, file: 'C:\\d\\1.mp4', bytes: 1e7 });
  h.cb.job({ jobId: id, type: 'item', title: '둘째 영상', list: '[채널] 고양이', group: '동영상', index: 2, total: 4, thumb: 'https://i.ytimg.com/vi/b/mqdefault.jpg' });
  h.cb.job({ jobId: id, type: 'progress', percent: 50, speed: '2.00MiB/s', eta: '00:03', bytes: 1.5e7 });
  assert.equal(text('.title'), '[채널] 고양이');
  assert.equal(text('.now'), '둘째 영상');
  assert.equal(text('.statusText'), '동영상 2 / 4 · 이 영상 50% · 2.1 MB/s');
  assert.equal(text('.sz'), '15.0 MB');
  assert.equal(text('.cnt'), '');
  assert.equal(li.querySelector('.bar').style.width, '37.5%'); // 막대는 4개 가운데 1.5개
  assert.match(li.querySelector('.thumb').innerHTML, /vi\/b\/mqdefault/);
  press('폴더 열기'); press('잠시 멈추기');
  assert.deepEqual(h.calls.filter(c => ['show', 'pause'].includes(c[0])), [['show', 'C:\\d\\1.mp4'], ['pause', id]]);
  finish({ ok: false, canceled: true, paused: true, count: 1, bytes: 1e7, file: 'C:\\d\\1.mp4' }); await settle(); await settle();
  const paused = cardOf(h, url);
  assert.equal(paused.querySelector('.statusText').textContent, '멈춤 · 동영상 2 / 4');
  assert.equal(h.evaluate("tabCount(STABS.find(s => s.key === 'active'))"), 1);
  press('이어 받기', paused); await settle(); await settle();
  assert.equal(h.evaluate('taskList[0].status'), 'downloading');
});

test('받는 중 카드: 처음부터 다시 읽어야 하는 사이트에는 [잠시 멈추기]가 없고, 이상한 그림 주소는 쓰지 않는다', async () => {
  const h = harness(); await settle();
  h.evaluate("addTasks(['https://x.com/a/status/1'], 'auto')"); await settle(); await settle();
  const li = cardOf(h, 'https://x.com/a/status/1');
  assert.ok(!btnTitles(li).includes('잠시 멈추기'));
  h.cb.job({ jobId: h.evaluate('taskList[0].id'), type: 'item', title: 'a', index: 0, total: 0, thumb: 'https://a/"onerror="x' });
  assert.doesNotMatch(li.querySelector('.thumb').innerHTML, /onerror/);
});
