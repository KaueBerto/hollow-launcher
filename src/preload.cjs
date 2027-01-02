'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hollow', Object.freeze({
  state: () => ipcRenderer.invoke('launcher:state'),
  save: options => ipcRenderer.invoke('launcher:save', options),
  play: options => ipcRenderer.invoke('launcher:play', options),
  waitServer: options => ipcRenderer.invoke('launcher:wait', options),
  cancelWait: () => ipcRenderer.invoke('launcher:wait-cancel'),
  openLogs: () => ipcRenderer.invoke('launcher:open-logs'),
  openGameFolder: () => ipcRenderer.invoke('launcher:open-game-folder'),
  moveData: () => ipcRenderer.invoke('launcher:move-data'),
  reset: options => ipcRenderer.invoke('launcher:reset', options),
  landscape: options => ipcRenderer.invoke('launcher:landscape', options),
  checkUpdate: () => ipcRenderer.invoke('launcher:update-check'),
  installUpdate: () => ipcRenderer.invoke('launcher:update-install'),
  refreshServer: () => ipcRenderer.invoke('launcher:server-refresh'),
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  logout: () => ipcRenderer.invoke('launcher:logout'),
  cancelLogin: () => ipcRenderer.send('launcher:cancel-login'),
  onState: callback => {
    const listener = (_, state) => callback(state);
    ipcRenderer.on('launcher:changed', listener);
    return () => ipcRenderer.removeListener('launcher:changed', listener);
  },
}));
