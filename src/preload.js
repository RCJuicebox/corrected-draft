const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('init'),
  findGame: () => ipcRenderer.invoke('find-game'),
  close: () => ipcRenderer.send('close'),
  minimize: () => ipcRenderer.send('minimize'),
  setPinned: (on) => ipcRenderer.send('set-pinned', on),
  updateInfo: () => ipcRenderer.invoke('update-info'),
  setAutoUpdate: (on) => ipcRenderer.send('set-auto-update', on),
  checkUpdate: () => ipcRenderer.send('check-update'),
  installUpdate: () => ipcRenderer.send('install-update'),
  onUpdate: (cb) => ipcRenderer.on('update-status', (_e, status) => cb(status)),
  cooldowns: () => ipcRenderer.invoke('cooldowns'),
  strategy: (opts) => ipcRenderer.invoke('strategy', opts),
  redraw: () => ipcRenderer.invoke('redraw'),
  attention: () => ipcRenderer.send('attention'),
  debugEnabled: () => ipcRenderer.invoke('debug-enabled'),
  debugLog: (line) => ipcRenderer.send('debug-log', line),
  debugFrame: (png, note) => ipcRenderer.send('debug-frame', png, note),
});
