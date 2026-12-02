/**
 * نموذج المحضر الورقي الهجين — مصدر واحد لقضايا التحكيم وقضايا التركات.
 *
 * يُطبع على ورق A4 بعدد صفحات يختاره السكرتير (2 أو 3 أو 4 افتراضيًا)، وتحمل
 * كل صفحة ترويسة المكتب وتذييله وترقيمها «الصفحة ن من م». الصفحة الأولى تحمل
 * بيانات الجلسة والأطراف والهيئة، والوسطى أسطر كتابة يدوية، والأخيرة خانات
 * توقيع (الأطراف الحاضرون، الهيئة/عدول القسمة، أمين السر).
 *
 * لا يوجد اسم مكتب ثابت هنا: كل البيانات تُشتق من ترويسة المكتب في الإعدادات.
 */

import {
  letterheadCss,
  letterheadHeaderHtml,
  letterheadFooterHtml,
  normalizeOffice,
} from './letterhead-theme.js';

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** عدد صفحات المحضر المسموح — 2 و3 و4 هي الخيارات المعروضة، وتُقبل 1..6 */
export const MINUTE_PAGE_OPTIONS = [2, 3, 4];

export function normalizeMinutePages(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : 3;
}

/** أسطر الكتابة اليدوية في كل صفحة قبل أن يتمدد الخط ليملأ الورقة */
function linesFor(pageIndex, total) {
  if (total === 1) return 8;
  if (pageIndex === 0) return 9;
  if (pageIndex === total - 1) return 8;
  return 15;
}

function ruled(count) {
  return `<div class="ruled">${Array.from({ length: count }, () => '<div class="line"></div>').join('')}</div>`;
}

function infoTable(rows) {
  const clean = (rows || []).filter(([, value]) => String(value ?? '').trim());
  if (!clean.length) return '';
  return `<table class="kv min-kv">${clean
    .map(([label, value]) => `<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`)
    .join('')}</table>`;
}

/**
 * خانات التوقيع: كل مجموعة صفة + أسماء موقّعيها، ولكل اسم سطر توقيع مستقل.
 * groups = [{ label, names: [] }]
 */
function signatureGrid(groups) {
  const clean = (groups || [])
    .map((g) => ({ label: String(g?.label || '').trim(), names: (g?.names || []).map((n) => String(n || '').trim()).filter(Boolean) }))
    .filter((g) => g.label && g.names.length);
  if (!clean.length) return '';
  return `<div class="min-sign">${clean
    .map(
      (g) => `<div class="sig-group">
        <div class="sig-label">${esc(g.label)}</div>
        ${g.names
          .map((name) => `<div class="sig-row"><span class="sig-name">${esc(name)}</span><span class="sig-space"></span></div>`)
          .join('')}
      </div>`
    )
    .join('')}</div>`;
}

/**
 * بناء صفحة المحضر كاملة.
 *
 * @param {object} opts
 * @param {object} opts.office      بيانات المكتب (readOffice أو estOffice)
 * @param {string} opts.kind        نوع المحضر («محضر جلسة تحكيم» / «محضر جلسة فرز»)
 * @param {string} opts.title       العنوان المطبوع
 * @param {string} opts.ref         رقم المحضر المتسلسل
 * @param {string} opts.dateText    تاريخ الجلسة
 * @param {Array}  opts.infoRows    صفوف [التسمية، القيمة] لبيانات الجلسة
 * @param {string} opts.partiesHtml جدول الأطراف/الهيئة في الصفحة الأولى
 * @param {Array}  opts.signatureGroups خانات التوقيع
 * @param {string} opts.note        ملاحظة أسفل آخر صفحة
 * @param {number} opts.pages       عدد صفحات المحضر
 */
export function minutesPrintHtml({
  office: officeInput,
  kind = 'محضر جلسة',
  title = 'نموذج محضر جلسة',
  ref = '',
  dateText = '',
  infoRows = [],
  partiesHtml = '',
  signatureGroups = [],
  note = '',
  pages = 3,
}) {
  const office = normalizeOffice(officeInput);
  const total = normalizeMinutePages(pages);
  const htmlPages = [];

  for (let index = 0; index < total; index += 1) {
    const first = index === 0;
    const last = index === total - 1;
    const pageLabel = total > 1 ? `${esc(title)} — صفحة ${index + 1} من ${total}` : esc(title);
    htmlPages.push(`<div class="sheet minute-sheet${first ? ' min-first' : ''}${last ? ' min-last' : ''}">
      ${letterheadHeaderHtml(office)}
      <div class="min-band">
        <span>المرجع: <b dir="ltr">${esc(ref)}</b></span>
        <span>${first ? `التاريخ: ${esc(dateText)}` : pageLabel}</span>
      </div>
      ${
        first
          ? `<div class="doc-kind">${esc(kind)}</div>
             <h1 class="doc-title">${esc(title)}</h1>
             ${infoTable(infoRows)}
             ${partiesHtml ? `<div class="min-parties">${partiesHtml}</div>` : ''}`
          : `<div class="min-cont">${esc(kind)} — تابع</div>
             <div class="min-ref">المرجع: <b dir="ltr">${esc(ref)}</b>${dateText ? ` — جلسة ${esc(dateText)}` : ''}</div>`
      }
      ${ruled(linesFor(index, total))}
      ${last ? `${signatureGrid(signatureGroups)}${note ? `<div class="min-note">${esc(note)}</div>` : ''}` : ''}
      ${letterheadFooterHtml(office, { pageLabel: true, page: index + 1, total })}
    </div>`);
  }

  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ${esc(office.name)}</title>
<style>${letterheadCss({ template: office.template, font: office.font, page: 'A4 portrait' })}
  .minute-sheet { height: 297mm; min-height: 297mm; padding-bottom: 20mm; overflow: hidden; page-break-after: always; break-after: page; }
  .minute-sheet:last-of-type { page-break-after: auto; break-after: auto; }
  .min-band { display: flex; justify-content: space-between; gap: 10px; font-size: 8.8pt; color: #5b6577; margin: 2mm 0 0; }
  .min-cont { margin-top: 3mm; font-size: 10pt; font-weight: 700; color: var(--lh-gold); text-align: center; letter-spacing: .4px; }
  .min-ref { margin-top: 1.6mm; font-size: 8.8pt; color: #5b6577; text-align: center; }
  .min-kv { margin-top: 3mm; }
  .min-kv th, .min-kv td { border: .6pt solid #dbe2ef; padding: 1.4mm 2.4mm; text-align: right; font-size: 10.2pt; }
  .min-kv th { background: #f3f6fc; color: var(--lh-ink); width: 30%; font-weight: 600; }
  .min-parties { margin-top: 3mm; }
  .min-parties h3 { font-size: 11pt; color: var(--lh-ink); margin: 0 0 1.4mm; padding-bottom: 1mm; border-bottom: .6pt solid #e3e8f2; }
  .min-parties table { width: 100%; border-collapse: collapse; font-size: 9.6pt; }
  .min-parties th, .min-parties td { border: .5pt solid #dbe2ef; padding: 1.2mm 2mm; text-align: right; }
  .min-parties th { background: #f7f9fe; font-weight: 600; }
  .min-parties p { margin: 0 0 1.2mm; font-size: 10pt; line-height: 1.7; }
  .minute-sheet .ruled { flex: 1 1 auto; display: flex; flex-direction: column; justify-content: space-between; margin-top: 4mm; }
  .minute-sheet .ruled .line { flex: 1 1 0; min-height: 6mm; border-bottom: .5pt dotted #9aa8c2; }
  .min-sign { margin-top: 5mm; display: grid; grid-template-columns: repeat(2, 1fr); gap: 3mm 8mm; }
  .sig-group { border: .5pt solid #dbe2ef; border-radius: 2mm; padding: 2mm 3mm 3mm; page-break-inside: avoid; }
  .sig-label { font-size: 9.6pt; font-weight: 700; color: var(--lh-ink); margin-bottom: 1.4mm; }
  .sig-row { display: flex; flex-direction: column; gap: 1mm; padding: 1mm 0 2mm; }
  .sig-name { font-size: 9.2pt; color: #35435f; }
  .sig-space { display: block; border-bottom: .5pt dashed #a9b6cf; height: 10mm; }
  .min-note { margin-top: 3mm; font-size: 8.6pt; color: #5b6577; text-align: center; }
  .actions { position: fixed; inset-inline-start: 16px; bottom: 16px; display: flex; gap: 10px; align-items: center; background: #fff; padding: 8px 12px; border-radius: 10px; box-shadow: 0 8px 24px rgba(13,31,66,.18); }
  .actions button { font-family: inherit; background: #0d1f42; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; cursor: pointer; }
  .actions .hint { font-size: 11px; color: #5b6577; max-width: 280px; }
  @media print {
    body { background: #fff; }
    .minute-sheet { margin: 0; box-shadow: none; }
    .actions { display: none; }
    @page { size: A4 portrait; margin: 0; }
  }
</style></head>
<body>
  ${htmlPages.join('\n')}
  <div class="actions">
    <button onclick="window.print()">طباعة المحضر</button>
    <div class="hint">اختر عدد صفحات المحضر من الشاشة قبل الطباعة. كل صفحة تحمل ترويسة المكتب وتذييله.</div>
  </div>
</body></html>`;
}
