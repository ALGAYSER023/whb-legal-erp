/**
 * التفعيل دون إنترنت: التحقق بمفتاح عام عبر WebCrypto، وربط الجهاز،
 * والانتهاء، وفترة التجربة سبعة أيام — نفس المنطق الذي يعمل في APK.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PUBLIC_KEY_PEM,
  TRIAL_DAYS,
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

test('فترة التجربة سبعة أيام ثم تُقفل بالتفعيل المطلوب', async () => {
  const start = new Date('2026-04-01T08:00:00Z');

  const fresh = await offlineLicenseStatus({ hardwareId: DEVICE, trialStartedAt: start.toISOString(), now: start });
  assert.equal(fresh.licensed, true);
  assert.equal(fresh.trial, true);
  assert.equal(fresh.trial_days_left, TRIAL_DAYS);
  assert.match(fresh.message, /فترة تجربة/);

  const thirdDay = await offlineLicenseStatus({
    hardwareId: DEVICE,
    trialStartedAt: start.toISOString(),
    now: new Date('2026-04-03T12:00:00Z'),
  });
  assert.equal(thirdDay.licensed, true);
  assert.equal(thirdDay.trial_days_left, TRIAL_DAYS - 2);

  const ended = await offlineLicenseStatus({
    hardwareId: DEVICE,
    trialStartedAt: start.toISOString(),
    now: new Date('2026-04-09T00:00:00Z'),
  });
  assert.equal(ended.licensed, false);
  assert.equal(ended.reason, 'TRIAL_EXPIRED');
  assert.match(ended.message, /انتهت فترة التجربة/);
});
