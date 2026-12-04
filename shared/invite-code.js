/**
 * رمز دعوة تطبيق الجوال: يضمّن عنوان خادم المكتب (أو نفق الاتصال) وبيانات
 * التحقق المحلية للدور، ويُشفّر AES-GCM بمفتاح مشتق من أصل الخادم نفسه.
 * يستخدمه المكتب لتوليد الرابط، والتطبيق لفكّه وحفظ الاتصال بصمت.
 *
 * ليست حزمة سرية: الغرض منع القراءة العابرة للرسائل وضمان سلامة الرمز،
 * أما الصلاحيات الفعلية فتبقى محكومة بجلسة الخادم عند كل طلب.
 */

const VERSION = 'v1';
const PEPPER = 'whb-lex-invite-v1';

export const INVITE_SCHEME = 'whblex';

function bytesToBase64Url(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function normalizeInviteServer(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin;
  } catch {
    return '';
  }
}

async function inviteKey(server) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${PEPPER}|${server}`));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** يشفّر حمولة الدعوة ويعيد الرمز بصيغة v1.<server>.<iv>.<cipher> */
export async function sealInvite(payload) {
  const server = normalizeInviteServer(payload?.s);
  if (!server) throw new Error('عنوان الخادم غير صالح');
  if (!payload?.u || !payload?.p) throw new Error('بيانات الدعوة ناقصة');
  const clean = {
    ...payload,
    v: 1,
    s: server,
    iat: payload.iat || new Date().toISOString(),
  };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await inviteKey(server);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(clean))
  );
  return [VERSION, bytesToBase64Url(new TextEncoder().encode(server)), bytesToBase64Url(iv), bytesToBase64Url(new Uint8Array(cipher))].join('.');
}

/** يفك رمز الدعوة؛ يعيد null لأي رمز تالف أو غير قابل للفك */
export async function openInvite(code) {
  const parts = String(code || '').trim().split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  let server = '';
  try {
    server = normalizeInviteServer(new TextDecoder().decode(base64UrlToBytes(parts[1])));
    if (!server) return null;
    const iv = base64UrlToBytes(parts[2]);
    const cipher = base64UrlToBytes(parts[3]);
    const key = await inviteKey(server);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
    const payload = JSON.parse(new TextDecoder().decode(plain));
    if (payload?.v !== 1 || payload?.s !== server || !payload?.u || !payload?.p) return null;
    return payload;
  } catch {
    return null;
  }
}

export function inviteDeepLink(code) {
  return `${INVITE_SCHEME}://login?config=${encodeURIComponent(code)}`;
}

export function inviteWebLink(server, code) {
  const base = normalizeInviteServer(server);
  if (!base) return '';
  return `${base}/invite?config=${encodeURIComponent(code)}`;
}

/** نص رسالة واتساب: بيانات الدخول + رابطان (تطبيق ثم ويب بديل) */
export function inviteMessage({ name, username, password, roleLabel, office, server, code }) {
  const deep = inviteDeepLink(code);
  const web = inviteWebLink(server, code);
  return [
    `دعوة الدخول إلى تطبيق «وَهْب ليكس | WHB Lex»${office ? ` — ${office}` : ''}`,
    '',
    `الاسم: ${name || username}`,
    `الصفة: ${roleLabel || ''}`.trim(),
    `اسم المستخدم: ${username}`,
    `كلمة المرور: ${password}`,
    '',
    'افتح الرابط التالي من جوالك لربط التطبيق بخادم المكتب تلقائيًا:',
    deep,
    '',
    `رابط ويب بديل (إن لم يُفتح التطبيق):`,
    web,
    '',
    'بعد فتح الرابط مرة واحدة، سجّل الدخول من التطبيق باسم المستخدم وكلمة المرور — يعمل الدخول لاحقًا من المنزل أو المحكمة حتى لو كان خادم المكتب مغلقًا، وتُرسل تقاريرك تلقائيًا عند عودة الاتصال.',
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n');
}
