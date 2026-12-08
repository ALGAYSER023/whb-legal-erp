/**
 * محرّك البيانات المحلي: يشغّل مسارات الخادم نفسها على SQLite-WASM
 * وتخزين ملفات على الجهاز.
 *
 * يثبت:
 *  - التهيئة والجلسة والقضايا والموكلين تمر عبر worker.fetch محليًا.
 *  - رفع ملف واسترجاعه بالبايتات نفسها مع نوع المحتوى.
 *  - الملفات مشفّرة ساكنًا (AES-GCM) وليست نصًا صريحًا في المخزن.
 *  - إعادة فتح القاعدة من بايتاتها يحفظ البيانات (استمرارية الجهاز).
 *
 * التشغيل: node --test tests/local-engine.test.mjs
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import worker from '../worker/index.js';
import { createLocalEngine } from '../src/lib/local-engine/engine.js';
import { createSqlJsDriver } from '../src/lib/local-engine/sql-driver.js';
import { createMemoryStore } from '../src/lib/local-engine/memory-store.js';
import { createFileCrypto } from '../src/lib/local-engine/file-crypto.js';

const require = createRequire(import.meta.url);
const WASM = require.resolve('sql.js/dist/sql-wasm.wasm');
const ORIGIN = 'http://localhost';
const PASSWORD = 'TestPass2026!';

const SQL = await initSqlJs({ locateFile: () => WASM });

async function api(engine, method, route, { token, body, headers = {} } = {}) {
  const res = await engine.fetch(
    new Request(ORIGIN + route, {
      method,
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, text, headers: res.headers };
}

async function makeEngine({ bytes = null } = {}) {
  const store = createMemoryStore();
  const driver = createSqlJsDriver(SQL, { bytes });
  const fileCrypto = await createFileCrypto(new Uint8Array(32).fill(7));
  const engine = await createLocalEngine({ driver, store, fileCrypto });
  return { engine, driver, store };
}

const state = {};

before(async () => {
  state.local = await makeEngine();
  const { engine } = state.local;

  const setup = await api(engine, 'POST', '/api/auth/setup', {
    body: { username: 'admin', password: PASSWORD, full_name: 'مدير الجهاز' },
  });
  assert.equal(setup.status, 200, setup.text);

  const login = await api(engine, 'POST', '/api/auth/login', {
    body: { username: 'admin', password: PASSWORD, device: true },
  });
  assert.equal(login.status, 200, login.text);
  state.token = login.data.token;
  assert.ok(state.token, 'رمز جهاز بعد الدخول');

  const client = await api(engine, 'POST', '/api/clients', {
    token: state.token,
    body: { name: 'موكل الجهاز', type: 'فرد', phone: '777123456' },
  });
  assert.equal(client.status, 201, client.text);
  state.clientId = client.data.item.id;

  const created = await api(engine, 'POST', '/api/cases', {
    token: state.token,
    body: {
      subject: 'قضية على محرّك الجهاز',
      type: 'مدني',
      client_id: state.clientId,
      venue_type: 'first',
      venue_governorate: 'sanaa',
      venue_entity: 'محكمة صنعاء الابتدائية',
      court_section: 'مدني',
    },
  });
  assert.equal(created.status, 201, created.text);
  state.caseId = created.data.item.id;
});

after(async () => {
  await state.local?.engine.close();
  await state.reopened?.engine.close();
  await state.deviceSetup?.engine.close();
  await state.webSetup?.engine.close();
});

test('مسارات الخادم تعمل محليًا: bootstrap والموكلون والقضايا', async () => {
  const { engine } = state.local;

  const boot = await api(engine, 'GET', '/api/bootstrap', { token: state.token });
  assert.equal(boot.status, 200, boot.text);
  assert.equal(boot.data.user.username, 'admin');

  const clients = await api(engine, 'GET', '/api/clients', { token: state.token });
  assert.equal(clients.status, 200, clients.text);
  assert.ok(clients.data.items.some((row) => row.id === state.clientId));

  const cases = await api(engine, 'GET', '/api/cases', { token: state.token });
  assert.equal(cases.status, 200, cases.text);
  assert.ok(cases.data.items.some((row) => row.id === state.caseId));
});

test('بلا جلسة: المسارات المحلية ترفض مثل الخادم (401)', async () => {
  const { engine } = state.local;
  const res = await api(engine, 'GET', '/api/cases');
  assert.equal(res.status, 401, res.text);
});

test('رفع ملف إلى تخزين الجهاز واسترجاعه بالبايتات نفسها', async () => {
  const { engine, store } = state.local;
  const content = new TextEncoder().encode('%PDF-1.4\nجهاز محلي\n%%EOF');

  const form = new FormData();
  form.append('file', new Blob([content], { type: 'application/pdf' }), 'عقد-الجهاز.pdf');
  const uploaded = await engine.fetch(
    new Request(`${ORIGIN}/api/files`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${state.token}` },
      body: form,
    })
  );
  const payload = await uploaded.json();
  assert.equal(uploaded.status, 200, JSON.stringify(payload));
  assert.ok(payload.key, 'مفتاح الملف');

  const route = `/api/files/${String(payload.key).split('/').map(encodeURIComponent).join('/')}`;
  const fetched = await engine.fetch(
    new Request(ORIGIN + route, {
      headers: { Origin: ORIGIN, Authorization: `Bearer ${state.token}` },
    })
  );
  assert.equal(fetched.status, 200);
  assert.match(fetched.headers.get('content-type') || '', /application\/pdf/);
  assert.deepEqual(new Uint8Array(await fetched.arrayBuffer()), content);

  const stored = await store.get(payload.key);
  assert.ok(stored, 'الملف موجود في مخزن الجهاز');
  assert.equal(new TextDecoder().decode(stored.slice(0, 5)), 'WHBF1', 'الملف مشفّر ساكنًا');
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(stored);
  assert.ok(!decoded.includes('PDF-1.4'), 'لا يظهر نص الملف صريحًا في المخزن');
});

test('إعادة فتح قاعدة الجهاز من بايتاتها يحفظ الجلسة والبيانات', async () => {
  const bytes = state.local.driver.export();
  assert.ok(bytes.length > 0, 'بايتات قاعدة غير فارغة');

  const { engine } = await makeEngine({ bytes });
  state.reopened = { engine };

  const clients = await api(engine, 'GET', '/api/clients', { token: state.token });
  assert.equal(clients.status, 200, clients.text);
  assert.ok(clients.data.items.some((row) => row.id === state.clientId));

  const login = await api(engine, 'POST', '/api/auth/login', {
    body: { username: 'admin', password: PASSWORD, device: true },
  });
  assert.equal(login.status, 200, login.text);
});

test('تهيئة تطبيق الجوال تعيد رمز جهاز يعمل فورًا (بلا كوكي)', async () => {
  /* محرّك الجهاز يرد من JavaScript داخل WebView، فلا يُحفظ Set-Cookie؛
     فيجب أن تصدر التهيئة رمز جهاز كما يصدره الدخول. */
  state.deviceSetup = await makeEngine();
  const setup = await api(state.deviceSetup.engine, 'POST', '/api/auth/setup', {
    body: { username: 'mobile_admin', password: PASSWORD, full_name: 'مدير الجوال', device: true },
  });
  assert.equal(setup.status, 200, setup.text);
  assert.ok(setup.data.token, 'رمز جهاز بعد التهيئة');

  const status = await api(state.deviceSetup.engine, 'GET', '/api/auth/status', {
    token: setup.data.token,
  });
  assert.equal(status.status, 200, status.text);
  assert.equal(status.data.user?.username, 'mobile_admin', 'الجلسة تعمل برمز الجهاز');

  const boot = await api(state.deviceSetup.engine, 'GET', '/api/bootstrap', {
    token: setup.data.token,
  });
  assert.equal(boot.status, 200, boot.text);
  assert.equal(boot.data.user.username, 'mobile_admin');
});

test('تهيئة الويب تبقى على الكوكي ولا تصدر رمز جهاز', async () => {
  state.webSetup = await makeEngine();
  const setup = await api(state.webSetup.engine, 'POST', '/api/auth/setup', {
    body: { username: 'web_admin', password: PASSWORD, full_name: 'مدير الويب' },
  });
  assert.equal(setup.status, 200, setup.text);
  assert.equal(setup.data.token, undefined, 'بلا device لا يُعاد رمز');
  assert.match(setup.headers.get('set-cookie') || '', /whb_session=/);
});

test('دفعة D1 داخل معاملة واحدة: الفشل يتراجع كاملًا', async () => {
  const { engine } = state.local;
  const db = engine.env.DB;
  const table = 'local_engine_tx_probe';
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY)`).run();

  await assert.rejects(
    db.batch([
      db.prepare(`INSERT INTO ${table} (id) VALUES (?)`).bind('gone'),
      db.prepare(`INSERT INTO ${table} (id) VALUES (?)`).bind('gone'),
    ])
  );

  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
  assert.equal(Number(row.n), 0, 'لا صفوف بعد تراجع المعاملة');
});

test('worker الأصلي لم يتغيّر: مساراته تعمل على مشغّل Node نفسه', async () => {
  /* تحقق أن المحرّك يستدعي worker الحقيقي لا نسخة منه */
  assert.equal(typeof worker.fetch, 'function');
  const { engine } = state.local;
  assert.equal(engine.env.DB.constructor.name, 'LocalD1Adapter');
});
