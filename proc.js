'use strict';
// 받기 도구를 실행하고, 취소하면 하위 프로세스까지 함께 끝낸다.
// Windows의 yt-dlp.exe·gallery-dl.exe는 껍데기가 진짜 프로그램을 한 번 더 띄우는 구조라, 껍데기만 끝내면 받기가 계속된다.
const { spawn, execFile, execFileSync } = require('child_process');
const path = require('path');
const WIN = process.platform === 'win32';
const TASKKILL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
const live = new Set();

function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (!WIN) { child.kill(); return; }
  // 껍데기를 먼저 끝내면 자식을 찾을 수 없으니 트리째 한 번에 끝낸다. 안 되면 껍데기라도 끝낸다.
  execFile(TASKKILL, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, (err) => { if (err && child.exitCode === null) child.kill(); });
}
function run(cmd, args, { signal, ...options } = {}) {
  const child = spawn(cmd, args, { windowsHide: true, ...options });
  live.add(child);
  const stop = () => killTree(child);
  const done = () => { live.delete(child); signal?.removeEventListener('abort', stop); };
  child.once('close', done);
  child.once('error', () => { if (!child.pid) done(); }); // 실행조차 못 했다
  if (signal) { if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true }); }
  return child;
}
// 앱을 끌 때: 앱이 먼저 사라지면 정리할 틈이 없으므로 끝날 때까지 기다린다.
function killAllSync() {
  const pids = [...live].filter(c => c.pid && c.exitCode === null && c.signalCode === null).map(c => c.pid);
  if (!pids.length) return;
  if (!WIN) { for (const c of live) c.kill(); return; }
  try { execFileSync(TASKKILL, [...pids.flatMap(p => ['/PID', String(p)]), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 }); } catch { /* 이미 끝난 것 */ }
}
module.exports = { run, killAllSync };
