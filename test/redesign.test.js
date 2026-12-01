'use strict';
// 0.6.0 리디자인·맥 호환 시험: 맥 도구 설정, GitHub 밖 배포처(ffmpeg) 설치, 맥 파일 링크 분배,
// 큰 창의 진행 섬·확인 필요·메뉴바 팝업 상태 보내기.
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
  const published = []; const cb = {};
  const api = {
    getSettings: async () => ({ parallel: 1 }), setSettings() {}, getCookieFile: async () => '', getTasks: async () => [],
    toolsStatus: async () => [], onToolsChanged() {}, onJobEvent: f => { cb.job = f; }, onClipboardUrl() {}, onBridgeJob() {},
    download: () => new Promise(() => {}), publishState: s => published.push(s), onPopCommand: f => { cb.pop = f; }, ...overrides,
  };
  const context = vm.createContext({ window: { api }, document: { getElementById: id => elements.get(id), createElement: t => new Element(t), addEventListener() {} },
    URL, console, setTimeout() {}, localStorage: { getItem: () => null, setItem() {} }, crypto: { randomUUID: () => 'new' }, alert() {}, confirm: () => false });
  vm.runInContext(fs.readFileSync(path.join(root, 'renderer.js'), 'utf8'), context);
  return { elements, published, cb, evaluate: s => vm.runInContext(s, context) };
}
const settle = () => new Promise(r => setImmediate(r));

test('확인이 필요해요: 실패·일부 받음을 모으고 문제에 맞는 해결 버튼을 단다', async () => {
  const h = harness({ getTasks: async () => [
    { id: 'a', url: 'https://www.instagram.com/p/x', status: 'fail', needsLogin: true, error: '로그인 필요' },
    { id: 'b', url: 'https://x.com/u/status/1', status: 'partial', count: 1 },
    { id: 'c', url: 'https://youtu.be/z', status: 'done', count: 1, file: 'C:\\d\\영상 제목.webm' },
  ] });
  await settle();
  assert.equal(h.elements.get('needs-wrap').hidden, false);
  const needs = h.elements.get('needs').children;
  assert.equal(needs.length, 2);
  assert.match(needs[0].children[0].innerHTML, /로그인하고 다시/);
  assert.match(needs[1].children[0].innerHTML, /빠진 것 다시/);
  assert.equal(h.elements.get('island').hidden, true); // 받는 중인 작업이 없으면 섬은 숨김
  const last = h.published.at(-1);
  assert.equal(last.needCount, 2);
  assert.equal(last.recent[0].title.includes('영상 제목') || last.recent.some(t => t.title === '영상 제목'), true);
  // 실패 카드에는 폴더 버튼이 없다
  const failCard = h.elements.get('tasks').children.find(li => li.title === 'https://www.instagram.com/p/x');
  assert.ok(!failCard.querySelector('.right').children.some(b => b.title === '폴더 열기'));
});

test('진행 섬과 팝업 명령: 팝업에서 넣은 링크가 큰 창 대기열로 들어간다', async () => {
  const h = harness();
  await settle();
  h.cb.pop({ type: 'add', urls: ['https://youtu.be/abc', 'not-a-url'] });
  await settle(); await settle();
  assert.equal(h.evaluate('taskList.length'), 1);
  assert.equal(h.evaluate('taskList[0].status'), 'downloading');
  assert.equal(h.elements.get('island').hidden, false);
  h.cb.job({ jobId: 'new', type: 'progress', percent: 42, speed: '3MiB/s' });
  assert.equal(h.evaluate('taskList[0]._pct'), 42);
  h.evaluate('publishState(true)');
  const last = h.published.at(-1);
  assert.equal(last.activeCount, 1);
  assert.equal(last.active[0].pct, 42);
});
