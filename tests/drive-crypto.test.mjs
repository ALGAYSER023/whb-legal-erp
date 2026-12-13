import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIVE_ENCRYPTED_SUFFIX,
  decryptForDrive,
  encryptForDrive,
  encryptedDriveName,
} from '../shared/drive-crypto.js';

test('تشفير Drive: الصيغة والاسترجاع بكلمة السر نفسها', async () => {
  const original = new TextEncoder().encode('محضر جلسة تحكيم — سرّي 123');
  const encrypted = await encryptForDrive(original, 'passphrase-strong');
  assert.equal(new TextDecoder().decode(encrypted.subarray(0, 7)), 'WHBDRV1');
  assert.ok(encrypted.length >= original.length + 7 + 16 + 12);

  const plain = await decryptForDrive(encrypted, 'passphrase-strong');
  assert.equal(new TextDecoder().decode(plain), new TextDecoder().decode(original));
});

test('تشفير Drive: كلمة سر خاطئة لا تفتح الملف', async () => {
  const encrypted = await encryptForDrive(new TextEncoder().encode('secret'), 'correct-pass');
  await assert.rejects(() => decryptForDrive(encrypted, 'wrong-pass'));
});

test('تشفير Drive: ملح وIV جديدان في كل مرة', async () => {
  const bytes = new TextEncoder().encode('same content');
  const a = await encryptForDrive(bytes, 'passphrase-strong');
  const b = await encryptForDrive(bytes, 'passphrase-strong');
  assert.notDeepEqual(a.subarray(7, 7 + 16), b.subarray(7, 7 + 16));
  assert.notDeepEqual(a.subarray(7 + 16, 7 + 28), b.subarray(7 + 16, 7 + 28));
});

test('اسم ملف Drive: مشفّر وبلا رموز مسار', () => {
  const name = encryptedDriveName('تقرير/الخبراء:2026.pdf', new Date('2026-12-11T09:30:00Z'));
  assert.ok(name.endsWith(DRIVE_ENCRYPTED_SUFFIX));
  assert.ok(!name.includes('/') && !name.includes(':'));
  assert.match(name, /^2026-12-11-09-30-/);
});

test('تشفير Drive: كلمة سر قصيرة مرفوضة', async () => {
  await assert.rejects(() => encryptForDrive(new Uint8Array([1, 2, 3]), '1234567'));
});
