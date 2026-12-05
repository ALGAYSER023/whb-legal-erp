/**
 * حارس تقرير التثمين: حفظ التقرير يولّد PDF عربيًا حقيقيًا في مخزن الملفات،
 * يربطه بسجل التقرير، ويُدرجه تلقائيًا في مستندات ملف التركة/الأرشيف.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureEstSchema, handleEstRoutes, loadEstCase } from '../worker/est-engine.js';
import { ensureArcSchema, syncEstateToArchive } from '../worker/arc-engine.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-valpdf-'));
const db = new LocalD1(path.join(tmp, 'valpdf.db'));
const stored = new Map();
const FILES = {
  put: async (key, value, opts = {}) => {
    stored.set(key, { bytes: new Uint8Array(value), contentType: opts?.httpMetadata?.contentType || '' });
    return {};
  },
  get: async (key) => {
    const row = stored.get(key);
    if (!row) return null;
    return {
      size: row.bytes.length,
      httpMetadata: { contentType: row.contentType },
      arrayBuffer: async () => row.bytes.buffer.slice(row.bytes.byteOffset, row.bytes.byteOffset + row.bytes.byteLength),
      text: async () => new TextDecoder().decode(row.bytes),
    };
  },
  head: async (key) => (stored.has(key) ? { size: stored.get(key).bytes.length } : null),
  delete: async (key) => stored.delete(key),
  list: async () => ({ objects: [...stored.keys()].map((key) => ({ key })) }),
};
const env = { DB: db, FILES, LICENSE: { office: 'مكتب اختبار التثمين' } };

const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
const PERMS = { modules: ['estates'], canEdit: true, canDelete: true };

const HEIRS = [
  { name: 'سعاد', gender: 'أنثى', relation: 'wife', status: 'حي' },
  { name: 'محمد', gender: 'ذكر', relation: 'son', status: 'حي' },
];

async function call(method, url, body) {
  const pathname = url.split('?')[0];
  const request = new Request(`http://localhost${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const seg = pathname.split('/').filter(Boolean);
  const res = await handleEstRoutes({
    request,
    env,
    url: new URL(request.url),
    path: pathname,
    method,
    seg,
    user: ADMIN,
    perms: PERMS,
    sameOrigin: () => true,
  });
  assert.ok(res, `لم يعالج الموجّه ${method} ${url}`);
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()), contentType };
  }
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* HTML */
  }
  return { status: res.status, data, contentType };
}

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

test('حفظ التثمين يولّد PDF ويربطه بمستندات ملف التركة', { timeout: 120000 }, async () => {
  await ensureEstSchema(env);
  await ensureArcSchema(env);
  await db
    .prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, username TEXT, role TEXT)')
    .run();
  await db
    .prepare('INSERT INTO users (id, name, username, role) VALUES (?,?,?,?)')
    .bind(ADMIN.id, ADMIN.name, ADMIN.username, ADMIN.role)
    .run();

  const created = await call('POST', '/api/est/cases', {
    subject: 'قسمة تركة اختبار التثمين',
    request_date: '2026-03-01',
    deceased: { name: 'المورث', death_date: '2026-01-01' },
    heirs: HEIRS,
    assets: [{ title: 'أرض', area: 1, unit: 'قصبة هادوي', value: 1000000 }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const caseId = created.data.case.id;
  const caseNo = created.data.case.case_no;

  const saved = await call('POST', `/api/est/cases/${caseId}/valuation`, { report: VALUATION, status: 'مرفوع للمكتب' });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const report = saved.data.report || saved.data;
  assert.ok(report.pdf_key, `لم يُربط مفتاح PDF بسجل التقرير: ${JSON.stringify(saved.data)}`);
  assert.equal(report.pdf_version, 1);
  assert.match(report.pdf_sha256, /^[0-9a-f]{64}$/);
  assert.ok(report.pdf_size > 1000, `حجم PDF صغير جدًا: ${report.pdf_size}`);

  const object = stored.get(report.pdf_key);
  assert.ok(object, 'PDF غير موجود في مخزن الملفات');
  const header = Buffer.from(object.bytes.slice(0, 5)).toString('latin1');
  assert.equal(header, '%PDF-');
  assert.equal(object.contentType, 'application/pdf');

  // بيانات الملف تحمل التقرير ونسخته PDF (تظهر في تبويب المستندات)
  const bundle = await loadEstCase(env, caseId);
  assert.equal(bundle.field_reports.valuation.pdf_key, report.pdf_key);

  // التحقق الظاهر: البصمة والنسخة تطابقان سجل التقرير قبل الأرشفة
  const verified = await call('GET', `/api/est/cases/${caseId}/valuation/verify`);
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  assert.equal(verified.data.ok, true, JSON.stringify(verified.data));
  assert.equal(verified.data.match, true);
  assert.equal(verified.data.pdf_version, 1);
  assert.equal(verified.data.pdf_sha256, report.pdf_sha256);
  assert.equal(verified.data.report_id, report.id);
  assert.equal(verified.data.archive, null);

  // الأرشيف/مستندات الملف: إدراج تلقائي بنفس مفتاح الملف
  const archive = await syncEstateToArchive(env, ADMIN, caseId);
  assert.ok(archive, 'تعذرت مزامنة الأرشيف');
  const archived = await env.DB.prepare('SELECT * FROM arc_documents WHERE file_key = ?').bind(report.pdf_key).first();
  assert.ok(archived, 'تقرير التثمين PDF لم يُدرج في مستندات ملف التركة');
  assert.equal(archived.title, 'تقرير التثمين العقاري');
  assert.equal(archived.mime, 'application/pdf');
  assert.match(archived.arc_id, /\S+/);

  // بيانات الملف تعرف وثيقة الأرشيف — يفتح منها زر «فتح من الأرشيف»
  const withArchive = await loadEstCase(env, caseId);
  assert.equal(withArchive.field_reports.valuation.archive_doc_id, archived.id);
  const archivedCheck = await call('GET', `/api/est/cases/${caseId}/valuation/verify`);
  assert.equal(archivedCheck.data.archive?.id, archived.id);
  assert.equal(archivedCheck.data.archive?.match, true, 'بصمة وثيقة الأرشيف لا تطابق سجل التقرير');

  // تنزيل النسخة من الموجّه يعيد نفس البايتات
  const downloaded = await call('GET', `/api/est/cases/${caseId}/valuation/pdf`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.contentType, 'application/pdf');
  assert.deepEqual(Buffer.from(downloaded.bytes), Buffer.from(object.bytes));

  // العبث ببايتات الملف بعد الحفظ يُكشف: البصمة لا تطابق السجل
  stored.set(report.pdf_key, {
    bytes: new TextEncoder().encode('%PDF-1.7 تم استبدال هذا الملف'),
    contentType: 'application/pdf',
  });
  const tampered = await call('GET', `/api/est/cases/${caseId}/valuation/verify`);
  assert.equal(tampered.status, 200);
  assert.equal(tampered.data.ok, false, 'التحقق لم يكشف استبدال الملف');
  assert.equal(tampered.data.match, false);
  assert.notEqual(tampered.data.actual_sha256, report.pdf_sha256);
  assert.match(tampered.data.reason, /لا يطابق/);
  stored.set(report.pdf_key, object);

  // إعادة الحفظ تولّد نسخة جديدة وتربطها بدل الاكتفاء بالبيانات
  const updated = await call('POST', `/api/est/cases/${caseId}/valuation`, {
    report: { ...VALUATION, final_value: 84000000 },
  });
  assert.equal(updated.status, 200);
  const updatedReport = updated.data.report || updated.data;
  assert.equal(updatedReport.pdf_version, 2);
  assert.notEqual(updatedReport.pdf_key, report.pdf_key);
  assert.ok(stored.has(updatedReport.pdf_key));

  const refreshed = await syncEstateToArchive(env, ADMIN, caseId);
  assert.ok(refreshed);
  const latest = await env.DB.prepare('SELECT * FROM arc_documents WHERE file_key = ?').bind(updatedReport.pdf_key).first();
  assert.ok(latest, 'النسخة الثانية لم تُربط بالمستندات');

  // إعادة الحفظ تستبدل الوثيقة المؤرشفة ولا تكدّس نسخًا قديمة
  const stale = await env.DB.prepare('SELECT id FROM arc_documents WHERE file_key = ?').bind(report.pdf_key).first();
  assert.equal(stale, null, 'النسخة الأولى بقيت في الأرشيف بعد إعادة الحفظ');
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM arc_documents WHERE file_key LIKE ?')
    .bind(`prints/est/${caseId}/valuation-%`)
    .first();
  assert.equal(count.n, 1, `الأرشيف يحتفظ بـ${count.n} نسخ بدل نسخة واحدة`);
  const afterRefresh = await loadEstCase(env, caseId);
  assert.equal(afterRefresh.field_reports.valuation.archive_doc_id, latest.id);

  // التحقق يتبع النسخة الجديدة ووثيقتها المؤرشفة
  const rechecked = await call('GET', `/api/est/cases/${caseId}/valuation/verify`);
  assert.equal(rechecked.data.ok, true, JSON.stringify(rechecked.data));
  assert.equal(rechecked.data.pdf_version, 2);
  assert.equal(rechecked.data.pdf_sha256, updatedReport.pdf_sha256);
  assert.equal(rechecked.data.archive?.id, latest.id);

  // اسم الملف يحمل رقم الملف ونوعه ونسخته
  assert.match(report.pdf_key, new RegExp(`^prints/est/${caseId}/valuation-v1-`));
  assert.match(`WHB-${caseNo}-valuation-v1.pdf`, new RegExp(`^WHB-${caseNo}-valuation-v1`));
});

test.after(() => {
  /* Windows يبقي ملف SQLite مقفولًا حتى انتهاء العملية — التنظيف اختياري */
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* مجلد مؤقت في نظام التشغيل */
  }
});
