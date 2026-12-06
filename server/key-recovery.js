/**
 * حزمة استعادة مفتاح التشفير (Encryption Key Recovery Bundle).
 *
 * - تُصدَّر فقط بطلب مدير، وتُشفَّر بمفتاح مشتق من كلمة مرور استعادة رئيسية
 *   عبر PBKDF2-SHA256 (600,000 تكرار) وAES-256-GCM مع AAD ثابت.
 * - لا تُكتب كلمة المرور ولا المفتاح الخام في أي ملف أو سجل؛ الحزمة وحدها
 *   هي ما يُنقل إلى مكان آمن خارج السيرفر.
 * - الحزمة مستقلة عن النسخة الاحتياطية ZIP: تبقى `includes_keys: false`
 *   في ZIP، ويُستورد المفتاح بعد استعادة البيانات على جهاز جديد.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const RECOVERY_FORMAT = 'whb-encryption-key-recovery';
export const RECOVERY_VERSION = 1;
export const RECOVERY_KDF = 'PBKDF2-SHA256';
export const RECOVERY_ITERATIONS = 600_000;
export const RECOVERY_MIN_PASSWORD = 12;
const RECOVERY_MAX_ITERATIONS = 1_200_000;
const RECOVERY_AAD = Buffer.from('whb-encryption-key-recovery|1', 'utf8');
const MARKER_FILE = 'key-recovery.json';

function normalizeKey(value) {
  const key = Buffer.isBuffer(value) ? value : Buffer.from(String(value || '').trim(), 'base64');
  if (key.length !== 32) throw new Error('مفتاح التشفير يجب أن يكون 32 بايت');
  return key;
}

function normalizePassword(value) {
  const password = String(value ?? '').normalize('NFKC');
  if (password.length < RECOVERY_MIN_PASSWORD) {
    throw new Error(`كلمة مرور الاستعادة يجب أن تكون ${RECOVERY_MIN_PASSWORD} حرفًا على الأقل`);
  }
  if (password.length > 1024) throw new Error('كلمة مرور الاستعادة طويلة جدًا');
  return password;
}

export function keyFingerprint(key) {
  return crypto.createHash('sha256').update(normalizeKey(key)).digest('hex').slice(0, 16);
}

function deriveRecoveryKey(password, salt, iterations) {
  return crypto.pbkdf2Sync(normalizePassword(password), salt, iterations, 32, 'sha256');
}

/**
 * يبني حزمة JSON قابلة للحفظ في ملف. المفتاح الخام لا يظهر في أي حقل.
 */
export function createKeyRecoveryBundle(key, password, { createdAt = new Date().toISOString() } = {}) {
  const material = normalizeKey(key);
  const secret = normalizePassword(password);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const derived = deriveRecoveryKey(secret, salt, RECOVERY_ITERATIONS);
  const cipher = crypto.createCipheriv('aes-256-gcm', derived, iv);
  cipher.setAAD(RECOVERY_AAD);
  const ciphertext = Buffer.concat([cipher.update(material), cipher.final()]);
  return {
    format: RECOVERY_FORMAT,
    version: RECOVERY_VERSION,
    created_at: createdAt,
    key_fingerprint: keyFingerprint(material),
    key_bytes: material.length,
    kdf: {
      name: RECOVERY_KDF,
      iterations: RECOVERY_ITERATIONS,
      salt: salt.toString('base64'),
    },
    cipher: {
      name: 'AES-256-GCM',
      iv: iv.toString('base64'),
      data: ciphertext.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    },
    warning: 'احفظ هذا الملف وكلمة مروره في مكانين آمنين منفصلين عن السيرفر. لا يمكن استعادة الملفات على جهاز جديد بدونهما.',
  };
}

/**
 * يفتح الحزمة ويتحقق من البنية والبصمة. يعيد المفتاح الخام للمتصل فقط،
 * ولا يسجّله. أي خطأ في كلمة المرور أو العبث بالحزمة يعيد رسالة واحدة غير
 * كاشفة.
 */
export function openKeyRecoveryBundle(input, password) {
  let bundle = input;
  if (typeof input === 'string') {
    if (input.length > 64 * 1024) throw new Error('ملف حزمة الاستعادة أكبر من الحد المسموح');
    try {
      bundle = JSON.parse(input);
    } catch {
      throw new Error('ملف حزمة الاستعادة ليس JSON صالحًا');
    }
  }
  if (
    !bundle ||
    bundle.format !== RECOVERY_FORMAT ||
    Number(bundle.version) !== RECOVERY_VERSION ||
    bundle.kdf?.name !== RECOVERY_KDF ||
    bundle.cipher?.name !== 'AES-256-GCM'
  ) {
    throw new Error('صيغة حزمة استعادة المفتاح غير معروفة أو غير مدعومة');
  }
  const iterations = Number(bundle.kdf.iterations);
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > RECOVERY_MAX_ITERATIONS) {
    throw new Error('عدد تكرارات KDF في حزمة الاستعادة غير مقبول');
  }
  let salt;
  let iv;
  let ciphertext;
  let tag;
  try {
    salt = Buffer.from(String(bundle.kdf.salt || ''), 'base64');
    iv = Buffer.from(String(bundle.cipher.iv || ''), 'base64');
    ciphertext = Buffer.from(String(bundle.cipher.data || ''), 'base64');
    tag = Buffer.from(String(bundle.cipher.tag || ''), 'base64');
  } catch {
    throw new Error('بيانات تشفير حزمة الاستعادة غير صالحة');
  }
  if (salt.length < 16 || iv.length !== 12 || tag.length !== 16 || ciphertext.length !== 32) {
    throw new Error('بيانات تشفير حزمة الاستعادة غير صالحة');
  }
  let material;
  try {
    const derived = deriveRecoveryKey(password, salt, iterations);
    const decipher = crypto.createDecipheriv('aes-256-gcm', derived, iv);
    decipher.setAAD(RECOVERY_AAD);
    decipher.setAuthTag(tag);
    material = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('كلمة مرور الاستعادة غير صحيحة أو أن حزمة المفتاح تالفة');
  }
  if (material.length !== 32) throw new Error('المفتاح داخل حزمة الاستعادة غير صالح');
  const fingerprint = keyFingerprint(material);
  if (bundle.key_fingerprint && String(bundle.key_fingerprint) !== fingerprint) {
    throw new Error('بصمة المفتاح داخل الحزمة غير مطابقة — الحزمة معدّلة أو تالفة');
  }
  return {
    key: material,
    fingerprint,
    created_at: bundle.created_at || null,
    kdf: { name: RECOVERY_KDF, iterations },
  };
}

function markerPath(keysDir) {
  return path.join(keysDir, MARKER_FILE);
}

export async function readRecoveryMarker(keysDir) {
  if (!keysDir) return null;
  try {
    const data = JSON.parse(await fsp.readFile(markerPath(keysDir), 'utf8'));
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export async function writeRecoveryMarker(keysDir, data) {
  if (!keysDir) return;
  await fsp.mkdir(keysDir, { recursive: true, mode: 0o700 });
  const target = markerPath(keysDir);
  const tmp = `${target}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  try {
    await fsp.chmod(tmp, 0o600);
  } catch {
    /* نظام ملفات لا يدعم الصلاحيات */
  }
  await fsp.rename(tmp, target);
}

/**
 * حالة تنبيه لوحة النسخ الاحتياطي. لا تُعتبر الحزمة مُصدَّرة إلا إذا كانت
 * بصمة آخر حزمة تطابق المفتاح الحالي؛ تغيير المفتاح يعيد التنبيه.
 */
export async function recoveryStatus(keysDir, currentFingerprint) {
  const marker = await readRecoveryMarker(keysDir);
  const fingerprint = marker?.fingerprint ? String(marker.fingerprint) : null;
  const matches = Boolean(marker && fingerprint === String(currentFingerprint || ''));
  const exported = Boolean(
    matches && (marker?.exported_at || marker?.imported_at)
  );
  return {
    has_key: Boolean(currentFingerprint),
    fingerprint: currentFingerprint || null,
    bundle_fingerprint: fingerprint,
    matches,
    exported,
    needs_export: !exported,
    exported_at: matches ? marker?.exported_at || null : null,
    imported_at: matches ? marker?.imported_at || null : null,
    kdf: marker?.kdf || null,
  };
}

/**
 * يفحص فك تشفير عينة من الملفات المخزّنة. يفضّل الملفات المشفّرة فعليًا،
 * ويتوقف عند `limit` عينات، ويعيد تفاصيل كافية للواجهة.
 */
export async function verifySampleDocuments(bucket, { limit = 5, maxBytes = 32 * 1024 * 1024 } = {}) {
  if (!bucket || typeof bucket.list !== 'function' || typeof bucket.get !== 'function') {
    return { checked: 0, encrypted_checked: 0, failed: 1, ok: false, note: 'مخزن الملفات غير متاح لفحص العينة' };
  }
  let objects = [];
  try {
    const listed = await bucket.list({ limit: 500 });
    objects = Array.isArray(listed?.objects) ? listed.objects : [];
  } catch (e) {
    return { checked: 0, encrypted_checked: 0, failed: 1, ok: false, note: `تعذر سرد الملفات: ${e.message}` };
  }

  const candidates = objects
    .filter((item) => item && typeof item.key === 'string')
    .filter((item) => !/^(backups?|restore|\.meta)(\/|$)/i.test(item.key))
    .filter((item) => Number(item.size || 0) <= maxBytes)
    .slice(0, 500);

  const encrypted = [];
  const plain = [];
  for (const item of candidates) {
    let isEncrypted = false;
    try {
      if (typeof bucket.isEncryptedAtRest === 'function' && typeof bucket.resolve === 'function') {
        isEncrypted = await bucket.isEncryptedAtRest(bucket.resolve(item.key));
      }
    } catch {
      isEncrypted = false;
    }
    (isEncrypted ? encrypted : plain).push(item);
  }

  const chosen = [...encrypted.slice(0, limit), ...plain.slice(0, Math.max(0, limit - encrypted.length))];
  const encryptedKeys = new Set(encrypted.map((item) => item.key));
  let checked = 0;
  let encryptedChecked = 0;
  let failed = 0;
  const failures = [];
  for (const item of chosen) {
    const wasEncrypted = encryptedKeys.has(item.key);
    try {
      const object = await bucket.get(item.key);
      if (!object) continue;
      await object.arrayBuffer();
      checked += 1;
      if (wasEncrypted) encryptedChecked += 1;
    } catch (e) {
      checked += 1;
      if (wasEncrypted) encryptedChecked += 1;
      failed += 1;
      if (failures.length < 3) failures.push({ key: item.key, error: e?.message || 'فشل فك التشفير' });
    }
  }

  const note =
    checked === 0
      ? 'لا توجد مستندات مخزّنة لفحصها بعد'
      : encryptedChecked === 0
        ? 'تم فتح العينات، لكنها غير مشفّرة ساكنًا — لا تثبت هذه العينة مطابقة المفتاح'
        : failed === 0
          ? `فُكّت ${encryptedChecked} عينة مشفّرة بنجاح`
          : `فشل فك تشفير ${failed} من ${checked} عينة`;
  return {
    checked,
    encrypted_checked: encryptedChecked,
    failed,
    ok: failed === 0,
    /* المفتاح مطابق إن فُتح ملف مشفّر واحد على الأقل؛ الملفات التالفة لا تمنع الاستعادة */
    key_verified: encryptedChecked === 0 || failed < encryptedChecked,
    note,
    failures,
  };
}
