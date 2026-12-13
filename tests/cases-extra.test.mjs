/**
 * اختبارات القضايا: الترقيم المتسلسل، الدليل القضائي المحلي، والأتعاب المتشعبة
 * (أقساط عقد المقاولة وأتعاب الجلسات وسند القبض بترويسة المكتب).
 *
 * التشغيل: node --test tests/cases-extra.test.mjs
 */
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, { ensureSchema } from '../worker/index.js';
import { LocalD1 } from '../server/d1.js';

const ORIGIN = 'http://localhost';
const PASSWORD = 'TestPass2026!';
const YEAR = new Date().getFullYear();
const ar = (v) => String(v).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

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

async function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-cases-'));
  const db = new LocalD1(path.join(dir, 'db.sqlite'));
  const env = {
    DB: db,
    FILES: memoryFiles(),
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { maxUsers: 20, office: 'مكتب الاختبار' },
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
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, text, headers: res.headers };
}

const state = {};

before(async () => {
  state.main = await makeEnv();
  const { env } = state.main;
  const setup = await api(env, 'POST', '/api/auth/setup', {
    body: { username: 'admin', password: PASSWORD, full_name: 'مدير القضايا' },
  });
  assert.equal(setup.status, 200, setup.text);
  const login = await api(env, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD, device: true } });
  assert.equal(login.status, 200, login.text);
  state.token = login.data.token;

  const client = await api(env, 'POST', '/api/clients', {
    token: state.token,
    body: { name: 'موكل القضايا', type: 'فرد', phone: '777123456' },
  });
  assert.equal(client.status, 201, client.text);
  state.clientId = client.data.item.id;

  // اسم مكتب مخصّص لإثبات ديناميكية الترويسة في سند القبض
  const settings = await api(env, 'PATCH', '/api/settings', {
    token: state.token,
    body: { office_name: 'مكتب العدالة للمحاماة', manager_name: 'أحمد العدالة' },
  });
  assert.equal(settings.status, 200, settings.text);
});

test('الترقيم: القضية والوكالة متسلسلان من أعلى رقم في القضايا والأرشيف', async () => {
  const { env } = state.main;

  const firstPreview = await api(env, 'GET', '/api/cases/number-preview', { token: state.token });
  assert.equal(firstPreview.status, 200, firstPreview.text);
  assert.equal(firstPreview.data.case_number, `${ar(YEAR)}/٠٠٠١`);

  const created = await api(env, 'POST', '/api/cases', {
    token: state.token,
    body: {
      subject: 'نزاع تعاقدي — اختبار الترقيم',
      type: 'مدني',
      client_id: state.clientId,
      venue_type: 'first',
      venue_governorate: 'sanaa',
      venue_entity: 'محكمة صنعاء الابتدائية',
      court_section: 'مدني',
      prior_actions: 'محضر جمع استدلالات بالشرطة ثم تحقيق بالنيابة',
    },
  });
  assert.equal(created.status, 201, created.text);
  state.caseId = created.data.item.id;
  assert.equal(created.data.item.case_number, `${ar(YEAR)}/٠٠٠١`);
  assert.equal(created.data.item.poa_number, `${ar(YEAR)}/٠٠٠١`);
  assert.equal(created.data.item.court, 'محكمة صنعاء الابتدائية');

  const second = await api(env, 'POST', '/api/cases', {
    token: state.token,
    body: {
      subject: 'قضية ثانية للترقيم',
      type: 'تجاري',
      client_id: state.clientId,
      venue_type: 'appeal',
      venue_governorate: 'aden',
      venue_entity: 'محكمة استئناف عدن',
      appeal_division: 'التجارية',
    },
  });
  assert.equal(second.status, 201, second.text);
  assert.equal(second.data.item.case_number, `${ar(YEAR)}/٠٠٠٢`);
  assert.equal(second.data.item.poa_number, `${ar(YEAR)}/٠٠٠٢`);

  const specialized = await api(env, 'POST', '/api/cases', {
    token: state.token,
    body: {
      subject: 'دعوى تجارية أمام محكمة متخصصة',
      type: 'تجاري',
      client_id: state.clientId,
      venue_type: 'first',
      venue_governorate: 'amanat',
      venue_entity: 'محكمة أمانة العاصمة الابتدائية',
      court_type: 'متخصصة',
      court_specialized: 'المحكمة التجارية الابتدائية',
    },
  });
  assert.equal(specialized.status, 201, specialized.text);
  assert.equal(specialized.data.item.court_type, 'متخصصة');
  assert.equal(specialized.data.item.court_specialized, 'المحكمة التجارية الابتدائية');
  assert.equal(specialized.data.item.case_number, `${ar(YEAR)}/٠٠٠٣`);

  // رقم أعلى في الأرشيف القديم يجب أن يُحترم في التسلسل
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO archive_documents (id, title, year, type, barcode, added_at, created_at, updated_at, court_case_no)
     VALUES (?, ?, ?, 'قضية منتهية', ?, ?, ?, ?, ?)`
  )
    .bind('arc-legacy-1', 'قضية قديمة', YEAR, `ح-${ar(YEAR)}-٩٠٠١`, now, now, now, `${ar(YEAR)}/٠٠٤١`)
    .run();
  const afterArchive = await api(env, 'GET', '/api/cases/number-preview', { token: state.token });
  assert.equal(afterArchive.data.case_number, `${ar(YEAR)}/٠٠٤٢`);

  // البحث بالرقم العربي أو اللاتيني يعيد القضية نفسها
  const arabicSearch = await api(env, 'GET', `/api/cases?q=${encodeURIComponent(`${ar(YEAR)}/٠٠٠١`)}`, { token: state.token });
  assert.equal(arabicSearch.status, 200, arabicSearch.text);
  assert.ok(arabicSearch.data.items.some((row) => row.id === state.caseId));
  const latinSearch = await api(env, 'GET', `/api/cases?q=${encodeURIComponent(`${YEAR}/0001`)}`, { token: state.token });
  assert.equal(latinSearch.status, 200, latinSearch.text);
  assert.ok(latinSearch.data.items.some((row) => row.id === state.caseId));
});

test('الدليل القضائي: محاكم ونيابات المحافظات من قاعدة البيانات المحلية', async () => {
  const { env } = state.main;
  const res = await api(env, 'GET', '/api/courts-directory', { token: state.token });
  assert.equal(res.status, 200, res.text);
  assert.ok(res.data.items.length > 150, `عدد صفوف الدليل ${res.data.items.length}`);
  assert.ok(res.data.governorates.length >= 22);
  assert.ok(res.data.items.some((r) => r.governorate === 'hadramout' && r.kind === 'appeal'));
  assert.ok(res.data.items.some((r) => r.name.includes('نيابة الأموال العامة')));
  assert.ok(res.data.first_sections.includes('قلم التوثيق'));
  assert.ok(res.data.first_sections.includes('القسم المدني'));
  assert.ok(res.data.first_specialized.includes('محكمة الضرائب والجمارك'));
  assert.ok(res.data.first_specialized.includes('المحكمة العسكرية'));
  assert.ok(res.data.supreme_circuits.includes('دائرة فحص الطعون'));
  assert.ok(res.data.supreme_circuits.includes('الدائرة المدنية'));
  assert.deepEqual(res.data.supreme_panels, ['أ', 'ب', 'ج', 'د']);
  assert.ok(res.data.prosecution_degrees.includes('نيابة الضرائب والجمارك'));
  assert.ok(res.data.prosecution_degrees.includes('النيابة العسكرية'));
  assert.ok(res.data.items.some((r) => r.kind === 'first' && r.parent === 'متخصصة'));
  assert.ok(res.data.items.some((r) => r.name === 'نيابة المخالفات'));
  assert.ok(res.data.items.some((r) => r.name === 'النيابة العسكرية'));
});

test('الأتعاب: أقساط مرنة ومتبقٍ محسوب وسند قبض بترويسة المكتب', async () => {
  const { env } = state.main;
  const id = state.caseId;

  const saved = await api(env, 'PUT', `/api/cases/${id}/fees`, {
    token: state.token,
    body: {
      fee_mode: 'عقد مقاولة',
      fee_stage: 'كافة المراحل',
      currency: 'YER',
      fee_total: 300000,
      session_fee: 0,
      installments: [
        { label: 'المقدم', amount: 100000, due_date: `${YEAR}-01-15`, condition: 'توقيع العقد' },
        { label: 'القسط الثاني', amount: 200000, due_date: `${YEAR}-04-15`, condition: 'قبل أول جلسة' },
      ],
    },
  });
  assert.equal(saved.status, 200, saved.text);

  let fees = await api(env, 'GET', `/api/cases/${id}/fees`, { token: state.token });
  assert.equal(fees.status, 200, fees.text);
  assert.equal(fees.data.installments.length, 2);
  assert.equal(fees.data.totals.planned, 300000);
  assert.equal(fees.data.totals.remaining_installments, 300000);

  const first = fees.data.installments[0];
  const paid = await api(env, 'POST', `/api/cases/${id}/installments/${first.id}/pay`, { token: state.token });
  assert.equal(paid.status, 200, paid.text);
  assert.match(paid.data.receipt_url, /\/api\/finance\/transactions\/.+\/voucher$/);

  fees = await api(env, 'GET', `/api/cases/${id}/fees`, { token: state.token });
  assert.equal(fees.data.totals.paid_installments, 100000);
  assert.equal(fees.data.totals.remaining_installments, 200000);
  assert.equal(Number(fees.data.installments.find((r) => r.id === first.id).paid), 1);

  const voucher = await api(env, 'GET', paid.data.receipt_url, { token: state.token });
  assert.equal(voucher.status, 200);
  assert.match(voucher.text, /سند قبض/);
  assert.match(voucher.text, /مكتب العدالة للمحاماة/);
  assert.match(voucher.text, /مائة ألف/);
});

test('أتعاب الجلسات: تسجيل جلسة وسدادها وحساب المتبقي', async () => {
  const { env } = state.main;
  const id = state.caseId;

  const hearing = await api(env, 'POST', '/api/hearings', {
    token: state.token,
    body: { case_id: id, date: `${YEAR}-02-10`, time: '09:00', status: 'منعقدة' },
  });
  assert.equal(hearing.status, 201, hearing.text);
  const hearingId = hearing.data.item.id;

  const saved = await api(env, 'PUT', `/api/cases/${id}/fees`, {
    token: state.token,
    body: {
      fee_mode: 'أتعاب بالجلسة',
      currency: 'YER',
      fee_total: 0,
      session_fee: 50000,
      installments: [],
      sessions: [{ hearing_id: hearingId, date: `${YEAR}-02-10`, amount: 50000 }],
    },
  });
  assert.equal(saved.status, 200, saved.text);

  let fees = await api(env, 'GET', `/api/cases/${id}/fees`, { token: state.token });
  assert.equal(fees.data.case.fee_mode, 'أتعاب بالجلسة');
  assert.equal(fees.data.session_fees.length, 1);
  assert.equal(fees.data.totals.session_total, 50000);
  assert.equal(fees.data.totals.session_remaining, 50000);

  const row = fees.data.session_fees[0];
  const paid = await api(env, 'POST', `/api/cases/${id}/session-fees/${row.id}/pay`, { token: state.token });
  assert.equal(paid.status, 200, paid.text);

  fees = await api(env, 'GET', `/api/cases/${id}/fees`, { token: state.token });
  assert.equal(fees.data.totals.session_paid, 50000);
  assert.equal(fees.data.totals.session_remaining, 0);
});
