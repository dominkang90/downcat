'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// 맥은 신호등 버튼이 위쪽 줄 안에 들어와서, 화면이 운영체제에 맞게 자리를 비울 수 있도록 표시를 단다.
window.addEventListener('DOMContentLoaded', () => { try { document.body.classList.add('platform-' + process.platform); } catch {} });

contextBridge.exposeInMainWorld('api', {
  download: (jobId, url, mode, useCookie, thumbnail, extra) => ipcRenderer.invoke('download', { jobId, url, mode, useCookie, thumbnail, extra }),
  expandListing: (url) => ipcRenderer.invoke('expand-listing', url),
  cancelJob: (jobId) => ipcRenderer.invoke('cancel-job', jobId),
  pauseJob: (jobId) => ipcRenderer.invoke('cancel-job', jobId, true),
  putTasks: (list) => ipcRenderer.invoke('put-tasks', list),
  getTasks: () => ipcRenderer.invoke('get-tasks'),
  setTaskLabel: (id, label) => ipcRenderer.invoke('set-task-label', id, label),
  setTaskNote: (id, note) => ipcRenderer.invoke('set-task-note', id, note),
  removeTask: (ids) => ipcRenderer.invoke('remove-task', ids),        // id 하나 또는 배열
  trashTask: (ids, on) => ipcRenderer.invoke('trash-task', ids, !!on), // id 하나 또는 배열
  getOutDir: () => ipcRenderer.invoke('get-outdir'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  pickCookieFile: () => ipcRenderer.invoke('pick-cookie-file'),
  getCookieFile: () => ipcRenderer.invoke('get-cookie-file'),
  openLogin: (startUrl) => ipcRenderer.invoke('open-login', startUrl),
  listGallery: () => ipcRenderer.invoke('list-gallery'),
  galleryPreview: (p) => ipcRenderer.invoke('gallery-preview', p),
  showItem: (p) => ipcRenderer.invoke('open-path', p),
  saveLink: (id, url) => ipcRenderer.invoke('save-link', { id, url }),
  openPip: (items, index) => ipcRenderer.invoke('open-pip', { items, index }),
  openPostText: (p) => ipcRenderer.invoke('open-post-text', p),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  openExtInstaller: () => ipcRenderer.invoke('open-ext-installer'),
  appUpdate: () => ipcRenderer.invoke('app-update'),
  openAppUpdate: () => ipcRenderer.invoke('open-app-update'),
  onAppUpdate: (cb) => ipcRenderer.on('app-update-found', (_e, u) => cb(u)),
  importOldData: () => ipcRenderer.invoke('import-old-data'),
  toolsStatus: () => ipcRenderer.invoke('tools-status'),
  updateTools: () => ipcRenderer.invoke('tools-update-all'),
  onToolsChanged: (cb) => ipcRenderer.on('tools-changed', (_e, snap) => cb(snap)),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (patch) => ipcRenderer.invoke('set-settings', patch),
  onJobEvent: (cb) => ipcRenderer.on('job-event', (_e, data) => cb(data)),
  onClipboardUrl: (cb) => ipcRenderer.on('clipboard-url', (_e, url) => cb(url)),
  onBridgeJob: (cb) => ipcRenderer.on('bridge-job', (_e, job) => cb(job)),
  // ── 메뉴바(트레이) 팝업 ──
  // 큰 창 → 팝업: 작업 요약을 올리고, 팝업이 보낸 요청(받기·다시 받기 등)을 받는다.
  publishState: (state) => ipcRenderer.send('pop-state', state),
  onPopCommand: (cb) => ipcRenderer.on('pop-command', (_e, cmd) => cb(cmd)),
  // 팝업 쪽
  popCommand: (cmd) => ipcRenderer.send('pop-command', cmd),
  popGetState: () => ipcRenderer.invoke('pop-get-state'),
  onPopState: (cb) => ipcRenderer.on('pop-state', (_e, state) => cb(state)),
  onPopShown: (cb) => ipcRenderer.on('pop-shown', (_e, info) => cb(info)),
  popOpenMain: (tab) => ipcRenderer.send('pop-open-main', tab),
  popHide: () => ipcRenderer.send('pop-hide'),
  popResize: (h) => ipcRenderer.send('pop-resize', h),
});
