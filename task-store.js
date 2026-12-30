'use strict';
// 작업 기록(tasks.json) 목록을 다루는 규칙. 파일 읽기·쓰기는 main.js가 하고, 여기는 목록을 받아 새 목록을 돌려준다.
// 대기·받는 중인 작업도 기록에 남겨, 앱을 끄거나 업데이트해도 다시 켰을 때 이어서 받는다.
const KEEP = 500;       // 끝난 기록은 최근 500개까지
const MAX_TRIES = 3;    // 받다가 앱이 비정상으로 꺼진 횟수가 이만큼이면 자동으로 다시 시작하지 않는다(받을 때마다 앱이 죽는 링크 방지)
const isActive = (t) => t.status === 'downloading' || t.status === 'queued';

// 오래된 기록을 덜어 낸다. 대기·받는 중인 작업은 개수와 상관없이 남긴다.
function cap(tasks) {
  let n = 0;
  return tasks.filter(t => isActive(t) || ++n <= KEEP);
}

function safeExtra(x) { // 확장이 준 정보 중 쿠키는 적지 않는다(로그인 정보를 디스크에 남기지 않게)
  const extra = {};
  for (const k of ['referer', 'userAgent', 'format']) if (x && typeof x[k] === 'string') extra[k] = x[k];
  return Object.keys(extra).length ? extra : null;
}
// 화면이 보낸 대기열 변화를 기록에 반영한다. 있던 기록은 제자리에서 상태만 바꾸고(라벨·메모·파일 유지), 새 작업은 맨 위에 넣는다.
function put(tasks, list, now = new Date().toISOString()) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const fresh = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x.id !== 'string' || !/^[\w-]{1,64}$/.test(x.id)) continue;
    if (!['queued', 'canceled', 'paused', 'fail'].includes(x.status)) continue;
    const cur = byId.get(x.id);
    const extra = safeExtra(x.extra);
    if (cur) {
      if (cur.deletedAt) continue;
      if (!cur.extra && extra) cur.extra = extra;
      cur.status = x.status;
      for (const k of ['error', 'summary', 'needsLogin', 'tries']) delete cur[k];
      if (x.status === 'fail' && x.error) cur.error = String(x.error).slice(0, 500);
      continue;
    }
    if (typeof x.url !== 'string' || !/^https?:\/\//i.test(x.url)) continue;
    const t = { id: x.id, url: x.url, mode: typeof x.mode === 'string' ? x.mode : 'auto', status: x.status, count: 0, bytes: 0, at: now };
    if (extra) t.extra = extra;
    byId.set(t.id, t); fresh.push(t);
  }
  return cap([...fresh.reverse(), ...tasks]); // 나중에 넣은 것이 위로(화면의 최신순과 같게)
}

// 받기 시작: 받는 중이라고 적어 둔다. 기록이 없으면(화면이 먼저 못 적었으면) 새로 넣는다.
function markDownloading(tasks, job, now) {
  if (!tasks.some(t => t.id === job.id)) tasks = put(tasks, [{ ...job, status: 'queued' }], now);
  const cur = tasks.find(t => t.id === job.id);
  if (cur) cur.status = 'downloading';
  return tasks;
}

// 앱을 정상으로 끌 때: 받던 작업을 대기로 적는다. 사용자가 끈 것은 '받다가 죽은 횟수'에 세지 않는다.
function pause(tasks, ids) {
  const set = idSet(ids);
  for (const t of tasks) if (set.has(t.id) && t.status === 'downloading') { t.status = 'queued'; delete t.tries; }
  return tasks;
}

// 앱을 켤 때 한 번: 아직 '받는 중'이면 받다가 앱이 죽은 것이다(강제 종료·정전 포함). 다시 대기로 돌린다.
function recover(tasks) {
  let changed = false;
  for (const t of tasks) {
    if (t.status !== 'downloading') continue;
    changed = true;
    t.tries = (t.tries || 0) + 1;
    if (t.tries < MAX_TRIES) { t.status = 'queued'; continue; }
    delete t.tries;
    t.status = 'canceled'; t.summary = '받는 도중 앱이 여러 번 꺼져서 멈췄어요';
  }
  return { tasks, changed };
}

const idSet = (ids) => new Set([].concat(ids).filter(x => typeof x === 'string'));
// 휴지통에 넣기·되살리기(여러 개를 한 번에)
function setTrash(tasks, ids, on, now = Date.now()) {
  const set = idSet(ids); let n = 0;
  for (const t of tasks) if (set.has(t.id)) { n++; if (on) t.deletedAt = now; else delete t.deletedAt; }
  return n;
}
function remove(tasks, ids) { const set = idSet(ids); return tasks.filter(t => !set.has(t.id)); }

module.exports = { KEEP, MAX_TRIES, isActive, cap, put, markDownloading, pause, recover, setTrash, remove };
