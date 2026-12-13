/**
 * الموكلون والوكالات: رمز CLT المتسلسل، بيانات المتابع، الوكالات المتعددة،
 * الأوليات المتعددة، وعنوان/وصف مستندات القضية.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-clients-'));
  const db = new LocalD1(path.join(dir, 'db.sqlite'));
  const env = {
    DB: db,
    FILES: memoryFiles(),
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { maxUsers: 20, office: 'مكتب الاختبار' },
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
  return { status: res.status, data: await res.json() };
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
  assert.equal(login.status, 200, login.text);
  state.token = login.data.token;
});

test('رمز الموكل CLT متسلسل وبيانات المتابع تُحفظ بدل ولي الأمر', async () => {
  const { env } = state.main;
  const preview = await api(env, 'GET', '/api/clients/code-preview', { token: state.token });
  assert.equal(preview.status, 200, preview.text);
  assert.equal(preview.data.code, 'م-٠٠٠١');

  const created = await api(env, 'POST', '/api/clients', {
    token: state.token,
    body: {
      name: 'الموكل الأول',
      type: 'فرد',
      phone: '777000111',
      follower_name: 'سالم المتابع',
      follower_relation: 'ابن الموكل',
      follower_phone: '777000222',
      follower_is_agent: '1',
    },
  });
  assert.equal(created.status, 201, created.text);
  state.clientId = created.data.item.id;
  assert.equal(created.data.item.code, 'م-٠٠٠١');
  assert.equal(created.data.item.follower_name, 'سالم المتابع');
  assert.equal(created.data.item.follower_relation, 'ابن الموكل');
  assert.equal(Number(created.data.item.follower_is_agent), 1);

  const second = await api(env, 'POST', '/api/clients', {
    token: state.token,
    body: { name: 'الموكل الثاني', phone: '777000333' },
  });
  assert.equal(second.status, 201, second.text);
  assert.equal(second.data.item.code, 'م-٠٠٠٢');

  const caseRow = await api(env, 'POST', '/api/cases', {
    token: state.token,
    body: {
      subject: 'قضية مرتبطة بالموكل',
      type: 'مدني',
      client_id: state.clientId,
      venue_type: 'first',
      venue_governorate: 'sanaa',
      venue_entity: 'محكمة صنعاء الابتدائية',
    },
  });
  assert.equal(caseRow.status, 201, caseRow.text);
  state.caseId = caseRow.data.item.id;
});

test('الوكالات المتعددة: إضافة، ترقيم تلقائي، منع التكرار، وربطها ببطاقة الموكل', async () => {
  const { env } = state.main;
  const first = await api(env, 'POST', `/api/clients/${state.clientId}/poas`, {
    token: state.token,
    body: {
      poa_number: 'POA-TEST-0100',
      court_reg_no: 'ق/445',
      court_name: 'قلم توثيق صنعاء',
      issued_at: '2026-01-12',
      clients_names: 'الموكل الأول — شريكه',
    },
  });
  assert.equal(first.status, 201, first.text);
  assert.equal(first.data.item.poa_number, 'POA-TEST-0100');

  const auto = await api(env, 'POST', `/api/clients/${state.clientId}/poas`, {
    token: state.token,
    body: { court_name: 'قلم توثيق أمانة العاصمة', issued_at: '2026-02-01' },
  });
  assert.equal(auto.status, 201, auto.text);
  assert.match(auto.data.item.poa_number, /^[٠-٩]{4}\/[٠-٩]{4}$/);

  const duplicate = await api(env, 'POST', `/api/clients/${state.clientId}/poas`, {
    token: state.token,
    body: { poa_number: 'POA-TEST-0100' },
  });
  assert.equal(duplicate.status, 409);

  const list = await api(env, 'GET', `/api/clients/${state.clientId}/poas`, { token: state.token });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.data.items.length, 2);

  const full = await api(env, 'GET', `/api/clients/${state.clientId}/full`, { token: state.token });
  assert.equal(full.status, 200, full.text);
  assert.equal(full.data.poas.length, 2);
  assert.equal(full.data.cases.length, 1);
  assert.equal(full.data.summary.total_poas, 2);
  assert.match(full.data.cases[0].case_number, /^[٠-٩]{4}\/[٠-٩]{4}$/);
});

test('الأوليات المتعددة بمرفقاتها تُسجّل وتُقرأ وتُحذف', async () => {
  const { env } = state.main;
  const created = await api(env, 'POST', `/api/cases/${state.caseId}/prior-actions`, {
    token: state.token,
    body: {
      entity: 'البحث الجنائي',
      action_date: '2025-12-20',
      summary: 'محضر جمع استدلالات',
    },
  });
  assert.equal(created.status, 201, created.text);
  const priorId = created.data.item.id;

  const second = await api(env, 'POST', `/api/cases/${state.caseId}/prior-actions`, {
    token: state.token,
    body: { entity: 'نيابة صنعاء', action_date: '2026-01-05', summary: 'تحقيق بالنيابة' },
  });
  assert.equal(second.status, 201, second.text);

  let list = await api(env, 'GET', `/api/cases/${state.caseId}/prior-actions`, { token: state.token });
  assert.equal(list.data.items.length, 2);
  assert.equal(list.data.items[0].entity, 'البحث الجنائي');

  const removed = await api(env, 'DELETE', `/api/cases/${state.caseId}/prior-actions/${priorId}`, { token: state.token });
  assert.equal(removed.status, 200, removed.text);
  list = await api(env, 'GET', `/api/cases/${state.caseId}/prior-actions`, { token: state.token });
  assert.equal(list.data.items.length, 1);
});

test('مستندات القضية المتعددة تحفظ العنوان والوصف وتظهر في القائمة', async () => {
  const { env } = state.main;
  const file = await upload(env, state.token, 'عقد.pdf', '%PDF-1.4 test', 'application/pdf');
  assert.equal(file.status, 200, JSON.stringify(file.data));
  assert.match(file.data.key, /^uploads\//);

  const saved = await api(env, 'POST', `/api/cases/${state.caseId}/attachments`, {
    token: state.token,
    body: {
      files: [
        {
          key: file.data.key,
          name: 'عقد.pdf',
          mime: 'application/pdf',
          size: file.data.size,
          category: 'عقد',
          title: 'عقد البيع',
          description: 'النسخة الموقعة من عقد البيع الابتدائي',
        },
      ],
    },
  });
  assert.equal(saved.status, 201, saved.text);

  const list = await api(env, 'GET', `/api/cases/${state.caseId}/attachments`, { token: state.token });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.data.items.length, 1);
  assert.equal(list.data.items[0].title, 'عقد البيع');
  assert.equal(list.data.items[0].description, 'النسخة الموقعة من عقد البيع الابتدائي');
});

test('ملف الأرشيف الموحّد: مجلد باسم الموكل وتوكيلات وقضايا ومستندات مرتبة', async () => {
  const { env } = state.main;
  const res = await api(env, 'GET', `/api/clients/${state.clientId}/archive`, { token: state.token });
  assert.equal(res.status, 200, res.text);
  assert.match(String(res.data.folder?.archive_no || ''), /^ح-/);
  assert.match(String(res.data.folder?.title || ''), /ملف الموكل/);

  const kinds = new Set(res.data.items.map((item) => item.kind));
  assert.ok(kinds.has('poa'), 'التوكيلات تُفهرس في ملف الموكل');
  assert.ok(kinds.has('case'), 'القضية تُفهرس في ملف الموكل');
  assert.ok(kinds.has('document'), 'مستندات القضية تُفهرس في ملف الموكل');

  const poaItem = res.data.items.find((item) => item.kind === 'poa');
  assert.match(String(poaItem.title), /وكالة رقم/);
  const caseItem = res.data.items.find((item) => item.kind === 'case');
  assert.match(String(caseItem.title), /قضية/);

  /* المجلد الرئيسي يظهر أيضًا في فهرس الأرشيف الذكي */
  const arcs = await api(env, 'GET', `/api/arc/cases?q=${encodeURIComponent(res.data.folder.archive_no)}`, { token: state.token });
  assert.equal(arcs.status, 200, arcs.text);
  assert.ok((Array.isArray(arcs.data) ? arcs.data : arcs.data.items || []).length >= 1);
});
