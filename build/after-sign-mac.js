// electron-builder afterSign 훅 (맥 전용)
// 📌 이 코드가 하는 일: Apple 개발자 서명 없이 만든 맥 앱에 "임시 서명(ad-hoc)"을 붙인다.
// Apple Silicon 맥은 서명이 아예 없는 앱을 "손상됨"으로 막기 때문에, 최소한의 임시 서명이 필요하다.
// ponytail: 공증(notarize)은 Apple 개발자 계정(유료)이 있어야 해서 하지 않는다.
//           그래서 처음 열 때는 Finder에서 우클릭 → [열기]를 한 번 해야 한다.
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  console.log('  • ad-hoc signed  app=' + path.basename(app));
};
