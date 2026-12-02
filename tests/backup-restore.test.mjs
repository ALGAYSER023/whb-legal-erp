/**
 * اختبار النسخ الاحتياطي المحلي والاستعادة — وّهْب ليكس | WHB Lex
 *
 * يغطي المسار الإنتاجي نفسه في server/backup.js:
 *   1. GET /api/admin/backup/zip → ZIP قاعدة البيانات + مجلد الملفات + المفاتيح،
 *      مشفّر AES-256-GCM بمفتاح الخادم.
 *   2. POST /api/admin/restore/zip?confirm=replace-local-data → فك التشفير، فحص
 *      سلامة SQLite ووجود مدير نشط، نسخة أمان إلزامية، ثم استبدال ذري.
 *
 * الإثبات أنه استعادة حقيقية وليست قراءة: نضيف بيانات *بعد* التصدير، ثم نتأكد
 * أنها اختفت بعد الاستعادة، وأن بيانات ما قبل التصدير عادت كما هي — مع فتح
 * ملف القاعدة الناتج بمحرّك SQLite مستقل للتأكد من صلاحيته على القرص.
 *
 * التشغيل: node --test tests/backup-restore.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { Hono } from 'hono';
import worker, { ensureSchema } from '../worker/index.js';
import { LocalD1 } from '../server/d1.js';
import { LocalBucket } from '../server/files.js';
import { registerLocalBackupRoutes } from '../server/backup.js';
import { CryptoBox } from '../server/crypto.js';

const ORIGIN = 'http://localhost';
const ADMIN_PASSWORD = 'BackupPass2026!';
const HARDWARE_ID = 'WHB-TEST-0000-0000-0000-0001';

/** يجهّز مجلد بيانات كاملًا كما يفعل server/index.js (db + storage + tmp + safety + keys) */
function makeLocalServer() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-backup-'));
  const paths = {
    data,
    db: path.join(data, 'whb-legal.db'),
    storage: path.join(data, 'storage'),
    tmp: path.join(data, 'tmp'),
    safety: path.join(data, 'safety'),
    keys: path.join(data, 'keys'),
  };
  for (const dir of [paths.data, paths.storage, paths.tmp, paths.safety, paths.keys]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // مفتاح تشفير الملفات + سر النظام داخل مجلد المفاتيح (يُصدَّران مع النسخة)
  const cryptoBox = new CryptoBox({ keyFile: path.join(paths.keys, 'encryption.key'), hardwareId: HARDWARE_ID });
  const db = new LocalD1(paths.db);
  const bucket = new LocalBucket(paths.storage, { cryptoBox });
  const env = {
    DB: db,
    FILES: bucket,
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { maxUsers: 10, office: 'مكتب الاختبار' },
  };
  const app = new Hono();
  registerLocalBackupRoutes(app, { db, bucket, paths, env, port: 3000, cryptoBox });
  return { data, paths, db, bucket, cryptoBox, env, app };
}

async function api(env, method, route, { token, body } = {}) {
  const res = await worker.fetch(
    new Request(ORIGIN + route, {
      method,
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env
  );
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, text };
}

/** استدعاء مسار محلي (خادم النسخ الاحتياطي) بنفس ترويسات الإنتاج */
async function local(app, route, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await app.request(route, {
    method,
    headers: {
      Origin: ORIGIN,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body,
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  let data = null;
  try {
    data = JSON.parse(buffer.toString('utf8'));
  } catch {
    data = null;
  }
  return { status: res.status, headers: res.headers, buffer, data };
}

async function readBucketFile(bucket, key) {
  const file = await bucket.get(key);
  if (!file) return null;
  return Buffer.from(await new Response(file.body).arrayBuffer());
}

test('نسخة احتياطية مُصدَّرة عبر server/backup.js تُستعاد إلى قاعدة SQLite صالحة ببياناتها', async (t) => {
  const srv = makeLocalServer();
  const { app, env, db, bucket, paths } = srv;
  try {
    await ensureSchema(env);

    /* ---------------- تهيئة مدير ودخول ---------------- */
    const setup = await api(env, 'POST', '/api/auth/setup', {
      body: { username: 'admin', password: ADMIN_PASSWORD, full_name: 'مدير النسخ الاحتياطي' },
    });
    assert.equal(setup.status, 200, `فشل إنشاء المدير: ${setup.text}`);
    const login = await api(env, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: ADMIN_PASSWORD, device: true },
    });
    assert.equal(login.status, 200, `فشل الدخول: ${login.text}`);
    const token = login.data.token;

    /* ---------------- بيانات أصلية قبل التصدير ---------------- */
    const clientBefore = await api(env, 'POST', '/api/clients', {
      token,
      body: { name: 'موكل قبل النسخة', type: 'فرد', phone: '777000111' },
    });
    assert.equal(clientBefore.status, 201, `فشل إنشاء الموكل: ${clientBefore.text}`);

    const caseBefore = await api(env, 'POST', '/api/cases', {
      token,
      body: {
        type: 'مدني',
        status: 'قيد النظر',
        court: 'المحكمة الابتدائية',
        venue_type: 'first',
        case_number: 'BK-2026-001',
        subject: 'قضية موجودة في النسخة',
        client_id: clientBefore.data.item.id,
      },
    });
    assert.equal(caseBefore.status, 201, `فشل إنشاء القضية: ${caseBefore.text}`);

    const storageKey = 'cases/BK-2026-001/contract.txt';
    const storageContent = Buffer.from('مستند أصلي للقضية — يجب أن يعود بعد الاستعادة', 'utf8');
    await bucket.put(storageKey, storageContent);

    /* ---------------- تصدير النسخة (المسار الإنتاجي) ---------------- */
    const exported = await local(app, '/api/admin/backup/zip', { token });
    assert.equal(exported.status, 200, `فشل التصدير: ${exported.buffer.toString('utf8').slice(0, 300)}`);
    assert.equal(exported.headers.get('x-backup-encryption'), 'AES-256-GCM');
    assert.equal(exported.headers.get('x-backup-key-mode'), 'server');
    assert.ok(exported.buffer.length > 0, 'ملف النسخة فارغ');
    // النسخة مشفّرة: لا بداية ZIP صريحة
    assert.notEqual(exported.buffer.subarray(0, 2).toString('latin1'), 'PK');

    /* ---------------- تغييرات بعد النسخة (يجب أن تُمحى بالاستعادة) ---------------- */
    const clientAfter = await api(env, 'POST', '/api/clients', {
      token,
      body: { name: 'موكل بعد النسخة', type: 'فرد', phone: '777000222' },
    });
    assert.equal(clientAfter.status, 201, `فشل إنشاء موكل ما بعد النسخة: ${clientAfter.text}`);

    const afterKey = 'cases/BK-2026-001/after.txt';
    await bucket.put(afterKey, Buffer.from('ملف أُضيف بعد النسخة', 'utf8'));

    const beforeRestore = await db.prepare('SELECT COUNT(*) AS n FROM clients').first();
    assert.equal(Number(beforeRestore.n), 2, 'تجهيز الاختبار: يجب أن يكون الموكلان موجودين قبل الاستعادة');

    /* ---------------- الاستعادة ---------------- */
    const restored = await local(app, '/api/admin/restore/zip?confirm=replace-local-data', {
      method: 'POST',
      token,
      body: exported.buffer,
      headers: { 'Content-Type': 'application/zip' },
    });
    assert.equal(restored.status, 200, `فشل الاستعادة: ${JSON.stringify(restored.data)}`);
    assert.equal(restored.data.ok, true);
    assert.equal(restored.data.key_mode, 'server');
    assert.ok(restored.data.safety_backup, 'لم تُنشأ نسخة أمان قبل الاستبدال');

    /* نسخة الأمان موجودة على القرص وتحوي قاعدة بيانات */
    const safetyPath = path.join(paths.safety, restored.data.safety_backup, 'whb-legal.db');
    assert.ok(fs.existsSync(safetyPath), 'نسخة الأمان غير موجودة');
    assert.ok(fs.statSync(safetyPath).size > 0, 'نسخة الأمان فارغة');

    /* ---------------- التحقق داخل القاعدة المستعادة ---------------- */
    const integrity = await db.prepare('PRAGMA integrity_check').first();
    assert.equal(Object.values(integrity)[0].toLowerCase(), 'ok');

    const clients = await db.prepare('SELECT name FROM clients ORDER BY name').all();
    const names = clients.results.map((row) => row.name);
    assert.deepEqual(names, ['موكل قبل النسخة'], 'القاعدة المستعادة لا تحتوي بيانات ما قبل النسخة فقط');

    const cases = await db.prepare('SELECT case_number, subject FROM cases').all();
    assert.equal(cases.results.length, 1);
    assert.equal(cases.results[0].case_number, 'BK-2026-001');
    assert.equal(cases.results[0].subject, 'قضية موجودة في النسخة');

    const admins = await db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE lower(role) = 'admin' AND active = 1")
      .first();
    assert.equal(Number(admins.n), 1, 'المدير النشط لم يُستعد');

    /* الملفات: الأصلي عاد، وما بعد النسخة اختفى */
    const restoredFile = await readBucketFile(bucket, storageKey);
    assert.ok(restoredFile, 'ملف التخزين الأصلي لم يُستعد');
    assert.equal(restoredFile.toString('utf8'), storageContent.toString('utf8'));
    assert.equal(await readBucketFile(bucket, afterKey), null, 'ملف ما بعد النسخة لم يُمحَ بالاستعادة');

    /* ملف المفاتيح عاد ليُفكّ به تشفير الملفات على جهاز جديد */
    assert.ok(fs.existsSync(path.join(paths.keys, 'encryption.key')), 'مفتاح التشفير غير موجود بعد الاستعادة');

    /* ---------------- إغلاق ثم فحص الملف بمحرّك SQLite مستقل ---------------- */
    db.close();
    const external = new Database(paths.db, { readonly: true, fileMustExist: true });
    try {
      const externalIntegrity = external.prepare('PRAGMA integrity_check').get();
      assert.equal(Object.values(externalIntegrity)[0].toLowerCase(), 'ok');
      const rows = external.prepare('SELECT name FROM clients').all();
      assert.deepEqual(rows.map((r) => r.name), ['موكل قبل النسخة']);
    } finally {
      external.close();
    }
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    fs.rmSync(srv.data, { recursive: true, force: true });
  }
});
