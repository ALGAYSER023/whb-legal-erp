/**
 * محاضر الجلسات والأدوار: السكرتير/أمين السر يرفع لأي قضية، ويُسجّل الاسم
 * والصفة، ويصل إشعار للمدير والمحامي المسؤول. الطالب خارج القضية يُرفض.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, { ensureSchema } from '../worker/index.js';
import { LocalD1 } from '../server/d1.js';

const ORIGIN = 'http://localhost';
const PASSWORD = 'TestPass2026!';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-minutes-roles-'));
const env = {
  DB: new LocalD1(path.join(tmp, 'roles.db')),
  FILES: {
    store: new Map(),
    async put(key, value) {
      this.store.set(key, value);
      return {};
    },
    async get(key) {
      const value = this.store.get(key);
      if (!value) return null;
      return { arrayBuffer: async () => value, httpMetadata: { contentType: 'image/jpeg' } };
    },
    async head(key) {
      return this.store.has(key) ? { size: this.store.get(key).byteLength || 0 } : null;
    },
    async delete() {},
  },
  ASSETS: { fetch: async () => new Response('', { status: 404 }) },
  LICENSE: { maxUsers: 20, office: 'مكتب اختبار المحاضر' },
};

async function jsonCall(method, route, { token, body } = {}) {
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
}

async function login(username) {
  const res = await jsonCall('POST', '/api/auth/login', { body: { username, password: PASSWORD, device: true } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data;
}

async function uploadMinutes(token, hearingId, name = 'minute.jpg') {
  const form = new FormData();
  form.append('file', new Blob([Buffer.from('fake-jpeg')], { type: 'image/jpeg' }), name);
  form.append('decision', 'استمعت المحكمة إلى الدعوى وأجلت النطق بالحكم');
  const res = await worker.fetch(
    new Request(ORIGIN + `/api/hearings/${hearingId}/minutes`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` },
      body: form,
    }),
    env
  );
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

test('رفع المحضر: السكرتير لأي قضية، وتُحفظ الصفة ويُشعر المدير والمحامي', async () => {
  await ensureSchema(env);
  const setup = await jsonCall('POST', '/api/auth/setup', {
    body: { username: 'admin', password: PASSWORD, full_name: 'مدير المكتب' },
  });
  assert.equal(setup.status, 200, JSON.stringify(setup.data));
  const admin = await login('admin');

  for (const [name, username, role] of [
    ['المحامي المسؤول', 'lawyer1', 'lawyer'],
    ['السكرتير', 'clerk1', 'clerk'],
    ['المتدرب', 'trainee1', 'trainee'],
  ]) {
    const res = await jsonCall('POST', '/api/staff', {
      token: admin.token,
      body: { name, username, password: PASSWORD, role },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
  }
  const lawyer = await login('lawyer1');
  const clerk = await login('clerk1');
  const trainee = await login('trainee1');

  const client = await jsonCall('POST', '/api/clients', {
    token: admin.token,
    body: { name: 'موكل المحضر', phone: '770000001' },
  });
  assert.equal(client.status, 201, JSON.stringify(client.data));
  const caseRow = await jsonCall('POST', '/api/cases', {
    token: admin.token,
    body: {
      subject: 'قضية اختبار رفع المحضر',
      type: 'مدني',
      client_id: client.data.item.id,
      assigned_lawyer_id: lawyer.user.id,
      venue_type: 'first',
      venue_governorate: 'sanaa',
      venue_entity: 'محكمة صنعاء الابتدائية',
    },
  });
  assert.equal(caseRow.status, 201, JSON.stringify(caseRow.data));
  const today = new Date().toISOString().slice(0, 10);
  const hearing = await jsonCall('POST', '/api/hearings', {
    token: admin.token,
    body: { case_id: caseRow.data.item.id, date: today, time: '10:00', status: 'مجدولة' },
  });
  assert.equal(hearing.status, 201, JSON.stringify(hearing.data));

  /* السكرتير يرفع محضر قضية ليست مسندة إليه */
  const uploaded = await uploadMinutes(clerk.token, hearing.data.item.id);
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.data));

  const list = await jsonCall('GET', '/api/hearings?limit=10', { token: admin.token });
  assert.equal(list.status, 200);
  const row = (list.data.items || []).find((h) => h.id === hearing.data.item.id);
  assert.equal(row.minutes_uploaded_by, clerk.user.id);
  assert.equal(row.minutes_uploader_role, 'clerk');
  assert.ok(row.minutes_key, 'مفتاح المحضر محفوظ');

  const notifications = await jsonCall('GET', '/api/notifications?limit=20', { token: admin.token });
  assert.equal(notifications.status, 200);
  const texts = (notifications.data.items || []).map((n) => String(n.text || '')).join('\n');
  assert.match(texts, /رُفع بواسطة: السكرتير — أمين سر/);

  const lawyerNotifications = await jsonCall('GET', '/api/notifications?limit=20', { token: lawyer.token });
  assert.equal(lawyerNotifications.status, 200);
  assert.ok(
    (lawyerNotifications.data.items || []).some((n) => /رُفع بواسطة: السكرتير/.test(String(n.text || ''))),
    'المحامي المسؤول يجب أن يصله إشعار الرفع'
  );

  /* السكرتير يرى الجلسات في تطبيق الجوال (وليس ملفات التركة فقط) */
  const mobile = await jsonCall('GET', '/api/mobile', { token: clerk.token });
  assert.equal(mobile.status, 200, JSON.stringify(mobile.data));
  assert.ok((mobile.data.hearings || []).some((h) => h.id === hearing.data.item.id));

  /* المتدرب خارج نطاق القضية لا يرفع */
  const denied = await uploadMinutes(trainee.token, hearing.data.item.id);
  assert.equal(denied.status, 403);

  /* المتدرب المكلّف بقضية يرفع محضرها */
  const traineeCase = await jsonCall('POST', '/api/cases', {
    token: admin.token,
    body: {
      subject: 'قضية المتدرب',
      type: 'مدني',
      client_id: client.data.item.id,
      assigned_lawyer_id: trainee.user.id,
      venue_type: 'first',
      venue_governorate: 'sanaa',
      venue_entity: 'محكمة صنعاء الابتدائية',
    },
  });
  assert.equal(traineeCase.status, 201, JSON.stringify(traineeCase.data));
  const traineeHearing = await jsonCall('POST', '/api/hearings', {
    token: admin.token,
    body: { case_id: traineeCase.data.item.id, date: today, time: '11:00' },
  });
  assert.equal(traineeHearing.status, 201, JSON.stringify(traineeHearing.data));
  const traineeUpload = await uploadMinutes(trainee.token, traineeHearing.data.item.id, 'trainee-minute.jpg');
  assert.equal(traineeUpload.status, 200, JSON.stringify(traineeUpload.data));
});
