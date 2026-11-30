/**
 * روابط المكتب العامة — مصدر واحد للإعدادات والواجهة والترويسة.
 *
 * كل الروابط تُخزَّن كـ http(s) فقط، وواتساب يُخزَّن كرقم دولي بأرقام فقط.
 * لا تُستخدم هذه القيم في تنفيذ أي طلب إلى الموقع؛ هي روابط فتح خارجية فقط.
 */

export const OFFICE_LINK_FIELDS = [
  { key: 'website', label: 'موقع المكتب', icon: '🌐', kind: 'url' },
  { key: 'facebook', label: 'فيسبوك', icon: 'f', kind: 'url' },
  { key: 'instagram', label: 'إنستغرام', icon: 'IG', kind: 'url' },
  { key: 'twitter', label: 'X / تويتر', icon: 'X', kind: 'url' },
  { key: 'linkedin', label: 'لينكدإن', icon: 'in', kind: 'url' },
  { key: 'youtube', label: 'يوتيوب', icon: '▶', kind: 'url' },
  { key: 'tiktok', label: 'تيك توك', icon: '♪', kind: 'url' },
  { key: 'whatsapp', label: 'واتساب', icon: 'WA', kind: 'phone' },
];

/** يحوّل قيمة إلى رابط http(s) آمن أو يعيد '' */
export function normalizeOfficeUrl(value) {
  let raw = String(value ?? '').trim();
  if (!raw) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString().slice(0, 500);
  } catch {
    return '';
  }
}

/** رقم واتساب دولي: أرقام فقط، 7–15 رقمًا */
export function normalizeWhatsAppNumber(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return '';
  return digits;
}

/** رابط واتساب جاهز من الرقم المخزَّن */
export function whatsappLink(value) {
  const digits = normalizeWhatsAppNumber(value);
  return digits ? `https://wa.me/${digits}` : '';
}

/** يعيد روابط المكتب الجاهزة للعرض من إعدادات readOfficeSettings/readOffice */
export function officeLinks(settings) {
  if (!settings) return [];
  return OFFICE_LINK_FIELDS.map((field) => {
    const href =
      field.kind === 'phone' ? whatsappLink(settings[field.key]) : normalizeOfficeUrl(settings[field.key]);
    return { ...field, href };
  }).filter((item) => Boolean(item.href));
}
