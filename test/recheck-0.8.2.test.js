'use strict';
// 0.8.2 재점검에서 찾은 버그가 되돌아오지 않게 지키는 시험
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), http = require('http');
const { EventEmitter } = require('events');
const shared = require('../extension/shared');
const { createBridgeServer } = require('../bridge');
const engine = require('../engine'), aria2 = require('../aria2'), proc = require('../proc');
const { linkOrCopy, savePostText } = require('../post-text');
const { importOldData } = require('../import-old');
const { createThreadsHandler } = require('../threads-browser');
const store = require('../task-store');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-recheck-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const dir = (n) => { const d = path.join(tmp, n); fs.mkdirSync(d, { recursive: true }); return d; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// ── 확장 ──
test('우클릭: 영상 페이지 링크는 웹페이지 파일로 받지 않고, blob 영상은 페이지 주소를 보낸다', () => {
  const t = shared.menuTarget;
  assert.deepEqual(t({ linkUrl: 'https://www.youtube.com/watch?v=a' }), { url: 'https://www.youtube.com/watch?v=a', mode: 'auto' });
  assert.deepEqual(t({ linkUrl: 'https://a.com/b.zip?x=1' }), { url: 'https://a.com/b.zip?x=1', mode: 'file' });
  assert.equal(t({ mediaType: 'image', srcUrl: 'https://a.com/img?id=3' }).mode, 'file');
  assert.deepEqual(t({ mediaType: 'video', srcUrl: 'blob:https://a.com/1', pageUrl: 'https://a.com/watch' }), { url: 'https://a.com/watch', mode: 'video' });
  assert.deepEqual(t({ mediaType: 'video', srcUrl: 'blob:x', frameUrl: 'https://player.com/1', pageUrl: 'https://a.com/' }), { url: 'https://player.com/1', mode: 'video' });
  assert.equal(t({ mediaType: 'image', srcUrl: 'data:image/png;base64,A', pageUrl: 'https://a.com/' }), null);
});

function background({ replies = [], version = '1', codeVersion = '1' } = {}) {
  const posts = [], cb = {}, saved = { token: 'T', codeVersion }, state = { reloads: 0, version };
  const on = (n) => ({ addListener: (f) => { cb[n] = f; } });
  const chrome = {
    runtime: { id: 'x', getURL: (p) => 'ext://' + p, reload: () => state.reloads++, onInstalled: on('installed'), onMessage: on('message'), onStartup: on('startup'), openOptionsPage() {}, getManifest: () => ({ version }) },
    contextMenus: { create() {}, onClicked: on('menu') },
    storage: { local: { get: async (k) => (typeof k === 'string' ? { [k]: saved[k] } : { ...saved }), set: async (o) => Object.assign(saved, o) }, onChanged: on('changed') },
    webRequest: { onBeforeRequest: on('request'), onHeadersReceived: on('headers'), onResponseStarted: on('resp'), onCompleted: on('completed') },
    tabs: { onRemoved: on('removed'), onUpdated: on('updated'), create: async () => ({ id: 9 }), remove: async () => {} },
    webNavigation: { onCommitted: on('nav') },
    cookies: { getAll: async () => [{ name: 'sid', value: 'v', domain: 'a.com', path: '/' }] },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
    notifications: { create() {} }, downloads: { download: async () => 1, onDeterminingFilename: on('name'), onChanged: on('dl') }, alarms: { create() {}, onAlarm: on('alarm') },
  };
  const ctx = vm.createContext({
    chrome, ...shared, importScripts() {}, console, URL, AbortSignal, AbortController, navigator: { userAgent: 'UA' }, setTimeout: (f) => setTimeout(f, 5), clearTimeout,
    fetch: async (url, o) => {
      if (String(url).startsWith('ext://')) return { json: async () => ({ version: state.version }) };
      if (o && o.method === 'POST') { posts.push(JSON.parse(o.body)); await wait(20); const [status, json] = replies.shift() || [200, { ok: true }]; return { ok: status === 200, status, json: async () => json }; }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/background.js'), 'utf8'), ctx);
  const send = (msg) => new Promise(r => cb.message(msg, { tab: { id: 1, url: 'https://a.com/p' } }, r));
  return { posts, send, state, ctx, cb };
}
test('확장: 유튜브에는 어떤 방식으로 보내도 쿠키를 싣지 않는다', async () => {
  const b = background();
  await b.send({ type: 'send', url: 'https://www.youtube.com/watch?v=a', mode: 'auto' });
  await b.send({ type: 'send', url: 'https://a.com/x', mode: 'auto' });
  assert.equal(b.posts[0].cookies.length, 0);
  assert.equal(b.posts[1].cookies.length, 1);
});
test('확장: 쿠키가 너무 크면 빼고 다시 보내고, 앱이 거절하면 그 이유를 보여 준다', async () => {
  const b = background({ replies: [[413, {}], [200, { ok: true }], [400, { ok: false, error: '이 화질은 안 돼요' }]] });
  assert.equal((await b.send({ type: 'send', url: 'https://a.com/x', mode: 'auto' })).ok, true);
  assert.deepEqual(b.posts.map(p => p.cookies.length), [1, 0]);
  assert.equal((await b.send({ type: 'send', url: 'https://a.com/x', mode: 'auto' })).error, '이 화질은 안 돼요');
});
test('확장: 보내는 중에는 새로 고치지 않고 답을 전한 뒤에 한다', async () => {
  const b = background(); await wait(10);
  b.state.version = '2';
  const sent = b.send({ type: 'send', url: 'https://a.com/x', mode: 'auto' });
  await b.ctx.selfUpdate();
  assert.equal(b.state.reloads, 0);
  assert.equal((await sent).ok, true);
  await wait(60);
  assert.equal(b.state.reloads, 1);
});

// ── 브리지 ──
async function bridge(opts) {
  const jobs = [];
  const server = createBridgeServer({ token: 'T', port: 0, onJob: (j) => { jobs.push(j); return true; }, ...opts });
  await new Promise(r => server.once('listening', r));
  const port = server.address().port;
  const post = (body, p = '/add', headers = {}) => new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { 'content-type': 'application/json', authorization: 'Bearer T', 'x-downcat-token': 'T', ...headers } }, (res) => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(d) }));
    });
    q.on('error', reject); q.end(body); resolve.req = q; post.last = q;
  });
  return { server, jobs, post };
}
test('브리지: 화질 이름의 =은 받고, 못 쓰는 화질은 말없이 다른 화질을 받지 않고 거절한다', async () => {
  const b = await bridge();
  try {
    assert.equal((await b.post(JSON.stringify({ url: 'https://a.com/v', format: 'hls-audio=128000-video=900' }))).status, 200);
    assert.equal(b.jobs[0].format, 'hls-audio=128000-video=900');
    const bad = await b.post(JSON.stringify({ url: 'https://a.com/v', format: 'a b;c' }));
    assert.equal(bad.status, 400); assert.match(bad.json.error, /화질/); assert.equal(b.jobs.length, 1);
  } finally { b.server.close(); }
});
test('브리지: 너무 큰 요청은 연결을 끊지 않고 413으로 답한다', async () => {
  const b = await bridge();
  try { assert.equal((await b.post(JSON.stringify({ url: 'https://a.com/v', x: 'a'.repeat(200 * 1024) }))).status, 413); assert.equal(b.jobs.length, 0); }
  finally { b.server.close(); }
});
test('브리지: 확장이 기다리다 끊으면 연결 확인창에도 알려서 닫게 한다', async () => {
  let signal;
  const b = await bridge({ onPair: (i) => { signal = i.signal; return new Promise(r => i.signal.addEventListener('abort', () => r(false))); } });
  try {
    b.post('{}', '/pair', { origin: 'chrome-extension://hcaehgnpahddjceeamipjimeokagpgno' }).catch(() => {});
    for (let i = 0; i < 100 && !signal; i++) await wait(10);
    assert.equal(signal.aborted, false);
    b.post.last.destroy();
    for (let i = 0; i < 100 && !signal.aborted; i++) await wait(10);
    assert.equal(signal.aborted, true);
  } finally { b.server.close(); }
});

// ── 엔진 ──
test('화질을 골라 받으면 파일 이름에 화질이 붙어 앞서 받은 화질과 겹치지 않는다', () => {
  const name = (o) => engine.ytdlpArgs('https://a.com/v', 'out', o).find(x => x.includes('%(id)s'));
  assert.match(name({ format: '137+140' }), /%\(format_id\)s/);
  assert.doesNotMatch(name({}), /format_id/);
});
test('취소하면 껍데기가 띄운 하위 프로세스까지 끝난다', { skip: process.platform !== 'win32' }, async () => {
  const pidFile = path.join(dir('tree'), 'pid');
  const inner = 'setInterval(()=>{},1000)';
  const outer = `const c=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(inner)}],{stdio:'inherit'});require('fs').writeFileSync(${JSON.stringify(pidFile)},String(c.pid));setInterval(()=>{},1000)`;
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const how of ['취소', '앱 종료']) {
    fs.rmSync(pidFile, { force: true });
    const ac = new AbortController();
    const child = proc.run(process.execPath, ['-e', outer], { signal: ac.signal });
    const closed = new Promise(r => child.on('close', r));
    for (let i = 0; i < 200 && !(fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8')); i++) await wait(20);
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(alive(pid));
    if (how === '취소') ac.abort(); else proc.killAllSync();
    await closed;
    for (let i = 0; i < 100 && alive(pid); i++) await wait(20);
    assert.equal(alive(pid), false, how);
  }
});
test('일반 파일: 이름만 같은 예전 파일을 건드리지 않고, 내용까지 같으면 하나만 둔다', async () => {
  const out = dir('files'); fs.writeFileSync(path.join(out, 'f.zip'), '예전 내용');
  for (const [body, want] of [['새 내용', 'f (1).zip'], ['예전 내용', 'f.zip']]) {
    const s = aria2.openStage('https://a.com/f.zip', out);
    fs.writeFileSync(path.join(s, 'f.zip'), body);
    assert.deepEqual((await aria2.takeOut(s, out)).map(f => path.basename(f)), [want]);
    aria2.closeStage(s);
  }
  assert.equal(fs.readFileSync(path.join(out, 'f.zip'), 'utf8'), '예전 내용');
  assert.deepEqual(fs.readdirSync(out).sort(), ['f (1).zip', 'f.zip']); // 임시 폴더도 남지 않는다
});
test('일반 파일: 받다 만 것은 진행 기록이 있을 때만 이어 받는다', () => {
  const out = dir('resume'), s = aria2.openStage('https://a.com/a', out);
  for (const n of ['a.bin', 'a.bin.aria2', 'b.bin']) fs.writeFileSync(path.join(s, n), 'x');
  aria2.closeStage(s);
  const again = aria2.openStage('https://a.com/a', out);
  assert.equal(again, s);
  assert.deepEqual(fs.readdirSync(again).sort(), ['a.bin', 'a.bin.aria2']);
  assert.notEqual(aria2.openStage('https://a.com/a', out), s); // 같은 주소를 동시에 받으면 폴더가 다르다
});
test('일반 파일: 실패 이유와 로그인 필요를 알려 준다', () => {
  assert.equal(aria2.ariaFailure('errorCode=22 The response status is not successful. status=403', 22).needsLogin, true);
  assert.match(aria2.ariaFailure('errorCode=3 Resource not found', 3).error, /찾을 수 없어요/);
  assert.match(aria2.ariaFailure('', 9).error, /공간/);
});
test('하드링크를 못 만드는 저장 폴더(USB 등)에서는 복사로 저장하고 덮어쓰지 않는다', async (t) => {
  const fsp = require('node:fs/promises');
  t.mock.method(fsp, 'link', async () => { throw Object.assign(Error('not supported'), { code: 'EISDIR' }); });
  const d = dir('usb'), a = path.join(d, 'a'), b = path.join(d, 'b');
  fs.writeFileSync(a, '내용'); await linkOrCopy(a, b);
  assert.equal(fs.readFileSync(b, 'utf8'), '내용');
  fs.writeFileSync(b, '남의 것');
  await assert.rejects(linkOrCopy(a, b), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(b, 'utf8'), '남의 것');
  const saved = await savePostText({ code: 'ABC', text: '본문', author: 'u' }, d);
  assert.ok(fs.existsSync(saved.file));
});

// ── 기록 ──
test('예전 기록 가져오기: 받다 만 작업은 취소됨으로, 지금 대기 중인 작업은 잘리지 않는다', () => {
  const old = dir('old');
  fs.writeFileSync(path.join(old, 'tasks.json'), JSON.stringify([...Array(600)].map((_, i) => ({ id: 'o' + i, status: i ? 'done' : 'downloading', at: '2026-12-20' }))));
  const cur = [{ id: 'q', status: 'queued', at: '2020-01-01' }];
  const { tasks } = importOldData(old, { settings: {}, tasks: cur, cookiesTxt: path.join(old, 'none'), keys: [] });
  assert.ok(tasks.some(t => t.id === 'q'));
  assert.equal(tasks.filter(t => t.status === 'downloading').length, 0);
});
test('고른 화질은 나중에 기록에 채워지고 쿠키는 여전히 적지 않는다', () => {
  const [t] = store.put([{ id: 'a', url: 'u', status: 'fail' }], [{ id: 'a', url: 'https://a.com', status: 'queued', extra: { format: '18', cookies: ['S'] } }]);
  assert.deepEqual(t.extra, { format: '18' });
});

// ── Threads ──
function threads(pages, resolveTimeoutMs = 400) {
  let n = 0;
  const session = { fromPartition: () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, cookies: { set: async (c) => { if (c.name === 'bad') throw Error('invalid cookie'); } }, fetch: async () => new Response(Buffer.from('x')), clearStorageData: async () => {}, clearCache: async () => {} }) };
  class Win { constructor() { this.webContents = Object.assign(new EventEmitter(), { setUserAgent() {}, setWindowOpenHandler() {}, executeJavaScript: async () => pages[Math.min(n++, pages.length - 1)] }); } async loadURL() {} isDestroyed() { return this.dead; } destroy() { this.dead = true; } }
  return createThreadsHandler({ BrowserWindow: Win, session })('https://www.threads.com/@u/post/ABC', { outDir: dir('th'), resolveTimeoutMs });
}
const post = { code: 'ABC', author: 'u', authorName: '', textKnown: true, text: '확인한 본문', publishedAt: null, sourceUrl: 'https://www.threads.com/@u/post/ABC', media: [], expectedCount: 0 };
test('Threads: 로그인 문구가 잠깐 보였다고 로그인하라고 하지 않는다', async () => {
  const r = await threads([{ loginWall: true }, { loginWall: false, post }], 5000);
  assert.equal(r.needsLogin, undefined); assert.equal(r.ok, true);
});
test('Threads: 끝까지 로그인 화면이면 로그인이 필요하다고 한다', async () => {
  assert.equal((await threads([{ loginWall: true }])).needsLogin, true);
});
test('Threads: 시간이 다 돼도 읽은 본문은 저장한다', async () => {
  const r = await threads([{ loginWall: false, post: { ...post, incomplete: true, expectedCount: 1 } }]);
  assert.equal(r.ok, false);
  assert.match(fs.readFileSync(r.documentFile, 'utf8'), /확인한 본문/);
});
