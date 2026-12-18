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
  safeStorage,
} = require('electron');
const { startLocalServer } = require('./server-runtime.cjs');
const { createDrive } = require('./drive.cjs');
const { createDriveFolderStore, detectDriveFolder, writeBackupFile } = require('./drive-folder.cjs');

const APP_TITLE =
  'وَهْب ليكس | WHB Lex — مكتبك القانوني المتكامل.. من قاعة المحكمة إلى الأرشيف الذكي: منصة شاملة للمحامين، المحكّمين، الأمناء الشرعيين، وقسمة التركات.. مع مكتبة قانونية ذكية ترافقك أينما كنت';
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

/**
 * معرّف عميل OAuth من نوع Desktop app — ليس سرًا (لا client secret في النسخة).
 * يُقرأ من متغير البيئة أولًا، ثم بجانب البرنامج، ثم من مجلد بيانات المستخدم.
 */
function desktopDriveClientId() {
  const fromEnv = String(process.env.WHB_GOOGLE_DESKTOP_CLIENT_ID || '').trim();
  if (fromEnv) return fromEnv;
  const candidates = [
    path.join(APP_PATH, 'google-desktop-client.txt'),
    path.join(app.getPath('userData'), 'google-desktop-client.txt'),
  ];
  for (const candidate of candidates) {
    try {
      const value = fs.readFileSync(candidate, 'utf8').split(/\r?\n/)[0].trim();
      if (value) return value;
    } catch {
      /* المسار التالي */
    }
  }
  return '';
}

/* مجلد Google Drive المتزامن — يُختار يدويًا أو يُكتشف تلقائيًا. */
const driveFolderStore = createDriveFolderStore({
  configFile: path.join(app.getPath('userData'), 'drive-folder.json'),
});

/* عميل Google Drive للابتوب: الرمز يُحفظ في خزانة اعتماد النظام عبر safeStorage. */
const drive = createDrive({
  tokenFile: path.join(app.getPath('userData'), 'drive-token.bin'),
  clientId: desktopDriveClientId(),
  clientSecret: String(process.env.WHB_GOOGLE_DESKTOP_CLIENT_SECRET || '').trim(),
  safeStorage,
  openExternal: (url) => shell.openExternal(url),
});

let mainWindow = null;
/* نوافذ المستندات الفرعية — تُغلق مع التطبيق ولا تستبدل النافذة الرئيسية */
const viewerWindows = new Set();
let tray = null;
let server = null;
let isQuitting = false;
let starting = false;
let watchdogTimer = null;
let healthMisses = 0;
let recovering = false;
let loadFailed = false;

/** صفحة اتصال هادئة بدل نافذة خطأ — المراقب يعيد التحميل عند جاهزية الخادم */
function reconnectPageHtml() {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>WHB Lex</title>
<style>
html,body{height:100%;margin:0;background:#0f172a;color:#e2e8f0;font-family:'Segoe UI',Tahoma,sans-serif}
.box{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center}
.spin{width:38px;height:38px;border:3px solid rgba(245,158,11,.25);border-top-color:#f59e0b;border-radius:50%;animation:s 1s linear infinite}
@keyframes s{to{transform:rotate(360deg)}}
h1{font-size:18px;margin:0;font-weight:700}p{margin:0;color:#94a3b8;font-size:13px}
</style></head><body><div class="box"><div class="spin"></div>
<h1>جارٍ تهيئة الخادم المحلي…</h1><p>يُستأنف العمل تلقائيًا خلال لحظات.</p></div></body></html>`;
}

function showReconnectPage() {
  if (!mainWindow) return;
  loadFailed = true;
  mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(reconnectPageHtml())}`).catch(() => undefined);
}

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

/** رابط ملف خام (PDF/صورة/مسار API) لا يجوز أن يحل محل واجهة النظام */
function isRawDocumentUrl(target) {
  try {
    const url = new URL(target);
    if (url.pathname.startsWith('/api/')) return true;
    return /\.(pdf|png|jpe?g|gif|webp|bmp|svg)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

/**
 * فتح المستند في نافذة فرعية مستقلة (عارض بأزرار رجوع/طباعة/إغلاق)،
 * بدل تحميله في نافذة النظام الرئيسية وإفقاد المستخدم مكانه.
 */
function openDocumentWindow(target, title) {
  if (!server) return null;
  if (!isSameAppOrigin(target)) {
    if (/^https?:/i.test(target)) shell.openExternal(target);
    return null;
  }
  const viewer = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 820,
    minHeight: 560,
    parent: mainWindow || undefined,
    title: title || 'عارض المستند',
    autoHideMenuBar: true,
    backgroundColor: '#eef2f8',
    webPreferences: {
      preload: path.join(__dirname, 'viewer-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true,
      spellcheck: false,
      devTools: !IS_PACKAGED,
    },
  });
  viewer.setMenu(null);
  viewerWindows.add(viewer);
  viewer.on('closed', () => viewerWindows.delete(viewer));

  /* نافذة العرض نفسها لا تفتح نوافذ أخرى ولا تغادر خادم المكتب */
  viewer.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  viewer.webContents.on('will-navigate', (event, url) => {
    if (isSameAppOrigin(url)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  const viewerUrl = new URL('/viewer.html', server.url);
  viewerUrl.searchParams.set('url', target);
  if (title) viewerUrl.searchParams.set('title', title);
  viewer.loadURL(viewerUrl.toString());
  return viewer;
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
      `سجل الخادم: ${LOG_FILE}\n` +
      `Google Drive: ${drive.hasClient ? 'مضبوط' : 'معرّف العميل غير مضبوط'}\n\n` +
      'يعمل النظام دون إنترنت على شبكة المكتب. إغلاق النافذة يوقف الخادم ويخرج من البرنامج بأمان.',
    buttons: ['حسنًا'],
    icon: iconImage(64) || undefined,
  });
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
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    thickFrame: true,
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      /* قاموس التدقيق ينزّله Chromium من الإنترنت — يُغلق للعمل دون إنترنت */
      spellcheck: false,
      plugins: true,
      devTools: !IS_PACKAGED,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  /* زر الإغلاق المخصص يخرج من البرنامج ويوقف الخادم، ولا يترك النافذة مخفية. */
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    quitApplication();
  });

  const sendWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('whb:window-state', {
      maximized: mainWindow.isMaximized(),
      fullScreen: mainWindow.isFullScreen(),
    });
  };
  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);
  mainWindow.on('enter-full-screen', sendWindowState);
  mainWindow.on('leave-full-screen', sendWindowState);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  /* target="_blank" أو window.open: نافذة فرعية مستقلة، ولا نستبدل نافذة النظام أبدًا */
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSameAppOrigin(url)) {
      openDocumentWindow(url, '');
    } else if (/^https?:/i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  /* التنقل المباشر: مسارات الواجهة تُترك لـReact Router، والملفات الخامة تُفتح في نافذة فرعية */
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isSameAppOrigin(url) && !isRawDocumentUrl(url)) return;
    event.preventDefault();
    if (isSameAppOrigin(url)) openDocumentWindow(url, '');
    else if (/^https?:/i.test(url)) shell.openExternal(url);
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
    console.error(`did-fail-load ${code}: ${description}`);
    /* لا نافذة خطأ: تُعرض صفحة تهيئة وتُستأنف الواجهة بعد إعادة تشغيل الخادم */
    showReconnectPage();
    void recoverServer('did-fail-load');
  });

  if (server) mainWindow.loadURL(server.url);
  else showReconnectPage();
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
      if (isQuitting) return;
      void recoverServer(`exit:${code ?? 'unknown'}`);
    },
  });
  return server;
}

/** إعادة تشغيل صامتة على المنفذ نفسه — بلا نوافذ خطأ وبلا إغلاق */
async function recoverServer(reason = '') {
  if (recovering || isQuitting) return;
  recovering = true;
  try {
    if (server && typeof server.restart === 'function') {
      await server.restart();
    } else if (!starting) {
      await restartServer();
    }
    healthMisses = 0;
    updateTrayMenu();
    if (loadFailed && server) {
      loadFailed = false;
      mainWindow?.loadURL(server.url).catch(() => undefined);
    }
  } catch (error) {
    console.error(`server recovery failed (${reason}):`, error?.message || error);
  } finally {
    recovering = false;
  }
}

/** مراقب كل ثانية: فحص الصحة وإعادة التشغيل الصامتة عند التوقف أو التعليق */
function startWatchdog() {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(async () => {
    if (isQuitting || recovering || starting) return;
    if (!server) {
      void recoverServer('missing');
      return;
    }
    let ok = false;
    try {
      ok = await server.health();
    } catch {
      ok = false;
    }
    if (ok) {
      healthMisses = 0;
      if (loadFailed && server) {
        loadFailed = false;
        mainWindow?.loadURL(server.url).catch(() => undefined);
      }
      return;
    }
    healthMisses += 1;
    if (healthMisses >= 2) {
      healthMisses = 0;
      void recoverServer('unhealthy');
    }
  }, 1000);
  watchdogTimer.unref?.();
}

async function restartServer() {
  if (starting) return;
  starting = true;
  try {
    if (server && typeof server.restart === 'function') {
      await server.restart();
    } else {
      if (server) await server.stop();
      await startServer();
    }
    updateTrayMenu();
    if (mainWindow && loadFailed && server) {
      loadFailed = false;
      mainWindow.loadURL(server.url);
    }
  } catch (e) {
    console.error('restartServer failed:', e?.message || e);
    setTimeout(() => void recoverServer('retry'), 600);
  } finally {
    starting = false;
  }
}

async function quitApplication() {
  if (isQuitting) return;
  isQuitting = true;
  try {
    if (server) {
      /* مهلة قصيرة: لا نُبقي البرنامج معلّقًا إن لم يستجب الخادم أثناء الإغلاق. */
      await Promise.race([
        server.stop(),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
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
    if (watchdogTimer) clearInterval(watchdogTimer);
    watchdogTimer = null;
    if (server) server.stop();
  });

  app.on('window-all-closed', () => {
    // يبقى البرنامج في شريط المهام لخدمة أجهزة المكتب
  });

  app.on('activate', showWindow);

  /* أزرار شريط العنوان المخصص — لا تُقبل إلا من نافذة التطبيق الرئيسية. */
  const senderWindow = (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win && win === mainWindow ? win : null;
  };
  ipcMain.on('whb:window-minimize', (event) => {
    senderWindow(event)?.minimize();
  });
  ipcMain.on('whb:window-toggle-maximize', (event) => {
    const win = senderWindow(event);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on('whb:window-close', (event) => {
    if (senderWindow(event)) quitApplication();
  });
  ipcMain.handle('whb:window-is-maximized', (event) => {
    const win = senderWindow(event);
    return Boolean(win && win.isMaximized());
  });

  /* Google Drive: طلبات من نافذة التطبيق الرئيسية فقط، والأخطاء تعود نصًا للواجهة. */
  const driveFromMain = (event) => Boolean(mainWindow && BrowserWindow.fromWebContents(event.sender) === mainWindow);
  const driveCall = async (run) => {
    try {
      return await run();
    } catch (error) {
      return { error: String((error && error.message) || error) };
    }
  };
  ipcMain.handle('whb:drive-status', (event) =>
    driveFromMain(event)
      ? driveCall(() => drive.status())
      : { signedIn: false, available: false, reason: 'طلب غير مصرّح به' }
  );
  ipcMain.handle('whb:drive-connect', (event) =>
    driveFromMain(event) ? driveCall(() => drive.connect()) : { error: 'طلب غير مصرّح به' }
  );
  ipcMain.handle('whb:drive-signout', (event) =>
    driveFromMain(event) ? driveCall(() => drive.signOut()) : { error: 'طلب غير مصرّح به' }
  );
  ipcMain.handle('whb:drive-list', (event) =>
    driveFromMain(event) ? driveCall(() => drive.list()) : { error: 'طلب غير مصرّح به' }
  );
  ipcMain.handle('whb:drive-upload', (event, input = {}) =>
    driveFromMain(event) ? driveCall(() => drive.upload(input)) : { error: 'طلب غير مصرّح به' }
  );
  ipcMain.handle('whb:drive-download', (event, input = {}) =>
    driveFromMain(event) ? driveCall(() => drive.download(input)) : { error: 'طلب غير مصرّح به' }
  );

  /* خزانة اعتماد النظام: يُحفظ سر التشفير (وغيره) مشفّرًا بـ safeStorage،
     لا في localStorage. الملف: userData/secure-secrets.bin */
  const SECURE_SECRETS_FILE = path.join(app.getPath('userData'), 'secure-secrets.bin');
  function readSecureSecrets() {
    try {
      if (!fs.existsSync(SECURE_SECRETS_FILE)) return {};
      if (!safeStorage.isEncryptionAvailable()) return {};
      const raw = safeStorage.decryptString(fs.readFileSync(SECURE_SECRETS_FILE));
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  function writeSecureSecrets(obj) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('خزانة اعتماد النظام غير متاحة على هذا الجهاز');
    fs.mkdirSync(path.dirname(SECURE_SECRETS_FILE), { recursive: true });
    fs.writeFileSync(SECURE_SECRETS_FILE, safeStorage.encryptString(JSON.stringify(obj || {})), { mode: 0o600 });
  }
  ipcMain.handle('whb:secure-get', (event, input = {}) => {
    if (!driveFromMain(event)) return { value: null, error: 'طلب غير مصرّح به' };
    try {
      const key = String(input.key || '');
      if (!key) return { value: null, error: 'مفتاح مطلوب' };
      const store = readSecureSecrets();
      return { value: Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null };
    } catch (error) {
      return { value: null, error: String((error && error.message) || error) };
    }
  });
  ipcMain.handle('whb:secure-set', (event, input = {}) => {
    if (!driveFromMain(event)) return { ok: false, error: 'طلب غير مصرّح به' };
    try {
      const key = String(input.key || '');
      const value = String(input.value == null ? '' : input.value);
      if (!key) return { ok: false, error: 'مفتاح مطلوب' };
      const store = readSecureSecrets();
      store[key] = value;
      writeSecureSecrets(store);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  });
  ipcMain.handle('whb:secure-remove', (event, input = {}) => {
    if (!driveFromMain(event)) return { ok: false, error: 'طلب غير مصرّح به' };
    try {
      const key = String(input.key || '');
      if (!key) return { ok: false, error: 'مفتاح مطلوب' };
      const store = readSecureSecrets();
      delete store[key];
      writeSecureSecrets(store);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  });

  /* مجلد Google Drive المتزامن: كتابة ZIP المشفّر ليُرفع تلقائيًا. */
  const folderStatus = () => {
    const chosen = driveFolderStore.read();
    if (chosen) return { found: true, path: chosen, source: 'chosen' };
    const detected = detectDriveFolder();
    return detected
      ? { found: true, path: detected, source: 'auto' }
      : { found: false, path: '', reason: 'لم يُعثر على مجلد Google Drive المتزامن' };
  };
  ipcMain.handle('whb:drive-folder-status', (event) =>
    driveFromMain(event) ? folderStatus() : { found: false, path: '', error: 'طلب غير مصرّح به' }
  );
  ipcMain.handle('whb:drive-folder-choose', async (event) => {
    if (!driveFromMain(event)) return { found: false, path: '', error: 'طلب غير مصرّح به' };
    try {
      const chosen = await dialog.showOpenDialog(mainWindow || undefined, {
        title: 'اختر مجلد Google Drive على هذا الجهاز',
        buttonLabel: 'استخدام هذا المجلد',
        properties: ['openDirectory', 'createDirectory'],
      });
      const picked = chosen.canceled ? '' : chosen.filePaths[0] || '';
      if (!picked) return { ...folderStatus(), canceled: true };
      return { found: true, path: driveFolderStore.write(picked), source: 'chosen' };
    } catch (error) {
      return { found: false, path: '', error: String((error && error.message) || error) };
    }
  });
  ipcMain.handle('whb:drive-folder-save', (event, input = {}) => {
    if (!driveFromMain(event)) return { error: 'طلب غير مصرّح به' };
    try {
      const folder = driveFolderStore.read() || detectDriveFolder();
      if (!folder) {
        return {
          error:
            'لا يوجد مجلد Google Drive على هذا الجهاز — ثبّت Google Drive for desktop أو اختر المجلد بزر «اختيار مجلد Drive»',
        };
      }
      const saved = writeBackupFile({
        folder,
        name: input.name,
        data: input.data instanceof Uint8Array ? input.data : new Uint8Array(),
      });
      return saved;
    } catch (error) {
      return { error: String((error && error.message) || error) };
    }
  });

  /* زر الإغلاق داخل نافذة المستند الفرعية — لا يُقبل إلا من نافذة عارض */
  ipcMain.on('whb:viewer-close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && viewerWindows.has(win)) win.close();
  });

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

  /* طباعة مستند واحد في نافذة مستقلة — الطباعة من داخل إطار PDF قد تُمنع */
  ipcMain.handle('whb:print-document', async (_event, payload = {}) => {
    const target = String(payload.url || '');
    if (!isSameAppOrigin(target)) return { ok: false, error: 'رابط غير صالح' };
    const job = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, plugins: true, spellcheck: false },
    });
    try {
      await job.loadURL(target);
      await new Promise((resolve) => setTimeout(resolve, 600));
      return await new Promise((resolve) => {
        job.webContents.print({ silent: false, printBackground: true }, (ok, reason) => {
          resolve({ ok, reason: reason || '' });
        });
      });
    } catch (error) {
      return { ok: false, error: String(error && error.message ? error.message : error) };
    } finally {
      setTimeout(() => {
        if (!job.isDestroyed()) job.destroy();
      }, 1000);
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

    starting = true;
    for (let attempt = 0; attempt < 6 && !server; attempt += 1) {
      try {
        await startServer();
      } catch (e) {
        console.error(`تعذر تشغيل الخادم (محاولة ${attempt + 1}):`, e?.message || e);
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
    starting = false;
    Menu.setApplicationMenu(null);
    createWindow();
    createTray();
    startWatchdog();
    if (!server) void recoverServer('startup');
  });
}
