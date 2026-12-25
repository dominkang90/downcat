'use strict';
// 받냥이 가속 엔진: 일반 파일 URL을 aria2c로 다중 연결 다운로드한다.
// engine.js가 tool==='aria2'일 때 이 모듈에 위임한다. yt-dlp 경로와 같은 onEvent 계약을 지킨다.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const proc = require('./proc');

// 도구 폴더. 설치판은 userData/bin이므로 engine.setBinDir가 같이 바꿔 준다.
let BIN_DIR = path.join(__dirname, 'bin');
function setBinDir(dir) { BIN_DIR = dir; }

// aria2c 실제 경로를 호출 시점에 찾는다(설치 직후에도 반영되게). 없으면 null → PATH 폴백.
function resolveAria2() {
  const local = path.join(BIN_DIR, 'aria2c.exe');
  return fs.existsSync(local) ? local : null;
}

// aria2c 실행 인자. 순수 함수 — 테스트로 검증한다.
// opts: connections(기본16), referer, userAgent, cookieFile, rateLimit
function aria2Args(url, outDir, opts) {
  opts = opts || {};
  const conn = opts.connections || 16;
  const args = [
    '--dir=' + outDir,
    '--continue=true',                        // 재개: 이어받기
    '--auto-save-interval=3',                 // 진행 기록을 3초마다 저장(기본 60초면 끊겼을 때 거의 처음부터 다시 받는다)
    '--max-connection-per-server=' + conn,    // 한 서버에 최대 연결 수
    '--split=' + conn,                        // 파일을 몇 조각으로 나눠 받을지
    '--min-split-size=1M',
    '--content-disposition=true',             // 서버가 준 진짜 파일명 사용
    '--auto-file-renaming=false',
    '--allow-overwrite=false',
    '--summary-interval=1',                   // 1초마다 진행 요약 출력 → 진행률 파싱용
    '--console-log-level=warn',
    '--show-console-readout=true',
  ];
  if (opts.referer) args.push('--referer=' + opts.referer);
  if (opts.userAgent) args.push('--user-agent=' + opts.userAgent);
  if (opts.cookieFile) args.push('--load-cookies=' + opts.cookieFile);
  if (opts.rateLimit) args.push('--max-download-limit=' + opts.rateLimit);
  args.push(url);   // URL은 항상 맨 끝
  return args;
}

// aria2 요약 줄에서 진행률·속도·남은시간을 뽑는다. 없으면 null.
// 예: [#2089b4 400MiB/1.2GiB(33%) CN:16 DL:5.2MiB ETA:2m34s]
function parseAria2Progress(line) {
  const pct = line.match(/\((\d+)%\)/);
  if (!pct) return null;
  const dl = line.match(/DL:\s*([0-9.]+\s*[KMGT]?i?B)/i);
  const eta = line.match(/ETA:\s*([^\s\]]+)/i);
  return {
    percent: parseInt(pct[1], 10),
    speed: dl ? dl[1].replace(/\s+/g, '') + '/s' : null,
    eta: eta ? eta[1] : null,
  };
}

// aria2c가 PATH에도 없고 bin에도 없을 때 확인용
function commandExists() {
  try { execFileSync('aria2c', ['--version'], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

// ── 받는 동안 쓰는 임시 폴더 ──
// 저장 폴더에 바로 받으면 이름만 같은 예전 파일 뒤에 이어 붙어 내용이 섞이고, 동시에 받는 다른 파일까지 이 작업 것으로 센다.
// 그래서 주소마다 자기 폴더에 받은 뒤 다 받으면 옮긴다. 같은 주소를 다시 받으면 같은 폴더라 이어서 받는다.
const PART_DIR = '.downcat-part';
const KEEP_PART_MS = 7 * 86400000; // 받다 만 것은 일주일 뒤 치운다
const using = new Set();
function openStage(url, outDir) {
  const root = path.join(outDir, PART_DIR);
  let dir = path.join(root, crypto.createHash('sha256').update(url).digest('hex').slice(0, 16));
  if (using.has(dir)) dir += '-' + crypto.randomBytes(4).toString('hex'); // 같은 주소를 동시에 받는 중이면 따로
  using.add(dir);
  fs.mkdirSync(dir, { recursive: true });
  const names = fs.readdirSync(dir);
  // 진행 기록(.aria2)이 없는 파일은 어디까지 받았는지 알 수 없으니 처음부터 받는다
  for (const n of names) if (!n.endsWith('.aria2') && !names.includes(n + '.aria2')) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  for (const n of fs.readdirSync(root)) {
    const old = path.join(root, n);
    try { if (!using.has(old) && Date.now() - fs.statSync(old).mtimeMs > KEEP_PART_MS) fs.rmSync(old, { recursive: true, force: true }); } catch { /* 다음에 */ }
  }
  return dir;
}
// 다 받은 파일을 저장 폴더로 옮긴다. 이름이 같은 다른 파일이 있으면 " (1)"을 붙이고, 내용까지 같으면 있던 것을 쓴다.
async function takeOut(dir, outDir) {
  const files = [];
  for (const n of fs.readdirSync(dir).filter(n => !n.endsWith('.aria2'))) {
    const from = path.join(dir, n), same = path.join(outDir, n);
    if (await sameContent(from, same)) { fs.rmSync(from, { force: true }); files.push(same); continue; }
    const to = uniquePath(outDir, n);
    fs.renameSync(from, to); files.push(to);
  }
  return files;
}
async function sameContent(a, b) {
  try {
    const x = fs.statSync(a), y = fs.statSync(b);
    if (!y.isFile() || x.size !== y.size) return false;
    const hash = async (f) => { const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(f)) h.update(c); return h.digest('hex'); };
    return await hash(a) === await hash(b);
  } catch { return false; }
}
function closeStage(dir) {
  using.delete(dir);
  for (const d of [dir, path.dirname(dir)]) { try { fs.rmdirSync(d); } catch { break; } } // 비어 있을 때만 지워진다(받다 만 것은 남긴다)
}

// aria2가 남긴 오류 줄에서 사람이 읽을 이유를 만든다.
const ARIA_ERRORS = { 1: '알 수 없는 오류', 2: '응답이 없어요(시간 초과)', 3: '파일을 찾을 수 없어요', 4: '파일을 찾을 수 없어요', 6: '인터넷 연결이 끊겼어요', 9: '저장 공간이 부족해요', 19: '사이트 주소를 찾지 못했어요', 24: '로그인이 필요해요' };
function ariaFailure(log, code) {
  const status = Number((/status=(\d{3})/.exec(log) || [])[1]);
  const num = Number((/errorCode=(\d+)/.exec(log) || [])[1]) || code;
  if (status === 401 || status === 403 || num === 24) return { needsLogin: true };
  if (status === 404 || status === 410) return { error: `파일을 찾을 수 없어요 (HTTP ${status})` };
  if (status) return { error: `서버가 거절했어요 (HTTP ${status})` };
  return { error: ARIA_ERRORS[num] || `받지 못했어요 (aria2 오류 ${num})` };
}

// 실제 실행. resolve -> {ok, code, canceled, files, error?, needsLogin?}. files는 이 작업이 저장한 파일 경로.
function runAria2(url, outDir, opts, onEvent) {
  opts = opts || {};
  onEvent = onEvent || (() => {});
  const exe = resolveAria2();
  // 맥에는 공식 aria2 파일이 없다. 없으면 앱 자체 HTTP로 한 줄기 다운로드를 한다(가속만 빠짐).
  if (!exe && (opts.httpFallback ?? process.platform === 'darwin') && !commandExists()) return httpDownload(url, outDir, opts, onEvent);
  if (!exe && !commandExists()) {
    const msg = 'aria2c가 없어요 — 설정에서 자동 설치하거나 bin 폴더에 aria2c.exe를 넣어주세요';
    onEvent({ type: 'error', line: msg });
    return Promise.resolve({ ok: false, code: -1, canceled: false, error: msg });
  }
  onEvent({ type: 'start', tool: 'aria2', url });
  const stage = openStage(url, outDir);
  return runStaged(exe || 'aria2c', aria2Args(url, stage, opts), opts, onEvent).then(async (r) => {
    if (r.ok) r.files = await takeOut(stage, outDir);
    return r;
  }).finally(() => closeStage(stage));
}
function runStaged(cmd, args, opts, onEvent) {
  return new Promise((resolve) => {
    const child = proc.run(cmd, args, { signal: opts.signal });
    let errors = '';
    const handle = (buf, isErr) => {
      // aria2 진행 표시는 \r로 갱신되니 \r·\n 둘 다로 쪼갠다
      for (const line of buf.toString().split(/[\r\n]+/)) {
        if (!line.trim()) continue;
        const p = parseAria2Progress(line);
        if (p) { onEvent({ type: 'progress', ...p }); continue; }
        if (/errorCode=|status=/.test(line) && errors.length < 4000) errors += line + '\n';
        onEvent({ type: 'log', line, isErr });
      }
    };
    child.stdout.on('data', b => handle(b, false));
    child.stderr.on('data', b => handle(b, true));
    child.on('error', (e) => {
      if (opts.signal && opts.signal.aborted) { resolve({ ok: false, code: null, canceled: true }); return; }
      onEvent({ type: 'error', line: String(e) });
      resolve({ ok: false, code: -1, canceled: false, error: String(e) });
    });
    child.on('close', (code) => {
      const canceled = !!(opts.signal && opts.signal.aborted);
      const ok = code === 0 && !canceled;
      resolve({ ok, code, canceled, ...(ok || canceled ? {} : ariaFailure(errors, code)) });
    });
  });
}

// ── aria2가 없을 때(맥) 쓰는 기본 다운로드 ──
// 서버가 알려 준 파일 이름(Content-Disposition) 또는 주소 끝 이름으로 저장한다.
// 받는 동안은 .part로 쓰고 다 받으면 이름을 바꾼다. 같은 이름이 있으면 " (1)"을 붙인다.
// ponytail: 쿠키 파일·속도 제한·이어받기는 지원하지 않는다(맥 직링크 기본 받기 용도).
function fileNameFrom(url, disposition) {
  let name = '';
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition || '');
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition || '');
  try { name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch {}
  name = String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().slice(0, 180);
  return name || 'download';
}
function uniquePath(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 1; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}
async function httpDownload(url, outDir, opts, onEvent) {
  onEvent({ type: 'start', tool: 'aria2', url });
  const headers = {};
  if (opts.referer) headers.Referer = opts.referer;
  if (opts.userAgent) headers['User-Agent'] = opts.userAgent;
  let part = null, fd = null;
  try {
    const res = await fetch(url, { headers, redirect: 'follow', signal: opts.signal });
    if (!res.ok || !res.body) throw new Error(`받기 실패 (HTTP ${res.status})`);
    fs.mkdirSync(outDir, { recursive: true });
    const dest = uniquePath(outDir, fileNameFrom(res.url || url, res.headers.get('content-disposition')));
    part = dest + '.part';
    fd = fs.openSync(part, 'w');
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader();
    let got = 0, last = -1, t0 = Date.now();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      let off = 0; while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
      got += buf.length;
      const pct = total ? Math.floor(got * 100 / total) : null;
      if (pct != null && pct !== last) {
        last = pct;
        const sec = Math.max(0.001, (Date.now() - t0) / 1000);
        onEvent({ type: 'progress', percent: pct, speed: (got / sec / 1048576).toFixed(1) + 'MiB/s', eta: null });
      }
    }
    fs.closeSync(fd); fd = null;
    if (total && got !== total) throw new Error(`받다가 끊겼어요 (${got}/${total} 바이트)`);
    fs.renameSync(part, dest); part = null;
    return { ok: true, code: 0, canceled: false, file: dest, files: [dest] };
  } catch (e) {
    const canceled = !!(opts.signal && opts.signal.aborted);
    if (!canceled) onEvent({ type: 'error', line: String(e.message || e) });
    return { ok: false, code: -1, canceled, error: canceled ? undefined : String(e.message || e) };
  } finally {
    if (fd != null) { try { fs.closeSync(fd); } catch {} }
    if (part) { try { fs.rmSync(part, { force: true }); } catch {} }
  }
}

module.exports = { openStage, takeOut, closeStage, PART_DIR, ariaFailure, setBinDir, resolveAria2, aria2Args, parseAria2Progress, runAria2, httpDownload, fileNameFrom };

// 📌 이 코드가 하는 일: `aria2Args`는 "aria2한테 넘길 명령 조각들"을 배열로 만든다(16조각으로 나눠 이어받기 하며 받아라). `parseAria2Progress`는 aria2가 찍는 한 줄에서 "몇 %·속도·남은시간"만 콕 뽑는다.
