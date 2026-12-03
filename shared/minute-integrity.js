/**
 * بصمة صفحات المحضر: رمز QR واحد في كل صفحة يحمل نوع المحضر ونسخته والمرجع
 * ورقم الصفحة والمجموع. تُقرأ الرموز عند رفع النسخة الموقّعة، فتكشف صفحة
 * من محضر آخر (مرجع مختلف) أو صفحة مكررة أو صفحة ناقصة.
 */

const PREFIX = 'WHB-MIN';
const VERSION = '1';

export function minuteQrPayload(ref, page, total) {
  return `${PREFIX}|${VERSION}|${encodeURIComponent(String(ref || ''))}|${Number(page)}|${Number(total)}`;
}

export function parseMinuteQrPayload(raw) {
  const parts = String(raw || '').trim().split('|');
  if (parts.length !== 5 || parts[0] !== PREFIX || parts[1] !== VERSION) return null;
  let ref = '';
  try {
    ref = decodeURIComponent(parts[2]);
  } catch {
    return null;
  }
  const page = Number(parts[3]);
  const total = Number(parts[4]);
  if (!ref || !Number.isInteger(page) || !Number.isInteger(total)) return null;
  if (page < 1 || total < 1 || page > total) return null;
  return { ref, page, total };
}

/** QR SVG صغير يُطبع في زاوية كل صفحة (بلا هامش ليبقى داخل A4) */
export async function minuteQrSvg(payload, width = 96) {
  const { default: QRCode } = await import('qrcode');
  return QRCode.toString(payload, {
    type: 'svg',
    margin: 0,
    width,
    errorCorrectionLevel: 'M',
    color: { dark: '#0d1f42', light: '#ffffff' },
  });
}

/**
 * يتحقق من مجموعة رموز مقروءة من النسخة الموقّعة.
 * @returns {string} رسالة الخطأ، أو '' إذا كانت الصفحات مكتملة ومتوافقة.
 */
export function minuteSealProblem(codes, { ref, pageCount } = {}) {
  const raw = (codes || []).filter(Boolean);
  if (!raw.length) return 'لا تحمل النسخة الموقّعة أي بصمة QR — أعد طباعة المحضر ورفع النسخة الأصلية';
  const parsed = [];
  for (const code of raw) {
    const item = parseMinuteQrPayload(code);
    if (!item) return 'تحتوي النسخة على بصمة QR غير صالحة — قد تكون الصفحة مستبدلة';
    parsed.push(item);
  }
  const expectedRef = String(ref || '');
  const foreign = parsed.find((p) => p.ref !== expectedRef);
  if (foreign) {
    return `الصفحة ${foreign.page} تحمل مرجع محضر آخر (${foreign.ref}) بدل ${expectedRef} — استبدال صفحة`;
  }
  const totals = new Set(parsed.map((p) => p.total));
  if (totals.size !== 1) return 'بصمات الصفحات تحمل أعداد صفحات متضاربة — استبدال صفحة';
  const total = parsed[0].total;
  if (pageCount != null && Number(pageCount) !== total) {
    return `النسخة الموقّعة فيها ${pageCount} صفحة والمحضر المطبوع ${total} — فقدان صفحة`;
  }
  const seen = new Set();
  for (const item of parsed) {
    if (seen.has(item.page)) return `الصفحة ${item.page} مكررة — استبدال صفحة`;
    seen.add(item.page);
  }
  const missing = [];
  for (let page = 1; page <= total; page += 1) if (!seen.has(page)) missing.push(page);
  if (missing.length) return `صفحات ناقصة: ${missing.join('، ')} من ${total} — فقدان صفحة`;
  return '';
}
