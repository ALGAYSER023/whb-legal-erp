/**
 * التفعيل دون إنترنت: التحقق بمفتاح عام عبر WebCrypto، وربط الجهاز،
 * والانتهاء، وتجربة عملية تلقائية بثماني قضايا — نفس منطق APK.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PUBLIC_KEY_PEM,
  TRIAL_CASES,
  isHardwareId,
  normalizeHardwareId,
  offlineLicenseStatus,
  verifyLicense,
  licenseExpiry,
} from '../shared/offline-license.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEVICE = 'WHB-1111-2222-3333-4444-5555';
const OTHER = 'WHB-9999-8888-7777-6666-5555';

function makeKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

function sign(payload, privateKey) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = crypto.sign('sha256', body, privateKey);
  return `WHB1.${body.toString('base64url')}.${signature.toString('base64url')}`;
}

function payload(overrides = {}) {
  return {
    v: 1,
    key_id: 'whb-legal-v1',
    license_id: 'LIC-TEST-0001',
    office: 'مكتب اختبار الترخيص',
    hardware_id: DEVICE,
    issued_at: '2026-01-01',
    expires_at: null,
    max_users: 5,
    ...overrides,
  };
}

test('المفتاح العام في التطبيق هو نفسه مفتاح الخادم', () => {
  const server = fs
    .readFileSync(path.join(ROOT, 'server', 'license-public.pem'), 'utf8')
    .replace(/\r\n/g, '\n')
    .trim();
  assert.equal(PUBLIC_KEY_PEM.trim(), server);
});

test('صيغة كود الجهاز وتطبيع الإدخال', () => {
  assert.equal(normalizeHardwareId('whb 1111 2222 3333 4444 5555'), DEVICE);
  assert.equal(normalizeHardwareId('11112222333344445555'), DEVICE);
  assert.ok(isHardwareId(DEVICE));
  assert.equal(isHardwareId('WHB-1111-2222'), false);
  assert.equal(isHardwareId('WHB-1111-2222-3333-4444-GGGG'), false);
});

test('ترخيص موقع صالح يعمل دون إنترنت ويُربط بالجهاز', async () => {
  const { publicKey, privateKey } = makeKeys();
  const key = sign(payload(), privateKey);

  const checked = await verifyLicense(key, { hardwareId: DEVICE, publicKeyPem: publicKey });
  assert.equal(checked.ok, true, checked.message);
  assert.equal(checked.payload.office, 'مكتب اختبار الترخيص');
  assert.equal(checked.payload.hardware_id, DEVICE);

  const status = await offlineLicenseStatus({
    key,
    hardwareId: DEVICE,
    deviceName: 'Samsung SM-A155',
    publicKeyPem: publicKey,
    now: new Date('2026-06-01T10:00:00Z'),
  });
  assert.equal(status.licensed, true);
  assert.equal(status.perpetual, true);
  assert.equal(status.device_name, 'Samsung SM-A155');
  assert.equal(status.trial, false);
  assert.equal(status.office, 'مكتب اختبار الترخيص');
});

test('كود جهاز آخر وتوقيع معدّل وانتهاء الصلاحية تُرفض', async () => {
  const { publicKey, privateKey } = makeKeys();
  const key = sign(payload(), privateKey);

  const foreign = await verifyLicense(key, { hardwareId: OTHER, publicKeyPem: publicKey });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.reason, 'HARDWARE_MISMATCH');
  assert.match(foreign.message, /جهاز آخر/);

  const tampered = key.slice(0, -4) + 'AAAA';
  const bad = await verifyLicense(tampered, { hardwareId: DEVICE, publicKeyPem: publicKey });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'INVALID');

  const expiring = sign(payload({ expires_at: '2026-02-01' }), privateKey);
  const expired = await offlineLicenseStatus({
    key: expiring,
    hardwareId: DEVICE,
    publicKeyPem: publicKey,
    now: new Date('2026-03-01T00:00:00Z'),
  });
  assert.equal(expired.licensed, false);
  assert.equal(expired.reason, 'EXPIRED');
  assert.ok(licenseExpiry(expiring && { expires_at: '2026-02-01' }) instanceof Date);
});

test('التجربة تبدأ تلقائيًا من أول تشغيل بلا شاشة تفعيل', async () => {
  const fresh = await offlineLicenseStatus({ hardwareId: DEVICE, caseCount: 0 });
  assert.equal(fresh.licensed, true);
  assert.equal(fresh.trial, true);
  assert.equal(fresh.activation_required, false);
  assert.equal(fresh.trial_days_left, null);
  assert.equal(fresh.trial_expired, false);
  assert.equal(fresh.free_cases_limit, TRIAL_CASES);
  assert.equal(fresh.free_cases_left, TRIAL_CASES);
  assert.equal(fresh.can_create_case, true);
  assert.match(fresh.message, /نسخة تجريبية مجانية/);
});

test('التجربة ثماني معاملات فقط ثم تمنع الجديد وتبقي البيانات', async () => {
  const trialStartedAt = new Date('2026-06-01T08:00:00Z').toISOString();
  const almost = await offlineLicenseStatus({
    hardwareId: DEVICE,
    caseCount: 7,
    trialStartedAt,
    now: new Date('2026-06-03T08:00:00Z'),
  });
  assert.equal(almost.licensed, true);
  assert.equal(almost.free_cases_left, 1);
  assert.equal(almost.can_create_case, true);

  const ended = await offlineLicenseStatus({
    hardwareId: DEVICE,
    caseCount: 8,
    trialStartedAt,
    now: new Date('2026-06-03T08:00:00Z'),
  });
  assert.equal(ended.licensed, true, 'البيانات تبقى متاحة بعد استهلاك القضايا');
  assert.equal(ended.free_cases_left, 0);
  assert.equal(ended.can_create_case, false);
  assert.match(ended.message, /انتهت المعاملات المجانية الثمانية/);

  const later = await offlineLicenseStatus({
    hardwareId: DEVICE,
    caseCount: 8,
    trialStartedAt,
    now: new Date('2027-06-08T08:00:01Z'),
  });
  assert.equal(later.licensed, true);
  assert.equal(later.trial_expired, false, 'لا يوجد حد زمني للتجربة');
  assert.equal(later.can_create_case, false);
});

test('عدّاد التجربة يشمل القضايا العامة والتحكيم والتركات والمحررات', async () => {
  const { trialCaseCount } = await import('../worker/trial.js');
  let sql = '';
  const env = {
    DB: {
      prepare(query) {
        sql = query;
        return { first: async () => ({ n: 3 }) };
      },
    },
  };
  assert.equal(await trialCaseCount(env), 3);
  assert.match(sql, /FROM cases/);
  assert.match(sql, /FROM arb_cases/);
  assert.match(sql, /FROM est_cases/);
  assert.match(sql, /FROM notary_docs/);
});

test('بوابة الـAPI تمنع القضية التاسعة وتبقي الثماني مسموحة', async () => {
  const { trialGate } = await import('../worker/trial.js');
  const envWith = (n) => ({
    LICENSE: { trial: true, trial_limit: TRIAL_CASES },
    DB: { prepare: () => ({ first: async () => ({ n }) }) },
  });
  assert.equal(await trialGate(envWith(7)), null, 'القضية الثامنة مسموحة');
  const blocked = await trialGate(envWith(8));
  assert.ok(blocked, 'القضية التاسعة يجب أن تُرفض عند وجود ثماني قضايا');
  assert.equal(blocked.status, 403);
  const body = await blocked.json();
  assert.equal(body.code, 'TRIAL_LIMIT');
  assert.equal(body.trial.limit, TRIAL_CASES);
});
