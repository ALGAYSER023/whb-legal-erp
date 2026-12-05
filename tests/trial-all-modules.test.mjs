/**
 * حد النسخة التجريبية عبر كل الأقسام:
 * يملأ الثمانية بقضايا عامة وتحكيم وتركات، ثم يثبت أن القضية التاسعة
 * تُرفض في التحكيم والتركات أيضًا — لا في القضايا العامة وحدها.
 * يعمل على الـAPI الكامل نفسه الذي يعمل عليه سطح المكتب وأندرويد.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import worker, { ensureSchema } from '../worker/index.js';

const ORIGIN = 'http://localhost';

const HEIRS = [
  { name: 'سعاد', gender: 'أنثى', relation: 'wife', status: 'حي' },
  { name: 'محمد', gender: 'ذكر', relation: 'son', status: 'حي' },
  { name: 'فاطمة', gender: 'أنثى', relation: 'daughter', status: 'حي' },
];

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-trial-all-'));
  const files = new Map();
  const env = {
    DB: new LocalD1(path.join(dir, 'trial-all.db')),
    FILES: {
      put: async (key, value) => {
        files.set(key, value);
        return { key };
      },
      get: async (key) => files.get(key) || null,
      head: async (key) => (String(key).startsWith('uploads/') ? { key } : null),
      delete: async (key) => files.delete(key),
      list: async () => ({ objects: [] }),
    },
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { trial: true, trial_limit: 8, office: '' },
  };
  return { dir, env };
}

async function call(env, method, route, { token, body } = {}) {
  const res = await worker.fetch(
    new Request(ORIGIN + route, {
      method,
      headers: {
        Origin: ORIGIN,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env
  );
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* HTML/none */
  }
  return { status: res.status, data };
}

function generalCase(clientId, index) {
  return {
    subject: `قضية عامة ${index}`,
    type: 'مدني',
    client_id: clientId,
    venue_type: 'first',
  };
}

function arbitrationCase(index) {
  return {
    subject: `نزاع تحكيم ${index}`,
    applicable_law: 'القانون اليمني',
    request_date: '2026-01-05',
    parties: [
      { side: 'CL', name: `شركة الأمل ${index}` },
      { side: 'RE', name: `مؤسسة البناء ${index}` },
    ],
    agreement: {
      type: 'شرط تحكيم مدرج بعقد',
      date: '2026-01-02',
      author: 'الطرفان',
      file_key: `uploads/trial/arb-${index}.pdf`,
      file_name: `اتفاق-${index}.pdf`,
    },
    tribunal_type: 'محكم فرد',
    deadline_months: 6,
    deadline_start: '2026-01-05',
  };
}

function estateCase(index) {
  return {
    subject: `قسمة تركة ${index}`,
    request_date: '2026-02-01',
    deceased: { name: `المورث ${index}`, death_date: '2026-01-10' },
    heirs: HEIRS,
    assets: [{ title: 'أرض', area: 1, unit: 'قصبة عشاري', value: 100000 }],
  };
}

test('حد الثمانية يمنع القضية التاسعة في التحكيم والتركات أيضًا', { timeout: 120000 }, async () => {
  const { dir, env } = makeEnv();
  try {
    await ensureSchema(env);
    const setup = await call(env, 'POST', '/api/auth/setup', {
      body: { username: 'trial_all_admin', password: 'Trial-All!2026', full_name: 'مدير التجربة' },
    });
    assert.equal(setup.status, 200, JSON.stringify(setup.data));
    const login = await call(env, 'POST', '/api/auth/login', {
      body: { username: 'trial_all_admin', password: 'Trial-All!2026', device: true },
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const token = login.data.token;

    const client = await call(env, 'POST', '/api/clients', {
      token,
      body: { name: 'موكل التجربة الشاملة', phone: '0910000000' },
    });
    assert.ok([200, 201].includes(client.status), JSON.stringify(client.data));
    const clientId = client.data.item?.id || client.data.id;
    assert.ok(clientId);

    /* 2 قضايا عامة + 3 تحكيم + 3 تركات = 8 معاملات */
    for (let index = 1; index <= 2; index += 1) {
      const created = await call(env, 'POST', '/api/cases', {
        token,
        body: generalCase(clientId, index),
      });
      assert.ok([200, 201].includes(created.status), `القضية العامة ${index}: ${JSON.stringify(created.data)}`);
    }
    for (let index = 1; index <= 3; index += 1) {
      const created = await call(env, 'POST', '/api/arb/cases', {
        token,
        body: arbitrationCase(index),
      });
      assert.equal(created.status, 201, `التحكيم ${index}: ${JSON.stringify(created.data)}`);
    }
    for (let index = 1; index <= 3; index += 1) {
      const created = await call(env, 'POST', '/api/est/cases', {
        token,
        body: estateCase(index),
      });
      assert.equal(created.status, 201, `التركة ${index}: ${JSON.stringify(created.data)}`);
    }

    const count = async () => {
      const row = await env.DB.prepare(
        `SELECT (SELECT COUNT(*) FROM cases) + (SELECT COUNT(*) FROM arb_cases) + (SELECT COUNT(*) FROM est_cases) AS n`
      ).first();
      return Number(row?.n) || 0;
    };
    assert.equal(await count(), 8, 'يجب أن تكتمل الثمانية قبل اختبار المنع');

    const ninthArbitration = await call(env, 'POST', '/api/arb/cases', {
      token,
      body: arbitrationCase(9),
    });
    assert.equal(ninthArbitration.status, 403, JSON.stringify(ninthArbitration.data));
    assert.equal(ninthArbitration.data.code, 'TRIAL_LIMIT');
    assert.equal(await count(), 8, 'طلب التحكيم التاسع لم يُنشئ صفًا');

    const ninthEstate = await call(env, 'POST', '/api/est/cases', {
      token,
      body: estateCase(9),
    });
    assert.equal(ninthEstate.status, 403, JSON.stringify(ninthEstate.data));
    assert.equal(ninthEstate.data.code, 'TRIAL_LIMIT');
    assert.equal(await count(), 8, 'طلب التركة التاسع لم يُنشئ صفًا');

    const arbList = await call(env, 'GET', '/api/arb/cases', { token });
    assert.equal(arbList.status, 200);
    assert.equal(arbList.data.total, 3, 'ملفات التحكيم السابقة تبقى متاحة');
    const estList = await call(env, 'GET', '/api/est/cases', { token });
    assert.equal(estList.status, 200, JSON.stringify(estList.data));
    assert.equal((estList.data.cases || []).length, 3, 'ملفات التركات السابقة تبقى متاحة');
  } finally {
    try {
      env.DB.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows lock */
    }
  }
});
