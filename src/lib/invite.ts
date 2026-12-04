/**
 * تطبيق دعوة المكتب: يفك رمز الدعوة من رابط واتساب ويحفظ — بصمت — عنوان
 * خادم المكتب أو نفق الاتصال، وبيانات التحقق المحلية للدور، فيفتح المحامي
 * التطبيق ويسجّل الدخول من أي مكان حتى لو كان خادم المكتب مغلقًا.
 */
import { openInvite, inviteDeepLink } from '../../shared/invite-code.js';
import { isNativeApp, saveOfficeTunnelUrl, saveServerUrl } from './connection';
import { saveOfflineCredential, saveInviteProfile } from './offline-auth';

export type InvitePayload = {
  v: 1;
  s: string;
  t?: string;
  u: string;
  p: string;
  n?: string;
  r?: string;
  m?: string[];
  o?: string;
  iat?: string;
};

/** يستخرج رمز الدعوة من whblex://login?config=… أو https://…/invite?config=… */
export function inviteCodeFromUrl(href: string): string {
  const raw = String(href || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const isDeep = url.protocol === 'whblex:';
    const isWeb = (url.protocol === 'http:' || url.protocol === 'https:') && /(^|\/)invite\/?$/.test(url.pathname);
    if (!isDeep && !isWeb) return '';
    return url.searchParams.get('config') || url.searchParams.get('code') || '';
  } catch {
    return '';
  }
}

export function deepLinkForCode(code: string): string {
  return inviteDeepLink(code);
}

/** يفك الرمز ويحفظ عنوان الخادم وبيانات الدور محليًا. يعيد null إن كان تالفًا. */
export async function applyInviteCode(code: string): Promise<InvitePayload | null> {
  const payload = ((await openInvite(code)) as InvitePayload | null) || null;
  if (!payload) return null;
  await saveServerUrl(payload.s);
  if (payload.t) await saveOfficeTunnelUrl(payload.t);
  await saveOfflineCredential(payload.u, payload.p, payload.o || '');
  await saveInviteProfile({
    username: payload.u,
    name: payload.n || payload.u,
    role: payload.r || '',
    modules: Array.isArray(payload.m) ? payload.m : [],
    office: payload.o || '',
    server: payload.s,
  });
  return payload;
}

/**
 * معالج عام لروابط الدخول: يعمل عند فتح التطبيق من الرابط وعند وصوله وهو مفتوح.
 * يعيد true إذا طُبّقت دعوة فعلًا.
 */
export async function consumeInviteUrl(href: string): Promise<boolean> {
  const code = inviteCodeFromUrl(href);
  if (!code) return false;
  const payload = await applyInviteCode(code).catch(() => null);
  return Boolean(payload);
}

/** داخل التطبيق الأصلي: يحفظ الدعوة ثم يعيد فتح الواجهة على شاشة الدخول */
export async function handleInviteUrl(href: string): Promise<boolean> {
  const applied = await consumeInviteUrl(href);
  if (applied && isNativeApp()) {
    try {
      window.location.replace('/mobile');
    } catch {
      /* ignore */
    }
  }
  return applied;
}
