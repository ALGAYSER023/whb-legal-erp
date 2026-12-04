/**
 * تشفير الحقول الحسّاسة داخل قاعدة البيانات (Application-Layer AES-256-GCM).
 *
 * لا يُخزَّن أي حقل حسّاس كنص صريح على القرص: القيمة تُغلَّف بصيغة
 * `WHBF1:<base64(iv | tag | ciphertext)>` فوق عمود SQLite النصي العادي،
 * ولا يفكّها إلا مفتاح المكتب الموجود في مخزن مفاتيح نظام التشغيل.
 *
 * القيم الفارغة وNULL تبقى كما هي (لا تكبير بلا داعٍ)، والتشفير idempotent
 * حتى لا تُشفَّر القيمة مرتين عند تحديث الصف نفسه.
 */
import crypto from 'node:crypto';

export const FIELD_MAGIC = 'WHBF1:';
const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function normalizeKey(key) {
  if (Buffer.isBuffer(key)) {
    if (key.length !== 32) throw new Error('مفتاح تشفير الحقول يجب أن يكون 32 بايت');
    return key;
  }
  const buf = Buffer.from(String(key || '').trim(), 'base64');
  if (buf.length !== 32) throw new Error('مفتاح تشفير الحقول غير صالح');
  return buf;
}

export function isEncryptedField(value) {
  return typeof value === 'string' && value.startsWith(FIELD_MAGIC);
}

export function encryptField(key, value) {
  if (value === null || value === undefined) return value;
  const text = String(value);
  if (!text || isEncryptedField(text)) return text;
  const material = normalizeKey(key);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, material, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${FIELD_MAGIC}${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

export function decryptField(key, value) {
  if (!isEncryptedField(value)) return value;
  const material = normalizeKey(key);
  const raw = Buffer.from(value.slice(FIELD_MAGIC.length), 'base64');
  if (raw.length <= IV_BYTES + TAG_BYTES) throw new Error('حقل مشفّر تالف');
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const body = raw.subarray(IV_BYTES + TAG_BYTES);
  const decipher = crypto.createDecipheriv(ALGO, material, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

/** واجهة مبسّطة تُمرَّر إلى LocalD1 */
export function createFieldCipher(key) {
  const material = normalizeKey(key);
  return {
    encrypt: (value) => encryptField(material, value),
    decrypt: (value) => decryptField(material, value),
  };
}
