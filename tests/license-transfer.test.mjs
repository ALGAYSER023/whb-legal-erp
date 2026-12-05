/**
 * R-21: نقل الترخيص إلى جهاز جديد.
 *
 * يثبت أن شهادة الإخلاء:
 *   - تُوقَّع بمفتاح Ed25519 خاص بالجهاز وتُتحقَّق بمفتاحها العام،
 *   - تحمل رقم الترخيص ورقم الجهاز المراد تحريره،
 *   - تُلغي ربط الجهاز الحالي (ملف الترخيص يُرفَع ولا يبقى صالحًا)،
 *   - تُسجَّل محليًا ببصمة SHA-256 قابلة للمراجعة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LicenseManager, verifyTransferCertificate } from '../server/license.js';
import { encodeLicense } from '../server/license-format.js';

const HARDWARE_ID = 'WHB-0000-0000-0000-0000-0002';

function makeKeyStore() {
  const values = new Map();
  return {
    values,
    get: (name) => values.get(name) || null,
    set: (name, value) => values.set(name, value),
    delete: (name) => values.delete(name),
    kind: 'test',
    description: 'مخزن اختبار',
  };
}

test('شهادة الإخلاء موقّعة وصالحة وتحرّر الترخيص المحلي', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-transfer-'));
  const previousKeyFile = process.env.WHB_LICENSE_PUBLIC_KEY_FILE;
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicPem = path.join(dir, 'license-public.pem');
  fs.writeFileSync(publicPem, publicKey.export({ type: 'spki', format: 'pem' }));
  process.env.WHB_LICENSE_PUBLIC_KEY_FILE = publicPem;
  try {
    const licenseKey = encodeLicense(
      {
        v: 1,
        key_id: 'whb-legal-v1',
        license_id: 'LIC-TRANSFER-0001',
        office: 'مكتب النقل للمحاماة',
        hardware_id: HARDWARE_ID,
        issued_at: '2026-01-01T00:00:00.000Z',
        expires_at: null,
        max_users: 5,
      },
      privateKey.export({ type: 'pkcs8', format: 'pem' })
    );

    const keyStore = makeKeyStore();
    const manager = new LicenseManager({ dataDir: dir, hardwareId: HARDWARE_ID, keyStore });
    manager.activate(licenseKey);
    assert.equal(manager.getStatus().licensed, true);
    assert.equal(
      manager.getStatus().device_name,
      os.hostname(),
      'نافذة التفعيل يجب أن تعرض اسم جهاز سطح المكتب الحقيقي'
    );

    const result = manager.releaseDevice({ reason: 'تغيير اللابتوب' });
    assert.ok(result.certificate.startsWith('WHBT1.'));

    const payload = verifyTransferCertificate(result.certificate);
    assert.equal(payload.license_id, 'LIC-TRANSFER-0001');
    assert.equal(payload.hardware_id, HARDWARE_ID);
    assert.equal(payload.reason, 'تغيير اللابتوب');
    assert.equal(payload.office, 'مكتب النقل للمحاماة');

    // توقيع معدَّل يُرفض — نطمس بايتًا فعليًا في التوقيع (لا حرف base64،
    // لأن بتات الحشو قد تُنتج التوقيع نفسه بعد فك الترميز)
    const [prefix, payloadPart, signaturePart] = result.certificate.split('.');
    const signature = Buffer.from(signaturePart, 'base64url');
    signature[0] ^= 0xff;
    const tampered = `${prefix}.${payloadPart}.${signature.toString('base64url')}`;
    assert.throws(() => verifyTransferCertificate(tampered), /توقيع شهادة الإخلاء غير صالح/);

    // الجهاز لم يبقَ مرخّصًا، ولا يبقى ملف license.key صالح في مكانه
    assert.equal(manager.getStatus().licensed, false);
    assert.equal(fs.existsSync(path.join(dir, 'license.key')), false);
    assert.ok(
      fs.readdirSync(dir).some((name) => name.startsWith('license.key.released-')),
      'لم يُحفظ ملف الترخيص المحرَّر للمراجعة'
    );

    // السجل المحلي يحمل البصمة والشهادة بلا أسرار
    const transfers = manager.listTransfers();
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0].license_id, 'LIC-TRANSFER-0001');
    assert.equal(transfers[0].sha256.length, 64);
    const stored = JSON.parse(
      fs.readFileSync(path.join(dir, 'licenses', transfers[0].file), 'utf8')
    );
    assert.equal(stored.certificate, result.certificate);

    // مفتاح التوقيع في مخزن المفاتيح لا في مجلد البيانات
    assert.ok(keyStore.values.get('license-transfer-signing-key'));
    assert.equal(fs.existsSync(path.join(dir, 'licenses', '.transfer-signing.key')), false);
  } finally {
    if (previousKeyFile === undefined) delete process.env.WHB_LICENSE_PUBLIC_KEY_FILE;
    else process.env.WHB_LICENSE_PUBLIC_KEY_FILE = previousKeyFile;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('لا يمكن إصدار شهادة إخلاء بلا ترخيص صالح', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-transfer-none-'));
  try {
    const manager = new LicenseManager({ dataDir: dir, hardwareId: HARDWARE_ID, keyStore: makeKeyStore() });
    assert.throws(() => manager.releaseDevice(), /لا يوجد ترخيص/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
