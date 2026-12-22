'use strict';
// 작은 창(PiP) 전용 다리 — 받기 창의 window.api는 주지 않는다(창 안에 남의 플레이어가 들어오므로 최소한만).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('pip', {
  get: () => ipcRenderer.invoke('pip-get'),
  onReload: (cb) => ipcRenderer.on('pip-reload', () => cb()),
  act: (type, index) => ipcRenderer.send('pip-act', { type, index }),
  fit: (vertical) => ipcRenderer.send('pip-fit', !!vertical),
});
