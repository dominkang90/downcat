'use strict';
// X·Threads·텔레그램 작업이 쓰는 임시 세션. Electron은 한 번 만든 세션을 앱이 꺼질 때까지 놓지 않아서,
// 작업마다 새로 만들면 메모리가 계속 는다. 깨끗이 비운 세션만 다음 작업이 다시 쓴다.
const pools = new WeakMap(); // Electron session 모듈 -> 종류별 { made, free }

function takeTempSession(session, kind) {
  if (!pools.has(session)) pools.set(session, {});
  const pool = (pools.get(session)[kind] ||= { made: 0, free: [] });
  const ses = pool.free.pop() || session.fromPartition(`downcat-${kind}-${++pool.made}`, { cache: false });
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  let released = false;
  return {
    ses,
    // clean: 끝까지 정상으로 돌았는가. 취소·시간 초과면 뒤늦게 쿠키가 써질 수 있어 다시 쓰지 않는다(앞 작업의 로그인이 섞이지 않게).
    async release(clean) {
      if (released) return;
      released = true;
      try { await ses.clearStorageData(); } catch { clean = false; }
      try { await ses.clearCache(); } catch { clean = false; }
      if (clean) pool.free.push(ses);
    },
  };
}
module.exports = { takeTempSession };
