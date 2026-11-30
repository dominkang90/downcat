'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { browserDownloadable, siteFolder, versionLess } = require('../extension/shared');
const { createBridgeServer } = require('../bridge');

test('확장 단독: 직접 파일·사진만 브라우저가 받고, 스트림·blob·페이지 주소는 앱이 필요', () => {
  for (const [url, mode] of [['https://a.com/x.jpg', 'file'], ['https://a.com/v.mp4?sig=1', 'file'], ['http://a.com/p.png', 'image']]) {
    assert.equal(browserDownloadable(url, mode), true, url);
  }
  for (const [url, mode] of [
    ['https://a.com/live/index.m3u8', 'file'], ['https://a.com/v.mpd?x=1', 'file'], ['https://a.com/seg1.m4s', 'file'], // 조각 스트림
    ['https://a.com/v.mp4', 'video'], ['https://youtube.com/watch?v=1', 'auto'],                                       // yt-dlp가 필요한 방식
    ['blob:https://a.com/1234', 'file'], ['data:image/png;base64,AA', 'image'], ['', 'file'],
  ]) assert.equal(browserDownloadable(url, mode), false, url);
});

test('확장 단독: 저장 폴더는 보던 페이지의 사이트 이름, 경로로 쓸 수 없는 글자는 없음', () => {
  assert.equal(siteFolder('https://www.Example.com/post/1', 'https://cdn.other.net/a.jpg'), '받냥이/example.com');
  assert.equal(siteFolder(undefined, 'https://cdn.other.net/a.jpg'), '받냥이/cdn.other.net');   // 페이지를 모르면 파일 주소 기준
  assert.equal(siteFolder('chrome://extensions', 'https://a.com/x'), '받냥이/a.com');
  assert.equal(siteFolder('https://한글.kr/', 'https://a.com/x'), '받냥이/xn--bj0bj06e.kr');
  assert.equal(siteFolder('not a url', 'also bad'), '받냥이');
  for (const page of ['https://../x', 'https://a.com/../../etc', 'https://[::1]/x', 'https://a.com\\..\\x']) {
    assert.doesNotMatch(siteFolder(page, 'https://a.com/x'), /\.\.|[\\:*?"<>|]|\/$/, page);
  }
});

test('확장 버전 비교는 숫자 기준', () => {
  assert.equal(versionLess('0.2.0', '0.3.0'), true);
  assert.equal(versionLess('0.9.0', '0.10.0'), true);
  assert.equal(versionLess('0.3.0', '0.3.0'), false);
  assert.equal(versionLess('0.3.1', '0.3.0'), false);
});

test('/ping은 앱에 든 확장 버전을 알려 주고, 없으면 예전 응답 그대로', async () => {
  for (const [extVersion, want] of [['0.3.0', { ok: true, app: 'downcat', extVersion: '0.3.0' }], [undefined, { ok: true, app: 'downcat' }]]) {
    const server = createBridgeServer({ token: 't', onJob: () => true, extVersion, port: 0 });
    await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
    try { assert.deepEqual(await (await fetch(`http://127.0.0.1:${server.address().port}/ping`)).json(), want); }
    finally { await new Promise((r) => server.close(r)); }
  }
});

// 배경 스크립트를 가짜 chrome·fetch로 돌린다. 앱은 꺼져 있다가 downcat:// 주소를 열면 켜진다.
function loadBackground() {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const ext = path.join(__dirname, '..', 'extension');
  const ev = { addListener() {} };
  const s = { on: false, opened: [], adds: 0, downloads: [] };
  const open = async (_id, o) => { s.opened.push((o || _id).url); s.on = true; };
  const ctx = vm.createContext({
    setTimeout, URL, navigator: { userAgent: 'test' }, s,
    importScripts: (f) => vm.runInContext(fs.readFileSync(path.join(ext, f), 'utf8'), ctx),
    fetch: async (url) => {
      if (String(url).includes('manifest.json')) return { json: async () => ({ version: '1' }) };
      if (!s.on) throw new Error('꺼짐');
      if (String(url).endsWith('/ping')) return { ok: true };
      return ++s.adds === 1 ? { ok: false, status: 503 } : { ok: true, status: 200 }; // 처음엔 창이 아직 뜨는 중
    },
    chrome: {
      runtime: { id: 'x', getURL: (f) => f, onInstalled: ev, onMessage: ev, reload() {} },
      storage: { local: { get: async () => ({ token: 't', codeVersion: '1' }), set: async () => {} } },
      webRequest: { onBeforeRequest: ev }, contextMenus: { onClicked: ev },
      tabs: { onUpdated: ev, onRemoved: ev, update: open, query: async () => [{ id: 7 }] },
      downloads: { onDeterminingFilename: ev, download: async (o) => { s.downloads.push(o.url); } },
      cookies: { getAll: async () => [] },
      action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(ext, 'background.js'), 'utf8'), ctx);
  return ctx;
}

test('앱이 꺼져 있을 때: 유튜브는 받냥이를 켜서 보내고, 직접 파일은 앱을 깨우지 않고 브라우저로 받는다', async () => {
  const ctx = loadBackground();
  const file = await ctx.sendToDowncat('https://a.com/x.jpg', 'file', { id: 7, url: 'https://a.com/' });
  assert.equal(file.via, 'browser');
  assert.deepEqual(ctx.s.opened, []);
  const yt = await ctx.sendToDowncat('https://www.youtube.com/watch?v=1', 'video', { id: 7, url: 'https://www.youtube.com/watch?v=1' });
  assert.equal(yt.ok, true);
  assert.equal(yt.via, 'app');
  assert.deepEqual(ctx.s.opened, ['downcat://open']);
  assert.equal(ctx.s.adds, 2); // 503 한 번 뒤 다시 보내 성공
});

test('앱이 켜진 직후(창이 아직 뜨는 중, 503): 앱을 또 켜지 않고 다시 보내 성공한다', async () => {
  const ctx = loadBackground();
  ctx.s.on = true;
  const yt = await ctx.sendToDowncat('https://www.youtube.com/watch?v=1', 'video', { id: 7, url: 'https://www.youtube.com/watch?v=1' });
  assert.equal(yt.via, 'app');
  assert.deepEqual(ctx.s.opened, []);
  assert.equal(ctx.s.adds, 2);
});

// 페이지 스크립트(content.js)를 가짜 화면으로 돌린다. 상자는 [왼쪽, 위, 오른쪽, 아래]와 overflow로 흉내 낸다.
test('버튼 자리: 영상이 바깥 상자에 통째로 가려졌을 때만 그 상자 자리를 쓴다', () => {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const fake = () => ({ style: {}, addEventListener() {}, append() {}, appendChild() {} });
  const ctx = vm.createContext({
    setInterval() {}, innerWidth: 1280, innerHeight: 900,
    window: { addEventListener() {} },
    document: { createElement: fake, documentElement: fake(), addEventListener() {}, querySelectorAll: () => [] },
    chrome: { runtime: { sendMessage: async () => true } },
    getComputedStyle: (e) => ({ overflow: e.overflow }),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'content.js'), 'utf8'), ctx);
  const box = ([left, top, right, bottom], overflow, parentElement = null) => ({
    overflow, parentElement,
    getBoundingClientRect: () => ({ left, top, right, bottom, width: right - left, height: bottom - top }),
  });
  const at = (v) => { const r = ctx.shownRect(v); return [r.left, r.top, r.right, r.bottom]; };

  // 유튜브 재생 전: 영상은 플레이어 위쪽 밖에 있고, 플레이어(overflow: hidden)가 가린다 → 플레이어 자리
  const player = box([24, 68, 870, 703], 'hidden', box([0, 0, 1280, 3000], 'visible'));
  assert.deepEqual(at(box([24, -567, 871, 68], undefined, box([24, 68, 870, 68], 'visible', player))), [24, 68, 870, 703]);
  // 재생 중: 영상이 플레이어 안에 있다 → 영상 자리 그대로
  assert.deepEqual(at(box([24, 68, 871, 703], undefined, player)), [24, 68, 871, 703]);
  // 크기 없는 껍데기 상자(overflow: hidden)는 가리는 상자로 치지 않는다 → 영상 자리 그대로
  assert.deepEqual(at(box([24, 68, 871, 703], undefined, box([0, 0, 0, 0], 'hidden', player))), [24, 68, 871, 703]);
});
