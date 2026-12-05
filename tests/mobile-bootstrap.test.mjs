/**
 * حارس شاشة الجوال: أول نداء /api/mobile بعد دخول المحاسب يعيد بيانات
 * كاملة الشكل، وأي استجابة فارغة أو ناقصة تُصنَّف خطأً ظاهرًا بدل إبقاء
 * «جارٍ تحميل بيانات الجوال…» معلّقة إلى الأبد.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, { ensureSchema } from '../worker/index.js';
import { LocalD1 } from '../server/d1.js';
import { mobileDataProblem } from '../shared/mobile-data.js';

const ORIGIN = 'http://localhost';
const PASSWORD = 'TestPass2026!';

test('أول نداء لجوال المحاسب يعيد شكلًا كاملًا ويُصنّف الناقص خطأً', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-mobile-'));
  const env = {
    DB: new LocalD1(path.join(dir, 'db.sqlite')),
    FILES: { put: async () => ({}), get: async () => null, head: async () => null, delete: async () => {} },
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { maxUsers: 20, office: 'مكتب اختبار الجوال' },
  };
  await ensureSchema(env);

  const call = async (method, route, { token, body } = {}) => {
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
  };

  const setup = await call('POST', '/api/auth/setup', {
    body: { username: 'admin', password: PASSWORD, full_name: 'مدير المكتب' },
  });
  assert.equal(setup.status, 200, JSON.stringify(setup.data));
  const admin = await call('POST', '/api/auth/login', {
    body: { username: 'admin', password: PASSWORD, device: true },
  });
  const staff = await call('POST', '/api/staff', {
    token: admin.data.token,
    body: { name: 'محاسب المكتب', username: 'acc1', password: PASSWORD, role: 'accountant' },
  });
  assert.equal(staff.status, 201, JSON.stringify(staff.data));

  const login = await call('POST', '/api/auth/login', {
    body: { username: 'acc1', password: PASSWORD, device: true },
  });
  assert.equal(login.status, 200, JSON.stringify(login.data));

  // أول نداء فعلي بعد الدخول — هو الذي كانت الشاشة تنتظره
  const first = await call('GET', '/api/mobile', { token: login.data.token });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.role, 'accountant');
  assert.equal(mobileDataProblem(first.data), '', mobileDataProblem(first.data));
  assert.ok(Array.isArray(first.data.hearings));
  assert.ok(Array.isArray(first.data.cases));
  assert.ok(Array.isArray(first.data.tasks));
  assert.ok(Array.isArray(first.data.drafts));
  assert.equal(typeof first.data.stats?.hearings_today, 'number');
  assert.equal(typeof first.data.finance?.charges_due, 'number');

  // أي شكل غير صالح يجب أن يُعطي رسالة، لا انتظارًا بلا نهاية
  for (const bad of [null, undefined, '', [], {}, { role: 'accountant' }, { role: 'accountant', hearings: [], cases: [], tasks: [], drafts: [] }]) {
    assert.ok(mobileDataProblem(bad), `الشكل ${JSON.stringify(bad)} لم يُصنَّف خطأً`);
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows يبقي ملف SQLite مقفولًا حتى انتهاء العملية */
  }
});
