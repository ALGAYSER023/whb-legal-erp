/**
 * تحقق دخول محلي للعمل الميداني دون إنترنت.
 *
 * لا تُحفظ كلمة المرور نصًا أبدًا: يُحفظ مشتق PBKDF2-SHA256 مع ملح عشوائي،
 * ويُقارن محليًا فقط عند تعذر الوصول إلى خادم المكتب. الصلاحيات والبيانات
 * تأتي من آخر جلسة ناجحة محفوظة، ولا تُمنح أي صلاحية جديدة دون إنترنت.
 */
import { Preferences } from '@capacitor/preferences';

const KEY = 'whb.offline.credentials.v1';
const INVITE_KEY = 'whb.invite.profile.v1';
const ITERATIONS = 120000;

/** ملف الدور المحفوظ من رابط الدعوة — يتيح أول دخول ميداني قبل أي جلسة ناجحة */
export type InviteProfile = {
  v: 1;
  username: string;
  name: string;
  role: string;
  modules: string[];
  office: string;
  server: string;
  saved_at: string;
};

type OfflineRecord = {
  v: 1;
  username: string;
  salt: string;
  hash: string;
  office?: string;
  saved_at: string;
};

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function fromBase64(value: string): Uint8Array {
  const text = atob(value);
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

async function derive(password: string, salt: Uint8Array): Promise<string> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as unknown as BufferSource, iterations: ITERATIONS },
    material,
    256
  );
  return toBase64(new Uint8Array(bits));
}

function withTimeout<T>(promise: Promise<T>, ms = 1500): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('storage-timeout')), ms)),
  ]);
}

async function readKey(key: string): Promise<string> {
  try {
    return (await withTimeout(Preferences.get({ key }))).value || '';
  } catch {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }
}

async function writeKey(key: string, value: string): Promise<void> {
  try {
    if (value) await withTimeout(Preferences.set({ key, value }));
    else await withTimeout(Preferences.remove({ key }));
  } catch {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      /* لا تخزين متاح */
    }
  }
}

const readRaw = () => readKey(KEY);
const writeRaw = (value: string) => writeKey(KEY, value);

function parse(raw: string): OfflineRecord | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.v === 1 && parsed.username && parsed.salt && parsed.hash) return parsed;
  } catch {
    /* ignore */
  }
  return null;
}

export async function saveOfflineCredential(
  username: string,
  password: string,
  office = ''
): Promise<void> {
  const normalized = String(username || '').trim();
  if (!normalized || !password) return;
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const record: OfflineRecord = {
      v: 1,
      username: normalized,
      salt: toBase64(salt),
      hash: await derive(password, salt),
      office: String(office || '').trim() || undefined,
      saved_at: new Date().toISOString(),
    };
    await writeRaw(JSON.stringify(record));
  } catch {
    /*WebCrypto غير متاح — لا نخزّن بديلًا أقل أمانًا */
  }
}

export async function clearOfflineCredential(): Promise<void> {
  await writeRaw('');
  await writeKey(INVITE_KEY, '');
}

export async function saveInviteProfile(input: {
  username: string;
  name: string;
  role: string;
  modules: string[];
  office?: string;
  server: string;
}): Promise<void> {
  const profile: InviteProfile = {
    v: 1,
    username: String(input.username || '').trim(),
    name: String(input.name || input.username || '').trim(),
    role: String(input.role || ''),
    modules: Array.isArray(input.modules) ? input.modules.filter((m) => typeof m === 'string') : [],
    office: String(input.office || '').trim(),
    server: String(input.server || ''),
    saved_at: new Date().toISOString(),
  };
  if (!profile.username) return;
  await writeKey(INVITE_KEY, JSON.stringify(profile));
}

export async function getInviteProfile(): Promise<InviteProfile | null> {
  const raw = await readKey(INVITE_KEY);
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.v === 1 && parsed.username && parsed.role) return parsed as InviteProfile;
  } catch {
    /* ignore */
  }
  return null;
}

export async function verifyOfflineCredential(username: string, password: string): Promise<boolean> {
  const record = parse(await readRaw());
  if (!record) return false;
  if (record.username.trim().toLowerCase() !== String(username || '').trim().toLowerCase()) return false;
  try {
    const hash = await derive(password, fromBase64(record.salt));
    return hash === record.hash;
  } catch {
    return false;
  }
}

export async function getOfflineProfile(): Promise<{ username: string; office: string; saved_at: string } | null> {
  const record = parse(await readRaw());
  if (!record) return null;
  return { username: record.username, office: record.office || '', saved_at: record.saved_at };
}

export async function hasOfflineCredential(): Promise<boolean> {
  return Boolean(parse(await readRaw()));
}
