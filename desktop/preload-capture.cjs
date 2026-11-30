const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flycodeCapture', {
  getFrame: () => ipcRenderer.invoke('capture:frame'),
  windowAtPoint: (x, y) => ipcRenderer.invoke('capture:window-at-point', x, y),
  getWindow: id => ipcRenderer.invoke('capture:window-image', id),
  onHover: callback => {
    const listener = (_event, rect) => callback(rect);
    ipcRenderer.on('capture:window-hover', listener);
    return () => ipcRenderer.removeListener('capture:window-hover', listener);
  },
  stopTracking: () => ipcRenderer.send('capture:stop-tracking'),
  finish: png => ipcRenderer.send('capture:finish', png),
  saveCopy: png => ipcRenderer.invoke('capture:save-copy', png),
  cancel: () => ipcRenderer.send('capture:cancel'),
  ready: () => ipcRenderer.send('capture:ready'),
});
