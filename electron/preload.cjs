'use strict';
/**
 * جسر سطح المكتب: يسمح للواجهة بطلب تصدير PDF عبر Chromium (printToPDF)
 * والتحكم في نافذة Electron المخصصة، دون كشف أي شيء من Node للصفحة.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('whbDesktop', {
  /* خزانة اعتماد النظام (safeStorage): DPAPI/Keychain/libsecret — لا localStorage */
  secureStorage: {
    get: (key) => ipcRenderer.invoke('whb:secure-get', { key }),
    set: (key, value) => ipcRenderer.invoke('whb:secure-set', { key, value }),
    remove: (key) => ipcRenderer.invoke('whb:secure-remove', { key }),
  },
  exportPdf: (url, filename) => ipcRenderer.invoke('whb:export-pdf', { url, filename }),
  /* طباعة مستند واحد في نافذة مستقلة بدل الطباعة من داخل إطار PDF */
  printDocument: (url) => ipcRenderer.invoke('whb:print-document', { url }),
  /* Google Drive: العميل وOAuth في العملية الرئيسية، والواجهة ترى النتيجة فقط */
  drive: {
    status: () => ipcRenderer.invoke('whb:drive-status'),
    connect: () => ipcRenderer.invoke('whb:drive-connect'),
    signOut: () => ipcRenderer.invoke('whb:drive-signout'),
    list: () => ipcRenderer.invoke('whb:drive-list'),
    upload: (input) => ipcRenderer.invoke('whb:drive-upload', input),
    download: (input) => ipcRenderer.invoke('whb:drive-download', input),
  },
  /* حفظ ZIP المشفّر في مجلد Google Drive المتزامن (Drive for desktop) */
  driveFolder: {
    status: () => ipcRenderer.invoke('whb:drive-folder-status'),
    choose: () => ipcRenderer.invoke('whb:drive-folder-choose'),
    save: (input) => ipcRenderer.invoke('whb:drive-folder-save', input),
  },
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
