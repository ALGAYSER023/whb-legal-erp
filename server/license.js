/**
 * إدارة ترخيص الخادم المحلي: تحميل license.key، التحقق من التوقيع،
 * مطابقة بصمة الجهاز، الانتهاء، والحد الأقصى للمستخدمين.
 *
 * ملف الترخيص: data/license.key (أو WHB_LICENSE_FILE) بصلاحية 0600.
 * لا يحتوي الخادم على المفتاح الخاص، فلا يمكن توليد تراخيص من نسخة العميل.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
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

export class LicenseManager {
  constructor({ dataDir, licenseFile, hardwareId, now } = {}) {
    if (!licenseFile && !process.env.WHB_LICENSE_FILE && !dataDir) {
      throw new Error('يلزم تحديد مجلد البيانات أو مسار ملف الترخيص');
    }
    this.file = path.resolve(
      licenseFile || process.env.WHB_LICENSE_FILE || path.join(dataDir, 'license.key')
    );
    this.hardware = hardwareId || getHardwareId({ dataDir }).id;
    this.now = now || (() => new Date());
    this.payload = null;
    this.reason = 'NO_LICENSE';
    this.detail = null;
    this.foreignHardwareId = null;
    this.mtime = -1;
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
   * @param {number|null} activeUsers
   */
  getStatus(activeUsers = null) {
    this.reload();
    const base = {
      hardware_id: this.hardware,
      active_users: activeUsers,
      checked_at: new Date().toISOString(),
    };
    const p = this.payload;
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
