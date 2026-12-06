/**
 * حزمة استعادة مفتاح التشفير: التفاف/فك المفتاح، رفض كلمة المرور الخاطئة
 * والعبث، وحالة تنبيه التصدير.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createKeyRecoveryBundle,
  keyFingerprint,
  openKeyRecoveryBundle,
  recoveryStatus,
  verifySampleDocuments,
  writeRecoveryMarker,
} from '../server/key-recovery.js';
import { LocalBucket } from '../server/files.js';
import { CryptoBox } from '../server/crypto.js';

const password = 'Master-Recovery-2026!';
const key = crypto.randomBytes(32);
const dirs = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-key-recovery-'));
  dirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

test('الحزمة تعيد المفتاح نفسه ولا تكشفه خامًا', () => {
  const bundle = createKeyRecoveryBundle(key, password);
  assert.equal(bundle.format, 'whb-encryption-key-recovery');
  assert.equal(bundle.key_fingerprint, keyFingerprint(key));
  assert.equal(bundle.kdf.name, 'PBKDF2-SHA256');
  assert.ok(bundle.kdf.iterations >= 600_000);
  assert.ok(!JSON.stringify(bundle).includes(key.toString('base64')));
  assert.ok(!JSON.stringify(bundle).includes(key.toString('hex')));

  const opened = openKeyRecoveryBundle(JSON.stringify(bundle), password);
  assert.deepEqual(opened.key, key);
  assert.equal(opened.fingerprint, keyFingerprint(key));
});

test('كلمة المرور الخاطئة لا تفتح الحزمة', () => {
  const bundle = createKeyRecoveryBundle(key, password);
  assert.throws(
    () => openKeyRecoveryBundle(bundle, 'Master-Recovery-2025!'),
    /كلمة مرور الاستعادة غير صحيحة/
  );
});

test('العبث ببيانات التشفير يُرفض', () => {
  const bundle = createKeyRecoveryBundle(key, password);
  const bytes = Buffer.from(bundle.cipher.data, 'base64');
  bytes[0] ^= 1;
  bundle.cipher.data = bytes.toString('base64');
  assert.throws(() => openKeyRecoveryBundle(bundle, password), /تالفة|غير صحيحة/);
});

test('فحص عينة المستندات يرفض مفتاحًا غير مطابق', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'storage');
  const bucket = new LocalBucket(root, { cryptoBox: new CryptoBox({ key }) });
  await bucket.put('uploads/contract.txt', Buffer.from('عقد سري — عينة فحص'));

  const good = await verifySampleDocuments(bucket);
  assert.equal(good.checked, 1);
  assert.equal(good.encrypted_checked, 1);
  assert.equal(good.ok, true);
  assert.equal(good.key_verified, true);

  const wrongKeyBucket = new LocalBucket(root, {
    cryptoBox: new CryptoBox({ key: crypto.randomBytes(32) }),
  });
  const bad = await verifySampleDocuments(wrongKeyBucket);
  assert.equal(bad.ok, false);
  assert.equal(bad.key_verified, false);
  assert.equal(bad.encrypted_checked, 1);
});

test('حالة التصدير تتبع بصمة المفتاح الحالي', async () => {
  const dir = tempDir();
  const before = await recoveryStatus(dir, keyFingerprint(key));
  assert.equal(before.needs_export, true);
  assert.equal(before.exported, false);

  await writeRecoveryMarker(dir, {
    version: 1,
    fingerprint: keyFingerprint(key),
    exported_at: new Date().toISOString(),
    kdf: { name: 'PBKDF2-SHA256', iterations: 600_000 },
  });
  const after = await recoveryStatus(dir, keyFingerprint(key));
  assert.equal(after.exported, true);
  assert.equal(after.needs_export, false);

  const rotated = await recoveryStatus(dir, keyFingerprint(crypto.randomBytes(32)));
  assert.equal(rotated.exported, false);
  assert.equal(rotated.needs_export, true);
});
