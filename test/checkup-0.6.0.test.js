'use strict';
// 2026-12-21 점검에서 고친 것들이 다시 깨지지 않게 지키는 시험.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const engine = require('../engine');
const aria2 = require('../aria2');
const { createBridgeServer } = require('../bridge');

test('yt-dlp 인자에 --progress가 있어야 진행률(DLPCT)이 찍힌다(--print가 --quiet를 켜므로)', () => {
  const a = engine.ytdlpArgs('https://www.youtube.com/watch?v=x', 'out', {});
  assert.ok(a.includes('--print'));
  assert.ok(a.includes('--progress'));
});

test('http(s)가 아닌 입력은 도구를 부르지 않고 실패, done은 한 번', async () => {
  for (const bad of ['--exec=calc', '-o x', 'file:///C:/Windows', 'javascript:alert(1)', '']) {
    const ev = [];
    const r = await engine.download(bad, { outDir: fs.mkdtempSync(path.join(os.tmpdir(), 'dc-')) }, (e) => ev.push(e));
    assert.strictEqual(r.ok, false, bad);
    assert.match(r.error, /http/);
    assert.strictEqual(ev.filter(e => e.type === 'done').length, 1);
  }
});

test('engine.setBinDir를 바꾸면 aria2도 그 폴더의 aria2c.exe를 쓴다(설치판 userData/bin)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-bin-'));
  fs.writeFileSync(path.join(dir, 'aria2c.exe'), '');
  engine.setBinDir(dir);
  try { assert.strictEqual(aria2.resolveAria2(), path.join(dir, 'aria2c.exe')); }
  finally { engine.setBinDir(path.join(__dirname, '..', 'bin')); }
});

function post(port, token) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/add',
      headers: { 'content-type': 'application/json', 'x-downcat-token': token } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    r.on('error', reject); r.end(JSON.stringify({ url: 'https://example.com/a.mp4', mode: 'auto' }));
  });
}

test('브리지 토큰을 함수로 주면 바뀐 토큰을 바로 쓴다(예전 데이터 가져오기 후 403 방지)', async () => {
  let tok = 'OLD-TOKEN-1234';
  const server = createBridgeServer({ token: () => tok, port: 0, onJob: () => true });
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  try {
    assert.strictEqual(await post(port, 'OLD-TOKEN-1234'), 200);
    tok = 'NEW-TOKEN-5678';
    assert.strictEqual(await post(port, 'OLD-TOKEN-1234'), 403);
    assert.strictEqual(await post(port, 'NEW-TOKEN-5678'), 200);
    assert.strictEqual(await post(port, 'NEW-TOKEN-567'), 403); // 길이만 다른 값도 거부
  } finally { server.close(); }
});

test('확장 페이지 버튼은 사람이 누른 클릭(isTrusted)만 받는다', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'content.js'), 'utf8');
  const clicks = src.match(/addEventListener\('click', (async )?\(e\) => \{\s*if \(!e\.isTrusted\) return;/g) || [];
  assert.ok(clicks.length >= 4, `isTrusted 검사 ${clicks.length}곳`);
});

test('확장 manifest 버전은 앱 버전과 같다(확장 자동 새로 고침은 버전이 바뀔 때만 돈다)', () => {
  const root = path.join(__dirname, '..');
  const app = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const ext = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
  assert.strictEqual(ext.version, app.version.replace(/-.*$/, ''));
});

test('설치는 exe 한 번 클릭, 정책(CRX) 설치 흔적 없음', () => {
  const root = path.join(__dirname, '..');
  const app = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(app.build.nsis.oneClick, true);
  assert.ok(!app.build.files.some(f => /\.crx$/.test(f)));
  const ext = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
  assert.strictEqual(ext.storage, undefined);
  for (const f of ['background.js', 'options.js']) assert.doesNotMatch(fs.readFileSync(path.join(root, 'extension', f), 'utf8'), /storage\.managed/);
});
