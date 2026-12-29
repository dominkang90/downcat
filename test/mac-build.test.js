'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pkg = require('../package.json');
const afterPack = require('../build/after-pack').default;

function fakeMac(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downcat-mac-'));
  const res = path.join(dir, `${name}.app`, 'Contents', 'Resources');
  for (const l of ['ko.lproj', 'en.lproj']) fs.mkdirSync(path.join(res, l), { recursive: true });
  return { dir, res, context: { electronPlatformName: 'darwin', appOutDir: dir, packager: { appInfo: { productFilename: name } } } };
}

test('맥 빌드는 칩마다 영문 앱 이름을 쓴다(한글이면 켜지자마자 꺼짐)', () => {
  const builds = pkg.scripts['dist:mac'].split('&&');
  assert.equal(builds.length, 2);
  for (const b of builds) assert.match(b, /-c\.productName=DownCat(\s|$)/);
  assert.equal(pkg.build.mac.extendInfo.LSHasLocalizedDisplayName, true);
  assert.equal(pkg.build.productName, '받냥이'); // Windows 이름은 그대로
});

test('맥 앱은 보이는 이름만 받냥이로 바꾸고 CFBundleName은 건드리지 않는다', async () => {
  const m = fakeMac('DownCat');
  try {
    await afterPack(m.context);
    for (const l of ['ko.lproj', 'en.lproj']) {
      const s = fs.readFileSync(path.join(m.res, l, 'InfoPlist.strings'), 'utf8');
      assert.match(s, /CFBundleDisplayName = "받냥이";/);
      assert.doesNotMatch(s, /CFBundleName/);
    }
  } finally { fs.rmSync(m.dir, { recursive: true, force: true }); }
});

test('한글 이름으로 맥 앱을 만들려고 하면 빌드를 멈춘다', async () => {
  const m = fakeMac('받냥이');
  try { await assert.rejects(afterPack(m.context), /영문/); } finally { fs.rmSync(m.dir, { recursive: true, force: true }); }
});
