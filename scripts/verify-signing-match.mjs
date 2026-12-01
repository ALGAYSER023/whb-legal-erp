/**
 * تحقق من تطابق مفتاح التوقيع في admin-tools/license-generator.html
 * مع المفتاح العام الذي يتحقق به الخادم، ثم يولّد مفتاح تفعيل فعليًا
 * بواجهة الأداة نفسها ويتحقق منه بكود الخادم.
 *
 * لا يطبع أي مفتاح خاص — فقط بصمات SHA-256 للمفتاح العام ونتائج منطقية.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeLicense, validateLicensePayload } from '../server/license-format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const fp = (pem) => {
  const der = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex').match(/.{2}/g).join(':').toUpperCase();
};

const html = read('admin-tools/license-generator.html');
const keyBlock = html.match(/<script id="signing-key"[^>]*>([\s\S]*?)<\/script>/);
const coreBlock = html.match(/<script id="license-core">([\s\S]*?)<\/script>/);
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

check('الأداة تحتوي كتلة مفتاح خاص', Boolean(keyBlock));
check('الأداة تحتوي نواة التوقيع license-core', Boolean(coreBlock));

const privatePem = keyBlock[1].trim();
check(
  'المفتاح المضمّن مفتاح خاص صالح للقراءة',
  (() => {
    try {
      crypto.createPrivateKey(privatePem);
      return true;
    } catch {
      return false;
    }
  })(),
  privatePem.includes('BEGIN PRIVATE KEY') ? 'PKCS#8' : 'صيغة أخرى'
);

const embeddedPub = crypto.createPublicKey(privatePem).export({ type: 'spki', format: 'pem' });
const serverPub = fs.readFileSync(path.join(root, 'server/license-public.pem'), 'utf8').trim();

console.log(`\nبصمة المفتاح العام المشتق من الأداة : ${fp(embeddedPub)}`);
console.log(`بصمة المفتاح العام في server/license-public.pem : ${fp(serverPub)}\n`);

const normalized = (pem) =>
  pem
    .replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
check('المفتاح العام المشتق من الأداة == مفتاح الخادم (تطابق تام)', normalized(embeddedPub) === normalized(serverPub));

// نسخ المفتاح العام الأخرى (حِزم البناء) — يجب أن تطابق أيضًا
const copies = [];
const walk = (dir) => {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', '.git', 'android', 'ios'].includes(e.name)) continue;
      walk(p);
    } else if (e.name === 'license-public.pem') copies.push(p);
  }
};
walk(root);
for (const file of copies) {
  const rel = path.relative(root, file);
  const same = normalized(fs.readFileSync(file, 'utf8')) === normalized(serverPub);
  check(`نسخة المفتاح العام: ${rel}`, same, same ? '' : `بصمة مختلفة ${fp(fs.readFileSync(file, 'utf8'))}`);
}

// مفتاح الاختبار المستخدم سابقًا
const testKeyPath = path.join(root, 'scripts/keys/license-private.pem');
if (fs.existsSync(testKeyPath)) {
  const testPub = crypto.createPublicKey(fs.readFileSync(testKeyPath, 'utf8')).export({ type: 'spki', format: 'pem' });
  check('مفتاح الاختبار scripts/keys/license-private.pem يطابق مفتاح الخادم', normalized(testPub) === normalized(serverPub));
} else {
  console.log('INFO  لا يوجد مفتاح اختبار محلي (scripts/keys/license-private.pem)');
}

// تشغيل نواة التوقيع الحقيقية من الأداة
const ctx = {
  console,
  TextEncoder,
  TextDecoder,
  BigInt,
  Uint8Array,
  atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
  btoa: (bin) => Buffer.from(bin, 'binary').toString('base64'),
};
vm.createContext(ctx);
vm.runInContext(coreBlock[1], ctx);
const core = ctx.LicenseCore;
check(
  'نواة التوقيع تُنشئ Signer من المفتاح المضمّن',
  (() => {
    try {
      ctx.signer = core.createSigner(privatePem);
      return typeof ctx.signer.sign === 'function';
    } catch (e) {
      console.log('   سبب الفشل:', e.message);
      return false;
    }
  })()
);

const payloadObj = {
  v: 1,
  key_id: 'whb-legal-v1',
  license_id: 'WHB-TEST-0001',
  office: 'مكتب المحامي وهيب الجمالي',
  hardware_id: 'WHB-1111-2222-3333-4444-5555',
  issued_at: '2026-11-26',
  expires_at: '2027-11-26',
  max_users: 10,
};
const payloadStr = JSON.stringify(payloadObj);

/* الأداة تتوقع كائن الحمولة وتعيد مفتاح التفعيل كاملًا بصيغة WHB1.payload.signature */
let licenseText = null;
try {
  licenseText = ctx.signer.sign(payloadObj);
} catch (e) {
  console.log('   سبب فشل التوقيع:', e.message);
}
check(
  'الأداة تنتج مفتاحًا بصيغة WHB1.<payload>.<signature>',
  typeof licenseText === 'string' && licenseText.split('.').length === 3 && licenseText.startsWith('WHB1.'),
  licenseText ? `${licenseText.length} حرفًا` : ''
);
if (!licenseText) process.exit(1);

// 1) التحقق بمفتاح الخادم مباشرة عبر crypto.verify
const parts = licenseText.replace(/\s+/g, '').split('.');
const directOk = (() => {
  try {
    return crypto.verify('RSA-SHA256', Buffer.from(parts[1], 'base64url'), serverPub, Buffer.from(parts[2], 'base64url'));
  } catch {
    return false;
  }
})();
check('توقيع الأداة يتحقق بمفتاح الخادم عبر crypto.verify', directOk);

// 2) التحقق بكود الخادم الفعلي decodeLicense
let decoded = null;
try {
  decoded = decodeLicense(licenseText);
} catch (e) {
  console.log('   سبب الفشل:', e.message);
}
check('decodeLicense (كود الخادم) قبل مفتاح الأداة', Boolean(decoded));
if (decoded) {
  const same = ['office', 'hardware_id', 'max_users', 'expires_at', 'license_id'].every(
    (k) => String(decoded[k]) === String(payloadObj[k])
  );
  check('الحمولة المفكوكة مطابقة لما وُقّع', same, `hardware_id=${decoded.hardware_id}, max_users=${decoded.max_users}, expires_at=${decoded.expires_at}`);
  check('طول مفتاح التفعيل ضمن حدود الإدخال', licenseText.length < 1200, `${licenseText.length} حرفًا`);
}

// 3) اختبار سلبي: مفتاح معدّل يجب أن يُرفض
const tamperedSig = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
let rejected = false;
try {
  decodeLicense(`WHB1.${parts[1]}.${tamperedSig}`);
} catch {
  rejected = true;
}
check('التوقيع المعدّل يُرفض (التحقق حقيقي لا شكلي)', rejected);

// 4) تحقق بالجزء العام المشتق من المفتاح نفسه (بدل الملف) — يثبت أن الزوج متطابق
const embeddedPubVerify = (() => {
  try {
    return crypto.verify(
      'RSA-SHA256',
      Buffer.from(parts[1], 'base64url'),
      embeddedPub,
      Buffer.from(parts[2], 'base64url')
    );
  } catch {
    return false;
  }
})();
check('التوقيع يتحقق بالمفتاح العام المشتق من المفتاح الخاص داخل الأداة', embeddedPubVerify);

const failed = results.filter((r) => !r.ok);
console.log(`\n=== النتيجة: ${results.length - failed.length}/${results.length} ناجح ===`);
if (failed.length) {
  for (const f of failed) console.log('FAILED:', f.name);
  process.exit(1);
}
