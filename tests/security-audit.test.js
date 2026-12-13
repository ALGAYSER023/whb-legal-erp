/**
 * فحص أمني آلي شامل — وّهْب ليكس | WHB Lex
 *
 * يغطي عمليًا:
 *  1. IDOR وعزل الصلاحيات بين المحامين (قضايا/موكلين/جلسات/حزم مزامنة).
 *  2. تلاعب حزم المزامنة .whbsync (تعديل ciphertext، كلمة سر خاطئة، حقول غير صالحة).
 *  3. تجاوز حد المستخدمين في الترخيص (بما في ذلك إعادة التفعيل).
 *  4. حقن SQL و XSS المخزّن/المنعكس.
 *  5. آلة حالة الترخيص: تنبيه 15 يومًا، سماح 7 أيام، وضع القراءة فقط.
 *
 * التشغيل: node --test tests/security-audit.test.js
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { createHash, generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import worker, { ensureSchema } from '../worker/index.js';
import { LocalD1 } from '../server/d1.js';
import { LicenseManager, readOnlyAllows } from '../server/license.js';
import { encodeLicense } from '../server/license-format.js';

const ORIGIN = 'http://localhost';
const ADMIN_PASSWORD = 'TestPass2026!';
/*
 * مفتاح توقيع التراخيص الخاص لا يُودَع في git (يبقى عند المطوّر)، لذا في CI
 * نولّد زوج مفاتيح مؤقتًا ونوجّه التحقق إلى مفتاحه العام. محليًا يُستخدم
 * المفتاح الحقيقي كما هو، فيبقى الفحص مطابقًا لبيئة الإنتاج.
 */
const PRIVATE_KEY_FILE = new URL('../scripts/keys/license-private.pem', import.meta.url);
const PRIVATE_KEY = (() => {
  if (fs.existsSync(PRIVATE_KEY_FILE)) return fs.readFileSync(PRIVATE_KEY_FILE, 'utf8');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-lic-key-'));
  const publicFile = path.join(dir, 'license-public.pem');
  fs.writeFileSync(publicFile, publicKey.export({ type: 'spki', format: 'pem' }));
  process.env.WHB_LICENSE_PUBLIC_KEY_FILE = publicFile;
  return privateKey.export({ type: 'pkcs1', format: 'pem' });
})();
const HARDWARE = 'WHB-1111-2222-3333-4444-5555';

/* ------------------------------------------------------------------ */
/* بيئة اختبار معزولة (قاعدة مؤقتة + مخزن ملفات في الذاكرة)            */
/* ------------------------------------------------------------------ */
function memoryFiles() {
  const map = new Map();
  return {
    map,
    async put(key, value) {
      map.set(key, value);
      return { key };
    },
    async get(key) {
      return map.has(key) ? { body: map.get(key) } : null;
    },
    async head(key) {
      return map.has(key) ? { size: map.get(key)?.length || 0 } : null;
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

async function makeEnv(license = { maxUsers: 10, office: 'مكتب الاختبار' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-sec-'));
  const db = new LocalD1(path.join(dir, 'db.sqlite'));
  const env = {
    DB: db,
    FILES: memoryFiles(),
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: license,
  };
  await ensureSchema(env);
  return { env, dir, db };
}

async function api(env, method, route, { token, body, headers = {} } = {}) {
  const res = await worker.fetch(
    new Request(ORIGIN + route, {
      method,
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env
  );
  const bytes = new Uint8Array(await res.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data, text, bytes };
}

async function login(env, username, password = ADMIN_PASSWORD) {
  const res = await api(env, 'POST', '/api/auth/login', {
    body: { username, password, device: true },
  });
  assert.equal(res.status, 200, `فشل دخول ${username}: ${res.text}`);
  return res.data.token;
}

async function createStaff(env, token, username, role = 'lawyer', active) {
  const res = await api(env, 'POST', '/api/staff', {
    token,
    body: {
      name: `مستخدم ${username}`,
      username,
      password: ADMIN_PASSWORD,
      role,
      ...(active === 0 ? { active: 0 } : {}),
    },
  });
  return res;
}

async function createClient(env, token, name) {
  const res = await api(env, 'POST', '/api/clients', {
    token,
    body: { name, type: 'فرد', phone: '777000000' },
  });
  assert.equal(res.status, 201, `فشل إنشاء موكل: ${res.text}`);
  return res.data.item;
}

async function createCase(env, token, payload) {
  const res = await api(env, 'POST', '/api/cases', {
    token,
    body: { type: 'مدني', status: 'قيد النظر', court: 'المحكمة الابتدائية', venue_type: 'first', ...payload },
  });
  assert.equal(res.status, 201, `فشل إنشاء قضية: ${res.text}`);
  return res.data.item;
}

/* ------------------------------------------------------------------ */
/* وحدة اختبار حزمة المزامنة الحقيقية من src/lib/whbsync.ts            */
/* ------------------------------------------------------------------ */
let syncLib;
async function loadSyncLib() {
  const built = await build({
    // fileURLToPath لا .pathname: على ويندوز يعطي pathname مسارًا مثل /D:/a/... فيفشل esbuild
    entryPoints: [fileURLToPath(new URL('../src/lib/whbsync.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false,
    target: 'es2022',
  });
  const code = Buffer.from(built.outputFiles[0].contents).toString('base64');
  return import(`data:text/javascript;base64,${code}`);
}

const state = {};

before(async () => {
  syncLib = await loadSyncLib();

  // بيئة رئيسية: 3 مستخدمين كحد أقصى
  state.main = await makeEnv({ maxUsers: 3, office: 'مكتب الاختبار' });
  const { env } = state.main;

  const setup = await api(env, 'POST', '/api/auth/setup', {
    body: { username: 'admin', password: ADMIN_PASSWORD, full_name: 'مدير الاختبار' },
  });
  assert.equal(setup.status, 200, setup.text);
  state.adminToken = await login(env, 'admin');
  state.adminId = setup.data.user.id;

  const a = await createStaff(env, state.adminToken, 'lawyer_a');
  const b = await createStaff(env, state.adminToken, 'lawyer_b');
  assert.equal(a.status, 201, a.text);
  assert.equal(b.status, 201, b.text);
  state.lawyerA = { id: a.data.id };
  state.lawyerB = { id: b.data.id };
  state.tokenA = await login(env, 'lawyer_a');
  state.tokenB = await login(env, 'lawyer_b');

  // المدير ينشئ موكلين وقضايا مسندة لكل محامٍ
  state.clientA = await createClient(env, state.adminToken, 'موكل المحامي أ');
  state.clientB = await createClient(env, state.adminToken, 'موكل المحامي ب');
  state.caseA = await createCase(env, state.adminToken, {
    case_number: 'SEC-A-001',
    subject: 'قضية المحامي أ',
    client_id: state.clientA.id,
    assigned_lawyer_id: state.lawyerA.id,
  });
  state.caseB = await createCase(env, state.adminToken, {
    case_number: 'SEC-B-002',
    subject: 'قضية المحامي ب',
    client_id: state.clientB.id,
    assigned_lawyer_id: state.lawyerB.id,
  });

  // جلسة لكل قضية لاختبار عزل الجلسات
  const hearingA = await api(env, 'POST', '/api/hearings', {
    token: state.adminToken,
    body: { case_id: state.caseA.id, date: '2026-11-26', time: '09:00', decision: 'إجراء أ' },
  });
  const hearingB = await api(env, 'POST', '/api/hearings', {
    token: state.adminToken,
    body: { case_id: state.caseB.id, date: '2026-11-27', time: '10:00', decision: 'إجراء ب' },
  });
  assert.equal(hearingA.status, 201, hearingA.text);
  assert.equal(hearingB.status, 201, hearingB.text);
  state.hearingB = hearingB.data.item;
});

/* ================================================================== */
/* 1) عزل الصلاحيات و IDOR                                            */
/* ================================================================== */
test('IDOR: المحامي لا يقرأ أو يعدّل قضية محامٍ آخر', async () => {
  const { env } = state.main;

  const read = await api(env, 'GET', `/api/cases/${state.caseB.id}`, { token: state.tokenA });
  assert.equal(read.status, 404, 'قراءة قضية خارج النطاق يجب أن تُرفض');

  const patch = await api(env, 'PATCH', `/api/cases/${state.caseB.id}`, {
    token: state.tokenA,
    body: { subject: 'تعديل غير مصرح' },
  });
  assert.equal(patch.status, 404, 'تعديل قضية خارج النطاق يجب أن يُرفض');

  const remove = await api(env, 'DELETE', `/api/cases/${state.caseB.id}`, { token: state.tokenA });
  assert.ok([403, 404].includes(remove.status), `حذف قضية خارج النطاق رُفض بـ ${remove.status}`);

  // القضية لم تتغير
  const check = await api(env, 'GET', `/api/cases/${state.caseB.id}`, { token: state.adminToken });
  assert.equal(check.status, 200);
  assert.equal(check.data.item.subject, 'قضية المحامي ب');
});

test('IDOR: المحامي لا يقرأ موكل محامٍ آخر ولا ينشئ قضية باسمه', async () => {
  const { env } = state.main;

  const client = await api(env, 'GET', `/api/clients/${state.clientB.id}`, { token: state.tokenA });
  assert.equal(client.status, 404);

  const cased = await api(env, 'POST', '/api/cases', {
    token: state.tokenA,
    body: {
      subject: 'قضية بموكل خارج النطاق',
      type: 'مدني',
      court: 'المحكمة الابتدائية',
      venue_type: 'first',
      client_id: state.clientB.id,
    },
  });
  assert.equal(cased.status, 403, cased.text);
});

test('IDOR: قوائم القضايا والجلسات تُصفّى حسب الإسناد', async () => {
  const { env } = state.main;

  const cases = await api(env, 'GET', '/api/cases?limit=100', { token: state.tokenA });
  assert.equal(cases.status, 200);
  assert.ok(cases.data.items.length >= 1);
  for (const item of cases.data.items) {
    assert.equal(item.assigned_lawyer_id, state.lawyerA.id, 'ظهرت قضية خارج نطاق المحامي');
  }

  const hearings = await api(env, 'GET', '/api/hearings?limit=100', { token: state.tokenA });
  assert.equal(hearings.status, 200);
  for (const item of hearings.data.items) {
    assert.equal(item.case_id, state.caseA.id, 'ظهرت جلسة لقضية خارج النطاق');
  }
});

test('IDOR: مسارات الإدارة محصورة بالمدير', async () => {
  const { env } = state.main;
  const staff = await api(env, 'GET', '/api/staff', { token: state.tokenA });
  assert.equal(staff.status, 403);
  const created = await createStaff(env, state.tokenA, 'intruder');
  assert.equal(created.status, 403, 'محامٍ لا يستطيع إنشاء مستخدمين');
});

test('النسخة المعتمدة: تُنزَّل من التخزين ببصمتها ولا تُسلَّم إن حُرِّفت', async () => {
  const { env } = state.main;

  const created = await api(env, 'POST', '/api/drafts', {
    token: state.adminToken,
    body: {
      title: 'مذكرة اختبار تنزيل المعتمد',
      kind: 'مذكرة دفاع',
      body: '<p>متن المذكرة المعتمدة — فقرة للاختبار.</p>',
      letterhead_mode: 'official',
    },
  });
  assert.equal(created.status, 201, created.text);
  const draftId = created.data.item.id;
  assert.equal(created.data.item.letterhead_mode, 'official');
  const blanked = await api(env, 'PUT', `/api/drafts/${draftId}`, {
    token: state.adminToken,
    body: { letterhead_mode: 'blank' },
  });
  assert.equal(blanked.status, 200, blanked.text);
  assert.equal(blanked.data.item.letterhead_mode, 'blank');

  // قبل الاعتماد لا توجد نسخة معتمدة
  const premature = await api(env, 'GET', `/api/drafts/${draftId}/approved`, { token: state.adminToken });
  assert.equal(premature.status, 409);

  const approved = await api(env, 'POST', `/api/drafts/${draftId}/approve`, { token: state.adminToken });
  assert.equal(approved.status, 200, approved.text);
  const sha = approved.data.item.approved_sha256;
  assert.match(sha, /^[a-f0-9]{64}$/);

  const download = await api(env, 'GET', `/api/drafts/${draftId}/approved`, { token: state.adminToken });
  assert.equal(download.status, 200, download.text);
  // النسخة المعتمدة ملف PDF مولّد داخل النظام، لا صفحة HTML
  assert.match(download.headers.get('content-type') || '', /^application\/pdf/);
  assert.match(download.headers.get('content-disposition') || '', /^attachment;.*\.pdf/);
  assert.equal(download.headers.get('x-whb-sha256'), sha);
  assert.equal(download.headers.get('etag'), `"${sha}"`);
  // الجسم هو نفسه الملف المخزّن: بصمته تطابق البصمة المسجّلة والمسلَّمة
  assert.ok(download.text.startsWith('%PDF-1.4'), 'النسخة المعتمدة يجب أن تكون PDF صالحًا');
  const bodySha = createHash('sha256').update(Buffer.from(download.bytes)).digest('hex');
  assert.equal(bodySha, sha);

  // الطباعة بعد الاعتماد تعيد توليد PDF البايتات نفسها — البصمة ثابتة
  const printed = await api(env, 'GET', `/api/drafts/${draftId}/print`, { token: state.adminToken });
  assert.equal(printed.status, 200, printed.text);
  assert.match(printed.headers.get('content-type') || '', /^application\/pdf/);
  assert.match(printed.headers.get('content-disposition') || '', /^inline;/);
  assert.equal(printed.headers.get('x-whb-sha256'), sha, 'بصمة طباعة المعتمد يجب أن تطابق بصمة الاعتماد');
  const printedSha = createHash('sha256').update(Buffer.from(printed.bytes)).digest('hex');
  assert.equal(printedSha, sha);

  // إعادة الطلب ببصمة مطابقة لا تعيد تحميل الملف
  const cached = await api(env, 'GET', `/api/drafts/${draftId}/approved`, {
    token: state.adminToken,
    headers: { 'If-None-Match': `"${sha}"` },
  });
  assert.equal(cached.status, 304);

  // تلاعب في التخزين: البصمة لا تطابق السجل فلا يُسلَّم الملف
  const stored = await env.DB.prepare('SELECT approved_pdf_key FROM case_drafts WHERE id = ?')
    .bind(draftId)
    .first();
  assert.ok(stored?.approved_pdf_key);
  env.FILES.map.set(stored.approved_pdf_key, new TextEncoder().encode('<p>متن مبدَّل</p>'));
  const tampered = await api(env, 'GET', `/api/drafts/${draftId}/approved`, { token: state.adminToken });
  assert.equal(tampered.status, 409);
  assert.match(tampered.data.error, /بصمة/);
});

/* ================================================================== */
/* 2) حزم المزامنة .whbsync                                           */
/* ================================================================== */
function samplePackage(overrides = {}) {
  return {
    v: 1,
    kind: 'whb-hearing-session',
    id: 'SYNC' + Math.random().toString(16).slice(2, 12),
    exported_at: new Date().toISOString(),
    hearing: {
      case_number: state.caseA.case_number,
      date: '2026-11-26',
      time: '09:00',
      decision: 'قرار جلسة من الحزمة',
      next_date: null,
    },
    images: [],
    ...overrides,
  };
}

test('حزمة .whbsync: التلاعب بالبيانات المشفرة يفشل', async () => {
  const pkg = samplePackage();
  const packed = await syncLib.packSession(pkg, 'StrongPass123');
  const parts = packed.split('.');

  // تعديل بايت واحد في ciphertext
  const cipher = parts[3];
  // تعديل حرف في منتصف ciphertext (آخر حرف قد يحمل بتّات حشو فقط)
  const idx = Math.floor(cipher.length / 2);
  const tamperedChar = cipher[idx] === 'A' ? 'B' : 'A';
  const tampered = [parts[0], parts[1], parts[2], cipher.slice(0, idx) + tamperedChar + cipher.slice(idx + 1)].join('.');
  await assert.rejects(
    () => syncLib.unpackSession(tampered, 'StrongPass123'),
    /تعذر فك التشفير/
  );

  // تعديل salt/iv
  await assert.rejects(
    () => syncLib.unpackSession([parts[0], parts[1], 'AAAAAAAAAAAAAAAA', parts[3]].join('.'), 'StrongPass123'),
    /تعذر فك التشفير/
  );

  // كلمة سر خاطئة
  await assert.rejects(() => syncLib.unpackSession(packed, 'WrongPass123'), /تعذر فك التشفير/);

  // ترويسة/بنية غير صالحة
  await assert.rejects(() => syncLib.unpackSession('WHBSYNC0.a.b.c', 'StrongPass123'), /ليس حزمة/);
  await assert.rejects(() => syncLib.unpackSession(packed.replace(/\./g, ''), 'StrongPass123'), /ليس حزمة/);

  // الحزمة الأصلية تعمل
  const decoded = await syncLib.unpackSession(packed, 'StrongPass123');
  assert.equal(decoded.id, pkg.id);
});

test('.whbsync: الخادم يرفض الحزم المحرّفة/المنتحلة ويحترم النطاق', async () => {
  const { env } = state.main;

  const malformed = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: { package: null },
  });
  assert.equal(malformed.status, 400);

  const wrongKind = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: { package: { ...samplePackage(), kind: 'evil-package' } },
  });
  assert.equal(wrongKind.status, 400);

  const badId = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: { package: samplePackage({ id: '../../etc/passwd' }) },
  });
  assert.equal(badId.status, 400);

  const badDate = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: { package: samplePackage({ hearing: { ...samplePackage().hearing, date: '2026-13-45' } }) },
  });
  assert.equal(badDate.status, 400);

  const badImage = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: {
      package: samplePackage({
        images: [{ name: 'x.jpg', mime: 'image/jpeg', data: Buffer.from('not-a-jpeg').toString('base64') }],
      }),
    },
  });
  assert.equal(badImage.status, 400);

  // محامي أ يحاول استيراد حزمة تخص قضية المحامي ب
  const foreign = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: {
      package: samplePackage({
        hearing: { ...samplePackage().hearing, case_number: state.caseB.case_number },
      }),
    },
  });
  assert.equal(foreign.status, 403, foreign.text);
});

test('.whbsync: منع إعادة استيراد نفس الحزمة', async () => {
  const { env } = state.main;
  const pkg = samplePackage();
  const first = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: { package: pkg },
  });
  assert.equal(first.status, 200, first.text);

  const second = await api(env, 'POST', '/api/sync/import', {
    token: state.tokenA,
    body: { package: pkg },
  });
  assert.equal(second.status, 409);
});

/* ================================================================== */
/* 3) حد المستخدمين في الترخيص                                        */
/* ================================================================== */
test('الترخيص: لا يمكن تجاوز حد المستخدمين النشطين', async () => {
  const { env } = await makeEnv({ maxUsers: 2, office: 'مكتب الحد' });
  const setup = await api(env, 'POST', '/api/auth/setup', {
    body: { username: 'admin', password: ADMIN_PASSWORD, full_name: 'مدير الحد' },
  });
  assert.equal(setup.status, 200, `setup failed: ${setup.status} ${setup.text}`);
  const adminToken = await login(env, 'admin');

  const second = await createStaff(env, adminToken, 'user_two');
  assert.equal(second.status, 201, second.text);

  const third = await createStaff(env, adminToken, 'user_three');
  assert.equal(third.status, 403, 'الحد الأقصى يجب أن يمنع المستخدم الثالث');
  assert.match(third.data.error, /الحد الأقصى/);

  // تعطيل حساب يحرر مقعدًا
  const off = await api(env, 'PATCH', `/api/staff/${second.data.id}`, {
    token: adminToken,
    body: { active: 0 },
  });
  assert.equal(off.status, 200, off.text);

  const thirdRetry = await createStaff(env, adminToken, 'user_three');
  assert.equal(thirdRetry.status, 201, thirdRetry.text);

  // إعادة التفعيل تتجاوز الحد؟ يجب أن تُرفض
  const reactivate = await api(env, 'PATCH', `/api/staff/${second.data.id}`, {
    token: adminToken,
    body: { active: 1 },
  });
  assert.equal(reactivate.status, 403, 'إعادة تفعيل حساب يجب ألا تتجاوز الحد');

  // إنشاء حساب موقوف مسموح لكن لا يمكن تفعيله فوق الحد
  const inactive = await createStaff(env, adminToken, 'user_four', 'lawyer', 0);
  assert.equal(inactive.status, 201, inactive.text);
  const activate = await api(env, 'PATCH', `/api/staff/${inactive.data.id}`, {
    token: adminToken,
    body: { active: 1 },
  });
  assert.equal(activate.status, 403);
});

/* ================================================================== */
/* 4) حقن SQL و XSS                                                   */
/* ================================================================== */
test('SQLi: محاولات الحقن في الدخول والبحث والمعرّفات لا تنفّذ', async () => {
  const { env, db } = state.main;

  const bypass = await api(env, 'POST', '/api/auth/login', {
    body: { username: "' OR 1=1--", password: 'anything', device: true },
  });
  assert.equal(bypass.status, 401, 'محاولة تجاوز الدخول بحقن SQL يجب أن تفشل');

  const users = await db.prepare('SELECT COUNT(*) AS n FROM users').first();
  const totalCases = await db.prepare('SELECT COUNT(*) AS n FROM cases').first();

  const search = await api(env, 'GET', `/api/cases?q=${encodeURIComponent("' OR 1=1--")}&limit=100`, {
    token: state.tokenA,
  });
  assert.equal(search.status, 200);
  assert.ok(search.data.total <= totalCases.n, 'نتائج البحث لا يمكن أن تتجاوز الجدول');
  assert.equal(search.data.items.length, 0, 'حقن OR 1=1 يجب ألا يعيد صفوفًا');

  const union = await api(
    env,
    'GET',
    `/api/cases?q=${encodeURIComponent("' UNION SELECT password_hash FROM users--")}&limit=100`,
    { token: state.tokenA }
  );
  assert.equal(union.status, 200);
  assert.equal(union.data.items.length, 0);

  const badId = await api(env, 'GET', `/api/clients/${encodeURIComponent("' OR '1'='1")}`, {
    token: state.adminToken,
  });
  assert.equal(badId.status, 404);

  const stillTwo = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').first();
  assert.equal(stillTwo.n, 3, 'لم تُحذف/تُضف صفوف من محاولات الحقن');
  assert.ok(users.n >= 3);
});

test('XSS: المدخلات تُخزَّن كبيانات JSON ولا تُعكس كـ HTML', async () => {
  const { env } = state.main;
  const payload = `<script>alert(1)</script><img src=x onerror=alert(1)>`;

  const created = await api(env, 'POST', '/api/clients', {
    token: state.adminToken,
    body: { name: payload, type: 'فرد', phone: '777111222', notes: payload },
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.headers.get('content-type')?.includes('application/json'), true);
  assert.ok(created.headers.get('content-security-policy'), 'يجب إرسال CSP مع استجابات API');

  const read = await api(env, 'GET', `/api/clients/${created.data.item.id}`, { token: state.adminToken });
  assert.equal(read.status, 200);
  assert.equal(read.headers.get('content-type')?.includes('application/json'), true);
  // المحتوى يبقى نصًا داخل JSON ولا يُنفَّذ كصفحة
  assert.equal(typeof read.data.item.name, 'string');
  assert.ok(!read.headers.get('content-type')?.includes('text/html'));

  const reflected = await api(env, 'POST', '/api/auth/login', {
    body: { username: payload, password: 'x' },
  });
  assert.equal(reflected.status, 401);
  assert.ok(!reflected.text.includes('<script>alert(1)</script>'), 'رسالة الخطأ لا تعكس المدخل خامًا');

  const publicSettings = await api(env, 'GET', '/api/settings/public');
  assert.equal(publicSettings.status, 200);
  assert.equal(publicSettings.headers.get('content-type')?.includes('application/json'), true);
});

/* ================================================================== */
/* 5) آلة حالة الترخيص: 15 يومًا / سماح 7 / قراءة فقط                  */
/* ================================================================== */
function writeLicense(dir, { expires_at, maxUsers = 5, hardware = HARDWARE }) {
  const key = encodeLicense(
    {
      v: 1,
      key_id: 'whb-legal-v1',
      license_id: 'LIC-TEST01',
      office: 'مكتب اختبار الترخيص',
      hardware_id: hardware,
      issued_at: '2025-01-01',
      expires_at,
      max_users: maxUsers,
    },
    PRIVATE_KEY
  );
  const file = path.join(dir, 'license.key');
  fs.writeFileSync(file, key);
  return file;
}

function managerAt(file, isoDay) {
  return new LicenseManager({
    licenseFile: file,
    hardwareId: HARDWARE,
    now: () => new Date(`${isoDay}T12:00:00Z`),
  });
}

test('الترخيص: تنبيه قبل 15 يومًا ثم سماح 7 أيام ثم قراءة فقط', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-lic-'));
  const file = writeLicense(dir, { expires_at: '2026-12-31' });

  // بعيد عن الانتهاء
  const far = managerAt(file, '2026-01-01').getStatus();
  assert.equal(far.state, 'active');
  assert.equal(far.warning, false);
  assert.ok(far.days_left > 15);

  // داخل نافذة التنبيه 15 يومًا
  const near = managerAt(file, '2026-12-20').getStatus();
  assert.equal(near.state, 'active');
  assert.equal(near.warning, true);
  assert.ok(near.days_left <= 15);

  // بعد الانتهاء: سماح 7 أيام مع وصول كامل
  const grace = managerAt(file, '2027-01-04').getStatus();
  assert.equal(grace.state, 'grace');
  assert.equal(grace.licensed, true);
  assert.equal(grace.read_only, false);
  assert.ok(grace.grace_days_left >= 1 && grace.grace_days_left <= 7);

  // بعد انتهاء السماح: قراءة ونسخ احتياطي فقط
  const readOnly = managerAt(file, '2027-01-08').getStatus();
  assert.equal(readOnly.state, 'read_only');
  assert.equal(readOnly.licensed, false);
  assert.equal(readOnly.read_only, true);
  assert.match(readOnly.message, /وضع القراءة/);

  // الترخيص الدائم لا ينتهي ولا ينبّه
  const perpetualFile = writeLicense(dir, { expires_at: null });
  const perpetual = managerAt(perpetualFile, '2099-01-01').getStatus();
  assert.equal(perpetual.state, 'active');
  assert.equal(perpetual.warning, false);
});

test('الترخيص: مفتاح جهاز آخر ومفتاح منتهٍ لا يُقبلان', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-lic2-'));
  const other = writeLicense(dir, { expires_at: '2027-12-31', hardware: 'WHB-AAAA-BBBB-CCCC-DDDD-EEEE' });
  const mismatch = managerAt(other, '2026-01-01').getStatus();
  assert.equal(mismatch.licensed, false);
  assert.equal(mismatch.reason, 'HARDWARE_MISMATCH');

  const expiredFile = writeLicense(dir, { expires_at: '2026-01-01' });
  const manager = managerAt(expiredFile, '2026-06-01');
  assert.throws(() => manager.activate(fs.readFileSync(expiredFile, 'utf8')), /منتهي الصلاحية/);
});

test('وضع القراءة فقط: لا كتابة إطلاقًا إلا النسخ الاحتياطي والتفعيل', () => {
  assert.equal(readOnlyAllows('GET', '/api/cases'), true);
  assert.equal(readOnlyAllows('HEAD', '/api/files/x'), true);
  assert.equal(readOnlyAllows('POST', '/api/cases'), false);
  assert.equal(readOnlyAllows('PATCH', '/api/cases/1'), false);
  assert.equal(readOnlyAllows('DELETE', '/api/clients/1'), false);
  assert.equal(readOnlyAllows('POST', '/api/staff'), false);
  assert.equal(readOnlyAllows('POST', '/api/sync/import'), false);
  assert.equal(readOnlyAllows('POST', '/api/auth/login'), true);
  assert.equal(readOnlyAllows('POST', '/api/license/activate'), true);
  assert.equal(readOnlyAllows('POST', '/api/admin/backup/zip'), true);
  assert.equal(readOnlyAllows('POST', '/api/admin/restore/zip'), true);
});
