/**
 * أول تشغيل على جهاز جديد: تدوير المفتاح الأجنبي بلا إيقاف الخادم، وثبات
 * المفتاح في الإقلاع التالي، وخلو حزمة التثبيت من المفاتيح والبصمة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CryptoBox, openOrCreateCryptoBox, wrapKeyMaterial } from '../server/crypto.js';

const require = createRequire(import.meta.url);
const afterPack = require('../scripts/after-pack-check.cjs');

const HW_A = 'WHB-AAAA-AAAA-AAAA-AAAA-AAAA';
const HW_B = 'WHB-BBBB-BBBB-BBBB-BBBB-BBBB';
const quiet = { error() {} };

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whb-first-run-'));
}

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    description: 'test',
    get: (name) => (data.has(name) ? data.get(name) : null),
    set: (name, value) => data.set(name, String(value)),
    delete: (name) => data.delete(name),
    dump: () => Object.fromEntries(data),
  };
}

test('جهاز جديد: ملف مفتاح لجهاز آخر يُؤرشف ويُولَّد مفتاح جديد ثابت', () => {
  const oldDir = tempDir();
  const oldBox = new CryptoBox({ keyFile: path.join(oldDir, 'encryption.key'), hardwareId: HW_A });
  const oldKey = Buffer.from(oldBox.key);
  assert.ok(fs.existsSync(path.join(oldDir, 'encryption.key')));
  assert.ok(fs.existsSync(path.join(oldDir, 'system.secret')), 'سر النظام يُحفظ مع المفتاح');

  const newDir = tempDir();
  for (const name of ['encryption.key', 'system.secret']) {
    fs.copyFileSync(path.join(oldDir, name), path.join(newDir, name));
  }
  const keyFile = path.join(newDir, 'encryption.key');
  const systemSecretFile = path.join(newDir, 'system.secret');

  const box = openOrCreateCryptoBox({ keyFile, systemSecretFile, hardwareId: HW_B, log: quiet });
  assert.equal(box.hardwareId, HW_B);
  assert.notDeepEqual(Buffer.from(box.key), oldKey, 'المفتاح القديم لا يُستخدم على الجهاز الجديد');

  const archived = fs.readdirSync(path.join(newDir, 'archive'));
  assert.ok(archived.some((name) => name.startsWith('encryption.key.')), 'المفتاح القديم محفوظ في الأرشيف');
  assert.ok(archived.some((name) => name.startsWith('system.secret.')), 'السر القديم محفوظ في الأرشيف');

  const plain = Buffer.from('محضر جلسة — اختبار');
  assert.deepEqual(box.decrypt(box.encrypt(plain)), plain);

  const again = openOrCreateCryptoBox({ keyFile, systemSecretFile, hardwareId: HW_B, log: quiet });
  assert.deepEqual(Buffer.from(again.key), Buffer.from(box.key), 'لا يتغير المفتاح في الإقلاع التالي');
});

test('جهاز جديد بلا ملفات: مفتاح وسر يُنشآن ويبقيان بعد إعادة التشغيل', () => {
  const dir = tempDir();
  const keyFile = path.join(dir, 'encryption.key');
  const systemSecretFile = path.join(dir, 'system.secret');
  const first = openOrCreateCryptoBox({ keyFile, systemSecretFile, hardwareId: HW_A, log: quiet });
  assert.ok(fs.existsSync(keyFile));
  assert.ok(fs.existsSync(systemSecretFile));
  const second = openOrCreateCryptoBox({ keyFile, systemSecretFile, hardwareId: HW_A, log: quiet });
  assert.deepEqual(Buffer.from(second.key), Buffer.from(first.key));
});

test('مخزن مفاتيح فيه مفتاح جهاز آخر: يُستبدل ولا يتكرر الخطأ', () => {
  const dir = tempDir();
  const foreignSecret = crypto.randomBytes(32);
  const store = memoryStore({
    'system-secret': foreignSecret.toString('base64'),
    'encryption-key': wrapKeyMaterial(crypto.randomBytes(32), { secret: foreignSecret, hardwareId: HW_A }),
  });
  const keyFile = path.join(dir, 'encryption.key');
  const box = openOrCreateCryptoBox({ keyStore: store, keyFile, hardwareId: HW_B, log: quiet });
  assert.ok(!fs.existsSync(keyFile), 'المفتاح يُحفظ في المخزن لا في ملف');

  const stored = store.get('encryption-key');
  const again = openOrCreateCryptoBox({ keyStore: store, keyFile, hardwareId: HW_B, log: quiet });
  assert.deepEqual(Buffer.from(again.key), Buffer.from(box.key));
  assert.equal(store.get('encryption-key'), stored, 'المدخل الأجنبي استُبدل فلا يتجدد المفتاح كل إقلاع');
});

test('مفتاح ملف سليم مع مخزن أجنبي: يُعتمد المفتاح الحالي بلا فقد بيانات', () => {
  const dir = tempDir();
  const keyFile = path.join(dir, 'encryption.key');
  const current = new CryptoBox({ keyFile, hardwareId: HW_B });
  const foreignSecret = crypto.randomBytes(32);
  const store = memoryStore({
    'system-secret': foreignSecret.toString('base64'),
    'encryption-key': wrapKeyMaterial(crypto.randomBytes(32), { secret: foreignSecret, hardwareId: HW_A }),
  });
  const box = openOrCreateCryptoBox({ keyStore: store, keyFile, hardwareId: HW_B, log: quiet });
  assert.deepEqual(Buffer.from(box.key), Buffer.from(current.key));
});

test('فحص حزمة التثبيت يرفض ويحذف ملفات المفاتيح والبيانات', async () => {
  const root = tempDir();
  const appDir = path.join(root, 'resources', 'app');
  fs.mkdirSync(path.join(appDir, 'server'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'server', 'index.js'), '// app');
  const clean = { appOutDir: root };

  await assert.doesNotReject(afterPack(clean));

  fs.mkdirSync(path.join(appDir, 'data', 'keys'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'data', 'keys', 'encryption.key'), 'x');
  fs.writeFileSync(path.join(appDir, 'server', '.hardware-id'), 'x');
  await assert.rejects(afterPack(clean), /مفاتيح|بيانات/);
  assert.ok(!fs.existsSync(path.join(appDir, 'data')));
  assert.ok(!fs.existsSync(path.join(appDir, 'server', '.hardware-id')));
});
