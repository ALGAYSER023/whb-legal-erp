/**
 * R-16: تشفير الحقول الحسّاسة داخل قاعدة البيانات.
 *
 * يثبت الاختبار ثلاثة أمور على القرص الحقيقي:
 *   1. القيمة الحسّاسة لا تظهر كنص صريح في ملف SQLite بعد الكتابة.
 *   2. القراءة عبر LocalD1 تعيد النص الأصلي (فك التشفير شفاف للمنطق).
 *   3. تحديث الصف يُبقي القيمة مشفّرة (idempotent) والصفوف القديمة تُهاجَر.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { FIELD_MAGIC, encryptField, decryptField } from '../server/field-cipher.js';
import { ensureSchema } from '../worker/index.js';

const SECRET_NOTE = 'ملاحظة سرية للغاية: حساب الموكّل 9988776655';
const SECRET_DRAFT = 'مسودة مذكرة دفاع لا يجوز أن تظهر على القرص';

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-at-rest-'));
  const key = Buffer.alloc(32, 7);
  const db = new LocalD1(path.join(dir, 'whb-legal.db'), { fieldKey: key });
  const env = {
    DB: db,
    FILES: { async get() { return null; } },
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { maxUsers: 10, office: 'مكتب الاختبار' },
  };
  return { dir, db, env, key };
}

test('AES-256-GCM للحقول: تغليف وفك وإعادة تشفير آمنة', () => {
  const key = Buffer.alloc(32, 1);
  const sealed = encryptField(key, SECRET_NOTE);
  assert.ok(sealed.startsWith(FIELD_MAGIC));
  assert.equal(decryptField(key, sealed), SECRET_NOTE);
  assert.equal(encryptField(key, sealed), sealed, 'التشفير يجب أن يكون idempotent');
  assert.equal(encryptField(key, null), null);
  assert.equal(encryptField(key, ''), '');
  assert.throws(() => decryptField(Buffer.alloc(32, 2), sealed));
});

test('حقول الموكل والمسودة تُخزَّن مشفّرة على القرص وتُقرأ صريحة عبر المحوّل', async () => {
  const { dir, db, env } = makeEnv();
  try {
    await ensureSchema(env);
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO clients (id, code, name, type, phone, notes, address, created_at)
         VALUES (?,?,?,?,?,?,?,?)`
      )
      .bind('cl-1', 'C-001', 'موكل اختبار', 'فرد', '0910000000', SECRET_NOTE, 'عنوان سري', now)
      .run();
    await db
      .prepare(
        `INSERT INTO case_drafts (id, title, body, created_at, updated_at)
         VALUES (?,?,?,?,?)`
      )
      .bind('dr-1', 'مذكرة', SECRET_DRAFT, now, now)
      .run();

    // القراءة عبر المحوّل تعيد النص الأصلي
    const client = await db.prepare('SELECT * FROM clients WHERE id = ?').bind('cl-1').first();
    assert.equal(client.notes, SECRET_NOTE);
    assert.equal(client.address, 'عنوان سري');
    const draft = await db.prepare('SELECT body FROM case_drafts WHERE id = ?').bind('dr-1').first();
    assert.equal(draft.body, SECRET_DRAFT);

    // القراءة الخام (بتجاوز فك التشفير) تُظهر النص المشفّر فقط
    const raw = db.db.prepare('SELECT notes, address FROM clients WHERE id = ?').get('cl-1');
    assert.ok(raw.notes.startsWith(FIELD_MAGIC), 'الحقل لم يُشفَّر في القاعدة');
    assert.ok(!raw.notes.includes('9988776655'));

    // تحديث الصف يبقى مشفّرًا
    await db.prepare('UPDATE clients SET notes = ? WHERE id = ?').bind('ملاحظة محدثة', 'cl-1').run();
    const updated = await db.prepare('SELECT notes FROM clients WHERE id = ?').bind('cl-1').first();
    assert.equal(updated.notes, 'ملاحظة محدثة');
    const rawUpdated = db.db.prepare('SELECT notes FROM clients WHERE id = ?').get('cl-1');
    assert.ok(rawUpdated.notes.startsWith(FIELD_MAGIC));

    db.close();
    // لا نص صريح في أي ملف من ملفات القاعدة (بما فيها WAL بعد الإغلاق)
    const plaintext = Buffer.from(SECRET_NOTE, 'utf8');
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (!fs.statSync(file).isFile()) continue;
      const bytes = fs.readFileSync(file);
      assert.equal(bytes.includes(plaintext), false, `النص السري ظاهر في ${name}`);
    }
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('هجرة الصفوف القديمة غير المشفّرة عند فتح القاعدة بالمفتاح', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-migrate-'));
  const dbPath = path.join(dir, 'whb-legal.db');
  const key = Buffer.alloc(32, 3);
  const plain = new LocalD1(dbPath);
  try {
    await ensureSchema({ DB: plain, FILES: {}, ASSETS: { fetch: async () => new Response('') }, LICENSE: {} });
    await plain
      .prepare(
        `INSERT INTO clients (id, code, name, type, phone, notes, created_at) VALUES (?,?,?,?,?,?,?)`
      )
      .bind('cl-old', 'C-002', 'قديم', 'فرد', '0920000000', SECRET_NOTE, new Date().toISOString())
      .run();
    // بلا مفتاح تظهر صريحة (قاعدة قبل الترقية)
    const before = plain.db.prepare('SELECT notes FROM clients WHERE id = ?').get('cl-old');
    assert.equal(before.notes, SECRET_NOTE);
  } finally {
    plain.close();
  }

  const encrypted = new LocalD1(dbPath, { fieldKey: key });
  try {
    // أول استعلام عبر المحوّل يشغّل الهجرة قبل أي قراءة خام
    await encrypted.prepare('SELECT 1 AS ok').first();
    const migrated = encrypted.db.prepare('SELECT notes FROM clients WHERE id = ?').get('cl-old');
    assert.ok(migrated.notes.startsWith(FIELD_MAGIC), 'الصف القديم لم يُهاجَر');
    const viaAdapter = await encrypted.prepare('SELECT notes FROM clients WHERE id = ?').bind('cl-old').first();
    assert.equal(viaAdapter.notes, SECRET_NOTE);
  } finally {
    encrypted.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
