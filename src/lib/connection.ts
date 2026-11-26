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

let serverUrl = '';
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
    const [savedServer, savedToken] = await Promise.all([
      Preferences.get({ key: SERVER_KEY }),
      Preferences.get({ key: TOKEN_KEY }),
    ]);
    serverUrl = normalizeServer(savedServer.value || '');
    deviceToken = savedToken.value || '';
  } catch {
    try {
      serverUrl = normalizeServer(localStorage.getItem(SERVER_KEY) || '');
      deviceToken = localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      serverUrl = '';
      deviceToken = '';
    }
  }
}

export const getServerUrl = () => serverUrl;
export const getDeviceToken = () => deviceToken;

async function persist(key: string, value: string) {
  try {
    if (value) await Preferences.set({ key, value });
    else await Preferences.remove({ key });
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

export async function saveDeviceToken(token: string): Promise<void> {
  deviceToken = String(token || '');
  await persist(TOKEN_KEY, deviceToken);
}

export async function clearDeviceToken(): Promise<void> {
  deviceToken = '';
  await persist(TOKEN_KEY, '');
}

export async function disconnectServer(): Promise<void> {
  await saveServerUrl('');
  await clearDeviceToken();
}
