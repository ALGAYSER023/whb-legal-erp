/**
 * اختبار خادم: أرشفة محضر جلسة فرز في التركات بورقة مكتوبة بخط اليد ومصوّرة
 * بالسكانر (بلا بصمة QR) تُقبل، وتُوسم الجلسة `minutes_paper_only`، ويُسجَّل
 * في سجل التدقيق أنها ورقية مع اسم الملف — مثل اختبار التحكيم.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureEstSchema, handleEstRoutes } from '../worker/est-engine.js';
import { makeMinuteCall, handwrittenScan } from './minutes-fixtures.mjs';

const LAWYER = { id: 'u-law', name: 'المحامي', username: 'lawyer', role: 'lawyer' };
const CLERK = { id: 'u-clerk', name: 'أمين السر', username: 'clerk', role: 'clerk' };
const PERMS = { modules: ['estates', 'documents', 'archive'], canEdit: true, canDelete: true };
const CLERK_PERMS = { modules: ['estates', 'documents', 'archive'], canEdit: true, canDelete: false };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-clerk-est-'));
const db = new LocalD1(path.join(tmp, 'clerk-est.db'));
const HAND_SCAN = 'uploads/2026/05/est-minute-scan.png';
const PROOF = 'uploads/2026/05/est-proof.pdf';
const files = new Map([[PROOF, Buffer.from('%PDF-1.4\n% حصر ورثة\n')]]);

const env = {
  DB: db,
  FILES: {
    head: async (key) => (files.has(key) ? { key, size: files.get(key).length } : null),
    get: async (key) =>
      files.has(key)
        ? { arrayBuffer: async () => files.get(key), httpMetadata: { contentType: 'image/png' } }
        : null,
    delete: async (key) => files.delete(key),
  },
};

/* النداء وورقة السكانر مشتركان مع اختبار التحكيم */
const call = makeMinuteCall(handleEstRoutes, env, { user: LAWYER, perms: PERMS });

test('أمين السر يؤرشف محضر فرز ورقي بلا بصمة QR ويُسجَّل باسم الملف', async () => {
  await ensureEstSchema(env);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS office_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT, updated_at TEXT)`
    )
    .run();
  await db
    .prepare('INSERT OR REPLACE INTO office_settings (setting_key, setting_value) VALUES (?, ?)')
    .bind(
      'minute_letterhead',
      JSON.stringify({ officeName: 'مكتب النور للمحاماة', phone: '777000111', address: 'صنعاء' })
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS audit_trail (id TEXT PRIMARY KEY, table_name TEXT, record_id TEXT, action TEXT,
        actor_id TEXT, actor_name TEXT, actor_role TEXT, before_json TEXT, after_json TEXT, at TEXT)`
    )
    .run();

  /* ملف تركة بتوزيع مكتمل 100%: زوجة وابن وبنت */
  const created = await call('POST', '/api/est/cases', {
    subject: 'قسمة تركة اختبار ورقة ممسوحة',
    request_date: '2026-03-01',
    deceased: { name: 'المورّث', death_date: '2026-01-10' },
    heirs: [
      { name: 'سعاد', gender: 'أنثى', relation: 'wife', status: 'حي' },
      { name: 'محمد', gender: 'ذكر', relation: 'son', status: 'حي' },
      { name: 'فاطمة', gender: 'أنثى', relation: 'daughter', status: 'حي' },
    ],
    assets: [{ title: 'أرض', area: 1, unit: 'قصبة عشاري', value: 100000 }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const caseId = created.data.case.id;

  const proof = await call('PATCH', `/api/est/cases/${caseId}`, {
    proof: { file_key: PROOF, file_name: 'حصر-الورثة.pdf' },
  });
  assert.equal(proof.status, 200, JSON.stringify(proof.data));

  const session = await call('POST', `/api/est/cases/${caseId}/sessions`, {
    session_date: '2026-05-10',
    place: 'قاعة الفرز',
  });
  assert.equal(session.status, 201, JSON.stringify(session.data));
  const first = (session.data.sessions || [])[0];
  assert.ok(first, 'لم تُنشأ جلسة الفرز');

  /* تكليف أمين السر بصفة clerk على الملف */
  await db
    .prepare(
      `INSERT OR REPLACE INTO est_case_assignments (id, case_id, user_id, duty, assigned_by, created_at)
       VALUES (?,?,?,?,?,?)`
    )
    .bind('assign-clerk', caseId, CLERK.id, 'clerk', LAWYER.id, new Date().toISOString())
    .run();

  /* الطباعة: ترويسة المكتب والمرجع وورق مسطر */
  const print = await call('GET', `/api/est/cases/${caseId}/print/minutes?session=${first.id}&pages=2`, null, {
    user: CLERK,
    perms: CLERK_PERMS,
  });
  assert.equal(print.status, 200, JSON.stringify(print.data));
  assert.match(print.data, /محضر جلسة فرز وقسمة/);
  assert.match(print.data, new RegExp(first.minute_no));
  assert.match(print.data, /مكتب النور للمحاماة/);
  assert.equal((print.data.match(/class="sheet/g) || []).length, 2, 'ورقتان مسطرتان');

  /* الأرشفة: صورة بخط اليد بلا QR */
  files.set(HAND_SCAN, await handwrittenScan());
  const archive = await call(
    'POST',
    `/api/est/cases/${caseId}/sessions/${first.id}/archive`,
    { file_key: HAND_SCAN, file_name: 'محضر-فرز-موقّع-بخط-اليد.png' },
    { user: CLERK, perms: CLERK_PERMS }
  );
  assert.equal(archive.status, 200, JSON.stringify(archive.data));
  const locked = (archive.data.sessions || []).find((s) => s.id === first.id);
  assert.equal(locked.status, 'archived_locked');
  assert.equal(locked.minutes_file_key, HAND_SCAN);
  assert.equal(locked.minutes_paper_only, 1, 'النسخة الورقية تُوسم في ملف الجلسة');

  /* سجل التدقيق: ورقي بلا بصمة + اسم الملف */
  const auditRows =
    (await db.prepare('SELECT action, after_json FROM audit_trail WHERE record_id = ? ORDER BY at ASC').bind(first.id).all())
      .results || [];
  const paperAudit = auditRows.find((r) => String(r.after_json || '').includes('نسخة ورقية بلا بصمة'));
  assert.ok(paperAudit, 'لم يُسجّل التدقيق أن الأرشفة تمت بلا بصمة');
  assert.match(String(paperAudit.after_json), /محضر-فرز-موقّع-بخط-اليد\.png/);
  assert.match(String(paperAudit.after_json), /بلا بصمة QR/);

  /* القفل التسلسلي: لا جلسة تالية قبل قفل المحضر — وقد قُفل الآن فيُسمح */
  const next = await call('POST', `/api/est/cases/${caseId}/sessions`, { session_date: '2026-06-14' }, {
    user: CLERK,
    perms: CLERK_PERMS,
  });
  assert.equal(next.status, 201, JSON.stringify(next.data));

  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* مجلد مؤقت */
  }
});
