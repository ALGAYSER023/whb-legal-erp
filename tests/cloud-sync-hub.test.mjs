/**
 * وسيط المزامنة: إنشاء مكتب، رفض الرمز الخاطئ، رفع مغلّف وجلبه لجهاز آخر.
 * يعمل على SQLite-WASM بواجهة D1 نفسها التي يستخدمها Worker.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { createSqlJsDriver } from '../src/lib/local-engine/sql-driver.js';
import { createD1Adapter } from '../src/lib/local-engine/d1.js';
import hub from '../sync-hub/worker.js';

const require = createRequire(import.meta.url);
const SQL = await initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') });

const env = {
  DB: createD1Adapter(createSqlJsDriver(SQL, { onWrite: () => {} })),
  HUB_ADMIN_SECRET: 'admin-secret-for-test',
  ALLOWED_ORIGINS: '*',
};

const call = (path, init) => hub.fetch(new Request(`https://hub.test${path}`, init), env);

test('الوسيط: مكتب ورمز ثم رفع وجلب مغلّف مشفّر', async () => {
  const denied = await call('/v1/offices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-secret': 'wrong' },
    body: JSON.stringify({ name: 'مكتب' }),
  });
  assert.equal(denied.status, 401);

  const created = await call('/v1/offices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-secret': env.HUB_ADMIN_SECRET },
    body: JSON.stringify({ name: 'مكتب الاختبار' }),
  });
  assert.equal(created.status, 201);
  const office = await created.json();
  assert.ok(office.office_id && office.token);

  const pushed = await call('/v1/push', {
    method: 'POST',
    headers: { Authorization: `Bearer ${office.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ device: 'laptop', envelope: 'CIPHERTEXT-BLOB' }),
  });
  assert.equal(pushed.status, 200);

  const own = await call(`/v1/pull?since=0&device=laptop`, {
    headers: { Authorization: `Bearer ${office.token}` },
  });
  assert.equal((await own.json()).envelopes.length, 0, 'لا يعيد الوسيط حزمة الجهاز نفسه');

  const phone = await call(`/v1/pull?since=0&device=phone`, {
    headers: { Authorization: `Bearer ${office.token}` },
  });
  const data = await phone.json();
  assert.equal(data.envelopes.length, 1);
  assert.equal(data.envelopes[0].envelope, 'CIPHERTEXT-BLOB');

  const badToken = await call('/v1/pull?since=0&device=phone', { headers: { Authorization: 'Bearer nope' } });
  assert.equal(badToken.status, 401);
});
