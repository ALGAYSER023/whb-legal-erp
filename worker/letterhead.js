/**
 * ترويسة مكتب المحامي — مصدر واحد لكل مستند يُولّده النظام.
 *
 * تُقرأ بيانات المكتب من office_settings (المفتاح minute_letterhead الذي تحفظه
 * صفحة الإعدادات)، ويُضمّن الشعار كـ data URL حتى تُطبع الصفحة بلا أي طلب
 * إضافي مصادَق عليه. تُستخدم الترويسة في العرائض والمذكرات وسندات القبض/الصرف.
 */
import { BRAND } from '../shared/brand.js';
import { OFFICE_LINK_FIELDS, normalizeOfficeUrl, normalizeWhatsAppNumber } from '../shared/office-links.js';
import {
  letterheadCss,
  letterheadHeaderHtml,
  letterheadFooterHtml,
  letterheadDocumentHtml,
  paginateScript,
  sanitizeDocumentHtml,
  TEMPLATE_IDS,
} from '../shared/letterhead-theme.js';

export { letterheadDocumentHtml, paginateScript, sanitizeDocumentHtml };

export const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const NAVY = '#0d1f42';
export const NAVY_2 = '#1c3f7d';
export const GOLD = '#c1a24e';
export const MUTED = '#5b6577';

export function parseJson(value, fallback = {}) {
  if (!value) return fallback;
  try {
    return JSON.parse(value) || fallback;
  } catch {
    return fallback;
  }
}

const LOGO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

/** يقرأ بيانات المكتب ويجهّز الشعار data URL (بحد أقصى ~400KB) */
export async function readOffice(env) {
  const rows = await env.DB.prepare('SELECT setting_key, setting_value FROM office_settings').all();
  const map = {};
  for (const row of rows.results || []) map[row.setting_key] = row.setting_value;
  const letter = parseJson(map.minute_letterhead);
  // هوية النسخة المباعة: اسم المكتب من ملف الترخيص ما دامت الإعدادات لم تُخصّص بعد
  const licensedOffice = env?.LICENSE?.office;
  const licenseName =
    typeof licensedOffice === 'string' ? licensedOffice : String(licensedOffice?.name || '').trim();
  const name = String(letter.officeName || '').trim();
  /* اسم النظام القديم لا يظهر أبدًا على الورق: يُعامَل كأنه غير مضبوط */
  const proceduralName = name === BRAND.full || /WHB\s*Lex/i.test(name) || /وَهْب\s*ليكس/.test(name);
  const profession = ['lawyer', 'notary', 'arbitrator', 'mixed'].includes(letter.profession)
    ? letter.profession
    : 'lawyer';
  const defaultName =
    {
      lawyer: 'مكتب المحاماة',
      notary: 'الأمين الشرعي',
      arbitrator: 'مركز التحكيم',
      mixed: 'مكتب المحاماة والتوثيق',
    }[profession] || 'مكتب المحاماة';
  const resolvedName = name && !proceduralName ? name : licenseName || defaultName;
  const office = {
    name: resolvedName,
    department: String(letter.department || '').trim(),
    address: String(letter.address || '').trim(),
    phone: String(letter.phone || '').trim(),
    mobile: String(letter.mobile || '').trim(),
    email: String(letter.email || '').trim(),
    footer: [resolvedName, String(letter.department || '').trim()].filter(Boolean).join(' — '),
    nameEn: String(letter.officeNameEn || '').trim(),
    specialties: String(letter.specialties || letter.department || '').trim(),
    manager: String(letter.managerName || '').trim(),
    managerTitle: String(letter.managerTitle || '').trim(),
    license: String(letter.licenseNo || '').trim(),
    profession: ['lawyer', 'notary', 'arbitrator', 'mixed'].includes(letter.profession)
      ? letter.profession
      : 'lawyer',
    notaryRegister: String(letter.notaryRegister || '').trim(),
    notaryArea: String(letter.notaryArea || '').trim(),
    template: TEMPLATE_IDS.includes(letter.template) ? letter.template : 'royal',
    mark: letter.mark === 'logo' || letter.mark === 'both' ? letter.mark : 'scales',
    paperMode: letter.paperMode === 'preprinted' ? 'preprinted' : 'letterhead',
    paperMarginMm: Math.min(80, Math.max(0, Number(letter.paperMarginMm ?? 40) || 0)),
    logoKey: String(letter.logoKey || '').trim(),
    logo: '',
  };
  for (const field of OFFICE_LINK_FIELDS) {
    office[field.key] =
      field.kind === 'phone' ? normalizeWhatsAppNumber(letter[field.key]) : normalizeOfficeUrl(letter[field.key]);
  }
  if (office.logoKey && env.FILES) {
    try {
      const obj = await env.FILES.get(office.logoKey);
      if (obj) {
        const bytes = new Uint8Array(
          obj.arrayBuffer ? await obj.arrayBuffer() : await new Response(obj.body).arrayBuffer()
        );
        if (bytes.length && bytes.length <= 400 * 1024) {
          const ext = office.logoKey.split('.').pop()?.toLowerCase() || 'png';
          const mime = obj.httpMetadata?.contentType || LOGO_MIME[ext] || 'image/png';
          let binary = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          }
          office.logo = `data:${mime};base64,${btoa(binary)}`;
        }
      }
    } catch {
      office.logo = '';
    }
  }
  return office;
}


/** استجابة HTML موحّدة لصفحات الطباعة */
export const htmlResponse = (html) =>
  new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'SAMEORIGIN',
    },
  });

/** أنماط الورقة A4 المشتركة بين كل المستندات المطبوعة (أكليشة + إطار + تذييل) */
export function sheetStyles({ page = 'A4 portrait', office } = {}) {
  return `${letterheadCss({
    template: office?.template || 'royal',
    font: office?.font,
    page,
    prePrinted: office?.paperMode === 'preprinted',
    topMm: office?.paperMarginMm,
  })}
  .body .lead { font-weight:600; }
  .sheet .doc-foot { margin-top:auto; padding-top:10px; border-top:1px solid #dbe2ef; text-align:center; font-size:10.5px; color:#5b6577; }
  @media print {
    body { background:#fff; }
    .sheet, .doc-sheet { box-shadow:none; margin:0; width:210mm; }
    .actions { display:none; }
    @page { size:${page}; margin:0; }
  }`;
}

/** رأس الترويسة (القالب الموحّد: عربي يمينًا، ميزان/شعار وسطًا، إنجليزي يسارًا) */
export function letterheadHeader(office) {
  return letterheadHeaderHtml(office, { font: office?.font });
}

/** تذييل المستند الموحّد: بيانات المكتب + ترقيم الصفحات */
export function letterheadFooter(office, { pageLabel = false, page, total } = {}) {
  return letterheadFooterHtml(office, { pageLabel, page, total });
}
