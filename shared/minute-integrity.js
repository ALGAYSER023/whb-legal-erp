/**
 * بصمة صفحات المحضر: رمز QR واحد في كل صفحة يحمل نوع المحضر ونسخته والمرجع
 * ورقم الصفحة والمجموع. تُقرأ الرموز عند رفع النسخة الموقّعة، فتكشف صفحة
 * من محضر آخر (مرجع مختلف) أو صفحة مكررة أو صفحة ناقصة.
 */

const PREFIX = 'WHB-MIN';
const VERSION = '2';

/** أسماء التوقيع في المحضر — مصدر البصمة التي تُطبع في QR */
export function signatureNames(signatureGroups) {
  return (signatureGroups || [])
    .flatMap((group) => group?.names || [])
    .map((name) => String(name || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** بصمة أسماء الموقّعين + عدد خانات التوقيع المتوقعة */
export async function signatureManifest(signatureGroups) {
  const names = signatureNames(signatureGroups);
  return { namesHash: await sha256Hex(names.join('\n')), signatures: names.length, names };
}

/** تطبيع عربي للمقارنة: تشكيل/همزات/تطويل/علامات ومسافات */
export function normalizeMinuteText(value) {
  return String(value || '')
    /* NFKC يفكّ روابط مثل «ﷲ» وأشكال العرض العربية التي يخرج بها مستخرِج
       نص PDF، فتُقارن الأسماء بحروفها الأصلية. */
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * الأسماء المفقودة من نص النسخة الموقّعة (PDF بنص قابل للاستخراج).
 * الصور الممسوحة بلا طبقة نص تُتخطى لأن التحقق يقوم على بصمة QR.
 */
export function missingMinuteNames(text, names) {
  const haystack = normalizeMinuteText(text);
  if (haystack.length < 40) return [];
  return (names || []).filter((name) => {
    const full = normalizeMinuteText(name);
    const base = normalizeMinuteText(String(name || '').split(' — ')[0]);
    return full && !haystack.includes(full) && !(base && haystack.includes(base));
  });
}

export function minuteQrPayload(ref, page, total, { namesHash = '', signatures = 0 } = {}) {
  return `${PREFIX}|${VERSION}|${encodeURIComponent(String(ref || ''))}|${Number(page)}|${Number(total)}|${namesHash}|${Number(signatures) || 0}`;
}

export function parseMinuteQrPayload(raw) {
  const parts = String(raw || '').trim().split('|');
  if (![5, 7].includes(parts.length) || parts[0] !== PREFIX || !['1', '2'].includes(parts[1])) return null;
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
  return {
    ref,
    page,
    total,
    version: parts[1],
    namesHash: parts[1] === '2' ? String(parts[5] || '') : '',
    signatures: parts[1] === '2' ? Number(parts[6]) || 0 : 0,
  };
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
export function minuteSealProblem(codes, { ref, pageCount, expected } = {}) {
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
  if (expected) {
    const missingManifest = parsed.find((p) => !p.namesHash);
    if (missingManifest) {
      return 'بصمة المحضر قديمة ولا تحمل أسماء الموقّعين — أعد طباعة المحضر بالنسخة الحالية';
    }
    const changed = parsed.find(
      (p) => p.namesHash !== expected.namesHash || Number(p.signatures) !== Number(expected.signatures)
    );
    if (changed) {
      return `أسماء أو توقيعات المحضر تغيّرت بعد الطباعة (المتوقع ${expected.signatures} توقيعًا) — أعد الطباعة والرفع`;
    }
  }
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
