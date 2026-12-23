const { contextBridge, ipcRenderer } = require('electron');

// 输入栏窗口只接受特定宿主编号和显示文字，不开放任意 IPC、文件或桌面数据。
function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('composerUsage', Object.freeze({
  onTarget: callback => subscribe('dg:composer-target', callback),
  onContent: callback => subscribe('dg:composer-content', callback),
  anchor: value => ipcRenderer.send('dg:composer-anchor', value),
  // 只向主进程报告文字所需宽度和是否完整绘制。
  measured: value => ipcRenderer.send('dg:composer-measured', value),
}));
