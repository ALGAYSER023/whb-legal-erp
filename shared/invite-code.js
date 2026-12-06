/**
 * دعوة تطبيق الجوال: رمز عشوائي لمرة واحدة فقط، يُخزَّن على الخادم كبصمة
 * SHA-256 مع وقت انتهاء قصير. لا تحمل الرسالة أو الرابط أي كلمة مرور؛ العضو
 * يضع كلمة مروره بنفسه عند فتح الدعوة.
 *
 * الرمز نفسه ليس سرًا خادمًا بعد إرساله، لكنه عديم القيمة بعد الاستخدام أو
 * انتهاء صلاحيته، ولا يمنح أي صلاحية قبل تعيين كلمة المرور.
 */

export const INVITE_SCHEME = 'whblex';
export const INVITE_TTL_MINUTES = 30;
export const INVITE_CODE_LENGTH = 24;

export function normalizeInviteServer(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin;
  } catch {
    return '';
  }
}

/** يوحّد الرمز: يزيل المسافات والشرطات ويحوّله لأحرف كبيرة */
export function normalizeInviteCode(value) {
  return String(value || '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
}

/** رابط عميق يفتح التطبيق ويعرف عنوان الخادم من دون أي كلمة مرور */
export function inviteDeepLink(server, code) {
  const base = normalizeInviteServer(server);
  const token = normalizeInviteCode(code);
  if (!base || !token) return '';
  return `${INVITE_SCHEME}://login?server=${encodeURIComponent(base)}&invite=${encodeURIComponent(token)}`;
}

/** رابط ويب بديل؛ الرمز في الرابط وليس كلمة المرور */
export function inviteWebLink(server, code) {
  const base = normalizeInviteServer(server);
  const token = normalizeInviteCode(code);
  if (!base || !token) return '';
  return `${base}/invite?invite=${encodeURIComponent(token)}`;
}

/**
 * نص رسالة الدعوة: اسم الدخول والرمز فقط. لا تُدرج كلمة المرور هنا إطلاقًا،
 * لأن العضو هو من يضعها عند فتح الرابط.
 */
export function inviteMessage({
  name,
  username,
  roleLabel,
  office,
  server,
  code,
  ttlMinutes = INVITE_TTL_MINUTES,
}) {
  const deep = inviteDeepLink(server, code);
  const web = inviteWebLink(server, code);
  const token = normalizeInviteCode(code);
  return [
    `دعوة الدخول إلى تطبيق «وَهْب ليكس | WHB Lex»${office ? ` — ${office}` : ''}`,
    '',
    `الاسم: ${name || username}`,
    `الصفة: ${roleLabel || ''}`.trim(),
    `اسم المستخدم: ${username}`,
    `رمز الدعوة لمرة واحدة: ${token}`,
    `صلاحية الرمز: ${ttlMinutes} دقيقة فقط، ويعمل مرة واحدة.`,
    '',
    'افتح الرابط التالي من جوالك لربط التطبيق بخادم المكتب:',
    deep,
    '',
    'رابط ويب بديل (إن لم يُفتح التطبيق):',
    web,
    '',
    'عند فتح الدعوة ستضع كلمة المرور التي تختارها بنفسك. لا نرسل كلمة المرور في الرسالة أو الرابط.',
    'بعد ذلك يعمل الدخول لاحقًا من المنزل أو المحكمة حتى لو كان خادم المكتب مغلقًا، وتُرسل تقاريرك تلقائيًا عند عودة الاتصال.',
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n');
}
