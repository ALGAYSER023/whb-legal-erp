/**
 * عزل جلسات التحكيم لأمين السر:
 * تكليف صريح في arb_session_assignments، ولا يرى/يعدّل إلا الجلسات المكلّف بها،
 * بينما المدير يرى الكل. ويُختبر أن التكليف يُستبدل ولا يتراكم.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import {
  ensureArbSchema,
  ensureArbAssignmentSchema,
  handleArbRoutes,
  replaceArbSessionAssignments,
  assignedArbSessionIds,
} from '../worker/arb-engine.js';

const CLERK = { id: 'u-clerk', name: 'أمين السر', username: 'clerk', role: 'clerk' };
const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
/* أمين السر لا يُمنح وحدة التحكيم الكاملة — وصوله مقصور على جلسات تكليفه */
const CLERK_PERMS = { modules: ['estates', 'hearings'], canEdit: true, canDelete: true };
const PERMS = { modules: ['arbitration'], canEdit: true, canDelete: true };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-arbsess-'));
const db = new LocalD1(path.join(tmp, 'arb.db'));
const env = { DB: db };

async function call(method, url, body, { user = CLERK, perms = CLERK_PERMS } = {}) {
  const pathname = url.split('?')[0];
  const request = new Request(`http://localhost${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const res = await handleArbRoutes({
    request,
    env,
    url: new URL(request.url),
    path: pathname,
    method,
    seg: pathname.split('/').filter(Boolean),
    user,
    perms,
    sameOrigin: () => true,
  });
  if (!res) return { status: 0, data: null };
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const now = new Date().toISOString();

async function seedCase(id, caseNo) {
  await db
    .prepare(
      `INSERT INTO arb_cases
        (id, case_no, opened_at, subject, agreement_file_key, deadline_start, deadline_due, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .bind(id, caseNo, now.slice(0, 10), `موضوع ${caseNo}`, 'uploads/agreement.pdf', '2026-01-01', '2026-07-01', now, now)
    .run();
}

async function seedSession(id, caseId, seq) {
  await db
    .prepare(
      `INSERT INTO arb_sessions
        (id, case_id, seq, minute_no, session_date, session_time, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .bind(id, caseId, seq, `MIN-${seq}`, '2026-05-01', '10:00', 'draft', now, now)
    .run();
}

test('أمين السر يرى ويعمل على جلسات تكليفه فقط، والمدير يرى الكل', async () => {
  await ensureArbSchema(env);
  await seedCase('c1', 'ARB-2026-001');
  await seedCase('c2', 'ARB-2026-002');
  await seedSession('s1', 'c1', 1);
  await seedSession('s2', 'c1', 2);
  await seedSession('s3', 'c2', 1);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS audit_trail (id TEXT PRIMARY KEY, table_name TEXT, record_id TEXT, action TEXT,
        actor_id TEXT, actor_name TEXT, actor_role TEXT, before_json TEXT, after_json TEXT, at TEXT)`
    )
    .run();

  /* التكليف: جلستان فقط، ثم استبداله لا يترك أثرًا للقديم */
  await replaceArbSessionAssignments(env, ADMIN.id, CLERK.id, ['s1', 's3', 's3', 'missing']);
  assert.deepEqual([...(await assignedArbSessionIds(env, CLERK.id))].sort(), ['s1', 's3']);
  await replaceArbSessionAssignments(env, ADMIN.id, CLERK.id, ['s1']);
  assert.deepEqual([...(await assignedArbSessionIds(env, CLERK.id))], ['s1']);
  await replaceArbSessionAssignments(env, ADMIN.id, CLERK.id, ['s1']);

  /* قائمة الجلسات: لا تتسرب جلسات الملف غير المكلّف بها */
  const list = await call('GET', '/api/arb/cases/c1/sessions');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.sessions.map((s) => s.id), ['s1']);

  /* تفاصيل الملف: الجلسات والحوافظ مصفّاة */
  const detail = await call('GET', '/api/arb/cases/c1');
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.data.sessions.map((s) => s.id), ['s1']);
  assert.equal(detail.data.exhibits.length, 0);

  /* ملف لا يحتوي أي جلسة مكلّف بها مرفوض بالكامل */
  const foreign = await call('GET', '/api/arb/cases/c2');
  assert.equal(foreign.status, 403);
  const tree = await call('GET', '/api/arb/cases');
  assert.equal(tree.status, 200);
  assert.deepEqual(tree.data.cases.map((c) => c.id), ['c1']);

  /* تعديل جلسة غير مكلّف بها مرفوض، والمكلّف بها مسموح */
  const patchOther = await call('PATCH', '/api/arb/cases/c1/sessions/s2', { place: 'قاعة 2' });
  assert.equal(patchOther.status, 403);
  const patchMine = await call('PATCH', '/api/arb/cases/c1/sessions/s1', { place: 'قاعة 1' });
  assert.equal(patchMine.status, 200);

  /* الأرشفة والحذف خارج نطاق أمين السر */
  const archiveOther = await call('POST', '/api/arb/cases/c1/sessions/s2/archive', { file_key: 'uploads/m.pdf' });
  assert.equal(archiveOther.status, 403);
  const del = await call('DELETE', '/api/arb/cases/c1/sessions/s1');
  assert.equal(del.status, 403);
  /* الإنشاء صار من عمل أمين السر، لكن القفل التسلسلي يمنعه ما دامت s2 مسودة */
  const create = await call('POST', '/api/arb/cases/c1/sessions', { session_date: '2026-06-01' });
  assert.equal(create.status, 409);

  /* الطباعة: لا تُطبع جلسة غير مكلّف بها */
  const printOther = await call('GET', '/api/arb/cases/c1/print/minutes?session=s2');
  assert.equal(printOther.status, 403);

  /* تنبيهات المهل وإنشاء الملفات خارج نطاق أمين السر */
  const deadlines = await call('GET', '/api/arb/deadlines');
  assert.equal(deadlines.status, 403);
  const newCase = await call('POST', '/api/arb/cases', { subject: 'ملف جديد' });
  assert.equal(newCase.status, 403);
  const casePatch = await call('PATCH', '/api/arb/cases/c1', { subject: 'تغيير' });
  assert.equal(casePatch.status, 403);

  /* المدير غير محصور */
  const adminList = await call('GET', '/api/arb/cases/c1/sessions', null, { user: ADMIN, perms: PERMS });
  assert.deepEqual(adminList.data.sessions.map((s) => s.id), ['s1', 's2']);
  const adminForeign = await call('GET', '/api/arb/cases/c2', null, { user: ADMIN, perms: PERMS });
  assert.equal(adminForeign.status, 200);

  /* تنظيف اختياري — Windows قد يبقي ملف SQLite مقفولًا */
  await ensureArbAssignmentSchema(env);
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* مجلد مؤقت */
  }
});
