'use strict';
// 0.8.2 재점검에서 남겨 둔 일(설정 검사·CSP·내부망·세션·화질·확장 권한)을 고친 뒤 되돌아오지 않게 지키는 시험
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { safePatch } = require('../settings-guard');
const { takeTempSession } = require('../temp-session');
const { fetchMeta, isPrivateHost } = require('../link-meta');
const engine = require('../engine');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('설정: 화면은 정해진 이름과 값만 바꿀 수 있다', () => {
  const ck = 'C:\\data\\cookies.txt';
  assert.deepEqual(safePatch({ outDir: 'C:\\Startup', bridgeToken: 'x', appUpdate: {}, __proto__: { notify: false } }, ck), {});
  assert.deepEqual(safePatch({ parallel: 3, rateLimit: '5M', notify: false, ytHeight: 1080 }, ck), { parallel: 3, rateLimit: '5M', notify: false, ytHeight: 1080 });
  assert.deepEqual(safePatch({ parallel: 9999, rateLimit: '5M --exec', notify: 'yes', ytHeight: '1080' }, ck), {});
  assert.deepEqual(safePatch({ cookieFile: 'C:\\other.txt' }, ck), {});
  assert.deepEqual(safePatch({ cookieFile: ck }, ck), { cookieFile: ck });
  for (const bad of [null, 1, 'x']) assert.deepEqual(safePatch(bad, ck), {});
});
test('설정 화면의 모든 선택지는 저장된다', () => {
  const html = read('settings.html');
  for (const id of ['ytHeight', 'threadsProfileLimit', 'parallel', 'rateLimit']) {
    const values = [...html.match(new RegExp(`<select id="${id}"[\\s\\S]*?</select>`))[0].matchAll(/value="([^"]*)"/g)].map(m => id === 'rateLimit' ? m[1] : Number(m[1]));
    assert.ok(values.length > 1);
    for (const v of values) assert.deepEqual(safePatch({ [id]: v }), { [id]: v });
  }
  for (const [, id] of html.matchAll(/<input id="(\w+)" type="checkbox"/g)) assert.deepEqual(safePatch({ [id]: true }), { [id]: true }, id);
});
test('화면: 네 창 모두 CSP가 있고 태그 안에 실행 코드가 없다', () => {
  for (const f of ['index.html', 'settings.html', 'popover.html', 'pip.html']) {
    const csp = read(f).match(/Content-Security-Policy" content="([^"]+)"/)[1];
    assert.doesNotMatch(csp.match(/script-src[^;]*|default-src[^;]*/g).join(' '), /unsafe|https?:|\*/, f);
  }
  for (const f of ['index.html', 'settings.html', 'popover.html', 'pip.html', 'renderer.js', 'settings.js', 'popover.js', 'pip.js']) assert.doesNotMatch(read(f), /<[a-z][^>\n]* on[a-z]+="/, f);
});
test('링크 정보: 내부 IP로 풀리는 도메인과 넘겨준 내부 주소에는 요청을 보내지 않는다', async () => {
  for (const h of ['::ffff:127.0.0.1', '[::ffff:7f00:1]', '100.64.0.1', '0.1.2.3', '224.0.0.1', 'fe90::1']) assert.ok(isPrivateHost(h), h);
  for (const h of ['100.128.0.1', '2606:4700::1111', '[::ffff:808:808]']) assert.ok(!isPrivateHost(h), h);
  const asked = [], lookup = async (h) => [{ address: h === 'evil.example' ? '192.168.0.1' : '93.184.216.34' }];
  const web = async (url) => {
    asked.push(url);
    if (url.endsWith('/start')) return { status: 302, headers: new Headers({ location: 'http://127.0.0.1:8080/admin' }) };
    if (url.endsWith('/hop')) return { status: 301, headers: new Headers({ location: 'https://evil.example/' }) };
    if (url.endsWith('/loop')) return { status: 302, headers: new Headers({ location: '/loop' }) };
    if (url.endsWith('/ok')) return { status: 302, headers: new Headers({ location: 'https://b.example/dir/page' }) };
    return { ok: true, status: 200, headers: new Headers(), text: async () => '<title>끝</title><meta property="og:image" content="t.jpg">' };
  };
  const get = (p) => fetchMeta(p, web, lookup);
  const none = { title: null, thumb: null, playUrl: null };
  assert.deepEqual(await get('https://evil.example/'), none); assert.equal(asked.length, 0);
  assert.deepEqual(await get('https://a.example/start'), none); assert.deepEqual(asked, ['https://a.example/start']);
  assert.deepEqual(await get('https://a.example/hop'), none); assert.ok(!asked.some(u => u.includes('evil')));
  asked.length = 0; assert.deepEqual(await get('https://a.example/loop'), none); assert.ok(asked.length <= 6);
  assert.deepEqual(await get('https://a.example/ok'), { title: '끝', thumb: 'https://b.example/dir/t.jpg', playUrl: null });
});
test('임시 세션: 깨끗이 비운 것만 다시 쓰고, 취소했거나 비우지 못했으면 버린다', async () => {
  let fail = false; const made = [];
  const session = { fromPartition: (name) => { const s = { name, cleared: 0, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, async clearStorageData() { if (fail) throw Error('x'); s.cleared++; }, async clearCache() {} }; made.push(s); return s; } };
  const a = takeTempSession(session, 'x'), b = takeTempSession(session, 'x');
  assert.notEqual(a.ses, b.ses); // 동시에 도는 작업끼리는 나누지 않는다
  await a.release(true); assert.equal(a.ses.cleared, 1);
  const c = takeTempSession(session, 'x'); assert.equal(c.ses, a.ses);
  await a.release(true); // 두 번 놓아도 남이 쓰는 세션을 비우지 않는다
  assert.equal(c.ses.cleared, 1);
  assert.notEqual(takeTempSession(session, 'telegram').ses, b.ses);
  await b.release(false); fail = true; await c.release(true);
  const d = takeTempSession(session, 'x'); assert.ok(d.ses !== a.ses && d.ses !== b.ses);
  assert.equal(new Set(made.map(s => s.name)).size, made.length);
});
test('X·Threads·텔레그램 게시물은 화질 목록 대신 가장 좋은 화질 하나만 알린다', async () => {
  for (const u of ['https://x.com/a/status/123', 'https://www.threads.com/@a/post/ABC', 'https://t.me/TestChannel/12']) {
    const r = await engine.probeFormats(u); assert.equal(r.bestOnly, true, u); assert.equal(r.ok, true);
  }
  assert.equal((await engine.probeFormats('https://www.threads.com/@a')).ok, false);
});
test('확장: 겹치는 권한을 요구하지 않는다', () => {
  const m = JSON.parse(read('extension/manifest.json'));
  assert.ok(!m.permissions.includes('tabs')); assert.deepEqual(m.host_permissions, ['<all_urls>']);
});
