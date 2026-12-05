/**
 * تكامل تنزيل PDF التثمين من تخزين محلي مشفّر فعليًا:
 * LocalBucket + CryptoBox يكتبان الملف AES-256-GCM على القرص، ثم مسار
 * GET /est/cases/:id/valuation/pdf يقرؤه ويفكّه ويعيد بايتات PDF.
 * يحرس هذا الاختبار عودة خطأ arrayBuffer/جسم الكائن في مسار التنزيل.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { LocalBucket } from '../server/files.js';
import { CryptoBox, FILE_MAGIC } from '../server/crypto.js';
import { ensureEstSchema, handleEstRoutes } from '../worker/est-engine.js';

const HARDWARE_ID = 'WHB-TEST-0000-0000-0000-0002';
const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
const PERMS = { modules: ['estates'], canEdit: true, canDelete: true };

const HEIRS = [
  { name: 'سعاد', gender: 'أنثى', relation: 'wife', status: 'حي' },
  { name: 'محمد', gender: 'ذكر', relation: 'son', status: 'حي' },
];

const VALUATION = {
  legal: { deed_no: 'بصيرة 12/2026', license_no: 'LIC-9', plans: 'مخطط 4', violations: 'لا يوجد' },
  field: { land_area: 420, building_area: 260, structure: 'خرساني', finishes: 'جيد', age: 8, depreciation_pct: 12 },
  methods: {
    cost: { rebuild_cost: 52000000, depreciation: 6240000, land_value: 38000000, total: 83760000 },
    comparison: { adjusted: 81000000 },
    income: { total: 79500000 },
  },
  final_value: 82000000,
  currency: 'ريال يمني',
  status: 'مرفوع للمكتب',
};

test('تنزيل PDF التثمين من LocalBucket مشفّر بـCryptoBox يعيد PDF صحيحًا', { timeout: 120000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-valpdf-enc-'));
  const storage = path.join(data, 'storage');
  const keys = path.join(data, 'keys');
  fs.mkdirSync(storage, { recursive: true });
  fs.mkdirSync(keys, { recursive: true });

  const cryptoBox = new CryptoBox({ keyFile: path.join(keys, 'encryption.key'), hardwareId: HARDWARE_ID });
  const bucket = new LocalBucket(storage, { cryptoBox });
  const db = new LocalD1(path.join(data, 'whb-legal.db'));
  const env = { DB: db, FILES: bucket, LICENSE: { office: 'مكتب اختبار التشفير' } };

  const call = async (method, url, body) => {
    const pathname = url.split('?')[0];
    const request = new Request(`http://localhost${url}`, {
      method,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const res = await handleEstRoutes({
      request,
      env,
      url: new URL(request.url),
      path: pathname,
      method,
      seg: pathname.split('/').filter(Boolean),
      user: ADMIN,
      perms: PERMS,
      sameOrigin: () => true,
    });
    assert.ok(res, `لم يعالج الموجّه ${method} ${url}`);
    if ((res.headers.get('content-type') || '').includes('application/pdf')) {
      return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers };
    }
    const text = await res.text();
    let data = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* HTML */
    }
    return { status: res.status, data, headers: res.headers };
  };

  try {
    await ensureEstSchema(env);
    await db
      .prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, username TEXT, role TEXT)')
      .run();
    await db
      .prepare('INSERT INTO users (id, name, username, role) VALUES (?,?,?,?)')
      .bind(ADMIN.id, ADMIN.name, ADMIN.username, ADMIN.role)
      .run();

    const created = await call('POST', '/api/est/cases', {
      subject: 'قسمة تركة اختبار PDF مشفّر',
      request_date: '2026-03-01',
      deceased: { name: 'المورث', death_date: '2026-01-01' },
      heirs: HEIRS,
      assets: [{ title: 'أرض', area: 1, unit: 'قصبة هادوي', value: 1000000 }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const caseId = created.data.case.id;

    const saved = await call('POST', `/api/est/cases/${caseId}/valuation`, {
      report: VALUATION,
      status: 'مرفوع للمكتب',
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const report = saved.data.report || saved.data;
    assert.ok(report.pdf_key, 'لم يُربط مفتاح PDF بالتقرير');

    // الملف على القرص مشفّر فعلًا: لا يبدأ بـ%PDF ولا يظهر نصه
    const onDisk = fs.readFileSync(bucket.resolve(report.pdf_key));
    assert.deepEqual([...onDisk.slice(0, FILE_MAGIC.length)], [...FILE_MAGIC], 'ملف PDF لم يُشفَّر على القرص');
    assert.notEqual(onDisk.slice(0, 5).toString('latin1'), '%PDF-');
    assert.equal(onDisk.includes(Buffer.from('تقرير التثمين العقاري')), false);

    // الكائن بعد فك التشفير يطابق R2ObjectBody: arrayBuffer يعيد PDF
    const object = await bucket.get(report.pdf_key);
    assert.ok(object);
    const objectBytes = new Uint8Array(await object.arrayBuffer());
    assert.equal(Buffer.from(objectBytes.slice(0, 5)).toString('latin1'), '%PDF-');
    assert.equal(objectBytes.length, report.pdf_size);

    // مسار التنزيل نفسه: يقرأ المشفّر ويفكّه ويعيد نفس البايتات
    const downloaded = await call('GET', `/api/est/cases/${caseId}/valuation/pdf`);
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get('content-type'), 'application/pdf');
    assert.equal(downloaded.headers.get('x-document-version'), '1');
    assert.equal(downloaded.headers.get('x-document-sha256'), report.pdf_sha256);
    assert.ok(downloaded.bytes.length > 1000, `حجم PDF صغير جدًا: ${downloaded.bytes.length}`);
    assert.equal(Buffer.from(downloaded.bytes.slice(0, 5)).toString('latin1'), '%PDF-');
    assert.deepEqual([...downloaded.bytes], [...objectBytes]);
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(data, { recursive: true, force: true });
    } catch {
      /* Windows يبقي ملف SQLite مقفلًا حتى انتهاء العملية */
    }
  }
});
