/**
 * ترويسة مكتب المحامي — مصدر واحد لكل مستند يُولّده النظام.
 *
 * تُقرأ بيانات المكتب من office_settings (المفتاح minute_letterhead الذي تحفظه
 * صفحة الإعدادات)، ويُضمّن الشعار كـ data URL حتى تُطبع الصفحة بلا أي طلب
 * إضافي مصادَق عليه. تُستخدم الترويسة في العرائض والمذكرات وسندات القبض/الصرف.
 */
import { BRAND } from '../shared/brand.js';
import { OFFICE_LINK_FIELDS, normalizeOfficeUrl, normalizeWhatsAppNumber } from '../shared/office-links.js';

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
  const office = {
    name: String(letter.officeName || BRAND.full).trim() || BRAND.full,
    department: String(letter.department || '').trim(),
    address: String(letter.address || '').trim(),
    phone: String(letter.phone || '').trim(),
    email: String(letter.email || '').trim(),
    footer: String(letter.footer || `${BRAND.full} — ${BRAND.tagline}`).trim(),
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

/** أنماط الورقة A4 المشتركة بين كل المستندات المطبوعة */
export function sheetStyles({ page = 'A4 portrait' } = {}) {
  return `
  :root { --navy:${NAVY}; --navy2:${NAVY_2}; --gold:${GOLD}; --muted:${MUTED}; }
  * { box-sizing: border-box; }
  body { font-family:"Segoe UI",Tahoma,"Noto Naskh Arabic",serif; margin:0; background:#eef1f7; color:#16233c; }
  .sheet { background:#fff; width:190mm; min-height:270mm; margin:16px auto 24px; padding:16mm 16mm 12mm;
           box-shadow:0 8px 32px rgba(13,31,66,.16); display:flex; flex-direction:column; }
  .lh { display:flex; align-items:center; gap:14px; padding-bottom:10px; }
  .lh-logo { width:64px; height:64px; object-fit:contain; flex:none; }
  .lh-name { font-size:22px; font-weight:700; color:var(--navy); margin:0; letter-spacing:.2px; }
  .lh-sub { font-size:11.5px; color:var(--muted); line-height:1.7; margin-top:3px; }
  .lh-contact { margin-inline-start:auto; text-align:left; font-size:11px; color:var(--muted); line-height:1.8; white-space:nowrap; }
  .gold-rule { height:3px; background:linear-gradient(90deg,var(--navy),var(--gold)); border-radius:2px; }
  .doc-meta { display:flex; justify-content:space-between; gap:12px; font-size:11.5px; color:var(--muted); margin:10px 0 0; }
  h1.doc-title { text-align:center; color:var(--navy); font-size:20px; margin:18px 0 4px; }
  .doc-kind { text-align:center; font-size:12px; color:var(--gold); font-weight:700; letter-spacing:2px; }
  .case-box { margin:14px 0 6px; border:1px solid #dbe2ef; border-radius:8px; overflow:hidden; font-size:12.5px; }
  .case-box div { display:flex; gap:8px; padding:7px 12px; border-bottom:1px solid #eef1f7; }
  .case-box div:last-child { border-bottom:0; }
  .case-box b { color:var(--navy); min-width:96px; }
  .body { flex:1; font-size:14px; line-height:2.05; text-align:justify; margin-top:14px; }
  .body p { margin:0 0 10px; }
  .body .lead { font-weight:600; }
  .respect { margin-top:22px; font-size:13.5px; }
  .sign { margin-top:44px; display:flex; justify-content:flex-end; }
  .sign-box { text-align:center; min-width:62mm; font-size:12.5px; color:var(--navy); }
  .sign-line { border-top:1px dashed #a9b6cf; margin-top:34px; padding-top:8px; }
  .doc-foot { margin-top:auto; padding-top:10px; border-top:1px solid #dbe2ef; text-align:center; font-size:10.5px; color:var(--muted); line-height:1.7; }
  .actions { text-align:center; margin:0 0 26px; }
  .actions button { background:var(--navy); color:#fff; border:0; padding:10px 24px; border-radius:8px; font-size:14px; cursor:pointer; }
  .actions .hint { font-size:11px; color:#8792a6; margin-top:8px; }
  @media print {
    body { background:#fff; }
    .sheet { box-shadow:none; margin:0; width:auto; min-height:auto; padding:0; }
    .actions { display:none; }
    @page { size:${page}; margin:14mm; }
  }`;
}

/** رأس الترويسة: الشعار + اسم المكتب + بيانات التواصل */
export function letterheadHeader(office) {
  let website = null;
  try {
    const parsed = new URL(String(office.website || ''));
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') website = parsed;
  } catch {
    website = null;
  }
  const contact = [
    office.phone ? `هاتف: ${esc(office.phone)}` : '',
    office.email ? `بريد: ${esc(office.email)}` : '',
    office.address ? esc(office.address) : '',
    website
      ? `<a href="${esc(website.href)}" target="_blank" rel="noreferrer">${esc(website.host.replace(/^www\./, ''))}</a>`
      : '',
  ]
    .filter(Boolean)
    .join('<br>');
  return `<header class="lh">
    ${office.logo ? `<img class="lh-logo" src="${office.logo}" alt="شعار المكتب">` : ''}
    <div>
      <h2 class="lh-name">${esc(office.name)}</h2>
      ${office.department ? `<div class="lh-sub">${esc(office.department)}</div>` : ''}
    </div>
    ${contact ? `<div class="lh-contact">${contact}</div>` : ''}
  </header>
  <div class="gold-rule"></div>`;
}

/** تذييل المستند — نص الترويسة الذي يحفظه المدير */
export function letterheadFooter(office) {
  return `<footer class="doc-foot">${esc(office.footer)}</footer>`;
}
