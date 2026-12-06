/**
 * دعوة المكتب: رابط عميق أو رابط ويب يحمل رمزًا عشوائيًا لمرة واحدة فقط.
 * لا يُفك أي رمز هنا ولا تُحفظ كلمة مرور؛ الخادم يتحقق من الرمز عند فتح
 * شاشة الدعوة، والعضو يضع كلمة مروره بنفسه.
 */
import { inviteDeepLink, normalizeInviteCode, normalizeInviteServer } from '../../shared/invite-code.js';
import { isNativeApp, saveServerUrl } from './connection';
import { saveAppMode } from './app-mode';

export type InviteLink = {
  server: string;
  token: string;
};

/** يستخرج عنوان الخادم والرمز من whblex://login?server=…&invite=… أو https://…/invite?invite=… */
export function parseInviteLink(href: string): InviteLink | null {
  const raw = String(href || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const isDeep = url.protocol === 'whblex:';
    const isWeb = (url.protocol === 'http:' || url.protocol === 'https:') && /(^|\/)invite\/?$/.test(url.pathname);
    if (!isDeep && !isWeb) return null;
    const token = normalizeInviteCode(
      url.searchParams.get('invite') || url.searchParams.get('token') || url.searchParams.get('code') || ''
    );
    // روابط الإصدار القديم كانت تحمل كلمة المرور داخل الحمولة المشفّرة؛ لا تُقبل.
    if (!token || token.startsWith('V1.')) return null;
    if (!/^[A-Z2-9]{16,64}$/.test(token)) return null;
    const server = isDeep
      ? normalizeInviteServer(url.searchParams.get('server') || url.searchParams.get('s') || '')
      : normalizeInviteServer(url.searchParams.get('server') || url.searchParams.get('s') || '') || url.origin;
    if (isDeep && !server) return null;
    return { server, token };
  } catch {
    return null;
  }
}

export function deepLinkForInvite(server: string, token: string): string {
  return inviteDeepLink(server, token);
}

/**
 * يحفظ عنوان الخادم من الدعوة على الجهاز، ثم يعيد توجيه التطبيق إلى شاشة
 * وضع كلمة المرور. على الويب تبقى الشاشة على نفس الأصل.
 */
export async function handleInviteUrl(href: string): Promise<boolean> {
  const link = parseInviteLink(href);
  if (!link) return false;
  if (link.server) {
    const saved = await saveServerUrl(link.server);
    if (!saved && isNativeApp()) return false;
  }
  if (isNativeApp()) {
    /* دعوة المكتب تعني عضو فريق: يُعطَّل محرّك الجهاز قبل إعادة التحميل */
    saveAppMode('team');
    try {
      window.location.replace(
        `/invite?invite=${encodeURIComponent(link.token)}${link.server ? `&server=${encodeURIComponent(link.server)}` : ''}`
      );
    } catch {
      return false;
    }
  }
  return true;
}
