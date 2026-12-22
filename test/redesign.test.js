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
  const published = []; const cb = {}; const calls = [];
  const api = {
    getSettings: async () => ({ parallel: 1 }), setSettings() {}, getCookieFile: async () => '', getTasks: async () => [],
    toolsStatus: async () => [], onToolsChanged() {}, onJobEvent: f => { cb.job = f; }, onClipboardUrl() {}, onBridgeJob() {},
    download: () => new Promise(() => {}), publishState: s => published.push(s), onPopCommand: f => { cb.pop = f; },
    trashTask: (id, on) => calls.push(['trash', id, on]), removeTask: id => calls.push(['remove', id]), ...overrides,
  };
  const context = vm.createContext({ window: { api }, document: { getElementById: id => elements.get(id), createElement: t => new Element(t), addEventListener() {} },
    URL, console, setTimeout() {}, localStorage: { getItem: () => null, setItem() {} }, crypto: { randomUUID: () => 'new' }, alert() {}, confirm: () => false });
  vm.runInContext(fs.readFileSync(path.join(root, 'renderer.js'), 'utf8'), context);
  return { elements, published, cb, calls, evaluate: s => vm.runInContext(s, context) };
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
  const th = h.evaluate("thumbHtml({ url: 'https://www.threads.com/@a/post/1', status: 'fail' })");
  assert.doesNotMatch(th, /<img/);
  assert.match(th, />T<\/span>$/);
  // 같은 사이트는 늘 같은 색
  assert.equal(h.evaluate("monogram({ url: 'https://m.threads.com/x' })"), h.evaluate("monogram({ url: 'https://www.threads.com/y' })"));
  // http 그림 주소나 따옴표가 든 주소는 쓰지 않는다
  assert.doesNotMatch(h.evaluate(`thumbHtml({ url: 'https://a.com', thumbUrl: 'http://a.com/x.jpg' })`), /<img/);
  assert.doesNotMatch(h.evaluate(`thumbHtml({ url: 'https://a.com', thumbUrl: 'https://a.com/x".jpg' })`), /<img/);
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
  assert.equal(cardOf(h, 'https://www.youtube.com/watch?v=jNQXAC9IVRw').querySelector('.statusText').textContent, '받는 중 40% · 1MB/s');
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
