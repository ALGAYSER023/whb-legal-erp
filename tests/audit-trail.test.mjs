/**
 * اختبار مسار سجل التدقيق: الصلاحية، التصفية، الصفحات، وضمّ محاولات الدخول.
 * التشغيل: node --test tests/audit-trail.test.mjs
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureSchema } from '../worker/index.js';
import { handleAuditRoutes } from '../worker/audit-extra.js';
import { LocalD1 } from '../server/d1.js';

let dir;
let db;
let env;

async function call(url, user = { id: 'a1', name: 'المدير', role: 'admin' }) {
  const request = new Request(`http://localhost${url}`);
  const res = await handleAuditRoutes({
    request,
    env,
    method: 'GET',
    seg: new URL(request.url).pathname.split('/').filter(Boolean),
    user,
  });
  const data = await res.json();
  return { status: res.status, data };
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-audit-'));
  db = new LocalD1(path.join(dir, 'test.sqlite'));
  env = { DB: db, FILES: { head: async () => null, get: async () => null, delete: async () => {} } };
  await ensureSchema(env);
  const insert = db.prepare(
    `INSERT INTO audit_trail
      (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, ip, at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  );
  await insert.bind('a1', 'clients', 'c1', 'create', 'u1', 'محامي', 'lawyer', null, JSON.stringify({ name: 'موكل' }), '1.2.3.4', '2026-01-01T10:00:00.000Z').run();
  await insert.bind('a2', 'clients', 'c1', 'update', 'u1', 'محامي', 'lawyer', JSON.stringify({ name: 'قديم' }), JSON.stringify({ name: 'جديد' }), null, '2026-01-02T10:00:00.000Z').run();
  await insert.bind('a3', 'cases', 'k1', 'delete', 'u2', 'محامي آخر', 'lawyer', JSON.stringify({ subject: 'قضية' }), null, '2.2.2.2', '2026-01-02T11:00:00.000Z').run();
  await db
    .prepare(
      `INSERT INTO login_failures (username, ip, at) VALUES (?,?,?)`
    )
    .bind('intruder', '5.6.7.8', '2026-01-03 09:00:00')
    .run();
  await db
    .prepare(
      `INSERT INTO operation_log (id, user_id, user_name, role, method, path, status, ip, user_agent, at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('o1', 'u1', 'محامي', 'lawyer', 'PATCH', '/api/clients/c1', 200, '9.9.9.9', 'test', '2026-01-02T10:00:05.000Z')
    .run();
});

after(async () => {
  await db?.close?.();
});

test('المدير يرى السجلات مع القيم والفروق', async () => {
  const { status, data } = await call('/api/audit-trail?page=1&page_size=25');
  assert.equal(status, 200);
  assert.equal(data.total, 4);
  assert.equal(data.items.length, 4);
  const update = data.items.find((row) => row.id === 'a2');
  assert.equal(update.before.name, 'قديم');
  assert.equal(update.after.name, 'جديد');
  assert.equal(update.ip, '9.9.9.9');
  assert.equal(update.action_type, 'update');
});

test('التصفية حسب الكيان والعملية والمستخدم والتاريخ', async () => {
  const clients = await call('/api/audit-trail?entity=client');
  assert.equal(clients.status, 200);
  assert.equal(clients.data.total, 2);

  const deletes = await call('/api/audit-trail?action=delete');
  assert.equal(deletes.data.total, 1);
  assert.equal(deletes.data.items[0].record_id, 'k1');

  const mine = await call('/api/audit-trail?user=u1');
  assert.equal(mine.data.total, 2);

  const logins = await call('/api/audit-trail?action=login_failed');
  assert.equal(logins.data.total, 1);
  assert.equal(logins.data.items[0].action_type, 'login_failed');
  assert.equal(logins.data.items[0].ip, '5.6.7.8');

  const dated = await call('/api/audit-trail?from=2026-01-03&to=2026-01-03');
  assert.equal(dated.data.total, 1);
  assert.equal(dated.data.items[0].source, 'login');
});

test('التقسيم إلى صفحات والتحقق من الصلاحية', async () => {
  const paged = await call('/api/audit-trail?page=1&page_size=10');
  assert.equal(paged.data.page, 1);
  assert.equal(paged.data.page_size, 10);
  assert.equal(paged.data.pages, 1);

  const denied = await call('/api/audit-trail', { id: 'u9', name: 'محامي', role: 'lawyer' });
  assert.equal(denied.status, 403);
});
