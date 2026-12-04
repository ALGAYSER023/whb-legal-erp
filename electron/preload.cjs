'use strict';
/**
 * جسر سطح المكتب: يسمح للواجهة بطلب تصدير PDF عبر Chromium (printToPDF)
 * والتحكم في نافذة Electron المخصصة، دون كشف أي شيء من Node للصفحة.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('whbDesktop', {
  exportPdf: (url, filename) => ipcRenderer.invoke('whb:export-pdf', { url, filename }),
  /* طباعة مستند واحد في نافذة مستقلة بدل الطباعة من داخل إطار PDF */
  printDocument: (url, title) => ipcRenderer.invoke('whb:print-document', { url, title }),
  windowControls: {
    minimize: () => ipcRenderer.send('whb:window-minimize'),
    toggleMaximize: () => ipcRenderer.send('whb:window-toggle-maximize'),
    close: () => ipcRenderer.send('whb:window-close'),
    isMaximized: () => ipcRenderer.invoke('whb:window-is-maximized'),
    onState: (callback) => {
      const handler = (_event, state) => callback(state);
      ipcRenderer.on('whb:window-state', handler);
      return () => ipcRenderer.removeListener('whb:window-state', handler);
    },
  },
});
