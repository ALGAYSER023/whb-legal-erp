/**
 * إدارة ترخيص الخادم المحلي: تحميل license.key، التحقق من التوقيع،
 * مطابقة بصمة الجهاز، الانتهاء، والحد الأقصى للمستخدمين.
 *
 * ملف الترخيص: data/license.key (أو WHB_LICENSE_FILE) بصلاحية 0600.
 * لا يحتوي الخادم على المفتاح الخاص، فلا يمكن توليد تراخيص من نسخة العميل.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getHardwareId } from './hardware-id.js';
import { decodeLicense, licenseExpiryDate } from './license-format.js';

export const LICENSE_REASONS = {
  NO_LICENSE: 'لم يُفعّل النظام بعد — أدخل مفتاح التفعيل',
  INVALID: 'ملف الترخيص تالف أو غير موقّع بشكل صحيح',
  HARDWARE_MISMATCH: 'هذا الترخيص مخصص لجهاز آخر',
  EXPIRED: 'انتهى اشتراك هذا الترخيص — أدخل مفتاح تجديد',
  UNREADABLE: 'تعذر قراءة ملف الترخيص',
};

/** تنبيه التجديد يبدأ قبل 15 يومًا من انتهاء الاشتراك السنوي */
export const RENEWAL_WARNING_DAYS = 15;
/** بعد الانتهاء تبقى نسخة سماح 7 أيام، ثم وضع القراءة والنسخ الاحتياطي فقط */
export const GRACE_DAYS = 7;
/** معاملات النسخة التجريبية المجانية (قضايا عامة + تحكيم + تركات + محررات توثيق) */
export const FREE_TRIAL_CASES = 8;
const DAY_MS = 864e5;

/**
 * ما يُسمح به أثناء وضع القراءة فقط (انتهاء الاشتراك + انتهاء السماح):
 * كل القراءات، والدخول/الخروج، وتفعيل مفتاح التجديد، والنسخ الاحتياطي والاستعادة.
 * أي كتابة أخرى تُرفض من الخادم — لا تُحذف بيانات.
 */
export function readOnlyAllows(method, path) {
  const verb = String(method || 'GET').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return true;
  if (path === '/api/auth/login' || path === '/api/auth/logout' || path === '/api/auth/status') return true;
  if (path === '/api/license' || path.startsWith('/api/license/')) return true;
  // إصدار رمز وصول للقراءة فقط لا يعدّل بيانات، ويحتاجه عرض الملفات والطباعة
  // حتى في وضع القراءة فقط.
  if (path === '/api/access-token') return true;
  if (path === '/api/admin/backup/zip' || path === '/api/admin/restore/zip') return true;
  return false;
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  try {
    fs.chmodSync(tmp, 0o600);
  } catch {
    /* ignore */
  }
  fs.renameSync(tmp, file);
}

/** بادئة شهادة إخلاء الجهاز — موقّعة بمفتاح الجهاز Ed25519 */
export const TRANSFER_PREFIX = 'WHBT1';

/** يتحقق من شهادة إخلاء ويعيد حمولتها — لا يحتاج أي سر من المطوّر */
export function verifyTransferCertificate(text) {
  const compact = String(text || '').replace(/\s+/g, '');
  const parts = compact.split('.');
  if (parts.length !== 3 || parts[0] !== TRANSFER_PREFIX) {
    throw new Error('صيغة شهادة الإخلاء غير صحيحة');
  }
  const payloadBuf = Buffer.from(parts[1], 'base64url');
  const signature = Buffer.from(parts[2], 'base64url');
  let payload;
  try {
    payload = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    throw new Error('شهادة الإخلاء تالفة');
  }
  if (!payload?.device_public_key) throw new Error('شهادة الإخلاء بلا مفتاح جهاز');
  const publicKey = crypto.createPublicKey({
    key: Buffer.from(payload.device_public_key, 'base64'),
    format: 'der',
    type: 'spki',
  });
  const valid = crypto.verify(null, payloadBuf, publicKey, signature);
  if (!valid) throw new Error('توقيع شهادة الإخلاء غير صالح');
  return payload;
}

export class LicenseManager {
  constructor({ dataDir, licenseFile, hardwareId, now, keyStore } = {}) {
    if (!licenseFile && !process.env.WHB_LICENSE_FILE && !dataDir) {
      throw new Error('يلزم تحديد مجلد البيانات أو مسار ملف الترخيص');
    }
    this.file = path.resolve(
      licenseFile || process.env.WHB_LICENSE_FILE || path.join(dataDir, 'license.key')
    );
    this.dataDir = dataDir ? path.resolve(dataDir) : path.dirname(this.file);
    this.transfersDir = path.join(this.dataDir, 'licenses');
    this.keyStore = keyStore || null;
    this.hardware = hardwareId || getHardwareId({ dataDir }).id;
    this.now = now || (() => new Date());
    this.payload = null;
    this.reason = 'NO_LICENSE';
    this.detail = null;
    this.foreignHardwareId = null;
    this.mtime = -1;
    this.trialDisabled = fs.existsSync(path.join(this.dataDir, 'trial-disabled'));
    this.reload(true);
  }

  reload(force = false) {
    let stat;
    try {
      stat = fs.statSync(this.file);
    } catch (e) {
      this.payload = null;
      this.reason = 'NO_LICENSE';
      this.detail = null;
      this.mtime = -1;
      if (e.code !== 'ENOENT') {
        this.reason = 'UNREADABLE';
        this.detail = e.message;
      }
      return;
    }
    if (!force && stat.mtimeMs === this.mtime) return;
    this.mtime = stat.mtimeMs;
    try {
      const payload = decodeLicense(fs.readFileSync(this.file, 'utf8'));
      if (String(payload.hardware_id).toUpperCase() !== this.hardware.toUpperCase()) {
        this.payload = null;
        this.reason = 'HARDWARE_MISMATCH';
        this.detail = `الترخيص صادر لرقم الجهاز ${payload.hardware_id}`;
        this.foreignHardwareId = payload.hardware_id;
        return;
      }
      this.payload = payload;
      this.reason = null;
      this.detail = null;
      this.foreignHardwareId = null;
    } catch (e) {
      this.payload = null;
      this.reason = 'INVALID';
      this.detail = e.message;
      this.foreignHardwareId = null;
    }
  }

  /** يفعّل مفتاحًا جديدًا ويثبته في license.key بعد التحقق الكامل */
  activate(text) {
    const payload = decodeLicense(text);
    if (String(payload.hardware_id).toUpperCase() !== this.hardware.toUpperCase()) {
      throw new Error(`مفتاح التفعيل مخصص لجهاز آخر (${payload.hardware_id})`);
    }
    const expires = licenseExpiryDate(payload.expires_at);
    if (expires && this.now().getTime() > expires.getTime()) {
      throw new Error('مفتاح التفعيل منتهي الصلاحية — اطلب ترخيصًا جديدًا');
    }
    writeAtomic(this.file, `${text.trim()}\n`);
    this.reload(true);
    return this.getStatus();
  }

  get maxUsers() {
    const status = this.getStatus();
    return status.licensed ? status.max_users : null;
  }

  /**
   * مفتاح توقيع شهادات الإخلاء — Ed25519 خاص بالجهاز، محفوظ في مخزن
   * مفاتيح نظام التشغيل ولا يخرج منه. يُولّد عند أول نقل فقط.
   */
  _signingKey() {
    const name = 'license-transfer-signing-key';
    const stored = this.keyStore ? this.keyStore.get(name) : this._readSigningKeyFile();
    if (stored) {
      return crypto.createPrivateKey(Buffer.from(String(stored), 'base64').toString('utf8'));
    }
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const encoded = Buffer.from(pem, 'utf8').toString('base64');
    if (this.keyStore) this.keyStore.set(name, encoded);
    else this._writeSigningKeyFile(encoded);
    this._transferPublicKey = publicKey;
    return privateKey;
  }

  _signingKeyFile() {
    return path.join(this.transfersDir, '.transfer-signing.key');
  }

  _readSigningKeyFile() {
    try {
      return fs.readFileSync(this._signingKeyFile(), 'utf8').trim();
    } catch {
      return null;
    }
  }

  _writeSigningKeyFile(encoded) {
    writeAtomic(this._signingKeyFile(), `${encoded}\n`);
  }

  /**
   * يلغي ربط هذا الجهاز ويولّد شهادة إخلاء موقّعة تُسلَّم للمطوّر لإصدار
   * ترخيص جديد برقم الجهاز الجديد. بعدها يتوقف هذا الجهاز عن العمل.
   */
  releaseDevice({ reason = 'نقل إلى جهاز جديد', now } = {}) {
    this.reload(true);
    if (!this.payload) throw new Error('لا يوجد ترخيص صالح على هذا الجهاز لنقله');
    const payload = this.payload;
    const privateKey = this._signingKey();
    const publicKeyDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    const issuedAt = (now || this.now()).toISOString();
    const certificatePayload = {
      format: 'whb-lex-device-release',
      version: 1,
      license_id: payload.license_id || null,
      office: payload.office || null,
      hardware_id: this.hardware,
      expires_at: payload.expires_at || null,
      released_at: issuedAt,
      reason: String(reason).slice(0, 200),
      nonce: crypto.randomUUID(),
      device_public_key: publicKeyDer.toString('base64'),
    };
    const body = Buffer.from(JSON.stringify(certificatePayload), 'utf8');
    const signature = crypto.sign(null, body, privateKey);
    const certificate = `${TRANSFER_PREFIX}.${body.toString('base64url')}.${signature.toString('base64url')}`;

    fs.mkdirSync(this.transfersDir, { recursive: true, mode: 0o700 });
    const stampName = issuedAt.replace(/[:.]/g, '-');
    const certFile = path.join(this.transfersDir, `transfer-${stampName}.json`);
    const record = {
      certificate,
      sha256: crypto.createHash('sha256').update(certificate).digest('hex'),
      ...certificatePayload,
    };
    writeAtomic(certFile, `${JSON.stringify(record, null, 2)}\n`);

    // إلغاء الربط محليًا: يُعاد تسمية ملف الترخيص فلا يبقى صالحًا
    const releasedFile = `${this.file}.released-${stampName}`;
    try {
      fs.renameSync(this.file, releasedFile);
    } catch {
      /* ملف ترخيص غير موجود — لا شيء لتحريره */
    }
    this.payload = null;
    this.reason = 'NO_LICENSE';
    this.mtime = -1;
    this.foreignHardwareId = null;
    this.trialDisabled = true;
    try {
      fs.writeFileSync(path.join(this.dataDir, 'trial-disabled'), new Date().toISOString(), { mode: 0o600 });
    } catch {
      /* لا نُفشل الإخلاء إن تعذّر إنشاء العلامة */
    }

    return {
      certificate,
      hardware_id: this.hardware,
      license_id: certificatePayload.license_id,
      released_at: issuedAt,
      released_file: path.basename(releasedFile),
      certificate_file: path.basename(certFile),
      instructions:
        'أرسل شهادة الإخلاء هذه إلى مزوّد النظام مع رقم جهازك الجديد لإصدار مفتاح تفعيل جديد.',
    };
  }

  /** سجل شهادات الإخلاء المحلية (بلا أسرار) */
  listTransfers() {
    try {
      return fs
        .readdirSync(this.transfersDir)
        .filter((name) => /^transfer-.*\.json$/.test(name))
        .sort()
        .reverse()
        .map((name) => {
          try {
            const data = JSON.parse(fs.readFileSync(path.join(this.transfersDir, name), 'utf8'));
            return {
              file: name,
              license_id: data.license_id || null,
              office: data.office || null,
              hardware_id: data.hardware_id,
              released_at: data.released_at,
              sha256: data.sha256,
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  /**
   * @param {number|null} activeUsers
   */
  getStatus(activeUsers = null, trialCases = 0) {
    this.reload();
    const base = {
      hardware_id: this.hardware,
      device_name: String(os.hostname() || '').trim(),
      active_users: activeUsers,
      checked_at: new Date().toISOString(),
    };
    const p = this.payload;
    /*
     * التجربة الجديدة تبدأ فقط عند غياب أي ترخيص (تثبيت أول). ترخيص جهاز
     * آخر أو ملف تالف لا يمنح تجربة، والجهاز المُخلّى لا يعود إلى التجربة.
     */
    if (!p && this.reason === 'NO_LICENSE' && !this.trialDisabled) {
      /*
       * التجربة العملية قبل الشراء: 8 قضايا مجانية مهما كان نوعها، والنظام
       * كامل الميزات. بلوغ الحد لا يقفل البيانات؛ يمنع إنشاء قضية جديدة فقط
       * حتى يُدخل كود التفعيل.
       */
      const limit = FREE_TRIAL_CASES;
      const used = Math.max(0, Number(trialCases) || 0);
      return {
        ...base,
        licensed: true,
        trial: true,
        office: 'النسخة التجريبية المجانية',
        reason: null,
        message:
          used >= limit
            ? `انتهت المعاملات المجانية الثمانية (${limit}) — فعّل النسخة الكاملة مدى الحياة للمتابعة.`
            : `نسخة تجريبية مجانية — متبقي لك ${limit - used} من ${limit} قضايا/محررات مجانية.`,
        detail: null,
        trial_limit: limit,
        free_cases_limit: limit,
        free_cases_used: used,
        free_cases_left: Math.max(0, limit - used),
        can_create_case: used < limit,
      };
    }
    if (!p) {
      return {
        ...base,
        licensed: false,
        reason: this.reason || 'NO_LICENSE',
        message: LICENSE_REASONS[this.reason] || LICENSE_REASONS.NO_LICENSE,
        detail: this.detail,
        ...(this.foreignHardwareId ? { license_hardware_id: this.foreignHardwareId } : {}),
      };
    }
    const expires = licenseExpiryDate(p.expires_at);
    const info = {
      office: p.office,
      license_id: p.license_id || null,
      issued_at: p.issued_at || null,
      expires_at: p.expires_at || null,
      perpetual: !expires,
      max_users: Number(p.max_users),
      hardware_id: this.hardware,
    };
    if (expires) {
      const nowMs = this.now().getTime();
      const expiryMs = expires.getTime();
      const graceEndsMs = expiryMs + GRACE_DAYS * DAY_MS;
      if (nowMs > graceEndsMs) {
        return {
          ...base,
          ...info,
          licensed: false,
          read_only: true,
          state: 'read_only',
          reason: 'EXPIRED',
          message: `انتهى اشتراك هذا الترخيص — النظام في وضع القراءة والنسخ الاحتياطي فقط. أدخل مفتاح التجديد للمتابعة`,
          days_left: 0,
          grace_days_left: 0,
          days_since_expiry: Math.floor((nowMs - expiryMs) / DAY_MS),
          warning: true,
        };
      }
      if (nowMs > expiryMs) {
        return {
          ...base,
          ...info,
          licensed: true,
          read_only: false,
          state: 'grace',
          reason: null,
          message: `انتهى الاشتراك — فترة السماح ${GRACE_DAYS} أيام تنتهي خلال ${Math.max(
            1,
            Math.ceil((graceEndsMs - nowMs) / DAY_MS)
          )} يومًا قبل التحول إلى وضع القراءة فقط`,
          days_left: 0,
          grace_days_left: Math.max(1, Math.ceil((graceEndsMs - nowMs) / DAY_MS)),
          warning: true,
        };
      }
      const daysLeft = Math.max(0, Math.ceil((expiryMs - nowMs) / DAY_MS));
      return {
        ...base,
        ...info,
        licensed: true,
        read_only: false,
        state: 'active',
        reason: null,
        days_left: daysLeft,
        grace_days_left: GRACE_DAYS,
        warning: daysLeft <= RENEWAL_WARNING_DAYS,
      };
    }
    return {
      ...base,
      ...info,
      licensed: true,
      read_only: false,
      state: 'active',
      reason: null,
      perpetual: true,
      days_left: null,
      warning: false,
    };
  }
}
