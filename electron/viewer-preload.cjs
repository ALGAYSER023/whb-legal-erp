'use strict';
/**
 * جسر نوافذ المستندات الفرعية: إغلاق النافذة فقط، دون كشف أي شيء من Node.
 * تُفتح هذه النوافذ من main.cjs لمعاينة PDF/المستندات بدل استبدال نافذة النظام.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('whbViewer', {
  close: () => ipcRenderer.send('whb:viewer-close'),
});
