/**
 * قسم التوثيق والمحررات: إنشاء وترقيم وبحث وطباعة، واشتراكه في حد التجربة
 * مع القضايا (8 معاملات) عبر الـAPI نفسه.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import worker, { ensureSchema } from '../worker/index.js';

const ORIGIN = 'http://localhost';

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-notary-'));
  const files = new Map();
  const env = {
    DB: new LocalD1(path.join(dir, 'notary.db')),
    FILES: {
      put: async (key, value) => files.set(key, value),
      get: async (key) => files.get(key) || null,
      head: async (key) => (files.has(key) ? { size: 0 } : null),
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
    /* html */
  }
  return { status: res.status, data, text };
}

test('التوثيق: صفة مهنية، ترقيم، بحث، طباعة، وحد تجربة موحد', { timeout: 120000 }, async () => {
  const { dir, env } = makeEnv();
  try {
    await ensureSchema(env);
    await call(env, 'POST', '/api/auth/setup', {
      body: {
        username: 'notary_admin',
        password: 'Notary-Test!2026',
        full_name: 'أمين شرعي',
        profession: 'notary',
        office_name: 'مكتب التوثيق الشرعي',
        manager_name: 'عبد الله الشرعي',
        notary_register: 'REG-9',
        notary_area: 'صنعاء — السبعين',
      },
    });
    const login = await call(env, 'POST', '/api/auth/login', {
      body: { username: 'notary_admin', password: 'Notary-Test!2026', device: true },
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const token = login.data.token;

    const boot = await call(env, 'GET', '/api/bootstrap', { token });
    assert.equal(boot.data.settings.profession, 'notary', 'الصفة المختارة في التهيئة تُحفظ');
    assert.equal(boot.data.settings.notary_register, 'REG-9');
    assert.equal(boot.data.settings.notary_area, 'صنعاء — السبعين');
    assert.equal(boot.data.settings.manager_name, 'عبد الله الشرعي');

    const templates = await call(env, 'GET', '/api/notary/templates', { token });
    assert.equal(templates.status, 200);
    assert.equal(templates.data.templates.length, 6);

    const first = await call(env, 'POST', '/api/notary', {
      token,
      body: {
        category: 'deed',
        doc_type: 'بصيرة بيع عقار',
        doc_date: '2026-12-01',
        party_a_name: 'بائع أول',
        party_b_name: 'مشتري أول',
        property_desc: 'بيت في القرية',
        area_value: 120,
        area_unit: 'متر',
        amount: 5000000,
        witnesses: 'شاهد أول، شاهد ثان',
      },
    });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.match(first.data.item.doc_number, /^و-[٠-٩]{4}-٠٠٠١$/);
    assert.equal(first.data.item.locked, 0, 'المحرر بلا نسخة ضوئية لا يُقفل');

    const marriage = await call(env, 'POST', '/api/notary', {
      token,
      body: {
        category: 'marriage',
        doc_type: 'عقد زواج',
        doc_date: '2026-12-02',
        husband_name: 'الزوج',
        wife_name: 'الزوجة',
        guardian_name: 'الولي',
        mahr_advance: 100000,
        mahr_deferred: 200000,
        witnesses: 'شاهد أول، شاهد ثان',
        file_key: 'notary/contract-1.png',
        file_name: 'عقد-زواج.png',
        file_mime: 'image/png',
        file_size: 2048,
      },
    });
    assert.equal(marriage.status, 201, JSON.stringify(marriage.data));
    assert.equal(marriage.data.item.locked, 1, 'المحرر ذو النسخة الضوئية يُقفل للقراءة فقط');
    const lockedEdit = await call(env, 'PATCH', `/api/notary/${marriage.data.item.id}`, {
      token,
      body: { notes: 'محاولة تعديل' },
    });
    assert.equal(lockedEdit.status, 423);

    for (let i = 3; i <= 8; i += 1) {
      const res = await call(env, 'POST', '/api/notary', {
        token,
        body: { category: 'deed', doc_type: 'وكالة شرعية', doc_date: '2026-12-03', party_a_name: `موكّل ${i}` },
      });
      assert.equal(res.status, 201, `المحرر ${i}: ${JSON.stringify(res.data)}`);
    }

    const ninth = await call(env, 'POST', '/api/notary', {
      token,
      body: { category: 'deed', doc_type: 'مخالصة', doc_date: '2026-12-04' },
    });
    assert.equal(ninth.status, 403);
    assert.equal(ninth.data.code, 'TRIAL_LIMIT');

    const search = await call(env, 'GET', '/api/notary?q=%D8%A8%D8%A7%D8%A6%D8%B9', { token });
    assert.equal(search.status, 200);
    assert.equal(search.data.items.length, 1);
    assert.equal(search.data.counts.deed, 7);
    assert.equal(search.data.counts.marriage, 1);

    const print = await call(env, 'GET', `/api/notary/${first.data.item.id}/print`, { token });
    assert.equal(print.status, 200);
    assert.match(print.text, /بصيرة بيع عقار/);
    assert.match(
      print.text,
      /الأمين الشرعي \/ عبد الله الشرعي — رقم القيد\/الترخيص: REG-9 — المنطقة\/العزلة: صنعاء — السبعين/
    );

    const blank = await call(env, 'GET', '/api/notary/templates/sale-deed/print', { token });
    assert.equal(blank.status, 200);
    assert.match(blank.text, /بصيرة بيع عقار/);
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
