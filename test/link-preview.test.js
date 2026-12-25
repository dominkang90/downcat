'use strict';
// 링크 담기·작은 창(PiP): 재생 주소 만들기, 제목·썸네일 읽기, 내부 주소 차단, 작은 창 보안 경계
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { videoSource, youtubeId } = require('../video-source');
const { parseMeta, fetchMeta, isPrivateHost } = require('../link-meta');
const root = path.join(__dirname, '..');

test('유튜브 주소 여러 꼴에서 같은 영상 번호를 찾고, 출처 숨김 플레이어 주소를 만든다', () => {
  for (const u of ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'https://youtu.be/jNQXAC9IVRw', 'https://m.youtube.com/watch?v=jNQXAC9IVRw&t=3',
    'https://www.youtube.com/shorts/jNQXAC9IVRw', 'https://www.youtube.com/embed/jNQXAC9IVRw']) assert.strictEqual(youtubeId(u), 'jNQXAC9IVRw', u);
  const v = videoSource('https://www.youtube.com/shorts/jNQXAC9IVRw');
  assert.strictEqual(v.kind, 'youtube'); assert.strictEqual(v.vertical, true);
  assert.match(v.embed({ mute: true, controls: false }), /^https:\/\/www\.youtube-nocookie\.com\/embed\/jNQXAC9IVRw\?.*mute=1.*controls=0/);
  assert.strictEqual(v.thumb, 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg');
});

test('틱톡·비메오·영상 파일은 재생, 그 밖과 http(s) 아닌 주소는 재생 안 함', () => {
  assert.strictEqual(videoSource('https://www.tiktok.com/@a/video/7234567890123456789').kind, 'tiktok');
  assert.strictEqual(videoSource('https://vimeo.com/76979871').kind, 'vimeo');
  assert.strictEqual(videoSource('https://cdn.example.com/a/b.mp4?x=1').kind, 'file');
  for (const u of ['https://example.com/', 'https://www.instagram.com/p/abc/', 'javascript:alert(1)//youtu.be/jNQXAC9IVRw',
    'file:///C:/a.mp4', 'https://evil.example/watch?v=jNQXAC9IVRw', '', null]) assert.strictEqual(videoSource(u), null, String(u));
});

test('페이지에서 og 제목·그림·영상 파일 주소를 읽고, 상대 주소는 절대 주소로, http(s)가 아닌 건 버린다', () => {
  const html = `<html><head><title>예비 제목</title>
    <meta property="og:title" content="고양이 &amp; 강아지 &#39;모음&#39;">
    <meta content="/img/a.jpg" property="og:image">
    <meta property="og:video" content="https://cdn.example.com/v.mp4"></head></html>`;
  assert.deepStrictEqual(parseMeta(html, 'https://site.example/post/1'),
    { title: "고양이 & 강아지 '모음'", thumb: 'https://site.example/img/a.jpg', videoUrl: 'https://cdn.example.com/v.mp4' });
  const m = parseMeta('<title> 그냥  제목 </title><meta property="og:image" content="javascript:alert(1)">', 'https://a.example/');
  assert.strictEqual(m.title, '그냥 제목'); assert.strictEqual(m.thumb, null); assert.strictEqual(m.videoUrl, null);
});

const dns = async () => [{ address: '93.184.216.34' }]; // 시험 중 진짜 DNS를 쓰지 않는다
test('내부 주소(내 PC·공유기)는 읽으러 가지 않는다', async () => {
  for (const h of ['localhost', '127.0.0.1', '10.0.0.5', '192.168.0.1', '172.20.1.1', '169.254.169.254', '[::1]', 'nas.local']) assert.ok(isPrivateHost(h), h);
  for (const h of ['example.com', '172.32.0.1', '8.8.8.8']) assert.ok(!isPrivateHost(h), h);
  let called = 0;
  const r = await fetchMeta('http://192.168.0.1/admin', async () => { called++; throw new Error('불리면 안 됨'); }, dns);
  assert.strictEqual(called, 0); assert.deepStrictEqual(r, { title: null, thumb: null, playUrl: null });
});

test('유튜브는 oEmbed로 제목을, 틱톡 짧은 주소는 영상 번호를 풀어 재생 주소를 만든다', async () => {
  const fake = (body) => async (url) => ({ ok: true, url, text: async () => JSON.stringify(body(url)) });
  const yt = await fetchMeta('https://youtu.be/jNQXAC9IVRw', fake((u) => { assert.match(u, /youtube\.com\/oembed/); return { title: 'Me at the zoo' }; }), dns);
  assert.deepStrictEqual(yt, { title: 'Me at the zoo', thumb: 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg', playUrl: null });
  const tt = await fetchMeta('https://vt.tiktok.com/ZSabc/', fake(() => ({ title: '틱톡', thumbnail_url: 'https://p.tiktokcdn.com/t.jpg', embed_product_id: '7234567890123456789' })), dns);
  assert.strictEqual(tt.playUrl, 'https://www.tiktok.com/video/7234567890123456789');
  assert.strictEqual(videoSource(tt.playUrl).kind, 'tiktok');
  const down = await fetchMeta('https://example.com/', async () => { throw new Error('오프라인'); }, dns);
  assert.deepStrictEqual(down, { title: null, thumb: null, playUrl: null }); // 못 읽어도 담기는 된다
});

test('작은 창은 받기 창의 window.api를 받지 않고, 허용한 플레이어만 넣을 수 있다', () => {
  const pre = fs.readFileSync(path.join(root, 'pip-preload.js'), 'utf8');
  assert.doesNotMatch(pre, /exposeInMainWorld\('api'/);
  const html = fs.readFileSync(path.join(root, 'pip.html'), 'utf8');
  const csp = (html.match(/Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-src https:\/\/www\.youtube-nocookie\.com https:\/\/www\.tiktok\.com https:\/\/player\.vimeo\.com(;|$)/);
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /const fromPip = \(e\) => .*e\.sender === pipWin\.webContents/); // 작은 창이 보낸 요청만 받는다
  assert.match(main, /Referer = 'https:\/\/downcat\.app\/'/); // 유튜브 "오류 153" 방지
});

test('다시 받기·담아 둔 링크 받기는 기록을 두 줄로 만들지 않는다', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const apply = new Function('store', main.match(/^function applyResult[\s\S]*?^}/m)[0] + ';return applyResult')(require('../task-store'));
  const out = apply([{ id: 'a', status: 'downloading', note: '메모', deletedAt: 5, extra: { format: '18' } }, { id: 'b', status: 'done' }], { id: 'a', status: 'done' });
  assert.deepEqual(out, [{ id: 'a', status: 'done', note: '메모', extra: { format: '18' }, deletedAt: 5 }, { id: 'b', status: 'done' }]);
});
