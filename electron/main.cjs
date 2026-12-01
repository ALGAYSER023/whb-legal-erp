'use strict';
/**
 * وَهْب ليكس | WHB Lex — تطبيق Windows المكتبي.
 *
 * - يشغّل الخادم المحلي في الخلفية (utilityProcess) على المنفذ 3000 أو أقرب منفذ حر.
 * - ينتظر جاهزية الخادم ثم يفتح نافذة سطح مكتب أصلية على الواجهة المبنية.
 * - يبقى الخادم يعمل بعد إغلاق النافذة لخدمة أجهزة المكتب، مع أيقونة في شريط المهام.
 */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  shell,
  clipboard,
  nativeImage,
  session,
  utilityProcess,
  ipcMain,
} = require('electron');
const { startLocalServer } = require('./server-runtime.cjs');

const APP_TITLE = 'وَهْب ليكس | WHB Lex — المنظومة الذكية لإدارة مكاتب المحاماة والترافع الميداني';
const APP_ID = 'com.whb.legal.erp';
const BASE_PORT = Number(process.env.WHB_PORT) || 3000;

app.setName('WHB-Legal-ERP');
app.setPath('userData', path.join(app.getPath('appData'), 'WHB-Legal-ERP'));
app.setAppUserModelId(APP_ID);

const APP_PATH = app.getAppPath();
const IS_PACKAGED = app.isPackaged;
const DEFAULTS = {
  data: path.join(app.getPath('userData'), 'data'),
  logs: path.join(app.getPath('userData'), 'logs'),
};
const DATA_DIR = process.env.WHB_DATA_DIR || DEFAULTS.data;
const LOG_FILE = path.join(DEFAULTS.logs, 'server.log');
// asar معطّل: ملفات التطبيق في resources/app، و app.getAppPath() يشير إليها في الوضعين
const DIST_DIR = path.join(APP_PATH, 'dist');
const SERVER_ENTRY = path.join(APP_PATH, 'server', 'index.js');
const ICON_PATH = IS_PACKAGED
  ? path.join(process.resourcesPath, 'icon.png')
  : path.join(APP_PATH, 'build', 'icon.png');

let mainWindow = null;
let tray = null;
let server = null;
let isQuitting = false;
let starting = false;
let trayHintShown = false;

/* ------------------------------------------------------------------ */
/* أدوات مساعدة                                                        */
/* ------------------------------------------------------------------ */
function iconImage(size) {
  try {
    const image = nativeImage.createFromPath(ICON_PATH);
    if (image.isEmpty()) return null;
    return size ? image.resize({ width: size, height: size }) : image;
  } catch {
    return null;
  }
}

function lanUrls() {
  const urls = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push({ interface: name, url: `http://${info.address}:${server?.port || BASE_PORT}` });
      }
    }
  }
  return urls;
}

function primaryLanUrl() {
  return lanUrls()[0]?.url || server?.url || `http://127.0.0.1:${BASE_PORT}`;
}

function logTail(lines = 12) {
  try {
    const text = fs.readFileSync(LOG_FILE, 'utf8').trimEnd().split(/\r?\n/);
    return text.slice(-lines).join('\n');
  } catch {
    return '';
  }
}

function isSameAppOrigin(target) {
  try {
    const url = new URL(target);
    return server && url.host === new URL(server.url).host;
  } catch {
    return false;
  }
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/* ------------------------------------------------------------------ */
/* القائمة — اختصارات، طباعة، عرض                                      */
/* ------------------------------------------------------------------ */
function printCurrent() {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  if (!win) return;
  win.webContents.print(
    { printBackground: true, silent: false },
    (ok, reason) => {
      if (!ok && reason && reason !== 'cancelled') {
        dialog.showMessageBox(win, { type: 'warning', title: 'الطباعة', message: `تعذرت الطباعة: ${reason}` });
      }
    }
  );
}

function copyLanAddress() {
  const url = primaryLanUrl();
  clipboard.writeText(url);
  if (tray && process.platform === 'win32') {
    tray.displayBalloon({
      title: APP_TITLE,
      content: `نُسخ عنوان الشبكة المحلية: ${url}`,
      iconType: 'info',
    });
  }
}

function showAbout() {
  const version = app.getVersion();
  const port = server?.port || BASE_PORT;
  dialog.showMessageBox(mainWindow || undefined, {
    type: 'info',
    title: `حول ${APP_TITLE}`,
    message: APP_TITLE,
    detail:
      `الإصدار: ${version}\n` +
      `الخادم المحلي: http://127.0.0.1:${port}\n` +
      `مجلد البيانات: ${DATA_DIR}\n` +
      `سجل الخادم: ${LOG_FILE}\n\n` +
      'يعمل النظام دون إنترنت على شبكة المكتب. الخادم يستمر بعد إغلاق النافذة.',
    buttons: ['حسنًا'],
    icon: iconImage(64) || undefined,
  });
}

function buildMenu() {
  const template = [
    {
      label: 'ملف',
      submenu: [
        { label: 'طباعة…', accelerator: 'CmdOrCtrl+P', click: printCurrent },
        { type: 'separator' },
        {
          label: 'فتح نسخة المتصفح',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => server && shell.openExternal(server.url),
        },
        { label: 'فتح مجلد البيانات', click: () => shell.openPath(DATA_DIR) },
        { type: 'separator' },
        { label: 'إخفاء النافذة', accelerator: 'CmdOrCtrl+W', click: () => mainWindow && mainWindow.hide() },
        {
          label: 'إيقاف الخادم والخروج',
          accelerator: 'CmdOrCtrl+Q',
          click: () => quitApplication(),
        },
      ],
    },
    {
      label: 'تحرير',
      submenu: [
        { role: 'undo', label: 'تراجع' },
        { role: 'redo', label: 'إعادة' },
        { type: 'separator' },
        { role: 'cut', label: 'قص' },
        { role: 'copy', label: 'نسخ' },
        { role: 'paste', label: 'لصق' },
        { role: 'selectAll', label: 'تحديد الكل' },
      ],
    },
    {
      label: 'عرض',
      submenu: [
        { role: 'reload', label: 'إعادة تحميل' },
        { role: 'forceReload', label: 'إعادة تحميل كاملة' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'الحجم الطبيعي' },
        { role: 'zoomIn', label: 'تكبير' },
        { role: 'zoomOut', label: 'تصغير' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'ملء الشاشة' },
        ...(IS_PACKAGED ? [] : [{ role: 'toggleDevTools', label: 'أدوات المطوّر' }]),
      ],
    },
    {
      label: 'مساعدة',
      submenu: [
        { label: 'نسخ عنوان الشبكة المحلية', click: copyLanAddress },
        { label: 'فتح عنوان الشبكة في المتصفح', click: () => server && shell.openExternal(primaryLanUrl()) },
        { type: 'separator' },
        { label: 'حول البرنامج', click: showAbout },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------------------------------------------ */
/* أيقونة شريط المهام                                                  */
/* ------------------------------------------------------------------ */
function updateTrayMenu() {
  if (!tray) return;
  const port = server?.port || BASE_PORT;
  const menu = Menu.buildFromTemplate([
    { label: `فتح ${APP_TITLE}`, click: showWindow },
    { label: `الخادم يعمل — المنفذ ${port}`, enabled: false },
    { label: `عنوان المكتب: ${primaryLanUrl()}`, enabled: false },
    { type: 'separator' },
    { label: 'فتح نسخة المتصفح', click: () => server && shell.openExternal(server.url) },
    { label: 'نسخ عنوان الشبكة المحلية', click: copyLanAddress },
    {
      label: 'إعادة تشغيل الخادم',
      click: async () => {
        await restartServer();
      },
    },
    { type: 'separator' },
    { label: 'فتح مجلد البيانات', click: () => shell.openPath(DATA_DIR) },
    { label: 'فتح سجل الخادم', click: () => shell.openPath(LOG_FILE) },
    { type: 'separator' },
    {
      label: 'إيقاف الخادم والخروج',
      click: () => quitApplication(),
    },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`${APP_TITLE}\nالخادم يعمل على المنفذ ${port}`);
}

function createTray() {
  if (tray) return;
  const image = iconImage(16);
  if (!image) return;
  tray = new Tray(image);
  updateTrayMenu();
  tray.on('double-click', showWindow);
  tray.on('click', () => {
    if (process.platform === 'win32') showWindow();
  });
}

function notifyHidden() {
  if (trayHintShown || !tray || process.platform !== 'win32') return;
  trayHintShown = true;
  tray.displayBalloon({
    title: APP_TITLE,
    content:
      'النافذة مخفية الآن، والخادم يعمل في الخلفية لخدمة أجهزة المكتب. لإيقافه استخدم أيقونة شريط المهام ← إيقاف الخادم والخروج.',
    iconType: 'info',
  });
}

/* ------------------------------------------------------------------ */
/* النافذة                                                             */
/* ------------------------------------------------------------------ */
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: APP_TITLE,
    icon: iconImage(256) || undefined,
    show: false,
    backgroundColor: '#0f2a24',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: true,
      plugins: true,
      devTools: !IS_PACKAGED,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
    notifyHidden();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSameAppOrigin(url)) {
      mainWindow.loadURL(url);
    } else if (/^https?:/i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isSameAppOrigin(url)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  // تأكيد إضافي للاختصارات داخل الصفحة (حتى لو أُخفيت القائمة)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control) return;
    if (input.key.toLowerCase() === 'p') {
      event.preventDefault();
      printCurrent();
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, code, description) => {
    if (code === -3) return; // إلغاء تنقل
    dialog.showMessageBox(mainWindow || undefined, {
      type: 'error',
      title: 'تعذر فتح الواجهة',
      message: 'لم يتمكن البرنامج من تحميل واجهة النظام.',
      detail: `${description} (${code})\n${logTail()}`,
      buttons: ['إعادة المحاولة', 'إغلاق'],
      defaultId: 0,
    }).then(({ response }) => {
      if (response === 0 && server) mainWindow.loadURL(server.url);
    });
  });

  mainWindow.loadURL(server.url);
}

/* ------------------------------------------------------------------ */
/* تشغيل وإيقاف الخادم                                                 */
/* ------------------------------------------------------------------ */
async function startServer() {
  server = await startLocalServer({
    entry: SERVER_ENTRY,
    fork: (entry, args, options) => utilityProcess.fork(entry, args, options),
    dataDir: DATA_DIR,
    distDir: DIST_DIR,
    logFile: LOG_FILE,
    port: BASE_PORT,
    host: '0.0.0.0',
    onExit: ({ code }) => {
      if (isQuitting || starting) return;
      handleServerCrash(code);
    },
  });
  return server;
}

function handleServerCrash(code) {
  const win = mainWindow || undefined;
  server = null;
  if (tray) {
    tray.setToolTip(`${APP_TITLE}\nالخادم متوقف — أعد تشغيله من القائمة`);
    updateTrayMenu();
  }
  dialog
    .showMessageBox(win, {
      type: 'error',
      title: 'توقف الخادم المحلي',
      message: 'توقف الخادم المحلي ولن تتمكن أجهزة المكتب من الاتصال.',
      detail: `رمز الخروج: ${code ?? 'غير معروف'}\n\nآخر سطور السجل:\n${logTail()}\n\nالسجل: ${LOG_FILE}`,
      buttons: ['إعادة تشغيل الخادم', 'إغلاق البرنامج'],
      defaultId: 0,
      cancelId: 1,
    })
    .then(async ({ response }) => {
      if (response === 0) {
        await restartServer();
      } else {
        await quitApplication();
      }
    });
}

async function restartServer() {
  if (starting) return;
  starting = true;
  try {
    if (server) await server.stop();
    await startServer();
    updateTrayMenu();
    if (mainWindow) mainWindow.loadURL(server.url);
  } catch (e) {
    dialog.showMessageBox(mainWindow || undefined, {
      type: 'error',
      title: 'تعذر تشغيل الخادم',
      message: 'لم يبدأ الخادم المحلي.',
      detail: `${e.message}\n\nالسجل: ${LOG_FILE}`,
      buttons: ['حسنًا'],
    });
  } finally {
    starting = false;
  }
}

async function quitApplication() {
  isQuitting = true;
  try {
    if (server) await server.stop();
  } catch {
    /* ignore */
  }
  app.quit();
}

/* ------------------------------------------------------------------ */
/* دورة حياة التطبيق                                                   */
/* ------------------------------------------------------------------ */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.on('before-quit', () => {
    isQuitting = true;
    if (server) server.stop();
  });

  app.on('window-all-closed', () => {
    // يبقى البرنامج في شريط المهام لخدمة أجهزة المكتب
  });

  app.on('activate', showWindow);

  /* تصدير PDF من HTML عبر Chromium نفسه: حروف عربية متصلة، أكليشة كاملة */
  ipcMain.handle('whb:export-pdf', async (_event, payload = {}) => {
    const target = String(payload.url || '');
    if (!/^https?:\/\//i.test(target)) return { ok: false, error: 'رابط غير صالح' };
    const job = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    try {
      await job.loadURL(target);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const pdf = await job.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { marginType: 'none' },
      });
      const suggested = String(payload.filename || 'WHB-Document.pdf');
      const result = await dialog.showSaveDialog(mainWindow || undefined, {
        title: 'تصدير PDF',
        defaultPath: path.join(app.getPath('documents'), suggested),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(result.filePath, pdf);
      shell.showItemInFolder(result.filePath);
      return { ok: true, path: result.filePath };
    } catch (error) {
      return { ok: false, error: String(error && error.message ? error.message : error) };
    } finally {
      if (!job.isDestroyed()) job.destroy();
    }
  });

  app.whenReady().then(async () => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(DEFAULTS.logs, { recursive: true });

    session.defaultSession.on('will-download', (_event, item) => {
      item.once('done', (_e, state) => {
        if (state === 'completed' && tray && process.platform === 'win32') {
          tray.displayBalloon({
            title: APP_TITLE,
            content: `اكتمل تنزيل: ${item.getFilename()}`,
            iconType: 'info',
          });
        }
      });
    });

    try {
      starting = true;
      await startServer();
      starting = false;
      buildMenu();
      createWindow();
      createTray();
    } catch (e) {
      starting = false;
      const again = await dialog.showMessageBox({
        type: 'error',
        title: 'تعذر تشغيل النظام',
        message: 'لم يتمكن البرنامج من تشغيل الخادم المحلي.',
        detail: `${e.message}\n\nالسجل: ${LOG_FILE}`,
        buttons: ['إعادة المحاولة', 'إغلاق البرنامج'],
        defaultId: 0,
        cancelId: 1,
      });
      if (again.response === 0) {
        app.relaunch();
      }
      app.exit(1);
    }
  });
}
