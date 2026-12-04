/**
 * طبقة تشفير AES-256-GCM لملفات المكتب والنسخ الاحتياطية.
 *
 * - المفتاح: 32 بايت عشوائية، لكنه لا يُخزَّن خامًا: يُغلَّف (Key Wrapping) بمفتاح
 *   مشتق من سر النظام (data/keys/system.secret) + بصمة الجهاز (Hardware ID)،
 *   ويُكتب في data/keys/encryption.key بصيغة WHBKW1 بصلاحية 0600.
 *   فك التغليف تلقائي عند الإقلاع؛ وعند استعادة نسخة احتياطية على جهاز جديد
 *   يُفكّ التغليف بسر النظام المرافق للنسخة ثم يُعاد تغليفه ببصمة الجهاز الجديد.
 * - يمكن تجاوز كل ذلك عبر WHB_ENCRYPTION_KEY (base64 أو hex) أو WHB_ENCRYPTION_KEY_FILE.
 * - كل ملف/نسخة لها IV عشوائي مستقل، والتوقيع (auth tag) يمنع أي تعديل.
 * - الصيغة: <magic> | IV (12) | ciphertext | tag (16)
 * - فك التشفير يفشل برسالة واضحة إذا كان المفتاح غير مطابق أو الملف تالفًا.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getHardwareId } from './hardware-id.js';

export const FILE_MAGIC = Buffer.from('WHBFS1\n', 'utf8');
export const BACKUP_MAGIC = Buffer.from('WHBENC1\n', 'utf8');

const IV_BYTES = 12;
const TAG_BYTES = 16;
const ALGO = 'aes-256-gcm';

/** يوحّد المفتاح من Buffer/base64/hex إلى 32 بايت */
function normalizeKey(value) {
  if (Buffer.isBuffer(value)) {
    if (value.length !== 32) throw new Error('مفتاح التشفير يجب أن يكون 32 بايت');
    return value;
  }
  const text = String(value || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(text)) return Buffer.from(text, 'hex');
  const buf = Buffer.from(text, 'base64');
  if (buf.length !== 32) throw new Error('مفتاح التشفير غير صالح — يجب أن يكون 32 بايت (base64 أو hex)');
  return buf;
}

export function derivePassphraseKey(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 8) {
    throw new Error('كلمة سر النسخة يجب أن تكون 8 أحرف على الأقل');
  }
  const salt = 'whb-legal-backup-zip-v1';
  return crypto.scryptSync(passphrase.normalize('NFKC'), salt, 32, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}

export function isEncryptedBuffer(buf, magic) {
  return Buffer.isBuffer(buf) && buf.length > magic.length + IV_BYTES + TAG_BYTES && buf.subarray(0, magic.length).equals(magic);
}

/** تشفير كامل في الذاكرة (للملفات الصغيرة) */
export function encryptBuffer(key, plain, magic = FILE_MAGIC, aad) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([magic, iv, body, cipher.getAuthTag()]);
}

/** فك تشفير كامل؛ يعيد null إذا لم تكن البداية بتوقيع هذه الطبقة */
export function decryptBuffer(key, buf, magic = FILE_MAGIC, aad) {
  if (!isEncryptedBuffer(buf, magic)) return null;
  const iv = buf.subarray(magic.length, magic.length + IV_BYTES);
  const tag = buf.subarray(buf.length - TAG_BYTES);
  const body = buf.subarray(magic.length + IV_BYTES, buf.length - TAG_BYTES);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new Error('تعذر فك التشفير — المفتاح غير مطابق أو الملف تالف');
  }
}

/**
 * Transform يشفّر تيارًا كاملًا ويضيف الترويسة والـtag في النهاية.
 */
export function createEncryptor(key, magic = FILE_MAGIC, aad) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  let started = false;
  return new Transform({
    transform(chunk, _enc, callback) {
      try {
        const out = [];
        if (!started) {
          started = true;
          out.push(Buffer.concat([magic, iv]));
        }
        const body = cipher.update(chunk);
        if (body.length) out.push(body);
        callback(null, out.length ? Buffer.concat(out) : undefined);
      } catch (e) {
        callback(e);
      }
    },
    flush(callback) {
      try {
        const parts = [];
        if (!started) parts.push(Buffer.concat([magic, iv]));
        parts.push(cipher.final(), cipher.getAuthTag());
        callback(null, Buffer.concat(parts));
      } catch (e) {
        callback(e);
      }
    },
  });
}

/**
 * Transform يفك تشفير تيار كامل. يحتفظ بآخر 16 بايت (auth tag) حتى النهاية،
 * ويرفض التيار إذا كانت البصمة غير صحيحة.
 */
export function createDecryptor(key, magic = FILE_MAGIC, aad) {
  let header = Buffer.alloc(0);
  let decipher = null;
  let tail = Buffer.alloc(0);
  const headerSize = magic.length + IV_BYTES;

  return new Transform({
    transform(chunk, _enc, callback) {
      try {
        if (!decipher) {
          header = Buffer.concat([header, chunk]);
          if (header.length < headerSize) return callback();
          if (!header.subarray(0, magic.length).equals(magic)) {
            return callback(new Error('الملف ليس مشفّرًا بهذه الطبقة'));
          }
          const iv = header.subarray(magic.length, headerSize);
          decipher = crypto.createDecipheriv(ALGO, key, iv);
          if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
          chunk = header.subarray(headerSize);
          header = Buffer.alloc(0);
          if (!chunk.length) return callback();
        }
        const combined = tail.length ? Buffer.concat([tail, chunk]) : chunk;
        if (combined.length <= TAG_BYTES) {
          tail = combined;
          return callback();
        }
        tail = combined.subarray(combined.length - TAG_BYTES);
        const body = combined.subarray(0, combined.length - TAG_BYTES);
        const out = decipher.update(body);
        if (out.length) this.push(out);
        callback();
      } catch (e) {
        callback(e);
      }
    },
    flush(callback) {
      try {
        if (!decipher) return callback(new Error('ملف مشفّر تالف أو فارغ'));
        if (tail.length !== TAG_BYTES) return callback(new Error('ملف مشفّر تالف — التوقيع ناقص'));
        decipher.setAuthTag(tail);
        const out = decipher.final();
        if (out.length) this.push(out);
        callback();
      } catch {
        callback(new Error('تعذر فك التشفير — المفتاح غير مطابق أو الملف تالف'));
      }
    },
  });
}

/* ------------------------------------------------------------------ */
/* تغليف مفتاح التشفير (Key Wrapping)                                  */
/* ------------------------------------------------------------------ */
export const KEY_WRAP_MAGIC = 'WHBKW1:';
export const SYSTEM_SECRET_MAGIC = 'WHBSS1:';
const SYSTEM_SECRET_BYTES = 32;
const WRAP_SALT_BYTES = 16;

function atomicWriteSync(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  try {
    fs.chmodSync(tmp, 0o600);
  } catch {
    /* نظام ملفات لا يدعم الصلاحيات */
  }
  fs.renameSync(tmp, file);
}

/** يقرأ سر النظام من ملف (WHBSS1:base64 أو base64/hex خام) — null إذا لم يوجد */
export function readSystemSecret(file) {
  if (!file) return null;
  let text;
  try {
    text = fs.readFileSync(file, 'utf8').trim();
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  if (!text) return null;
  const raw = text.startsWith(SYSTEM_SECRET_MAGIC) ? text.slice(SYSTEM_SECRET_MAGIC.length).trim() : text;
  const secret = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (secret.length !== SYSTEM_SECRET_BYTES) throw new Error('سر النظام (system.secret) غير صالح');
  return secret;
}

/** يحمّل سر النظام أو يولّده مرة واحدة بصلاحية 0600 */
export function loadOrCreateSystemSecret(file) {
  const existing = readSystemSecret(file);
  if (existing) return existing;
  const secret = crypto.randomBytes(SYSTEM_SECRET_BYTES);
  atomicWriteSync(file, `${SYSTEM_SECRET_MAGIC}${secret.toString('base64')}\n`);
  return secret;
}

/** مفتاح تغليف المفتاح: scrypt(سر النظام + بصمة الجهاز, salt) */
export function deriveWrappingKey(secret, hardwareId, salt) {
  return crypto.scryptSync(Buffer.concat([secret, Buffer.from(`\n${hardwareId}`, 'utf8')]), salt, 32, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}

export function isWrappedKey(text) {
  return String(text || '').trim().startsWith(KEY_WRAP_MAGIC);
}

/** يغلّف مفتاح التشفير (32 بايت) ويعيد نصًا بصيغة WHBKW1:base64(json) */
export function wrapKeyMaterial(key, { secret, hardwareId }) {
  const material = normalizeKey(key);
  if (!secret || secret.length !== SYSTEM_SECRET_BYTES) throw new Error('سر النظام مفقود — تعذر تغليف مفتاح التشفير');
  if (!hardwareId) throw new Error('بصمة الجهاز مفقودة — تعذر تغليف مفتاح التشفير');
  const salt = crypto.randomBytes(WRAP_SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const kek = deriveWrappingKey(secret, hardwareId, salt);
  const cipher = crypto.createCipheriv(ALGO, kek, iv);
  cipher.setAAD(Buffer.from(`whb-key-wrap|${hardwareId}`, 'utf8'));
  const body = Buffer.concat([cipher.update(material), cipher.final()]);
  const payload = {
    v: 1,
    hw: hardwareId,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: body.toString('base64'),
    created_at: new Date().toISOString(),
  };
  return `${KEY_WRAP_MAGIC}${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}\n`;
}

/** يفك تغليف المفتاح بسر النظام؛ يعيد المفتاح وبصمة الجهاز الأصلية */
export function unwrapKeyMaterial(text, secret) {
  const trimmed = String(text || '').trim();
  if (!isWrappedKey(trimmed)) throw new Error('ملف مفتاح التشفير غير مغلَّف');
  if (!secret) throw new Error('سر النظام مفقود — تعذر فك تغليف مفتاح التشفير');
  let payload;
  try {
    payload = JSON.parse(Buffer.from(trimmed.slice(KEY_WRAP_MAGIC.length), 'base64').toString('utf8'));
  } catch {
    throw new Error('ملف مفتاح التشفير تالف');
  }
  if (!payload || payload.v !== 1 || !payload.hw || !payload.ct || !payload.salt || !payload.iv || !payload.tag) {
    throw new Error('ملف مفتاح التشفير تالف');
  }
  const salt = Buffer.from(payload.salt, 'base64');
  const iv = Buffer.from(payload.iv, 'base64');
  const hardwareId = String(payload.hw);
  const kek = deriveWrappingKey(secret, hardwareId, salt);
  const decipher = crypto.createDecipheriv(ALGO, kek, iv);
  decipher.setAAD(Buffer.from(`whb-key-wrap|${hardwareId}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  let key;
  try {
    key = Buffer.concat([decipher.update(Buffer.from(payload.ct, 'base64')), decipher.final()]);
  } catch {
    throw new Error('تعذر فك تغليف مفتاح التشفير — سر النظام أو بصمة الجهاز غير مطابقة');
  }
  if (key.length !== 32) throw new Error('مفتاح التشفير المستخرج غير صالح');
  return { key, hardwareId, created_at: payload.created_at || null };
}

/** مفتاح المكتب للتشفير عند التخزين الساكن */
export class CryptoBox {
  constructor({ keyFile, key, systemSecret, systemSecretFile, hardwareId, keyStore, keyName, systemSecretName } = {}) {
    /**
     * keyStore: مخزن مفاتيح نظام التشغيل. عند وجوده يُحفظ المفتاح المغلَّف
     * وسر النظام هناك، ولا يُكتب أي مفتاح داخل مجلد البيانات. يبقى keyFile
     * لمسار الهجرة من النسخ القديمة فقط ثم يُحذف.
     */
    this.keyStore = keyStore || null;
    this.keyName = keyName || 'encryption-key';
    this.systemSecretName = systemSecretName || 'system-secret';
    this.keyFile = keyFile ? path.resolve(keyFile) : null;
    this.systemSecretFile = systemSecretFile
      ? path.resolve(systemSecretFile)
      : this.keyFile
        ? path.join(path.dirname(this.keyFile), 'system.secret')
        : null;
    this._hardwareId = hardwareId || null;
    this._systemSecret = null;
    if (systemSecret) {
      this._systemSecret = normalizeKey(systemSecret);
    } else if (process.env.WHB_SYSTEM_SECRET) {
      this._systemSecret = normalizeKey(process.env.WHB_SYSTEM_SECRET);
    }
    this.key = null;
    if (key) {
      this.key = normalizeKey(key);
    } else if (process.env.WHB_ENCRYPTION_KEY) {
      this.key = normalizeKey(process.env.WHB_ENCRYPTION_KEY);
    } else if (this.keyStore || this.keyFile) {
      this.loadOrCreate();
    } else {
      throw new Error('لم يُحدد مفتاح تشفير ولا مخزن مفاتيح');
    }
  }

  /** مكان حفظ المفتاح الفعلي — يظهر في السجل والإعدادات */
  get keyStorage() {
    return this.keyStore ? this.keyStore.description : this.keyFile ? 'ملف داخل مجلد البيانات' : 'متغير بيئة';
  }

  /** بصمة الجهاز — تُحسب مرة واحدة وتُستخدم في تغليف المفتاح */
  get hardwareId() {
    if (!this._hardwareId) {
      const dataDir = this.keyFile ? path.dirname(this.keyFile) : undefined;
      this._hardwareId = process.env.WHB_HARDWARE_ID || getHardwareId({ dataDir }).id;
    }
    return this._hardwareId;
  }

  /** سر النظام — من مخزن المفاتيح أو الملف القديم (يُولّد عند أول تشغيل) */
  get systemSecret() {
    if (this._systemSecret) return this._systemSecret;
    if (this.keyStore) {
      const stored = this.keyStore.get(this.systemSecretName);
      if (stored) {
        const buf = Buffer.from(stored.trim(), 'base64');
        if (buf.length !== SYSTEM_SECRET_BYTES) throw new Error('سر النظام في مخزن المفاتيح غير صالح');
        this._systemSecret = buf;
        return this._systemSecret;
      }
    }
    if (this.systemSecretFile && fs.existsSync(this.systemSecretFile)) {
      this._systemSecret = loadOrCreateSystemSecret(this.systemSecretFile);
      this._persistSystemSecret();
      return this._systemSecret;
    }
    this._systemSecret = crypto.randomBytes(SYSTEM_SECRET_BYTES);
    this._persistSystemSecret();
    return this._systemSecret;
  }

  /** يحفظ سر النظام في مخزن المفاتيح إن وُجد، ثم يزيل الملف القديم من data/keys */
  _persistSystemSecret() {
    if (!this.keyStore) return;
    try {
      this.keyStore.set(this.systemSecretName, this._systemSecret.toString('base64'));
      if (this.systemSecretFile) fs.rmSync(this.systemSecretFile, { force: true });
    } catch (e) {
      console.error('key-store: تعذر حفظ سر النظام', e?.message || e);
    }
  }

  loadOrCreate() {
    // 1) مخزن مفاتيح نظام التشغيل أولًا
    if (this.keyStore) {
      const stored = this.keyStore.get(this.keyName);
      if (stored && stored.trim()) {
        const trimmedStored = stored.trim();
        if (isWrappedKey(trimmedStored)) {
          const { key, hardwareId } = unwrapKeyMaterial(trimmedStored, this.systemSecret);
          if (hardwareId.toUpperCase() !== this.hardwareId.toUpperCase()) {
            throw new Error(`مفتاح التشفير مغلَّف لجهاز آخر (${hardwareId}) — استعد النسخة على هذا الجهاز أو أعد الترخيص`);
          }
          this.key = key;
          return;
        }
        this.key = normalizeKey(trimmedStored);
        this.saveToSync();
        return;
      }
    }

    let text = null;
    if (this.keyFile) {
      try {
        text = fs.readFileSync(this.keyFile, 'utf8');
        try {
          fs.chmodSync(this.keyFile, 0o600);
        } catch {
          /* نظام ملفات لا يدعم الصلاحيات */
        }
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    }

    const trimmed = text === null ? '' : String(text).trim();
    if (trimmed) {
      if (isWrappedKey(trimmed)) {
        const { key, hardwareId } = unwrapKeyMaterial(trimmed, this.systemSecret);
        if (hardwareId.toUpperCase() !== this.hardwareId.toUpperCase()) {
          throw new Error(
            `مفتاح التشفير مغلَّف لجهاز آخر (${hardwareId}) — استعد النسخة الاحتياطية على هذا الجهاز ليُعاد تغليفه، أو أعد الترخيص`
          );
        }
        this.key = key;
        return;
      }
      // نسخة قديمة: مفتاح خام — يُغلَّف الآن ويُعاد كتابته
      this.key = normalizeKey(trimmed);
      this.saveToSync();
      return;
    }

    this.key = crypto.randomBytes(32);
    this.saveToSync();
  }

  /**
   * يحفظ المفتاح في مخزن نظام التشغيل إن وُجد، وإلا في الملف المحدد.
   * بعد نجاح الحفظ في المخزن يُحذف الملف القديم من مجلد البيانات.
   */
  saveKey() {
    if (this.keyStore) {
      this.keyStore.set(this.keyName, this.wrappedText());
      if (this.keyFile) fs.rmSync(this.keyFile, { force: true });
      return;
    }
    this.saveToSync();
  }

  setKey(value) {
    this.key = normalizeKey(value);
    return this;
  }

  get fingerprint() {
    return crypto.createHash('sha256').update(this.key).digest('hex').slice(0, 16);
  }

  /** نص المفتاح المغلَّف ببصمة الجهاز الحالية وسر النظام */
  wrappedText() {
    return wrapKeyMaterial(this.key, { secret: this.systemSecret, hardwareId: this.hardwareId });
  }

  saveToSync(file = this.keyFile) {
    if (this.keyStore) {
      this.keyStore.set(this.keyName, this.wrappedText());
      if (this.keyFile) fs.rmSync(this.keyFile, { force: true });
      return;
    }
    if (!file) throw new Error('لا يوجد مسار لحفظ مفتاح التشفير');
    atomicWriteSync(path.resolve(file), this.wrappedText());
  }

  /** يحفظ المفتاح مغلَّفًا (يُستخدم عند استعادة نسخة تحمل مفتاحًا من جهاز آخر) */
  async saveTo(file = this.keyFile) {
    if (this.keyStore && !file) {
      this.saveKey();
      return;
    }
    if (!file) throw new Error('لا يوجد مسار لحفظ مفتاح التشفير');
    const target = path.resolve(file);
    const wrapped = this.wrappedText();
    await fsp.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    const tmp = `${target}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmp, wrapped, { mode: 0o600 });
    try {
      await fsp.chmod(tmp, 0o600);
    } catch {
      /* ignore */
    }
    await fsp.rename(tmp, target);
  }

  encrypt(plain) {
    return encryptBuffer(this.key, plain, FILE_MAGIC);
  }

  decrypt(buf) {
    return decryptBuffer(this.key, buf, FILE_MAGIC);
  }

  encryptStream() {
    return createEncryptor(this.key, FILE_MAGIC);
  }

  decryptStream() {
    return createDecryptor(this.key, FILE_MAGIC);
  }
}

/** يشفّر ملفًا على القرص بالكامل (نسخ احتياطي) */
export async function encryptFile(inputPath, outputPath, key) {
  await pipeline(fs.createReadStream(inputPath), createEncryptor(key, BACKUP_MAGIC), fs.createWriteStream(outputPath));
  return outputPath;
}

/** يفك تشفير ملف على القرص؛ يرمي استثناءً إذا كان المفتاح غير مطابق */
export async function decryptFile(inputPath, outputPath, key) {
  await pipeline(fs.createReadStream(inputPath), createDecryptor(key, BACKUP_MAGIC), fs.createWriteStream(outputPath));
  return outputPath;
}

/** هل الملف الأول مشفّر بطبقة النسخ الاحتياطي؟ */
export async function fileHasMagic(file, magic) {
  const handle = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(magic.length);
    const { bytesRead } = await handle.read(buf, 0, magic.length, 0);
    return bytesRead === magic.length && buf.equals(magic);
  } finally {
    await handle.close();
  }
}
