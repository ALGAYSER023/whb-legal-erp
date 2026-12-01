'use strict';
/**
 * جسر سطح المكتب: يسمح للواجهة بطلب تصدير PDF عبر Chromium (printToPDF)
 * بدل أي PDF نصي خام. لا يُكشف أي شيء من Node للصفحة.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('whbDesktop', {
  exportPdf: (url, filename) => ipcRenderer.invoke('whb:export-pdf', { url, filename }),
});
