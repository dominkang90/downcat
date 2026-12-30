'use strict';
// 0.8.2: 대기·받는 중인 작업을 기록에 남기고, 다시 켰을 때 이어 받는 규칙
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../task-store');
const appUpdate = require('../app-update');
const { parsePostUrl, parseTargetUrl } = require('../threads');

const NOW = '2026-12-24T00:00:00.000Z';
const q = (id, more) => ({ id, url: 'https://example.com/' + id, mode: 'auto', status: 'queued', ...more });

test('대기열에 넣은 작업은 새 기록이 되고, 나중에 넣은 것이 위로 간다', () => {
  const out = store.put([{ id: 'old', url: 'https://example.com/old', status: 'done' }], [q('a'), q('b')], NOW);
  assert.deepEqual(out.map(t => t.id), ['b', 'a', 'old']);
  assert.deepEqual(out[1], { id: 'a', url: 'https://example.com/a', mode: 'auto', status: 'queued', count: 0, bytes: 0, at: NOW });
});

test('확장이 준 로그인 쿠키는 기록에 적지 않는다', () => {
  const [t] = store.put([], [q('a', { extra: { referer: 'https://example.com/', userAgent: 'UA', format: '137+140', cookies: [{ name: 'sid', value: 'SECRET' }] } })], NOW);
  assert.deepEqual(t.extra, { referer: 'https://example.com/', userAgent: 'UA', format: '137+140' });
  assert.ok(!JSON.stringify(t).includes('SECRET'));
});

test('다시 받기는 있던 기록의 메모·라벨·파일을 지키고 지난 오류만 지운다', () => {
  const cur = { id: 'a', url: 'https://example.com/a', status: 'fail', note: '메모', label: '#f00', thumb: 't.jpg', at: 'x', error: '옛 오류', needsLogin: true, tries: 2 };
  const [t] = store.put([cur], [q('a')], NOW);
  assert.deepEqual(t, { id: 'a', url: 'https://example.com/a', status: 'queued', note: '메모', label: '#f00', thumb: 't.jpg', at: 'x' });
});

test('이상한 값과 휴지통에 있는 기록은 받아들이지 않는다', () => {
  const trashed = { id: 'z', url: 'https://example.com/z', status: 'done', deletedAt: 1 };
  const out = store.put([trashed], [null, q('../x'), q('ok', { url: 'file:///c:/x' }), q('done1', { status: 'done' }), q('z')], NOW);
  assert.deepEqual(out, [{ id: 'z', url: 'https://example.com/z', status: 'done', deletedAt: 1 }]);
  assert.deepEqual(store.put([], 'nope'), []);
});

test('정상 종료한 작업은 몇 번이든 이어 받고, 세 번 죽은 작업은 멈춘다', () => {
  let tasks = store.put([], [q('a')], NOW);
  for (let i = 0; i < 5; i++) { // 정상 종료
    tasks = store.markDownloading(tasks, q('a'));
    store.pause(tasks, ['a']);
    store.recover(tasks);
    assert.equal(tasks[0].status, 'queued');
  }
  const seen = [];
  for (let i = 0; i < 3; i++) { // 강제 종료: pause 없이 꺼진다
    tasks = store.markDownloading(tasks, q('a'));
    assert.equal(store.recover(tasks).changed, true);
    seen.push(tasks[0].status);
  }
  assert.deepEqual(seen, ['queued', 'queued', 'canceled']);
  assert.equal(store.recover(tasks).changed, false);
});

test('기록은 500개까지 두되 대기 작업은 밀려나지 않는다', () => {
  const done = Array.from({ length: 510 }, (_, i) => ({ id: 'd' + i, status: 'done' }));
  const out = store.cap([...done, q('late')]);
  assert.equal(out.length, 501);
  assert.equal(out.at(-1).id, 'late');
});

test('휴지통·영구 삭제는 여러 개를 한 번에 처리한다', () => {
  const tasks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(store.setTrash(tasks, ['a', 'c', 'none'], true, 5), 2);
  assert.deepEqual(tasks, [{ id: 'a', deletedAt: 5 }, { id: 'b' }, { id: 'c', deletedAt: 5 }]);
  assert.equal(store.setTrash(tasks, 'a', false), 1);
  assert.deepEqual(store.remove(tasks, ['b', 'c']), [{ id: 'a' }]);
});

test('새 버전 확인은 하루가 지났거나 시계가 뒤로 갔을 때만 한다', () => {
  const now = 1e12;
  assert.equal(appUpdate.due(undefined, now), true);
  assert.equal(appUpdate.due({ checkedAt: now - appUpdate.DAY + 1 }, now), false);
  assert.equal(appUpdate.due({ checkedAt: now - appUpdate.DAY }, now), true);
  assert.equal(appUpdate.due({ checkedAt: now + 1000 }, now), true);
});

test('Threads: 사진을 크게 볼 때의 /media 주소도 같은 게시물로 받는다', () => {
  for (const tail of ['', '/', '/media', '/media/']) {
    const p = parsePostUrl('https://www.threads.com/@a/post/Dg2lBvCE2wp' + tail);
    assert.equal(p.code, 'Dg2lBvCE2wp');
    assert.equal(p.url, 'https://www.threads.com/@a/post/Dg2lBvCE2wp');
  }
  assert.equal(parseTargetUrl('https://www.threads.com/@a/post/Dg2lBvCE2wp/media').kind, 'post');
  assert.throws(() => parsePostUrl('https://www.threads.com/@a/post/Dg2lBvCE2wp/other'));
});

test('멈춰 둔 작업은 앱을 다시 켜도 멈춘 채로 남는다', () => {
  let tasks = store.put([], [{ id: 'p', url: 'https://www.youtube.com/@cat', status: 'queued' }]);
  tasks = store.put(store.markDownloading(tasks, { id: 'p' }), [{ id: 'p', status: 'paused' }]);
  assert.equal(store.recover(tasks).tasks[0].status, 'paused');
  assert.equal(store.isActive(tasks[0]), false);
});
