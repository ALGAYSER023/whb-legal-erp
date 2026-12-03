/**
 * اتصال تطبيق الجوال بخادم المكتب.
 *
 * - يحفظ عنوان الخادم ورمز الجهاز في تخزين الجهاز (Capacitor Preferences،
 *   مع localStorage كبديل على الويب).
 * - التطبيق الأصلي (Android) يعمل من أصول محلية، لذلك كل طلب API يحتاج
 *   عنوان الخادم المطلق ورمز جلسة الجهاز (Authorization: Bearer).
 * - الويب (سطح المكتب أو متصفح الجوال) يبقى كما هو: مسارات نسبية وكوكي جلسة.
 */
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const SERVER_KEY = 'whb.server.url';
const TOKEN_KEY = 'whb.device.token';
const TUNNEL_KEY = 'whb.office.tunnel.url';
const REMEMBER_KEY = 'whb.login.remember';

/** عنوان ثابت يُضمَّن وقت بناء APK — يكفي ليعمل التطبيق بلا أي إعداد من المستخدم. */
export const BUILD_SERVER_URL = normalizeServer(
  String((import.meta as any).env?.VITE_API_BASE_URL || '')
);
/** رابط نفق المكتب الثابت (اختياري) — يُستخدم عند العمل خارج شبكة المكتب. */
export const BUILD_TUNNEL_URL = normalizeServer(
  String((import.meta as any).env?.VITE_OFFICE_TUNNEL_URL || '')
);

let serverUrl = '';
let officeTunnelUrl = '';
let deviceToken = '';
let initialized = false;

export const isNativeApp = () => Capacitor.isNativePlatform();

/** يوحّد عنوان الخادم: يقبل IP أو نطاقًا أو رابط tunnel وينتهي بأصل فقط */
export function normalizeServer(raw: string): string {
  let value = String(raw || '').trim();
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) {
    const host = value.split('/')[0];
    const isLocal =
      /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/i.test(host) ||
      /^\d+\.\d+\.\d+\.\d+/.test(host);
    value = `${isLocal ? 'http' : 'https'}://${value}`;
  }
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

/** يستخرج أصل الخادم من رابط QR (مثل https://xxx.trycloudflare.com/mobile) */
export function serverFromQr(text: string): string {
  const value = String(text || '').trim();
  if (!value) return '';
  try {
    const u = new URL(value);
    return normalizeServer(u.origin);
  } catch {
    return normalizeServer(value);
  }
}

export async function initConnection(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    const [savedServer, savedToken, savedTunnel] = await Promise.all([
      withTimeout(Preferences.get({ key: SERVER_KEY })),
      withTimeout(Preferences.get({ key: TOKEN_KEY })),
      withTimeout(Preferences.get({ key: TUNNEL_KEY })),
    ]);
    serverUrl = normalizeServer(savedServer.value || '') || (isNativeApp() ? BUILD_SERVER_URL : '');
    deviceToken = savedToken.value || '';
    officeTunnelUrl = normalizeServer(savedTunnel.value || '') || BUILD_TUNNEL_URL;
  } catch {
    try {
      serverUrl =
        normalizeServer(localStorage.getItem(SERVER_KEY) || '') || (isNativeApp() ? BUILD_SERVER_URL : '');
      deviceToken = localStorage.getItem(TOKEN_KEY) || '';
      officeTunnelUrl = normalizeServer(localStorage.getItem(TUNNEL_KEY) || '') || BUILD_TUNNEL_URL;
    } catch {
      serverUrl = isNativeApp() ? BUILD_SERVER_URL : '';
      officeTunnelUrl = BUILD_TUNNEL_URL;
      deviceToken = '';
    }
  }
}

export const getServerUrl = () => serverUrl;
export const getDeviceToken = () => deviceToken;
export const getOfficeTunnelUrl = () => officeTunnelUrl;

function withTimeout<T>(promise: Promise<T>, ms = 1500): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('storage-timeout')), ms)),
  ]);
}

async function persist(key: string, value: string) {
  try {
    if (value) await withTimeout(Preferences.set({ key, value }));
    else await withTimeout(Preferences.remove({ key }));
  } catch {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      /* تخزين الجهاز غير متاح — يبقى في الذاكرة لهذه الجلسة */
    }
  }
}

export async function saveServerUrl(value: string): Promise<string> {
  serverUrl = normalizeServer(value);
  await persist(SERVER_KEY, serverUrl);
  return serverUrl;
}

export async function saveOfficeTunnelUrl(value: string): Promise<string> {
  officeTunnelUrl = normalizeServer(value);
  await persist(TUNNEL_KEY, officeTunnelUrl);
  return officeTunnelUrl;
}

/**
 * يحفظ رمز جلسة الجهاز. عند إلغاء «تذكرني» يبقى الرمز لهذه الجلسة فقط
 * ولا يُكتب في تخزين الجهاز، فلا تُستعاد الجلسة عند إعادة فتح التطبيق.
 */
export async function saveDeviceToken(token: string, remember = true): Promise<void> {
  deviceToken = String(token || '');
  await persist(TOKEN_KEY, remember ? deviceToken : '');
}

export async function clearDeviceToken(): Promise<void> {
  deviceToken = '';
  await persist(TOKEN_KEY, '');
}

export async function setRememberLogin(remember: boolean): Promise<void> {
  await persist(REMEMBER_KEY, remember ? '1' : '0');
}

export async function isRememberLogin(): Promise<boolean> {
  try {
    const stored = await withTimeout(Preferences.get({ key: REMEMBER_KEY }));
    return stored.value !== '0';
  } catch {
    try {
      return localStorage.getItem(REMEMBER_KEY) !== '0';
    } catch {
      return true;
    }
  }
}

export async function disconnectServer(): Promise<void> {
  await saveServerUrl('');
  await saveOfficeTunnelUrl('');
  await clearDeviceToken();
}
