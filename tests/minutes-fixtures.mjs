/**
 * أدوات مشتركة لاختبارَي محاضر الأمانة (التحكيم والتركات): نداء مسار المحرك
 * نفسه، وورقة ممسوحة مكتوبة بخط اليد بلا أي رمز QR.
 */
import sharp from 'sharp';

/** نداء موحّد لمسار محرك (تحكيم أو تركات) بأصل ونفس الطلب الحقيقي. */
export function makeMinuteCall(handler, env, defaults = {}) {
  return async function call(method, url, body, options = {}) {
    const user = options.user || defaults.user;
    const perms = options.perms || defaults.perms;
    const pathname = url.split('?')[0];
    const request = new Request(`http://localhost${url}`, {
      method,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const res = await handler({
      request,
      env,
      url: new URL(request.url),
      path: pathname,
      method,
      seg: pathname.split('/').filter(Boolean),
      user,
      perms,
      sameOrigin: () => true,
    });
    if (!res) return { status: 0, data: null };
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data, contentType: res.headers.get('content-type') || '' };
  };
}

/** ورقة بيضاء فيها سطور بخط اليد — أشكال فقط، بلا QR وبلا خطوط نظام. */
export async function handwrittenScan(lines = 18) {
  const rows = Array.from({ length: lines }, (_, i) => {
    const width = 240 + ((i * 137) % 420);
    return `<rect x="120" y="${120 + i * 42}" width="${width}" height="6" fill="#1b2b4b" />`;
  }).join('');
  return sharp(
    Buffer.from(
      `<svg width="1240" height="1754" xmlns="http://www.w3.org/2000/svg">
         <rect width="1240" height="1754" fill="#f7f7f2" />
         <rect x="120" y="60" width="1000" height="10" fill="#0d1f42" />
         ${rows}
         <path d="M760 1600 q40 -50 90 0 q40 40 80 -10" stroke="#1b2b4b" stroke-width="5" fill="none" />
       </svg>`
    )
  )
    .png()
    .toBuffer();
}
