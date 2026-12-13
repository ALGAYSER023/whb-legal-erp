/**
 * تشفير ملفات Google Drive — مصدر واحد للواجهة والاختبارات.
 * الصيغة: WHBDRV1 + ملح PBKDF2 (16) + IV (12) + AES-256-GCM.
 * لا يرى Drive المحتوى بلا كلمة السر.
 */
const MAGIC = new TextEncoder().encode('WHBDRV1');
export const DRIVE_ENCRYPTED_SUFFIX = '.whbenc';
const SALT_LEN = 16;
const IV_LEN = 12;
const ITERATIONS = 120_000;

async function deriveKey(passphrase, salt, usage) {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

export async function encryptForDrive(bytes, passphrase) {
  if (String(passphrase || '').trim().length < 8) throw new Error('كلمة سر التخزين المشفّر مطلوبة');
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LEN));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  const key = await deriveKey(passphrase, salt, 'encrypt');
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)
  );
  const out = new Uint8Array(MAGIC.length + SALT_LEN + IV_LEN + cipher.length);
  out.set(MAGIC, 0);
  out.set(salt, MAGIC.length);
  out.set(iv, MAGIC.length + SALT_LEN);
  out.set(cipher, MAGIC.length + SALT_LEN + IV_LEN);
  return out;
}

/** يفك ملفًا من Drive بكلمة السر نفسها؛ يرمي إن كانت الكلمة خطأ أو الملف تالفًا. */
export async function decryptForDrive(bytes, passphrase) {
  const view = new Uint8Array(bytes);
  const head = new TextDecoder().decode(view.subarray(0, MAGIC.length));
  if (head !== 'WHBDRV1' || view.length < MAGIC.length + SALT_LEN + IV_LEN + 16) {
    throw new Error('ملف Drive ليس بصيغة WHBDRV1');
  }
  const salt = view.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
  const iv = view.subarray(MAGIC.length + SALT_LEN, MAGIC.length + SALT_LEN + IV_LEN);
  const cipher = view.subarray(MAGIC.length + SALT_LEN + IV_LEN);
  const key = await deriveKey(passphrase, salt, 'decrypt');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new Uint8Array(plain);
}

export function encryptedDriveName(fileName, at = new Date()) {
  const stamp = at.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const clean = String(fileName || 'ملف').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
  return `${stamp}-${clean}${DRIVE_ENCRYPTED_SUFFIX}`;
}

/** هل اسم الملف ملف Drive مشفّر (.whbenc)؟ */
export function isEncryptedDriveFile(name) {
  return String(name || '').toLowerCase().endsWith(DRIVE_ENCRYPTED_SUFFIX);
}

/** يزيل طابع الوقت ولاحقة .whbenc للحصول على الاسم الأصلي (تقريبي). */
export function originalNameFromEncrypted(name) {
  let base = String(name || '');
  if (base.toLowerCase().endsWith(DRIVE_ENCRYPTED_SUFFIX)) {
    base = base.slice(0, base.length - DRIVE_ENCRYPTED_SUFFIX.length);
  }
  base = base.replace(/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-/, '');
  return base || name;
}
