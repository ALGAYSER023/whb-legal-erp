/**
 * خادم المكتب المحلي — يعمل دون إنترنت على شبكة LAN.
 * Hono + better-sqlite3 + تخزين ملفات محلي، ويستخدم منطق المسارات نفسه
 * الموجود في worker/index.js عبر محوّلي D1/R2 المحليين.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import worker, { APP_ORIGINS, EXTRA_ORIGINS, currentUser, ensureSchema, runHearingReminders } from '../worker/index.js';
import { LocalD1 } from './d1.js';
import { LocalBucket } from './files.js';
import { registerLocalBackupRoutes, isRestoring } from './backup.js';
import { registerRemoteAccessRoutes, stopRemoteAccess, getRemoteAccessEndpoint } from './remote-access.js';
import { openOrCreateCryptoBox } from './crypto.js';
import { SystemKeyStore } from './key-store.js';
import { LicenseManager, readOnlyAllows } from './license.js';
import { registerCloudSyncRoutes, startCloudSync, stopCloudSync } from './cloud-sync.js';
import { BRAND } from '../shared/brand.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA = path.resolve(process.env.WHB_DATA_DIR || path.join(ROOT, 'data'));
const DIST = path.resolve(process.env.WHB_DIST_DIR || path.join(ROOT, 'dist'));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const paths = {
  data: DATA,
  db: path.join(DATA, 'whb-legal.db'),
  storage: path.join(DATA, 'storage'),
  tmp: path.join(DATA, 'tmp'),
  safety: path.join(DATA, 'safety'),
  keys: path.join(DATA, 'keys'),
};
/* القراءة الضوئية تعمل محليًا: حزمة العربية مرفقة مع التثبيت، والكاش داخل بيانات المكتب */
process.env.WHB_OCR_LANG_PATH = process.env.WHB_OCR_LANG_PATH || path.join(ROOT, 'assets', 'ocr');
process.env.WHB_OCR_CACHE = process.env.WHB_OCR_CACHE || path.join(DATA, 'ocr-cache');
/* حزمة العربية مرفقة مع التثبيت — لا تُنزّل من الإنترنت وقت التشغيل */
if (!fs.existsSync(path.join(process.env.WHB_OCR_LANG_PATH, 'ara.traineddata'))) {
  console.warn(`OCR: missing Arabic data at ${process.env.WHB_OCR_LANG_PATH}`);
}
fs.mkdirSync(process.env.WHB_OCR_CACHE, { recursive: true });
for (const dir of [DATA, paths.storage, paths.tmp, paths.safety, paths.keys]) fs.mkdirSync(dir, { recursive: true });
try {
  fs.chmodSync(paths.keys, 0o700);
} catch {
  /* نظام ملفات لا يدعم الصلاحيات */
}

/**
 * مفتاح المكتب في مخزن مفاتيح نظام التشغيل (DPAPI/Keychain/libsecret) خارج
 * مجلد البيانات. keyFile هنا مسار هجرة فقط للنسخ القديمة ثم يُحذف.
 */
/* WHB_KEY_STORE=none: عزل الاختبارات — المفاتيح ملفات داخل مجلد البيانات المؤقت
 * بدل مخزن مفاتيح النظام المشترك بين النسخ والأجهزة. */
const keyStore =
  process.env.WHB_KEY_STORE === 'none' ? null : new SystemKeyStore({ service: 'whb-lex' });

/*
 * مفتاح التشفير: أول تشغيل على جهاز جديد يولّد مفتاحًا وسرًا جديدين
 * مرتبطين ببصمة هذا الجهاز، دون إيقاف الخادم. لا يأتي أي مفتاح من حزمة
 * التثبيت؛ الحزمة تخلو من data/keys و .hardware-id.
 */
const cryptoBox = openOrCreateCryptoBox({
  keyStore,
  keyFile: process.env.WHB_ENCRYPTION_KEY_FILE || path.join(paths.keys, 'encryption.key'),
  systemSecretFile: path.join(paths.keys, 'system.secret'),
});
const license = new LicenseManager({ dataDir: DATA, keyStore });
const db = new LocalD1(paths.db, { fieldKey: cryptoBox.key });
const bucket = new LocalBucket(paths.storage, { cryptoBox });
const env = {
  DB: db,
  FILES: bucket,
  ASSETS: {
    fetch: async () => new Response('Not Found', { status: 404 }),
  },
  /** يستخدمه worker لفرض حد المستخدمين في الترخيص */
  LICENSE: {
    get maxUsers() {
      const status = license.getStatus();
      return status.trial ? null : status.max_users ?? null;
    },
    get office() {
      const status = license.getStatus();
      return status.trial ? null : status.office ?? null;
    },
    /* النسخة التجريبية: حد 8 قضايا يفرضه worker نفسه عند الإنشاء */
    get trial() {
      return Boolean(license.getStatus().trial);
    },
    get trial_limit() {
      return license.getStatus().trial ? license.getStatus().free_cases_limit : null;
    },
  },
};

/**
 * الاسم الذي يظهر في سجل التشغيل إنجليزي فقط: طرفية Windows قد لا تدعم العربية
 * فيظهر الاسم مقطّعًا. يُستخدم الاسم الإنجليزي من إعدادات المكتب إن وُجد،
 * وإلا يُحذف الاسم من السطر ولا يُطبع اسم الترخيص العربي في السجل.
 */
function latinOfficeName(value) {
  const text = String(value || '').trim();
  return text && /^[\x20-\x7e]+$/.test(text) ? text : '';
}

async function officeNameForLog() {
  try {
    const row = await db
      .prepare("SELECT setting_value FROM office_settings WHERE setting_key = 'minute_letterhead'")
      .first();
    const letter = JSON.parse(row?.setting_value || '{}');
    const english = latinOfficeName(letter?.officeNameEn);
    if (english) return english;
  } catch {
    /* غياب الإعدادات لا يمنع تشغيل الخادم */
  }
  return latinOfficeName(license.getStatus().office);
}

const app = new Hono();

/**
 * رؤوس CORS لكل مسارات /api — بما فيها المسارات المحلية المعرّفة في هذا الملف
 * (الترخيص ومعلومات الخادم) والتي لا تمر عبر worker.fetch.
 * بدونها يرفض WebView تطبيق أندرويد قراءة رد /api/license بعد نجاح الدخول،
 * فيُعاد المحامي إلى شاشة الدخول رغم صحة كلمة المرور.
 */
app.use('/api/*', async (c, next) => {
  await next();
  const origin = c.req.header('Origin') || '';
  if (APP_ORIGINS.has(origin) || EXTRA_ORIGINS.has(origin)) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Est-Token, X-Backup-Passphrase'
    );
    c.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
    c.header('Access-Control-Max-Age', '600');
    c.header('Vary', 'Origin');
  }
});

app.options('/api/*', (c) => c.body(null, 204));

app.onError((err, c) => {
  console.error('server error', err && err.stack ? err.stack : err);
  return c.json({ error: 'حدث خطأ في الخادم المحلي' }, 500);
});

/* معلومات الشبكة المحلية — تظهر في الإعدادات ليتصل بها الموظفون والهواتف */
app.get('/api/server/info', async (c) => {
  const user = await currentUser(c.req.raw, env).catch(() => null);
  if (!user) return c.json({ error: 'غير مصرح' }, 401);
  const addresses = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        addresses.push({ interface: name, address: info.address, url: `http://${info.address}:${PORT}` });
      }
    }
  }
  return c.json({
    mode: 'local',
    host: HOST,
    port: PORT,
    addresses,
    mobile_urls: addresses.map((a) => `${a.url}/mobile`),
    data_dir: DATA,
    offline: true,
    time: new Date().toISOString(),
  });
});

/*
 * إعداد تطبيق الجوال: بلا حساب ولا رمز QR. يعيد اسم المكتب وعناوين
 * الشبكة المحلية ورابط النفق النشط (إن وُجد) ليكتشف التطبيق خادمه ويحفظه.
 * لا يحتوي أي سر أو بيانات مستخدمين.
 */
app.get('/api/mobile/config', async (c) => {
  const addresses = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        addresses.push({ interface: name, url: `http://${info.address}:${PORT}` });
      }
    }
  }
  const tunnel = getRemoteAccessEndpoint();
  return c.json({
    ok: true,
    service: 'whb-lex',
    version: 1,
    office: licenseOfficeName || licenseStatus?.office || '',
    local_urls: addresses.map((a) => a.url),
    tunnel_url: tunnel?.url || null,
    time: new Date().toISOString(),
  });
});

/* ------------------------------------------------------------------ */
/* الترخيص — التحقق والتفعيل                                          */
/* ------------------------------------------------------------------ */
async function activeUserCount() {
  try {
    const row = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').first();
    return Number(row?.n || 0);
  } catch {
    return null;
  }
}

function sameOriginRequest(c) {
  const origin = c.req.header('Origin');
  if (!origin) return true;
  // تطبيق أندرويد يعمل من https://localhost (أو capacitor://localhost) وهو أصل
  // مختلف عن خادم المكتب، فكان تفعيل الترخيص من التطبيق يُرفض بـ403.
  if (APP_ORIGINS.has(origin) || EXTRA_ORIGINS.has(origin)) return true;
  try {
    return new URL(origin).host === new URL(c.req.url).host;
  } catch {
    return false;
  }
}

const licenseAttempts = new Map();
function licenseAttemptAllowed(ip) {
  const now = Date.now();
  const record = licenseAttempts.get(ip);
  if (!record || now > record.reset) {
    licenseAttempts.set(ip, { count: 1, reset: now + 10 * 60 * 1000 });
    return true;
  }
  if (record.count >= 10) return false;
  record.count += 1;
  return true;
}

/** مجموع القضايا والمحررات — أساس حد النسخة التجريبية */
async function trialCaseCount() {
  try {
    const row = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM cases) + (SELECT COUNT(*) FROM arb_cases) + (SELECT COUNT(*) FROM est_cases) + (SELECT COUNT(*) FROM notary_docs) AS n`
      )
      .first();
    return Number(row?.n) || 0;
  } catch {
    return 0;
  }
}

app.get('/api/license', async (c) => {
  return c.json(license.getStatus(await activeUserCount(), await trialCaseCount()));
});

app.post('/api/license/activate', async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: 'طلب غير مسموح' }, 403);
  // بعد التفعيل لا يُغيّر الترخيص إلا مدير مسجّل — قبل التفعيل يُسمح بالتفعيل الأول
  const current = license.getStatus();
  if (current.licensed && !current.trial) {
    const user = await currentUser(c.req.raw, env).catch(() => null);
    if (!user || user.role !== 'admin') return c.json({ error: 'للمدير فقط' }, 403);
  }
  const ip = (c.req.header('x-forwarded-for') || '').split(',')[0].trim() || c.req.header('x-real-ip') || 'local';
  if (!licenseAttemptAllowed(ip)) {
    return c.json({ error: 'محاولات تفعيل كثيرة — أعد المحاولة بعد 10 دقائق' }, 429);
  }
  const body = await c.req.json().catch(() => ({}));
  try {
    const status = license.activate(String(body.key || ''));
    const licenseLabel = [
      await officeNameForLog(),
      status.perpetual ? 'perpetual license' : `valid until ${status.expires_at}`,
    ]
      .filter(Boolean)
      .join(' - ');
    console.log(`License activated: ${licenseLabel}`);
    return c.json({ ok: true, license: status });
  } catch (e) {
    return c.json({ error: e.message || 'مفتاح التفعيل غير صالح' }, 400);
  }
});

/*
 * نقل الترخيص إلى جهاز جديد (R-21): يولّد شهادة إخلاء موقّعة بمفتاح الجهاز
 * (Ed25519 محفوظ في مخزن مفاتيح نظام التشغيل)، ويسجّل إلغاء الربط محليًا،
 * ثم يحرّر ملف الترخيص حتى يتوقف هذا الجهاز عن العمل ويُصدر المطوّر ترخيصًا
 * جديدًا برقم الجهاز الجديد.
 */
app.post('/api/license/transfer', async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: 'طلب غير مسموح' }, 403);
  const user = await currentUser(c.req.raw, env).catch(() => null);
  if (!user || user.role !== 'admin') return c.json({ error: 'للمدير فقط' }, 403);
  const body = await c.req.json().catch(() => ({}));
  if (body.confirm !== true) {
    return c.json({ error: 'أكد نقل الترخيص أولًا (confirm: true)' }, 400);
  }
  try {
    const result = license.releaseDevice({ reason: String(body.reason || 'نقل إلى جهاز جديد') });
    return c.json({ ok: true, ...result, license: license.getStatus() });
  } catch (e) {
    return c.json({ error: e.message || 'تعذر نقل الترخيص' }, 400);
  }
});

app.get('/api/license/transfer', async (c) => {
  const user = await currentUser(c.req.raw, env).catch(() => null);
  if (!user || user.role !== 'admin') return c.json({ error: 'للمدير فقط' }, 403);
  return c.json({ items: license.listTransfers() });
});

/* ------------------------------------------------------------------ */
/* حراسة بقية المسارات: ترخيص صالح ثم عدم وجود استعادة جارية          */
/* ------------------------------------------------------------------ */
app.use('/api/*', async (c, next) => {
  // طلبات CORS التمهيدية من تطبيق الجوال لا تحتاج ترخيصًا
  if (c.req.method === 'OPTIONS') return next();
  if (c.req.path.startsWith('/api/license')) return next();
  const status = license.getStatus();
  if (!status.licensed && !status.read_only) {
    return c.json({ error: status.message || 'النظام غير مفعّل', code: 'LICENSE_REQUIRED', license: status }, 423);
  }
  if (status.read_only && !readOnlyAllows(c.req.method, c.req.path)) {
    return c.json(
      {
        error: 'انتهى الاشتراك — النظام في وضع القراءة والنسخ الاحتياطي فقط. أدخل مفتاح التجديد للمتابعة',
        code: 'LICENSE_READ_ONLY',
        license: status,
      },
      403
    );
  }
  if (isRestoring()) return c.json({ error: 'الخادم يستعيد نسخة احتياطية — أعد المحاولة بعد قليل' }, 503);
  await next();
});

registerLocalBackupRoutes(app, { db, bucket, paths, env, port: PORT, cryptoBox });
registerCloudSyncRoutes(app, {
  db,
  bucket,
  keysDir: paths.keys,
  requireAdmin: async (c) => {
    const user = await currentUser(c.req.raw, env).catch(() => null);
    if (!user) return c.json({ error: 'غير مصرح' }, 401);
    if (user.role !== 'admin') return c.json({ error: 'للمدير فقط' }, 403);
    const origin = c.req.header('Origin');
    if (origin) {
      try {
        if (new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: 'طلب غير مسموح' }, 403);
      } catch {
        return c.json({ error: 'طلب غير مسموح' }, 403);
      }
    }
    return null;
  },
});
registerRemoteAccessRoutes(app, {
  db,
  env,
  port: PORT,
  serverInfo: { port: PORT, data_dir: DATA, mode: 'local' },
});

/* كل مسارات /api من المنطق المشترك نفسه */
app.all('/api/*', (c) => {
  const request = c.req.raw;
  let ip = '';
  try {
    ip = String(getConnInfo(c).remote.address || '').trim();
  } catch {
    /* خادم بلا معلومات اتصال (مثلاً خلف وكيل) */
  }
  if (!ip || request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')) {
    return worker.fetch(request, env);
  }
  /* عنوان العميل الحقيقي لسجلات التدقيق; ترويسات الوكيل تبقى أولى عند وجودها. */
  const headers = new Headers(request.headers);
  headers.set('x-real-ip', ip);
  return worker.fetch(new Request(request, { headers, duplex: 'half' }), env);
});

/* الواجهة المبنية */
if (fs.existsSync(DIST)) {
  app.use('*', serveStatic({ root: DIST }));
  const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  app.get('*', (c) => c.html(indexHtml));
} else {
  app.get('*', (c) =>
    c.html(
      '<!doctype html><html dir="rtl"><body style="font-family:sans-serif;padding:2rem"><h1>الواجهة غير مبنية</h1><p>شغّل <code>npm run build</code> ثم أعد تشغيل الخادم.</p></body></html>',
      503
    )
  );
}

function lanUrls() {
  const urls = [`http://localhost:${PORT}`];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) urls.push(`http://${info.address}:${PORT}`);
    }
  }
  return Array.from(new Set(urls));
}

await ensureSchema(env).catch((e) => console.error('schema init failed', e));
/*
 * مزامنة اللابتوب مع الوسيط السحابي — تبدأ بصمت في الخلفية إن كانت مهيأة،
 * بعد اكتمال الإقلاع المحلي. لا ينتظر التشغيل أي طلب شبكة خارجي.
 */
setTimeout(() => void startCloudSync({ db, bucket, keysDir: paths.keys }), 10000).unref?.();

/* محرك إشعارات الجلسات — يعمل تلقائيًا كل ساعة، ولا يكرر ما أُرسل */
async function reminderTick() {
  // في وضع القراءة فقط لا نُنشئ تنبيهات ولا نرسل رسائل — لا كتابة إطلاقًا
  if (!license.getStatus().licensed) return;
  try {
    const res = await runHearingReminders(env);
    if (res.created || res.client_sent || res.client_failed) {
      console.log(
        `Hearing reminders: ${res.created} in-app alert(s), ${res.client_sent} client reminder(s) sent` +
          (res.client_failed ? `, ${res.client_failed} failed` : '')
      );
    }
  } catch (e) {
    console.error('reminder engine failed:', e?.message || e);
  }
}
setTimeout(reminderTick, 15000).unref?.();
const reminderTimer = setInterval(reminderTick, 60 * 60 * 1000);
reminderTimer.unref?.();

const licenseStatus = license.getStatus(await activeUserCount());
const licenseOfficeName = licenseStatus.licensed ? await officeNameForLog() : '';

const server = serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(`\n${BRAND.nameEn} server running on port ${info.port}`);
  console.log(`  Hardware ID: ${licenseStatus.hardware_id}`);
  if (licenseStatus.licensed) {
    const licenseParts = [
      licenseOfficeName,
      licenseStatus.perpetual ? 'perpetual' : `valid until ${licenseStatus.expires_at}`,
      `${licenseStatus.max_users} user(s)`,
    ].filter(Boolean);
    console.log(`  License verified: ${licenseParts.join(' - ')}`);
  } else {
    console.log('  License not activated.');
    console.log('    Open the app and enter the activation key bound to the Hardware ID above.');
  }
  console.log(`  File encryption: AES-256-GCM (key fingerprint ${cryptoBox.fingerprint})`);
  console.log(`  Key storage: ${cryptoBox.keyStorage}`);
  console.log('  Database fields: AES-256-GCM (sensitive columns encrypted at rest)');
  for (const url of lanUrls()) console.log(`  ${url}   (mobile: ${url}/mobile)`);
  console.log(`  Database: ${paths.db} (WAL)`);
  console.log(`  Storage: ${paths.storage} (encrypted)\n`);
});

function shutdown() {
  console.log('\nStopping server...');
  clearInterval(reminderTimer);
  stopRemoteAccess();
  stopCloudSync();
  try {
    db.close();
  } catch {
    /* ignore */
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
