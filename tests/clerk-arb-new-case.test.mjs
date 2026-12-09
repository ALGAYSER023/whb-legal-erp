/**
 * اختبار خادم: أمين السر يفتح ملف تحكيم جديدًا بلا جلسات إذا كتب المكتب اسمه في
 * حقل «أمين سر الجلسات»، ثم ينشئ أول محضر ويطبعه ويؤرشفه. ولا يرى ملفًا آخر
 * لا تكليف فيه ولا اسم.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureArbSchema, ensureArbAssignmentSchema, handleArbRoutes } from '../worker/arb-engine.js';
import { makeMinuteCall, handwrittenScan } from './minutes-fixtures.mjs';

const CLERK = { id: 'u-clerk', name: 'أمين السر', username: 'clerk', role: 'clerk' };
const CLERK_PERMS = {
  modules: ['clients', 'documents', 'archive', 'hearings', 'estates', 'arbitration'],
  canEdit: true,
  canDelete: false,
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-clerk-new-'));
const db = new LocalD1(path.join(tmp, 'clerk-new.db'));
const SCAN = 'uploads/2026/05/first-minute-scan.png';
const files = new Map();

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

const call = makeMinuteCall(handleArbRoutes, env, { user: CLERK, perms: CLERK_PERMS });

async function seedCase(id, caseNo, secretary) {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO arb_cases
        (id, case_no, opened_at, subject, agreement_file_key, deadline_start, deadline_due, secretary, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind(
      id,
      caseNo,
      now.slice(0, 10),
      'نزاع توريد مواد بناء',
      'uploads/agreement.pdf',
      '2026-01-05',
      '2026-07-05',
      secretary,
      now,
      now
    )
    .run();
  await db
    .prepare(
      `INSERT INTO arb_parties (id, case_id, side, sort_order, name, representative, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .bind(`${id}-p1`, id, 'CL', 0, 'شركة الأمل للتوريد', 'المحامي أحمد', now)
    .run();
  await db
    .prepare(
      `INSERT INTO arb_parties (id, case_id, side, sort_order, name, representative, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .bind(`${id}-p2`, id, 'RE', 0, 'مؤسسة النخبة', 'المحامي سالم', now)
    .run();
}

test('اسم أمين السر في «أمين سر الجلسات» يفتح ملفًا بلا جلسات ويكفي لأول محضر', async () => {
  await ensureArbSchema(env);
  await ensureArbAssignmentSchema(env);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS office_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT, updated_at TEXT)`
    )
    .run();
  await db
    .prepare('INSERT OR REPLACE INTO office_settings (setting_key, setting_value) VALUES (?, ?)')
    .bind('minute_letterhead', JSON.stringify({ officeName: 'مكتب النور للمحاماة', phone: '777000111' }))
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS audit_trail (id TEXT PRIMARY KEY, table_name TEXT, record_id TEXT, action TEXT,
        actor_id TEXT, actor_name TEXT, actor_role TEXT, before_json TEXT, after_json TEXT, at TEXT)`
    )
    .run();

  /* ملف باسمه بلا جلسات، وملف بلا تكليف ولا اسم */
  await seedCase('c1', 'ARB-2026-011', 'أمين السر');
  await seedCase('c2', 'ARB-2026-012', '');

  /* القائمة: ملفه فقط */
  const tree = await call('GET', '/api/arb/cases');
  assert.equal(tree.status, 200, JSON.stringify(tree.data));
  assert.deepEqual(
    (tree.data.cases || []).map((c) => c.case_no),
    ['ARB-2026-011'],
    'أمين السر يرى الملف الذي كُتب اسمه فيه فقط'
  );

  /* يفتح ملفه ولو لم يكن فيه جلسة، ويُمنع من الملف الآخر */
  const mine = await call('GET', '/api/arb/cases/c1');
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  assert.equal((mine.data.sessions || []).length, 0, 'الملف جديد بلا جلسات');
  const other = await call('GET', '/api/arb/cases/c2');
  assert.equal(other.status, 403);

  /* أول محضر: ينشئه فيُكلَّف به تلقائيًا */
  const created = await call('POST', '/api/arb/cases/c1/sessions', {
    session_date: '2026-05-01',
    place: 'قاعة التحكيم',
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const session = (created.data.sessions || [])[0];
  assert.equal(session.minute_no, 'ARB-2026-011-MIN-1');
  const assigned = await db
    .prepare('SELECT user_id FROM arb_session_assignments WHERE session_id = ?')
    .bind(session.id)
    .first();
  assert.equal(assigned?.user_id, CLERK.id, 'الجلسة تُكلَّف لمن أنشأها');

  /* يطبعه بترويسة المكتب */
  const print = await call('GET', `/api/arb/cases/c1/print/minutes?session=${session.id}&pages=2`);
  assert.equal(print.status, 200, JSON.stringify(print.data));
  assert.match(print.data, /محضر جلسة تحكيم/);
  assert.match(print.data, /ARB-2026-011-MIN-1/);
  assert.match(print.data, /مكتب النور للمحاماة/);

  /* يؤرشف ورقة ممسوحة بلا QR */
  files.set(SCAN, await handwrittenScan());
  const archive = await call('POST', `/api/arb/cases/c1/sessions/${session.id}/archive`, {
    file_key: SCAN,
    file_name: 'محضر-أول-موقّع.png',
  });
  assert.equal(archive.status, 200, JSON.stringify(archive.data));
  const locked = (archive.data.sessions || []).find((s) => s.id === session.id);
  assert.equal(locked.status, 'archived_locked');
  assert.equal(locked.minutes_paper_only, 1);

  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* مجلد مؤقت */
  }
});
