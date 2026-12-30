'use strict';
// 모음 타일 그림과 화면 색 설정
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const { safePatch } = require('../settings-guard');
const { previewText, formatPostText } = require('../post-text');
const engine = require('../engine');

test('화면 색은 정해진 세 값만 저장한다', () => {
  for (const theme of ['system', 'light', 'dark']) assert.deepEqual(safePatch({ theme }), { theme });
  assert.deepEqual(safePatch({ theme: 'x' }), {});
});
test('본문 타일에는 머리말과 안내문을 뺀 글만 보인다', () => {
  const file = '\ufeff' + formatPostText({ code: 'abc', author: 'me', text: '첫 줄\n둘째 줄', sourceUrl: '' });
  assert.equal(previewText(file), '첫 줄\n둘째 줄');
  assert.equal(previewText('머리말 없는 글'), '머리말 없는 글');
});
test('만들어 둔 그림은 다시 쓰고, 영상이 바뀌거나 없으면 쓰지 않는다', async (t) => {
  const dir = fs.mkdtempSync(path.join(__dirname, 'gthumb-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin'), thumbs = path.join(dir, 'thumbs'), video = path.join(dir, '영상.mp4');
  fs.mkdirSync(bin); fs.mkdirSync(thumbs);
  engine.setBinDir(bin); engine.setThumbsDir(thumbs);
  assert.equal(await engine.galleryThumb(video), null);
  fs.writeFileSync(video, '영상 아님');
  const stamp = new Date('2026-12-01T00:00:00Z'); fs.utimesSync(video, stamp, stamp);
  const hash = require('crypto').createHash('md5').update(video).digest('hex').slice(0, 8);
  const made = path.join(thumbs, `영상-${hash}-g${stamp.getTime().toString(36)}.jpg`);
  fs.writeFileSync(made, 'jpg');
  assert.equal(await engine.galleryThumb(video), made);
  fs.utimesSync(video, new Date(), new Date());
  assert.notEqual(await engine.galleryThumb(video), made);
});
