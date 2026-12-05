/**
 * الترخيص دون إنترنت — مشترك بين تطبيق الأندرويد واختبارات Node.
 *
 * المفتاح يُولَّد في admin-tools/license-generator.html ويُوقَّع بمفتاح
 * المالك الخاص. التطبيق يتحقق بمفتاح عام مضمّن عبر WebCrypto فقط، ولا
 * يستطيع توليد مفتاح لنفسه. لا اتصال شبكي ولا خادم في أي خطوة.
 */

export const KEY_PREFIX = 'WHB1';
export const KEY_ID = 'whb-legal-v1';
export const TRIAL_CASES = 8;
export const TRIAL_DAYS = 7;
export const HARDWARE_RE = /^WHB-[0-9A-F]{4}(?:-[0-9A-F]{4}){4}$/;

export const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAkzInnirOKxOYgoiTJU9i
P9LglUL6qdGpsrCoTB/KMhQVgcPpMoHgcs3HtXSy5gDRzJocII9tRWu65rmW3yde
GANJ4zPmkN20TomXTrHI+ET1AbSBKg0spuD2BBbz5Sxn9PMM8a6567vdd8dQ3Klw
eTeQCSB6rjLldzFC6NvU6yMtFxioagNvMVbMfPJSReOSqXn9ecjqTgmBkPeDZZa6
CWTVnLsueZHFEOzfDE/MpNmVBknKgRHDqb2ZewGZkezQL+JayECZ7pgNWYeqwcGN
pfF6Etg847VRWkDu1k4vntsk75UdvWOJ68doiPF563clK3ETKW5rJFyOmv9xFTvm
LQIDAQAB
-----END PUBLIC KEY-----`;

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

function base64UrlBytes(text) {
  const padded = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function pemToDer(pem) {
  const body = String(pem)
    .replace(/-----BEGIN PUBLIC KEY-----/, '')
    .replace(/-----END PUBLIC KEY-----/, '')
    .replace(/\s+/g, '');
  return base64UrlBytes(body.replace(/\+/g, '-').replace(/\//g, '_'));
}

export function normalizeHardwareId(value) {
  const raw = String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const hex = raw.startsWith('WHB') ? raw.slice(3) : raw;
  const groups = hex.match(/.{1,4}/g) || [];
  return groups.length ? `WHB-${groups.slice(0, 5).join('-')}` : '';
}

export function isHardwareId(value) {
  return HARDWARE_RE.test(String(value || '').toUpperCase());
}

export function licenseExpiry(payload) {
  if (!payload?.expires_at) return null;
  const [year, month, day] = String(payload.expires_at).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
}

/**
 * يتحقق من التوقيع والحمولة ويعيد سببًا واضحًا عند الفشل
 * @param {string} text
 * @param {{ hardwareId?: string, now?: Date, publicKeyPem?: string }} [options]
 */
export async function verifyLicense(text, { hardwareId, now = new Date(), publicKeyPem = PUBLIC_KEY_PEM } = {}) {
  const compact = String(text || '').replace(/\s+/g, '');
  const fail = (reason, message, detail = '') => ({
    ok: false,
    reason,
    message,
    detail,
    payload: null,
  });
  if (!compact) return fail('NO_LICENSE', 'أدخل كود التفعيل أولًا.');
  const parts = compact.split('.');
  if (parts.length !== 3 || parts[0] !== KEY_PREFIX) {
    return fail('INVALID', 'صيغة كود التفعيل غير صحيحة.');
  }
  let payloadBuf;
  let signature;
  try {
    payloadBuf = base64UrlBytes(parts[1]);
    signature = base64UrlBytes(parts[2]);
  } catch {
    return fail('INVALID', 'صيغة كود التفعيل غير صحيحة.');
  }
  let verified = false;
  try {
    const key = await crypto.subtle.importKey(
      'spki',
      pemToDer(publicKeyPem),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, payloadBuf);
  } catch {
    verified = false;
  }
  if (!verified) return fail('INVALID', 'كود التفعيل غير صالح — التوقيع الرقمي لا يطابق.');

  let payload;
  try {
    payload = JSON.parse(DECODER.decode(payloadBuf));
  } catch {
    return fail('INVALID', 'كود التفعيل تالف.');
  }
  if (!payload || Number(payload.v) !== 1 || payload.key_id !== KEY_ID) {
    return fail('INVALID', 'إصدار كود التفعيل غير مدعوم.');
  }
  if (!isHardwareId(payload.hardware_id)) {
    return fail('INVALID', 'كود التفعيل لا يحمل رقم جهاز صالحًا.');
  }
  const office = String(payload.office || '').trim();
  if (office.length < 2 || office.length > 120) {
    return fail('INVALID', 'اسم المكتب في كود التفعيل غير صالح.');
  }
  if (String(payload.hardware_id).toUpperCase() !== String(hardwareId || '').toUpperCase()) {
    return fail(
      'HARDWARE_MISMATCH',
      `كود التفعيل صادر لجهاز آخر (${payload.hardware_id}). أرسل رقم جهازك للمورّد.`,
      payload.hardware_id
    );
  }
  const expiry = licenseExpiry(payload);
  if (expiry && now.getTime() > expiry.getTime()) {
    return fail('EXPIRED', 'انتهى هذا الترخيص — أدخل كود تجديد مرتبطًا بالجهاز نفسه.');
  }
  return { ok: true, reason: null, message: '', detail: '', payload };
}

function daysBetween(from, to) {
  return Math.floor((to.getTime() - from.getTime()) / 86400000);
}

/**
 * حالة الترخيص الكاملة للجهاز: ترخيص دائم/مؤقت إن وُجد، وإلا نسخة تجريبية
 * بـ8 قضايا مجانية مهما كان نوعها. قراءة القضايا السابقة تبقى متاحة دائمًا.
 * @param {{ key?: string, hardwareId: string, deviceName?: string, caseCount?: number, trialStartedAt?: string|null, trialDays?: number, now?: Date, publicKeyPem?: string }} [options]
 */
export async function offlineLicenseStatus({
  key = '',
  hardwareId,
  deviceName = '',
  caseCount = 0,
  trialStartedAt = null,
  trialDays = TRIAL_DAYS,
  now = new Date(),
  publicKeyPem = PUBLIC_KEY_PEM,
} = {}) {
  const base = {
    hardware_id: hardwareId,
    device_name: deviceName,
    licensed: false,
    office: null,
    license_id: null,
    issued_at: null,
    expires_at: null,
    perpetual: false,
    days_left: null,
    max_users: null,
    reason: null,
    message: '',
    detail: '',
    trial: false,
    trial_days_left: null,
    trial_started_at: null,
    trial_expired: false,
    activation_required: false,
  };

  if (String(key || '').trim()) {
    const checked = await verifyLicense(key, { hardwareId, now, publicKeyPem });
    if (checked.ok) {
      const payload = checked.payload;
      const expiry = licenseExpiry(payload);
      const days = expiry ? Math.max(0, daysBetween(now, expiry)) : null;
      return {
        ...base,
        licensed: true,
        office: payload.office,
        license_id: payload.license_id || null,
        issued_at: payload.issued_at || null,
        expires_at: payload.expires_at || null,
        perpetual: !payload.expires_at,
        days_left: days,
        max_users: Number(payload.max_users) || null,
      };
    }
    return { ...base, reason: checked.reason, message: checked.message, detail: checked.detail };
  }

  const limit = TRIAL_CASES;
  const used = Math.max(0, Math.trunc(Number(caseCount) || 0));
  const left = Math.max(0, limit - used);

  /* التجربة سبعة أيام تبدأ عند ضغط المستخدم «بدء التجربة» في شاشة التفعيل. */
  const started = trialStartedAt ? new Date(trialStartedAt) : null;
  const startedValid = Boolean(started && Number.isFinite(started.getTime()));
  const elapsedDays = startedValid ? Math.max(0, daysBetween(started, now)) : 0;
  const daysLeft = startedValid ? Math.max(0, Math.max(0, Number(trialDays) || TRIAL_DAYS) - elapsedDays) : TRIAL_DAYS;
  const trialExpired = startedValid && daysLeft <= 0;
  const activationRequired = !startedValid;
  const canCreate = !trialExpired && left > 0;

  return {
    ...base,
    /* التجربة تفتح النظام كاملًا؛ القيد على إنشاء قضية جديدة ومدة الأيام فقط */
    licensed: true,
    office: startedValid ? 'النسخة التجريبية المجانية' : 'بانتظار بدء التجربة',
    trial: true,
    trial_started_at: startedValid ? started.toISOString() : null,
    trial_days_left: daysLeft,
    trial_expired: trialExpired,
    activation_required: activationRequired,
    free_cases_limit: limit,
    free_cases_used: used,
    free_cases_left: left,
    can_create_case: canCreate,
    message: activationRequired
      ? `ابدأ تجربة مجانية ${TRIAL_DAYS} أيام، أو أدخل كود التفعيل الدائم.`
      : trialExpired
        ? `انتهت فترة التجربة (${TRIAL_DAYS} أيام) — بياناتك محفوظة، وفعّل النسخة الكاملة لإضافة جديد.`
        : left > 0
          ? `نسخة تجريبية مجانية — متبقي ${daysLeft} يومًا و${left} من ${limit} قضايا/محررات.`
          : `انتهت القضايا والمحررات المجانية (${limit}) — فعّل النسخة الكاملة مدى الحياة لإضافة جديد.`,
    warning: true,
  };
}
