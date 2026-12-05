/**
 * حارس تقرير المسح الميداني: حفظ التقرير يولّد PDF عربيًا حقيقيًا في مخزن
 * الملفات، يربطه بسجل التقرير، ويُدرجه تلقائيًا في مستندات ملف التركة/الأرشيف
 * — مثل تقرير التثمين تمامًا.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureEstSchema, handleEstRoutes, loadEstCase } from '../worker/est-engine.js';
import { ensureArcSchema, syncEstateToArchive } from '../worker/arc-engine.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-surveypdf-'));
const db = new LocalD1(path.join(tmp, 'surveypdf.db'));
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
const env = { DB: db, FILES, LICENSE: { office: 'مكتب اختبار المسح' } };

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

const SURVEY = {
  match: { status: 'مطابق', notes: 'البصيرة تطابق الواقع' },
  area: { quantity: 1, unit: 'قصبة هادوي', sqm: 1148 },
  quality: 'زراعية درجة أولى',
  divisibility: {
    verdict: 'قابلة للقسمة',
    alternatives: [{ text: 'تجنيب قطعة', share: '1/4', amount: 1200000 }],
  },
  easements: { passages: 'ممر 4م', floods: 'منزل سيول', water: 'شِرب يومان', windows: '3م' },
  handover: { notes: 'وُقّع المحضر بحضور الورثة' },
  status: 'مرفوع للمكتب',
};

test('حفظ المسح يولّد PDF ويربطه بمستندات ملف التركة', { timeout: 120000 }, async () => {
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
    subject: 'قسمة تركة اختبار المسح',
    request_date: '2026-03-01',
    deceased: { name: 'المورث', death_date: '2026-01-01' },
    heirs: HEIRS,
    assets: [{ title: 'أرض', area: 1, unit: 'قصبة هادوي', value: 1000000 }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const caseId = created.data.case.id;

  const saved = await call('POST', `/api/est/cases/${caseId}/field-survey`, {
    report: SURVEY,
    status: 'مرفوع للمكتب',
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const report = saved.data.report || saved.data;
  assert.ok(report.pdf_key, `لم تُولَّد نسخة PDF للمسح: ${JSON.stringify(saved.data)}`);
  assert.equal(report.pdf_version, 1);
  assert.match(report.pdf_sha256, /^[0-9a-f]{64}$/);
  assert.ok(report.pdf_size > 1000, `حجم PDF صغير جدًا: ${report.pdf_size}`);
  assert.match(report.pdf_key, new RegExp(`^prints/est/${caseId}/survey-v1-`));

  const object = stored.get(report.pdf_key);
  assert.ok(object, 'PDF غير موجود في مخزن الملفات');
  assert.equal(Buffer.from(object.bytes.slice(0, 5)).toString('latin1'), '%PDF-');
  assert.equal(object.contentType, 'application/pdf');

  const bundle = await loadEstCase(env, caseId);
  assert.equal(bundle.field_reports.survey.pdf_key, report.pdf_key);
  assert.equal(bundle.field_reports.valuation, undefined, 'المسح لا ينشئ سجل تثمين');

  const archive = await syncEstateToArchive(env, ADMIN, caseId);
  assert.ok(archive, 'تعذرت مزامنة الأرشيف');
  const archived = await env.DB.prepare('SELECT * FROM arc_documents WHERE file_key = ?').bind(report.pdf_key).first();
  assert.ok(archived, 'تقرير المسح PDF لم يُدرج في مستندات ملف التركة');
  assert.equal(archived.title, 'تقرير المسح الميداني والحصر المساحي');
  assert.equal(archived.mime, 'application/pdf');
  assert.match(archived.arc_id, /\S+/);
  const withArchive = await loadEstCase(env, caseId);
  assert.equal(withArchive.field_reports.survey.archive_doc_id, archived.id);

  const downloaded = await call('GET', `/api/est/cases/${caseId}/survey/pdf`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.contentType, 'application/pdf');
  assert.deepEqual(Buffer.from(downloaded.bytes), Buffer.from(object.bytes));

  const updated = await call('POST', `/api/est/cases/${caseId}/field-survey`, {
    report: { ...SURVEY, quality: 'زراعية درجة ثانية' },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  const updatedReport = updated.data.report || updated.data;
  assert.equal(updatedReport.pdf_version, 2);
  assert.notEqual(updatedReport.pdf_key, report.pdf_key);
  assert.match(updatedReport.pdf_key, new RegExp(`^prints/est/${caseId}/survey-v2-`));

  const refreshed = await syncEstateToArchive(env, ADMIN, caseId);
  assert.ok(refreshed);
  const latest = await env.DB.prepare('SELECT * FROM arc_documents WHERE file_key = ?').bind(updatedReport.pdf_key).first();
  assert.ok(latest, 'النسخة الثانية من تقرير المسح لم تُربط بالمستندات');

  const stale = await env.DB.prepare('SELECT id FROM arc_documents WHERE file_key = ?').bind(report.pdf_key).first();
  assert.equal(stale, null, 'النسخة الأولى من المسح بقيت في الأرشيف');
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM arc_documents WHERE file_key LIKE ?')
    .bind(`prints/est/${caseId}/survey-%`)
    .first();
  assert.equal(count.n, 1);
});

test.after(() => {
  /* Windows يبقي ملف SQLite مقفولًا حتى انتهاء العملية — التنظيف اختياري */
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* مجلد مؤقت في نظام التشغيل */
  }
});
