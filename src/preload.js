const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('init'),
  findGame: () => ipcRenderer.invoke('find-game'),
  close: () => ipcRenderer.send('close'),
  minimize: () => ipcRenderer.send('minimize'),
  setPinned: (on) => ipcRenderer.send('set-pinned', on),
  cooldowns: () => ipcRenderer.invoke('cooldowns'),
  strategy: () => ipcRenderer.invoke('strategy'),
  redraw: () => ipcRenderer.invoke('redraw'),
  attention: () => ipcRenderer.send('attention'),
  debugEnabled: () => ipcRenderer.invoke('debug-enabled'),
  debugLog: (line) => ipcRenderer.send('debug-log', line),
  debugFrame: (png, note) => ipcRenderer.send('debug-frame', png, note),
});
