/**
 * الرفع الذكي: سياق الإكمال التلقائي، جهة التقديم الإلزامية، الترقيم التسلسلي
 * لكل طرف، والأرشفة في مجلد الأرشيف الذكي. OCR معطّل هنا بمفتاح اختباري.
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

function memoryFiles() {
  const map = new Map();
  return {
    map,
    async put(key, value, opts) {
      map.set(key, { value, opts });
      return { key };
    },
    async get(key) {
      const row = map.get(key);
      if (!row) return null;
      return {
        body: row.value,
        arrayBuffer: async () => row.value,
        httpMetadata: row.opts?.httpMetadata || {},
        customMetadata: row.opts?.customMetadata || {},
      };
    },
    async head(key) {
      const row = map.get(key);
      return row ? { size: row.value?.byteLength || row.value?.length || 0 } : null;
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

async function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-smart-'));
  const env = {
    DB: new LocalD1(path.join(dir, 'db.sqlite')),
    FILES: memoryFiles(),
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { maxUsers: 20, office: 'مكتب الاختبار' },
    WHB_OCR_DISABLE: '1',
  };
  await ensureSchema(env);
  return { env, dir };
}

async function api(env, method, route, { token, body } = {}) {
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
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, text };
}

async function upload(env, token, name, content, mime) {
  const form = new FormData();
  form.append('file', new Blob([content], { type: mime }), name);
  const res = await worker.fetch(
    new Request(ORIGIN + '/api/files', {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` },
      body: form,
    }),
    env
  );
  return res.json();
}

const state = {};

before(async () => {
  state.main = await makeEnv();
  const { env } = state.main;
  const setup = await api(env, 'POST', '/api/auth/setup', {
    body: { username: 'admin', password: PASSWORD, full_name: 'مدير الاختبار' },
  });
  assert.equal(setup.status, 200, setup.text);
  const login = await api(env, 'POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD, device: true } });
  state.token = login.data.token;

  const client = await api(env, 'POST', '/api/clients', {
    token: state.token,
    body: { name: 'أحمد محمد الصبري', phone: '777111222', type: 'فرد' },
  });
  assert.equal(client.status, 201, client.text);
  state.clientId = client.data.item.id;
  state.clientCode = client.data.item.code;

  const caseRow = await api(env, 'POST', '/api/cases', {
    token: state.token,
    body: {
      subject: 'نزاع عقاري — الرفع الذكي',
      type: 'عقاري',
      client_id: state.clientId,
      client_capacity: 'مدعي',
      opponent_name: 'شركة البناء الحديث',
      opponent_capacity: 'مدعى عليه',
      venue_type: 'first',
      venue_governorate: 'sanaa',
      venue_entity: 'محكمة صنعاء الابتدائية',
      court_type: 'عادية',
      court_section: 'القسم المدني',
    },
  });
  assert.equal(caseRow.status, 201, caseRow.text);
  state.caseId = caseRow.data.item.id;
  state.caseNumber = caseRow.data.item.case_number;
});

test('سياق الإكمال التلقائي يجلب الموكل والقضية والمحكمة ومركز الطرفين', async () => {
  const { env } = state.main;
  const res = await api(env, 'GET', `/api/smart/context?q=${encodeURIComponent('أحمد')}`, { token: state.token });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.data.items.length, 1);
  const row = res.data.items[0];
  assert.equal(row.case_id, state.caseId);
  assert.equal(row.client_name, 'أحمد محمد الصبري');
  assert.equal(row.client_code, state.clientCode);
  assert.equal(row.case_number, state.caseNumber);
  assert.equal(row.client_capacity, 'مدعي');
  assert.equal(row.opponent_capacity, 'مدعى عليه');
  assert.match(row.court_line, /محكمة صنعاء الابتدائية/);
  assert.match(row.court_line, /القسم المدني/);

  const byCode = await api(env, 'GET', `/api/smart/context?q=${encodeURIComponent(state.clientCode)}`, {
    token: state.token,
  });
  assert.equal(byCode.data.items.length, 1);
  const byCase = await api(env, 'GET', `/api/smart/context?q=${encodeURIComponent(state.caseNumber)}`, {
    token: state.token,
  });
  assert.equal(byCase.data.items.length, 1);
});

test('الرفع الذكي يفرض جهة التقديم ويرقّم مستندات كل طرف على حدة', async () => {
  const { env } = state.main;
  const pdf = await upload(env, state.token, 'مستند1.pdf', '%PDF-1.4 smart', 'application/pdf');
  const img = await upload(env, state.token, 'مستند2.png', '89504e470d0a1a0a', 'image/png');

  const noParty = await api(env, 'POST', `/api/cases/${state.caseId}/smart-upload`, {
    token: state.token,
    body: { files: [{ key: pdf.key, name: 'مستند1.pdf', mime: 'application/pdf', size: pdf.size }] },
  });
  assert.equal(noParty.status, 400);

  const clientDocs = await api(env, 'POST', `/api/cases/${state.caseId}/smart-upload`, {
    token: state.token,
    body: {
      party: 'client',
      session_date: '2026-12-10',
      title: 'مستندات الموكل',
      source: 'web',
      files: [
        { key: pdf.key, name: 'مستند1.pdf', mime: 'application/pdf', size: pdf.size, title: 'عقد البيع' },
        { key: img.key, name: 'مستند2.png', mime: 'image/png', size: img.size },
      ],
    },
  });
  assert.equal(clientDocs.status, 201, clientDocs.text);
  assert.equal(clientDocs.data.items.length, 2);
  assert.equal(clientDocs.data.items[0].party, 'client');
  assert.equal(clientDocs.data.items[0].doc_seq, 1);
  assert.equal(clientDocs.data.items[0].title, 'عقد البيع');
  assert.equal(clientDocs.data.items[1].title, 'مستندات الموكل');
  assert.equal(clientDocs.data.items[1].doc_seq, 2);
  assert.ok(clientDocs.data.archive.arc_id);
  assert.ok(clientDocs.data.items[0].arc_doc_id);

  const opponent = await upload(env, state.token, 'خصم.pdf', '%PDF-1.4 opponent', 'application/pdf');
  const opponentDocs = await api(env, 'POST', `/api/cases/${state.caseId}/smart-upload`, {
    token: state.token,
    body: {
      party: 'opponent',
      files: [{ key: opponent.key, name: 'خصم.pdf', mime: 'application/pdf', size: opponent.size }],
    },
  });
  assert.equal(opponentDocs.status, 201, opponentDocs.text);
  assert.equal(opponentDocs.data.items[0].doc_seq, 1);
  assert.equal(opponentDocs.data.items[0].party_label, 'خصم');
  assert.equal(opponentDocs.data.items[0].title, 'مستند خصم رقم 1');

  const rows = await env.DB.prepare(
    'SELECT party, doc_seq, title, session_date, ocr_status FROM case_documents WHERE case_id = ? ORDER BY party, doc_seq'
  )
    .bind(state.caseId)
    .all();
  assert.equal(rows.results.length, 3);
  const clientRows = rows.results.filter((r) => r.party === 'client');
  assert.deepEqual(clientRows.map((r) => r.doc_seq), [1, 2]);
  assert.equal(clientRows[0].session_date, '2026-12-10');
  assert.equal(rows.results.filter((r) => r.party === 'opponent').length, 1);
  assert.ok(rows.results.every((r) => r.ocr_status === 'pending'));

  const arcDocs = await env.DB.prepare('SELECT COUNT(*) AS n FROM arc_documents WHERE arc_id = ?')
    .bind(clientDocs.data.archive.arc_id)
    .first();
  assert.equal(Number(arcDocs.n), 3);
});

test('مستندات القضية تعرض جهة التقديم والترتيب في قائمة المرفقات', async () => {
  const { env } = state.main;
  const list = await api(env, 'GET', `/api/cases/${state.caseId}/attachments`, { token: state.token });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.data.items.length, 3);
  const smart = list.data.items.find((r) => r.party === 'client');
  assert.ok(smart, 'party يجب أن يظهر في قائمة المرفقات');
});

test('كشف محتويات مستندات القضية العادية مرقم بصفة الطرف', async () => {
  const { env } = state.main;
  const res = await api(env, 'GET', `/api/cases/${state.caseId}/attachments/print`, { token: state.token });
  assert.equal(res.status, 200, res.text);
  assert.ok(res.text.includes('كشف محتويات مستندات القضية'), 'عنوان الكشف مفقود');
  assert.ok(res.text.includes('حافظة رقم 1'), 'حافظة المدعي مفقودة');
  assert.ok(res.text.includes('حافظة رقم 2'), 'حافظة المدعى عليه مفقودة');
  assert.ok(res.text.includes(state.caseNumber) || res.text.includes('CASE'), 'رقم القضية غير ظاهر');
  assert.ok(res.text.includes('اسم المكتب') || res.text.includes('مكتب الاختبار') || res.text.includes('letterhead'));

  const one = await api(env, 'GET', `/api/cases/${state.caseId}/attachments/print?party=opponent`, { token: state.token });
  assert.equal(one.status, 200);
  assert.ok(one.text.includes('حافظة رقم 2'));
  assert.ok(!one.text.includes('حافظة رقم 1'), 'تصفية الطرف لم تعمل');
});
