/**
 * تشفير ملفات الجهاز — AES-256-GCM عبر WebCrypto، مطابق لمبدأ الخادم
 * (تشفير ساكن للمرفقات) مع بصمة مفتاح في بيانات الكائن.
 */
const MAGIC = new TextEncoder().encode('WHBF1');
const IV_BYTES = 12;
const TAG_BYTES = 16;

function concat(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function createFileCrypto(rawKey) {
  if (!rawKey || rawKey.length !== 32) throw new Error('مفتاح تشفير الملفات يجب أن يكون 32 بايت');
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', rawKey));

  return {
    fingerprint: hex(digest.slice(0, 8)),
    async encrypt(bytes) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const cipher = new Uint8Array(
        await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)
      );
      return concat(MAGIC, iv, cipher);
    },
    async decrypt(stored) {
      const prefix = String.fromCharCode(...stored.slice(0, MAGIC.length));
      if (prefix !== 'WHBF1') throw new Error('ملف غير مشفّر بهذا التنسيق');
      const iv = stored.slice(MAGIC.length, MAGIC.length + IV_BYTES);
      const cipher = stored.slice(MAGIC.length + IV_BYTES);
      if (cipher.length < TAG_BYTES) throw new Error('ملف مشفّر تالف');
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher));
    },
  };
}
