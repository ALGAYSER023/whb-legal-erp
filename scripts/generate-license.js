#!/usr/bin/env node
/**
 * أداة المطوّر لتوليد مفتاح تفعيل موقّع لمكتب محاماة محدد.
 * لا تُوزَّع مع نسخة العميل: تحتاج المفتاح الخاص scripts/keys/license-private.pem.
 *
 * أمثلة:
 *   node scripts/generate-license.js --hardware "WHB-1A2B-..." --office "مكتب المحامي فلان" \
 *     --expires 2027-12-31 --max-users 6
 *   node scripts/generate-license.js --hardware "WHB-..." --office "مكتب ..." --perpetual --max-users 10 --out license.key
 *
 * الخيارات:
 *   --hardware   رقم الجهاز الظاهر في شاشة التفعيل (إلزامي)
 *   --office     اسم المكتب كما سيظهر في النظام (إلزامي)
 *   --expires    تاريخ انتهاء الاشتراك YYYY-MM-DD
 *   --perpetual  ترخيص دائم (بدل --expires)
 *   --max-users  الحد الأقصى للمستخدمين النشطين (افتراضي 5)
 *   --id         معرف الترخيص (افتراضيًا يُولَّد تلقائيًا)
 *   --key        مسار المفتاح الخاص (أو WHB_LICENSE_PRIVATE_KEY)
 *   --out        حفظ المفتاح في ملف بصلاحية 0600
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeLicense, decodeLicense, validateLicensePayload, KEY_ID } from '../server/license-format.js';
import { isHardwareId } from '../server/hardware-id.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PRIVATE_KEY = path.join(__dirname, 'keys', 'license-private.pem');

function usage(code = 0) {
  const text = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const header = text.slice(text.indexOf('/**') + 3, text.indexOf('*/')).replace(/^ \* ?/gm, '').trim();
  console.log(header);
  process.exit(code);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') usage(0);
    if (!arg.startsWith('--')) throw new Error(`وسيط غير معروف: ${arg}`);
    const [flag, inline] = arg.slice(2).split('=');
    const take = () => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`القيمة مفقودة بعد --${flag}`);
      i += 1;
      return next;
    };
    switch (flag) {
      case 'hardware':
        out.hardware = take();
        break;
      case 'office':
        out.office = take();
        break;
      case 'expires':
        out.expires = take();
        break;
      case 'perpetual':
        out.perpetual = true;
        break;
      case 'max-users':
        out.maxUsers = take();
        break;
      case 'id':
        out.id = take();
        break;
      case 'key':
        out.key = take();
        break;
      case 'out':
        out.out = take();
        break;
      default:
        throw new Error(`وسيط غير معروف: --${flag}`);
    }
  }
  return out;
}

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    fail(e.message);
  }

  const hardware = String(args.hardware || '').trim().toUpperCase();
  const office = String(args.office || '').trim();
  if (!hardware) fail('رقم الجهاز مطلوب: --hardware "WHB-XXXX-XXXX-XXXX-XXXX-XXXX"');
  if (!isHardwareId(hardware)) fail('رقم الجهاز غير صالح — انسخه كما يظهر في شاشة التفعيل');
  if (!office) fail('اسم المكتب مطلوب: --office "اسم المكتب"');

  if (Boolean(args.expires) === Boolean(args.perpetual)) {
    fail('حدد تاريخ انتهاء واحدًا: --expires YYYY-MM-DD أو --perpetual');
  }

  let expiresAt = null;
  if (args.expires) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.expires)) fail('صيغة التاريخ يجب أن تكون YYYY-MM-DD');
    const date = new Date(`${args.expires}T23:59:59Z`);
    if (Number.isNaN(date.getTime())) fail('تاريخ الانتهاء غير موجود في التقويم');
    if (date.getTime() < Date.now()) fail('تاريخ الانتهاء في الماضي — اختر تاريخًا مستقبليًا');
    expiresAt = args.expires;
  }

  const maxUsers = args.maxUsers === undefined ? 5 : Number(args.maxUsers);
  if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 999) {
    fail('عدد المستخدمين يجب أن يكون رقمًا صحيحًا بين 1 و999');
  }

  const privateKeyFile = path.resolve(args.key || process.env.WHB_LICENSE_PRIVATE_KEY || DEFAULT_PRIVATE_KEY);
  let privateKey;
  try {
    privateKey = fs.readFileSync(privateKeyFile, 'utf8');
    const mode = fs.statSync(privateKeyFile).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      console.warn(`⚠ صلاحية المفتاح الخاص مفتوحة (${mode.toString(8)}) — يُفضّل chmod 600 ${privateKeyFile}`);
    }
  } catch {
    fail(
      `مفتاح التوقيع الخاص غير موجود: ${privateKeyFile}\n` +
        'هذا الملف يبقى عندك فقط ولا يُوزَّع مع النظام. احتفظ بنسخة احتياطية منه؛ بدونه لا يمكن توليد تراخيص.'
    );
  }

  const payload = {
    v: 1,
    key_id: KEY_ID,
    license_id: args.id || `LIC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    office,
    hardware_id: hardware,
    issued_at: new Date().toISOString().slice(0, 10),
    expires_at: expiresAt,
    max_users: maxUsers,
  };

  let key;
  try {
    validateLicensePayload(payload);
    key = encodeLicense(payload, privateKey);
    // تحقق ذاتي: المفتاح الجديد يجب أن يُقرأ ويُتحقق بتوقيعه
    const check = decodeLicense(key);
    if (check.hardware_id !== payload.hardware_id || check.office !== payload.office) {
      throw new Error('فشل التحقق الذاتي من المفتاح المولّد');
    }
  } catch (e) {
    fail(`فشل توليد المفتاح: ${e.message}`);
  }

  if (args.out) {
    const target = path.resolve(args.out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${key}\n`, { mode: 0o600 });
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      /* ignore */
    }
  }

  console.log('\n✔ تم توليد مفتاح التفعيل بنجاح');
  console.log(`  المكتب:            ${payload.office}`);
  console.log(`  رقم الجهاز:        ${payload.hardware_id}`);
  console.log(`  الاشتراك:          ${expiresAt ? `ينتهي في ${expiresAt}` : 'دائم'}`);
  console.log(`  الحد الأقصى:       ${payload.max_users} مستخدمًا نشطًا`);
  console.log(`  معرف الترخيص:      ${payload.license_id}`);
  console.log(`  مفتاح التوقيع:     ${privateKeyFile}`);
  if (args.out) console.log(`  حُفظ في:           ${path.resolve(args.out)}`);
  console.log('\n--- انسخ مفتاح التفعيل التالي وأرسله للمكتب ---\n');
  console.log(key);
  console.log('\n------------------------------------------------\n');
}

main();
