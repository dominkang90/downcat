'use strict';
// 화면이 바꿀 수 있는 설정과 그 값. 목록에 없는 이름이나 값은 버린다.
// 화면에 구멍이 생겨도 저장 폴더를 시작프로그램 폴더로 바꾸거나 연결 토큰을 갈아 끼우지 못하게 한다.
// 저장 폴더(outDir)와 쿠키 파일은 폴더·파일 고르기 창으로만 바뀐다.
const ONE_OF = {
  ytHeight: [0, 720, 1080, 2160, 4320],
  threadsProfileLimit: [0, 20, 50, 100],
  parallel: [1, 2, 3, 5],
  rateLimit: ['', '1M', '2M', '5M', '10M'],
  theme: ['system', 'light', 'dark'],
};
for (const k of ['stories', 'autoClip', 'autoRemove', 'alwaysOnTop', 'notify', 'hoverPlay']) ONE_OF[k] = [true, false];

// appCookie: 앱 로그인으로 만든 쿠키 파일. 직접 고른 파일에서 이 파일로 돌아오는 것만 화면이 할 수 있다.
function safePatch(patch, appCookie) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  for (const k of Object.keys(ONE_OF)) if (Object.hasOwn(patch, k) && ONE_OF[k].includes(patch[k])) out[k] = patch[k];
  if (Object.hasOwn(patch, 'cookieFile') && patch.cookieFile === appCookie) out.cookieFile = appCookie;
  return out;
}
module.exports = { safePatch };
