/**
 * قفل التطبيق المحلي — يحمي بيانات القضايا المعروضة على الجهاز.
 *
 * - كلمة المرور لا تُخزَّن أبدًا؛ تُحفظ بصمة PBKDF2-SHA256 بملح عشوائي.
 * - رمز الاستعادة يُعرض مرة واحدة ويُحفظ كبصمة فقط، ويُستخدم لتعيين كلمة مرور
 *   جديدة عند نسيانها. بعد الاستعادة يُلغى قفل البصمة القديم ويُولَّد رمز جديد.
 * - عند تكرار كلمة المرور الخاطئة يُقفل الإدخال مؤقتًا (5 محاولات / 30 ثانية).
 * - القفل محلي على الجهاز، ولا يُرسل أي سر إلى الخادم.
 */

export type AppLockStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type BiometricRecord = {
  kind: 'native' | 'webauthn';
  label: string;
  /** معرّف اعتماد WebAuthn فقط. البصمة الأصلية لا تحتاج معرّفًا محليًا. */
  credential_id?: string;
  created_at: string;
};

export type AppLockConfig = {
  version: 1;
  enabled: true;
  password: { salt: string; hash: string; iterations: number };
  recovery: { salt: string; hash: string; iterations: number };
  biometric: BiometricRecord | null;
  failed_attempts: number;
  locked_until: number;
  updated_at: string;
};

export type VerifyResult = {
  ok: boolean;
  reason?: 'disabled' | 'wrong' | 'locked' | 'invalid';
  remaining?: number;
  retry_after?: number;
};

export const APP_LOCK_KEY = 'whb.app.lock.v1';
export const APP_LOCK_EVENT = 'whb:app-lock';
export const PASSWORD_MIN_LENGTH = 6;
export const MAX_ATTEMPTS = 5;
export const LOCKOUT_MS = 30_000;
const DEFAULT_ITERATIONS = 210_000;
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const memoryStore = new Map<string, string>();
const memoryStorage: AppLockStorage = {
  getItem: (key) => memoryStore.get(key) ?? null,
  setItem: (key, value) => {
    memoryStore.set(key, value);
  },
  removeItem: (key) => {
    memoryStore.delete(key);
  },
};

function storageOf(storage?: AppLockStorage): AppLockStorage {
  if (storage) return storage;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* التخزين المحلي محجوب */
  }
  return memoryStorage;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomBytes(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(size));
  crypto.getRandomValues(bytes);
  return bytes;
}

/** مقارنة ثابتة الزمن تقريبًا لبصمتين base64. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hashSecret(
  secret: string,
  salt?: string,
  iterations = DEFAULT_ITERATIONS
): Promise<{ salt: string; hash: string; iterations: number }> {
  const saltB64 = salt || bytesToBase64(randomBytes(16));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: base64ToBytes(saltB64), iterations, hash: 'SHA-256' },
    key,
    256
  );
  return { salt: saltB64, hash: bytesToBase64(new Uint8Array(bits)), iterations };
}

export function validateAppLockPassword(password: string): string {
  if (!password || password.length < PASSWORD_MIN_LENGTH) {
    return `كلمة المرور يجب ألا تقل عن ${PASSWORD_MIN_LENGTH} أحرف`;
  }
  if (password.length > 200) return 'كلمة المرور طويلة جدًا';
  return '';
}

/** رمز استعادة بصيغة XXXX-XXXX-XXXX، يُعرض للمستخدم مرة واحدة فقط. */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(12);
  const chars = Array.from(bytes, (byte) => RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8).join('')}`;
}

function normalizeRecoveryCode(code: string): string {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function readAppLock(storage?: AppLockStorage): AppLockConfig | null {
  try {
    const raw = storageOf(storage).getItem(APP_LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed?.enabled !== true ||
      typeof parsed?.password?.hash !== 'string' ||
      typeof parsed?.password?.salt !== 'string' ||
      typeof parsed?.recovery?.hash !== 'string' ||
      typeof parsed?.recovery?.salt !== 'string'
    ) {
      return null;
    }
    return parsed as AppLockConfig;
  } catch {
    return null;
  }
}

export function isAppLockEnabled(storage?: AppLockStorage): boolean {
  return Boolean(readAppLock(storage));
}

function writeAppLock(config: AppLockConfig, storage?: AppLockStorage): void {
  storageOf(storage).setItem(APP_LOCK_KEY, JSON.stringify(config));
}

export function lockAppNow(): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(APP_LOCK_EVENT, { detail: { enabled: true, lock: true } }));
    }
  } catch {
    /* بيئة بلا DOM */
  }
}

export function notifyAppLock(storage?: AppLockStorage): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(APP_LOCK_EVENT, { detail: { enabled: isAppLockEnabled(storage) } }));
    }
  } catch {
    /* بيئة بلا DOM */
  }
}

export async function enableAppLock(
  password: string,
  options: { recoveryCode?: string; iterations?: number; storage?: AppLockStorage } = {}
): Promise<{ config: AppLockConfig; recoveryCode: string }> {
  const problem = validateAppLockPassword(password);
  if (problem) throw new Error(problem);
  if (isAppLockEnabled(options.storage)) {
    throw new Error('قفل التطبيق مفعّل بالفعل — عطّله بكلمة المرور الحالية أولًا');
  }
  const iterations = Math.max(1_000, Number(options.iterations) || DEFAULT_ITERATIONS);
  const recoveryCode = options.recoveryCode || generateRecoveryCode();
  const [passwordHash, recoveryHash] = await Promise.all([
    hashSecret(password, undefined, iterations),
    hashSecret(normalizeRecoveryCode(recoveryCode), undefined, iterations),
  ]);
  const config: AppLockConfig = {
    version: 1,
    enabled: true,
    password: passwordHash,
    recovery: recoveryHash,
    biometric: null,
    failed_attempts: 0,
    locked_until: 0,
    updated_at: new Date().toISOString(),
  };
  writeAppLock(config, options.storage);
  notifyAppLock(options.storage);
  return { config, recoveryCode };
}

function recordFailure(config: AppLockConfig, now: number): AppLockConfig {
  const attempts = Number(config.failed_attempts || 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    return {
      ...config,
      failed_attempts: 0,
      locked_until: now + LOCKOUT_MS,
      updated_at: new Date(now).toISOString(),
    };
  }
  return { ...config, failed_attempts: attempts, updated_at: new Date(now).toISOString() };
}

export async function verifyAppLockPassword(
  password: string,
  options: { storage?: AppLockStorage; now?: number } = {}
): Promise<VerifyResult> {
  const config = readAppLock(options.storage);
  if (!config) return { ok: false, reason: 'disabled' };
  const now = options.now ?? Date.now();
  if (Number(config.locked_until || 0) > now) {
    return {
      ok: false,
      reason: 'locked',
      retry_after: Math.ceil((Number(config.locked_until) - now) / 1000),
    };
  }
  if (!password) return { ok: false, reason: 'invalid' };
  const candidate = await hashSecret(password, config.password.salt, config.password.iterations);
  if (safeEqual(candidate.hash, config.password.hash)) {
    writeAppLock(
      {
        ...config,
        failed_attempts: 0,
        locked_until: 0,
        updated_at: new Date(now).toISOString(),
      },
      options.storage
    );
    return { ok: true };
  }
  const next = recordFailure(config, now);
  writeAppLock(next, options.storage);
  if (next.locked_until > now) {
    return { ok: false, reason: 'locked', retry_after: Math.ceil(LOCKOUT_MS / 1000) };
  }
  return { ok: false, reason: 'wrong', remaining: Math.max(0, MAX_ATTEMPTS - next.failed_attempts) };
}

export function saveAppLockBiometric(
  biometric: BiometricRecord | null,
  storage?: AppLockStorage
): AppLockConfig | null {
  const config = readAppLock(storage);
  if (!config) throw new Error('فعّل قفل التطبيق أولًا');
  const next = { ...config, biometric, updated_at: new Date().toISOString() };
  writeAppLock(next, storage);
  notifyAppLock(storage);
  return next;
}

export async function disableAppLock(
  password: string,
  options: { storage?: AppLockStorage; now?: number } = {}
): Promise<VerifyResult> {
  const check = await verifyAppLockPassword(password, options);
  if (!check.ok) return check;
  storageOf(options.storage).removeItem(APP_LOCK_KEY);
  notifyAppLock(options.storage);
  return { ok: true };
}

/**
 * استعادة آمنة برمز الاستعادة: تعيّن كلمة مرور جديدة، تُبطل البصمة القديمة،
 * وتصدر رمز استعادة جديدًا بدل الرمز المستهلك.
 */
export async function resetAppLockWithRecovery(
  code: string,
  newPassword: string,
  options: { storage?: AppLockStorage; now?: number; iterations?: number } = {}
): Promise<{ ok: boolean; recoveryCode?: string; reason?: VerifyResult['reason']; retry_after?: number }> {
  const config = readAppLock(options.storage);
  if (!config) return { ok: false, reason: 'disabled' };
  const now = options.now ?? Date.now();
  if (Number(config.locked_until || 0) > now) {
    return {
      ok: false,
      reason: 'locked',
      retry_after: Math.ceil((Number(config.locked_until) - now) / 1000),
    };
  }
  const normalized = normalizeRecoveryCode(code);
  const candidate = await hashSecret(normalized, config.recovery.salt, config.recovery.iterations);
  if (!safeEqual(candidate.hash, config.recovery.hash)) {
    const next = recordFailure(config, now);
    writeAppLock(next, options.storage);
    return { ok: false, reason: next.locked_until > now ? 'locked' : 'wrong' };
  }
  const problem = validateAppLockPassword(newPassword);
  if (problem) throw new Error(problem);
  const iterations = Math.max(1_000, Number(options.iterations) || config.password.iterations);
  const recoveryCode = generateRecoveryCode();
  const [passwordHash, recoveryHash] = await Promise.all([
    hashSecret(newPassword, undefined, iterations),
    hashSecret(normalizeRecoveryCode(recoveryCode), undefined, iterations),
  ]);
  writeAppLock(
    {
      ...config,
      password: passwordHash,
      recovery: recoveryHash,
      biometric: null,
      failed_attempts: 0,
      locked_until: 0,
      updated_at: new Date(now).toISOString(),
    },
    options.storage
  );
  notifyAppLock(options.storage);
  return { ok: true, recoveryCode };
}

/** يمسح القفل وكل ما يمكن أن يعرض بيانات القضايا محليًا. يعيد هل وُجد قفل. */
export async function wipeAppLockAndLocalData(storage?: AppLockStorage): Promise<void> {
  const store = storageOf(storage);
  const keys = [
    APP_LOCK_KEY,
    'whb.auth.cache.v1',
    'whb.mobile.cache.v1',
    'whb.offline.credentials.v1',
    'whb.invite.profile.v1',
    'whb.est.field.v1',
  ];
  for (const key of keys) store.removeItem(key);
  try {
    if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase('whb-lex-offline');
  } catch {
    /* المتصفح قد يمنع الحذف */
  }
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
  } catch {
    /* ignore */
  }
  notifyAppLock(storage);
}
