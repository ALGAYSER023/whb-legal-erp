/**
 * نموذج المحضر الورقي الهجين — مصدر واحد لقضايا التحكيم وقضايا التركات.
 *
 * يُطبع على ورق A4 بعدد صفحات يختاره السكرتير (2 أو 3 أو 4 افتراضيًا)، وتحمل
 * كل صفحة ترويسة المكتب وتذييله وترقيمها «الصفحة ن من م». الصفحة الأولى تحمل
 * بيانات الجلسة والأطراف والهيئة، والوسطى أسطر كتابة يدوية، والأخيرة خانات
 * توقيع (الأطراف الحاضرون، الهيئة/عدول القسمة، أمين السر).
 *
 * عند كثرة الأطراف أو الأعضاء تُنقل خانات التوقيع إلى صفحة/صفحات مستقلة
 * تُضاف بعد صفحات الكتابة، فلا تُقصّ أي خانة ولا تلتصق بحافة الورقة.
 * لا يوجد اسم مكتب ثابت هنا: كل البيانات تُشتق من ترويسة المكتب في الإعدادات.
 */

import {
  letterheadCss,
  letterheadHeaderHtml,
  letterheadFooterHtml,
  normalizeOffice,
} from './letterhead-theme.js';
import { normalizeMinutePages } from './minute-pages.js';

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** أقصى عدد أسماء توقيع في الصفحة الواحدة عند فصل صفحة التوقيعات */
const SIGNATURE_ROWS_PER_PAGE = 9;
/** ما دام مجموع الأسماء في هذا الحد تبقى التوقيعات في آخر صفحة كتابة */
const INLINE_SIGNATURE_ROWS = 6;

/** أسطر الكتابة اليدوية في كل صفحة قبل أن يتمدد الخط ليملأ الورقة */
function linesFor(pageIndex, total) {
  if (total === 1) return 7;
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

function cleanGroups(groups) {
  return (groups || [])
    .map((g) => ({
      label: String(g?.label || '').trim(),
      names: (g?.names || []).map((n) => String(n || '').trim()).filter(Boolean),
    }))
    .filter((g) => g.label && g.names.length);
}

/**
 * خانات التوقيع: كل مجموعة صفة + أسماء موقّعيها، ولكل اسم سطر توقيع مستقل.
 * groups = [{ label, names: [] }]
 */
function signatureGrid(groups) {
  const clean = cleanGroups(groups);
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
 * توزيع أسماء التوقيع على صفحات: كل صفحة تحمل حتى 9 أسماء، وتُقسَّم المجموعة
 * الطويلة بين صفحتين مع وسم «(تابع)» بدل قصّ أسماء أو خانات.
 */
function signaturePages(groups) {
  const pages = [];
  let current = { groups: [], rows: 0 };
  const flush = () => {
    if (current.groups.length) pages.push(current);
    current = { groups: [], rows: 0 };
  };
  for (const group of cleanGroups(groups)) {
    let rest = [...group.names];
    let part = 1;
    while (rest.length) {
      const room = SIGNATURE_ROWS_PER_PAGE - current.rows;
      if (room <= 0) {
        flush();
        continue;
      }
      const take = rest.slice(0, room);
      rest = rest.slice(room);
      current.groups.push({ label: part === 1 ? group.label : `${group.label} (تابع)`, names: take });
      current.rows += take.length;
      part += 1;
      if (current.rows >= SIGNATURE_ROWS_PER_PAGE) flush();
    }
  }
  flush();
  return pages;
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
 * @param {number} opts.pages       عدد صفحات الكتابة المطلوبة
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
  const writingPages = normalizeMinutePages(pages);
  const groups = cleanGroups(signatureGroups);
  const signatureRows = groups.reduce((sum, g) => sum + g.names.length, 0);
  const inlineSignatures = signatureRows <= INLINE_SIGNATURE_ROWS;
  const signatureSheetList = inlineSignatures ? [] : signaturePages(groups);
  const totalPages = writingPages + signatureSheetList.length;
  const htmlPages = [];

  for (let index = 0; index < writingPages; index += 1) {
    const first = index === 0;
    const lastWriting = index === writingPages - 1;
    const pageLabel = totalPages > 1 ? `${esc(title)} — صفحة ${index + 1} من ${totalPages}` : esc(title);
    const showInlineSignatures = inlineSignatures && lastWriting;
    const lines = showInlineSignatures ? 5 : linesFor(index, writingPages);
    htmlPages.push(`<div class="sheet minute-sheet${first ? ' min-first' : ''}${lastWriting ? ' min-last' : ''}">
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
      ${ruled(lines)}
      ${showInlineSignatures ? `${signatureGrid(groups)}${note ? `<div class="min-note">${esc(note)}</div>` : ''}` : ''}
      ${letterheadFooterHtml(office, { pageLabel: true, page: index + 1, total: totalPages })}
    </div>`);
  }

  signatureSheetList.forEach((sheet, index) => {
    const pageNumber = writingPages + index + 1;
    const lastSignatureSheet = index === signatureSheetList.length - 1;
    const pageLabel = `${esc(title)} — صفحة ${pageNumber} من ${totalPages}`;
    htmlPages.push(`<div class="sheet minute-sheet min-signature-sheet">
      ${letterheadHeaderHtml(office)}
      <div class="min-band">
        <span>المرجع: <b dir="ltr">${esc(ref)}</b></span>
        <span>${pageLabel}</span>
      </div>
      <div class="min-cont">${index === 0 ? 'خانات التوقيع' : 'خانات التوقيع (تابع)'}</div>
      <div class="min-ref">${esc(kind)}${dateText ? ` — جلسة ${esc(dateText)}` : ''}</div>
      ${signatureGrid(sheet.groups)}
      ${lastSignatureSheet && note ? `<div class="min-note">${esc(note)}</div>` : ''}
      ${letterheadFooterHtml(office, { pageLabel: true, page: pageNumber, total: totalPages })}
    </div>`);
  });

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
  .sig-group { border: .5pt solid #dbe2ef; border-radius: 2mm; padding: 2mm 3mm 3mm; page-break-inside: avoid; break-inside: avoid; }
  .sig-label { font-size: 9.6pt; font-weight: 700; color: var(--lh-ink); margin-bottom: 1.4mm; }
  .sig-row { display: flex; flex-direction: column; gap: 1mm; padding: 1mm 0 2mm; }
  .sig-name { font-size: 9.2pt; color: #35435f; }
  .sig-space { display: block; border-bottom: .5pt dashed #a9b6cf; height: 10mm; }
  .min-signature-sheet .min-sign { flex: 1 1 auto; margin-top: 4mm; align-content: start; }
  .min-signature-sheet .sig-space { height: 11mm; }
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
