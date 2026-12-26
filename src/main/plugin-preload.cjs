const { contextBridge, ipcRenderer } = require('electron');

// 隔离页面仅能读写本插件自己的存档与设置，没有通用管理命令或文件路径参数。
contextBridge.exposeInMainWorld('officialPlugin', Object.freeze({
  load: () => ipcRenderer.invoke('dg:isolated', 'load'),
  save: value => ipcRenderer.invoke('dg:isolated', 'save', value),
  preference: (key, value) => ipcRenderer.invoke('dg:isolated', 'preference', { key, value }),
  ready: () => ipcRenderer.invoke('dg:isolated', 'ready'),
  close: () => ipcRenderer.send('dg:isolated-close'),
  onState: callback => ipcRenderer.on('dg:isolated-state', (_, value) => callback(value)),
}));

// 初始化失败时通知宿主撤回候选版本，报错正文不跨越隔离边界。
window.addEventListener('error', () => ipcRenderer.send('dg:isolated-failure'));
window.addEventListener('unhandledrejection', () => ipcRenderer.send('dg:isolated-failure'));
