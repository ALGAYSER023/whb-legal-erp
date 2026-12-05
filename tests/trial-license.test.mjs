/**
 * النسخة التجريبية العملية: 8 قضايا مجانية عبر الـAPI نفسه، والقضية
 * التاسعة تُرفض برمز TRIAL_LIMIT مع بقاء البيانات متاحة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { LicenseManager } from '../server/license.js';
import worker, { ensureSchema } from '../worker/index.js';

const ORIGIN = 'http://localhost';

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-trial-'));
  const db = new LocalD1(path.join(dir, 'trial.db'));
  const files = new Map();
  const env = {
    DB: db,
    FILES: {
      put: async (key, value) => {
        files.set(key, value);
      },
      get: async (key) => files.get(key) || null,
      head: async (key) => (files.has(key) ? { size: 0 } : null),
      delete: async (key) => files.delete(key),
      list: async () => ({ objects: [] }),
    },
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { trial: true, trial_limit: 8, office: '' },
  };
  return { dir, db, env, license: new LicenseManager({ dataDir: dir }) };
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
    /* نص */
  }
  return { status: res.status, data };
}

test('ثماني قضايا مجانية ثم منع القضية التاسعة مع بقاء النظام مفتوحًا', { timeout: 120000 }, async () => {
  const { dir, db, env, license } = makeEnv();
  try {
    await ensureSchema(env);

    const setup = await call(env, 'POST', '/api/auth/setup', {
      body: { username: 'trial_admin', password: 'Trial-Test!2026', full_name: 'مدير التجربة' },
    });
    assert.equal(setup.status, 200, JSON.stringify(setup.data));
    const login = await call(env, 'POST', '/api/auth/login', {
      body: { username: 'trial_admin', password: 'Trial-Test!2026', device: true },
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const token = login.data.token;
    assert.ok(token);

    const client = await call(env, 'POST', '/api/clients', {
      token,
      body: { name: 'موكل التجربة', phone: '0910000000' },
    });
    assert.ok([200, 201].includes(client.status), JSON.stringify(client.data));
    const clientId = client.data.item?.id || client.data.id;
    assert.ok(clientId);

    const countCases = async () => {
      const row = await db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM cases) + (SELECT COUNT(*) FROM arb_cases) + (SELECT COUNT(*) FROM est_cases) AS n`
        )
        .first();
      return Number(row?.n) || 0;
    };

    const first = license.getStatus(0, await countCases());
    assert.equal(first.trial, true);
    assert.equal(first.free_cases_limit, 8);
    assert.equal(first.free_cases_left, 8);
    assert.equal(first.can_create_case, true);

    for (let index = 1; index <= 8; index += 1) {
      const created = await call(env, 'POST', '/api/cases', {
        token,
        body: {
          subject: `قضية تجربة ${index}`,
          type: 'مدني',
          client_id: clientId,
          venue_type: 'first',
        },
      });
      assert.ok([200, 201].includes(created.status), `القضية ${index}: ${JSON.stringify(created.data)}`);
    }

    const ninth = await call(env, 'POST', '/api/cases', {
      token,
      body: {
        subject: 'القضية التاسعة',
        type: 'مدني',
        client_id: clientId,
        venue_type: 'first',
      },
    });
    assert.equal(ninth.status, 403);
    assert.equal(ninth.data.code, 'TRIAL_LIMIT');
    assert.equal(ninth.data.trial.limit, 8);

    const after = license.getStatus(0, await countCases());
    assert.equal(after.licensed, true, 'النظام يبقى مفتوحًا بعد الحد');
    assert.equal(after.free_cases_used, 8);
    assert.equal(after.free_cases_left, 0);
    assert.equal(after.can_create_case, false);

    const list = await call(env, 'GET', '/api/cases', { token });
    assert.equal(list.status, 200);
    assert.equal(list.data.total, 8, 'القضايا الثماني تبقى متاحة للاطلاع');
  } finally {
    try {
      db.close();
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
