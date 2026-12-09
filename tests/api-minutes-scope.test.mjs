/**
 * اختبار خادم: شاشة «محاضر الجلسات» الموحّدة (/api/minutes).
 *  1. أمين السر يرى جلسات تكليفه وملفات كُتب اسمه في «أمين سر الجلسات» فقط،
 *     في التحكيم والتركات، ولا يرى جلسة بلا تكليف ولا اسم.
 *  2. مستخدم بلا صلاحية تحكيم أو تركات ولا تكليف ميداني يُرفض (403).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, { ensureSchema } from '../worker/index.js';
import { LocalD1 } from '../server/d1.js';
import { ensureArbSchema, ensureArbAssignmentSchema } from '../worker/arb-engine.js';

const ORIGIN = 'http://localhost';
const PASSWORD = 'TestPass2026!';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-minutes-scope-'));
const db = new LocalD1(path.join(tmp, 'api-minutes.db'));
const PROOF = 'uploads/2026/03/heirs-proof.pdf';
const env = {
  DB: db,
  FILES: {
    put: async () => ({}),
    get: async (key) =>
      key === PROOF
        ? { arrayBuffer: async () => Buffer.from('%PDF-1.4\n% حصر ورثة\n'), httpMetadata: { contentType: 'application/pdf' } }
        : null,
    head: async (key) => (key === PROOF ? { key, size: 24 } : null),
    delete: async () => {},
  },
  ASSETS: { fetch: async () => new Response('', { status: 404 }) },
  LICENSE: { maxUsers: 20, office: 'مكتب اختبار المحاضر' },
};

async function call(method, route, { token, body } = {}) {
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
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* نص */
  }
  return { status: res.status, data };
}

test('أمين السر يرى محاضر تكليفه واسمه فقط، وغير المصرّح يُرفض', async () => {
  await ensureSchema(env);
  await ensureArbSchema(env);
  await ensureArbAssignmentSchema(env);

  await call('POST', '/api/auth/setup', {
    body: { username: 'admin', password: PASSWORD, full_name: 'مدير المكتب' },
  });
  const admin = await call('POST', '/api/auth/login', {
    body: { username: 'admin', password: PASSWORD, device: true },
  });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));

  for (const [name, username, role, modules] of [
    ['أمين السر', 'clerk', 'clerk', null],
    ['محامٍ بلا وحدات المحاضر', 'lawyer1', 'lawyer', ['clients', 'documents', 'archive']],
  ]) {
    const created = await call('POST', '/api/staff', {
      token: admin.data.token,
      body: { name, username, password: PASSWORD, role, ...(modules ? { modules } : {}) },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
  }

  const clerk = await call('POST', '/api/auth/login', {
    body: { username: 'clerk', password: PASSWORD, device: true },
  });
  assert.equal(clerk.status, 200, JSON.stringify(clerk.data));
  const lawyer = await call('POST', '/api/auth/login', {
    body: { username: 'lawyer1', password: PASSWORD, device: true },
  });
  assert.equal(lawyer.status, 200, JSON.stringify(lawyer.data));

  /* ---------- تحكيم: ملف باسم أمين السر، وملف بتكليف جلسة، وملف بلا هذا ولا ذاك ---------- */
  const now = new Date().toISOString();
  const insertArbCase = (id, caseNo, secretary) =>
    db
      .prepare(
        `INSERT INTO arb_cases
          (id, case_no, opened_at, subject, agreement_file_key, deadline_start, deadline_due, secretary, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .bind(id, caseNo, now.slice(0, 10), 'نزاع اختبار المحاضر', 'uploads/agreement.pdf', '2026-01-01', '2026-07-01', secretary, now, now)
      .run();
  const insertArbSession = (id, caseId, seq, minuteNo) =>
    db
      .prepare(
        `INSERT INTO arb_sessions
          (id, case_id, seq, minute_no, session_date, session_time, place, status, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .bind(id, caseId, seq, minuteNo, '2026-05-01', '10:00', 'قاعة التحكيم', 'draft', now, now)
      .run();

  await insertArbCase('c1', 'ARB-2026-101', 'أمين السر'); // باسمه
  await insertArbCase('c2', 'ARB-2026-102', ''); // بلا اسم
  await insertArbCase('c3', 'ARB-2026-103', ''); // بتكليف جلسة
  await insertArbSession('s1', 'c1', 1, 'ARB-2026-101-MIN-1');
  await insertArbSession('s2', 'c2', 1, 'ARB-2026-102-MIN-1');
  await insertArbSession('s3', 'c3', 1, 'ARB-2026-103-MIN-1');
  const clerkId = clerk.data.user.id;
  await db
    .prepare('INSERT INTO arb_session_assignments (session_id, case_id, user_id, created_at) VALUES (?,?,?,?)')
    .bind('s3', 'c3', clerkId, now)
    .run();

  /* ---------- تركات: ملف مكلّف به أمين السر، وملف آخر لا ---------- */
  const estCase = async (subject) => {
    const created = await call('POST', '/api/est/cases', {
      token: admin.data.token,
      body: {
        subject,
        request_date: '2026-03-01',
        deceased: { name: 'المورّث', death_date: '2026-01-10' },
        heirs: [
          { name: 'سعاد', gender: 'أنثى', relation: 'wife', status: 'حي' },
          { name: 'محمد', gender: 'ذكر', relation: 'son', status: 'حي' },
        ],
        assets: [{ title: 'أرض', area: 1, unit: 'قصبة عشاري', value: 100000 }],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const caseId = created.data.case.id;
    /* وثيقة إثبات صفة الورثة شرط لجدولة جلسة الفرز */
    const proof = await call('PATCH', `/api/est/cases/${caseId}`, {
      token: admin.data.token,
      body: { proof: { file_key: PROOF, file_name: 'حصر-الورثة.pdf' } },
    });
    assert.equal(proof.status, 200, JSON.stringify(proof.data));
    return caseId;
  };
  const e1 = await estCase('تركة مكلّف بها أمين السر');
  const e2 = await estCase('تركة ليست لأمين السر');
  for (const [caseId, date] of [
    [e1, '2026-05-10'],
    [e2, '2026-05-12'],
  ]) {
    const session = await call('POST', `/api/est/cases/${caseId}/sessions`, {
      token: admin.data.token,
      body: { session_date: date, place: 'قاعة الفرز' },
    });
    assert.equal(session.status, 201, JSON.stringify(session.data));
  }
  await db
    .prepare(
      `INSERT OR REPLACE INTO est_case_assignments (id, case_id, user_id, duty, assigned_by, created_at)
       VALUES (?,?,?,?,?,?)`
    )
    .bind('assign-clerk', e1, clerkId, 'clerk', admin.data.user.id, now)
    .run();

  /* ---------- أمين السر: نطاقه فقط ---------- */
  const mine = await call('GET', '/api/minutes', { token: clerk.data.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  const minutes = (mine.data.items || []).map((row) => row.minute_no).sort();
  assert.equal(minutes.length, 3, `محاضر ظاهرة: ${JSON.stringify(minutes)}`);
  assert.ok(minutes.includes('ARB-2026-101-MIN-1'), 'ملف كُتب فيه اسمه');
  assert.ok(minutes.includes('ARB-2026-103-MIN-1'), 'جلسة مكلّف بها');
  assert.ok(!minutes.includes('ARB-2026-102-MIN-1'), 'جلسة تحكيم بلا تكليف ولا اسم ظهرت');
  const estMinutes = (mine.data.items || []).filter((row) => row.module === 'est');
  assert.equal(estMinutes.length, 1, 'يجب أن تظهر تركة واحدة مكلّفًا بها فقط');
  assert.equal(estMinutes[0].case_no, (await db.prepare('SELECT case_no FROM est_cases WHERE id = ?').bind(e1).first()).case_no);
  assert.equal(mine.data.counts.total, 3);
  assert.equal(mine.data.counts.draft, 3);

  /* ---------- دور بلا صلاحية تحكيم أو تركات ولا تكليف ميداني ---------- */
  const denied = await call('GET', '/api/minutes', { token: lawyer.data.token });
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
  assert.match(String(denied.data.error || ''), /لا تملك صلاحية/);

  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ملف SQLite قد يبقى مقفولًا */
  }
});
