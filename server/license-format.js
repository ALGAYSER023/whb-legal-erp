/**
 * صيغة مفتاح الترخيص — مشتركة بين الخادم وأداة التوليد.
 *
 * المفتاح: WHB1.<payload base64url>.<توقيع RSA-SHA256 base64url>
 * الحمولة: { v, key_id, license_id, office, hardware_id, issued_at, expires_at|null, max_users }
 * التوقيع بمفتاح خاص يبقى عند المطوّر فقط، والتحقق بمفتاح عام مضمّن في الخادم،
 * فلا يستطيع أي عميل توليد مفاتيح لنفسه.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHardwareId } from './hardware-id.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_KEY_FILE = path.join(__dirname, 'license-public.pem');

export const KEY_PREFIX = 'WHB1';
export const KEY_ID = 'whb-legal-v1';

export function loadPublicKey() {
  return fs.readFileSync(process.env.WHB_LICENSE_PUBLIC_KEY_FILE || PUBLIC_KEY_FILE, 'utf8');
}

export function validateLicensePayload(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('حمولة الترخيص غير صالحة');
  if (Number(payload.v) !== 1) throw new Error('إصدار مفتاح الترخيص غير مدعوم');
  const office = String(payload.office || '').trim();
  if (office.length < 2 || office.length > 120) throw new Error('اسم المكتب في الترخيص غير صالح');
  if (!isHardwareId(payload.hardware_id)) throw new Error('رقم الجهاز في الترخيص غير صالح');
  const maxUsers = Number(payload.max_users);
  if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 999) {
    throw new Error('الحد الأقصى للمستخدمين في الترخيص غير صالح');
  }
  if (payload.expires_at !== null && payload.expires_at !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.expires_at))) {
      throw new Error('تاريخ انتهاء الترخيص يجب أن يكون بصيغة YYYY-MM-DD');
    }
    if (Number.isNaN(Date.parse(`${payload.expires_at}T00:00:00Z`))) {
      throw new Error('تاريخ انتهاء الترخيص غير موجود في التقويم');
    }
  }
  return payload;
}

/** يتحقق من التوقيع ويعيد الحمولة — لا يفحص الجهاز ولا التاريخ */
export function decodeLicense(text, publicKey = loadPublicKey()) {
  const compact = String(text || '').replace(/\s+/g, '');
  if (!compact) throw new Error('لم يُدخل مفتاح التفعيل');
  const parts = compact.split('.');
  if (parts.length !== 3 || parts[0] !== KEY_PREFIX) {
    throw new Error('صيغة مفتاح التفعيل غير صحيحة');
  }
  let payloadBuf;
  let signature;
  try {
    payloadBuf = Buffer.from(parts[1], 'base64url');
    signature = Buffer.from(parts[2], 'base64url');
  } catch {
    throw new Error('صيغة مفتاح التفعيل غير صحيحة');
  }
  let valid = false;
  try {
    valid = crypto.verify('RSA-SHA256', payloadBuf, publicKey, signature);
  } catch {
    valid = false;
  }
  if (!valid) throw new Error('مفتاح التفعيل غير صالح — التوقيع الرقمي لا يطابق');
  let payload;
  try {
    payload = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    throw new Error('مفتاح التفعيل تالف');
  }
  return validateLicensePayload(payload);
}

/** يوقّع ترخيصًا بالمفتاح الخاص (يُستخدم في أداة التوليد فقط) */
export function encodeLicense(payload, privateKeyPem) {
  validateLicensePayload(payload);
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = crypto.sign('RSA-SHA256', body, {
    key: privateKeyPem,
    padding: crypto.constants.RSA_PKCS1_PADDING,
  });
  return `${KEY_PREFIX}.${body.toString('base64url')}.${signature.toString('base64url')}`;
}

/** تاريخ انتهاء الاشتراك = نهاية اليوم UTC */
export function licenseExpiryDate(expiresAt) {
  if (!expiresAt) return null;
  const [y, m, d] = String(expiresAt).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));
}
