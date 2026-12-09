/**
 * اختبار خادم: أمين السر المكلّف بجلسة تحكيم
 *  1. يطبع محضر جلسته بترويسة المكتب وورق مسطر.
 *  2. يؤرشف النسخة الموقّعة فيُقفل المحضر بالترتيب.
 *  3. ورقة مكتوبة بخط اليد ومصوّرة بالسكانر (بلا QR مقروء) تُقبل.
 *  4. نسخة تحمل QR لمرجع محضر آخر تُرفض — الفحص ما زال يعمل.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { LocalD1 } from '../server/d1.js';
import {
  ensureArbSchema,
  ensureArbAssignmentSchema,
  handleArbRoutes,
  replaceArbSessionAssignments,
} from '../worker/arb-engine.js';
import { minuteQrPayload } from '../shared/minute-integrity.js';
import { makeMinuteCall, handwrittenScan } from './minutes-fixtures.mjs';

const CLERK = { id: 'u-clerk', name: 'أمين السر', username: 'clerk', role: 'clerk' };
const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
/* صلاحيات أمين السر الحقيقية: الوحدات تشمل التحكيم، والتعديل بلا حذف */
const CLERK_PERMS = {
  modules: ['clients', 'documents', 'archive', 'hearings', 'estates', 'arbitration'],
  canEdit: true,
  canDelete: false,
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-clerk-min-'));
const db = new LocalD1(path.join(tmp, 'clerk.db'));
const HAND_SCAN = 'uploads/2026/05/minutes-scan.png';
const FOREIGN_SCAN = 'uploads/2026/05/minutes-other.png';
const scans = new Map();

const env = {
  DB: db,
  FILES: {
    head: async (key) => (scans.has(key) ? { key, size: scans.get(key).length } : null),
    get: async (key) =>
      scans.has(key)
        ? { arrayBuffer: async () => scans.get(key), httpMetadata: { contentType: 'image/png' } }
        : null,
    delete: async (key) => scans.delete(key),
  },
};

/* النداء وورقة السكانر مشتركان مع اختبار التركات */
const call = makeMinuteCall(handleArbRoutes, env, { user: CLERK, perms: CLERK_PERMS });

test('أمين السر يطبع محضر جلسته ويؤرشف ورقة مكتوبة بخط اليد', async () => {
  await ensureArbSchema(env);
  await ensureArbAssignmentSchema(env);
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

  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO arb_cases
        (id, case_no, opened_at, subject, agreement_file_key, deadline_start, deadline_due, secretary, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind(
      'c1',
      'ARB-2026-001',
      now.slice(0, 10),
      'نزاع عقد توريد',
      'uploads/agreement.pdf',
      '2026-01-01',
      '2026-07-01',
      'أمين السر',
      now,
      now
    )
    .run();
  await db
    .prepare(
      `INSERT INTO arb_parties (id, case_id, side, sort_order, name, representative, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .bind('p1', 'c1', 'CL', 0, 'شركة الأمل', 'المحامي أحمد', now)
    .run();
  await db
    .prepare(
      `INSERT INTO arb_parties (id, case_id, side, sort_order, name, representative, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .bind('p2', 'c1', 'RE', 0, 'مؤسسة النخبة', 'المحامي سالم', now)
    .run();
  for (const [id, seq] of [
    ['s1', 1],
    ['s2', 2],
  ]) {
    await db
      .prepare(
        `INSERT INTO arb_sessions
          (id, case_id, seq, minute_no, session_date, session_time, place, status, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .bind(id, 'c1', seq, `ARB-2026-001-MIN-${seq}`, '2026-05-01', '10:00', 'قاعة التحكيم', 'draft', now, now)
      .run();
  }

  /* التكليف: الجلستان لأمين السر */
  await replaceArbSessionAssignments(env, ADMIN.id, CLERK.id, ['s1', 's2']);

  /* 1) الطباعة: ترويسة المكتب، رقم المحضر، الأطراف، وورق مسطر بعدد الصفحات */
  const print = await call('GET', '/api/arb/cases/c1/print/minutes?session=s1&pages=3');
  assert.equal(print.status, 200);
  assert.match(print.contentType, /html/);
  assert.match(print.data, /محضر جلسة تحكيم/);
  assert.match(print.data, /ARB-2026-001-MIN-1/);
  assert.match(print.data, /مكتب النور للمحاماة/);
  assert.match(print.data, /شركة الأمل/);
  assert.match(print.data, /مؤسسة النخبة/);
  assert.match(print.data, /أمين السر/);
  assert.equal((print.data.match(/class="sheet minute-sheet/g) || []).length, 3, 'ثلاث صفحات مسطرة');
  assert.match(print.data, /window\.print\(\)/);

  /* 2) الأرشفة: ورقة مكتوبة بخط اليد مصوّرة بالسكانر، بلا QR مقروء */
  scans.set(HAND_SCAN, await handwrittenScan());
  const archive = await call('POST', '/api/arb/cases/c1/sessions/s1/archive', {
    file_key: HAND_SCAN,
    file_name: 'محضر-موقّع-بخط-اليد.png',
    decisions: 'قُرئت الدعوى وحدّدت جلسة للرد',
  });
  assert.equal(archive.status, 200, JSON.stringify(archive.data));
  const archived = (archive.data.sessions || []).find((s) => s.id === 's1');
  assert.equal(archived.status, 'archived_locked');
  assert.equal(archived.minutes_file_key, HAND_SCAN);
  assert.equal(archived.minutes_paper_only, 1, 'النسخة الورقية تُوسم في ملف الجلسة');
  assert.equal(archived.decisions, 'قُرئت الدعوى وحدّدت جلسة للرد');

  /* سجل التدقيق يذكر أن الأرشفة تمت بلا بصمة وأنه ورقي، مع اسم الملف */
  const auditRows =
    (await db.prepare("SELECT action, after_json FROM audit_trail WHERE record_id = 'c1' ORDER BY at ASC").all())
      .results || [];
  const paperAudit = auditRows.find((r) => String(r.after_json || '').includes('نسخة ورقية بلا بصمة'));
  assert.ok(paperAudit, 'لم يُسجّل التدقيق أن الأرشفة تمت بلا بصمة');
  assert.match(String(paperAudit.after_json), /محضر-موقّع-بخط-اليد\.png/);

  /* 3) الفحص ما زال يعمل: صورة تحمل QR لمرجع محضر آخر تُرفض */
  const foreign = await QRCode.toBuffer(minuteQrPayload('ARB-2026-999-MIN-9', 1, 1), {
    width: 600,
    margin: 2,
  });
  scans.set(FOREIGN_SCAN, foreign);
  const rejected = await call('POST', '/api/arb/cases/c1/sessions/s2/archive', {
    file_key: FOREIGN_SCAN,
    file_name: 'محضر-آخر.png',
  });
  assert.equal(rejected.status, 400, JSON.stringify(rejected.data));
  assert.match(String(rejected.data.error), /مرجع محضر آخر/);

});

/* السبب الذي كان يمنع توليد محضر التحكيم لأمين السر: الخادم كان يرد 403 على
   إنشاء الجلسة، والجلسة التي يُنشئها لا تُكلّف له فتُرفض طباعتها وأرشفتها. */
test('أمين السر ينشئ جلسة تحكيم فيطبع محضرها ويؤرشفه', async () => {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO arb_cases
        (id, case_no, opened_at, subject, agreement_file_key, deadline_start, deadline_due, secretary, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('c2', 'ARB-2026-002', now.slice(0, 10), 'نزاع مقاولة', 'uploads/agreement.pdf', '2026-01-01', '2026-07-01', 'أمين السر', now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO arb_parties (id, case_id, side, sort_order, name, representative, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .bind('q1', 'c2', 'CL', 0, 'شركة البناء', 'المحامي علي', now)
    .run();
  await db
    .prepare(
      `INSERT INTO arb_parties (id, case_id, side, sort_order, name, representative, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .bind('q2', 'c2', 'RE', 0, 'مؤسسة التوريد', 'المحامي هدى', now)
    .run();

  const created = await call('POST', '/api/arb/cases/c2/sessions', { session_date: '2026-05-10', place: 'قاعة التحكيم' });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const session = (created.data.sessions || []).find((s) => s.minute_no === 'ARB-2026-002-MIN-1');
  assert.ok(session, 'لم تُنشأ جلسة التحكيم لأمين السر');

  const print = await call('GET', `/api/arb/cases/c2/print/minutes?session=${session.id}&pages=1`);
  assert.equal(print.status, 200, 'أمين السر لا يطبع الجلسة التي أنشأها');
  assert.match(print.data, /ARB-2026-002-MIN-1/);

  const archived = await call('POST', `/api/arb/cases/c2/sessions/${session.id}/archive`, {
    file_key: HAND_SCAN,
    file_name: 'محضر-موقّع.png',
  });
  assert.equal(archived.status, 200, JSON.stringify(archived.data));
  const locked = (archived.data.sessions || []).find((s) => s.id === session.id);
  assert.equal(locked.status, 'archived_locked');
  assert.equal(locked.minutes_paper_only, 1);

  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* مجلد مؤقت */
  }
});
