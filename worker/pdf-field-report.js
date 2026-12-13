/**
 * تقرير التثمين العقاري (وتقرير المسح) كملف PDF نصي عربي حقيقي بلا متصفح:
 * ترويسة المكتب، بيانات الملف، الفحص المستندي، المعاينة، أساليب التقييم،
 * القيمة النهائية، ثم توقيعات وبصمة إصدار في فوتر كل صفحة.
 */
import { PdfDoc, assemblePdf, drawOfficeMark, loadFont, NAVY, GOLD, MUTED, LINE, PAGE_W, PAGE_H, MARGIN } from './pdf-draft.js';

const TITLES = {
  valuation: 'تقرير التثمين العقاري',
  survey: 'تقرير المسح الميداني والحصر المساحي',
};

const money = (v) => (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

async function header(doc, office, { title, ref, version }) {
  await drawOfficeMark(doc, office, PAGE_W / 2, PAGE_H - MARGIN - 4, 32);
  /* فراغًا كافيًا تحت الشعار: اسم المكتب سطر مركزي، وكان يلاصق حد الشعار */
  doc.y = PAGE_H - MARGIN - 4 - 32 - 16;
  doc.centerLine(office.name || 'مكتب المحاماة', 14, NAVY);
  if (office.footer) doc.centerLine(office.footer, 8.5, MUTED);
  doc.y -= 8;
  doc.centerLine(title, 13, GOLD);
  doc.centerLine(`الملف: ${ref} — نسخة PDF رقم ${version}`, 9, MUTED);
  doc.rule(LINE, 0.8, 6);
}

function section(doc, heading, lines = []) {
  doc.y -= 4;
  doc.rightLine(heading, 11, GOLD);
  for (const line of lines) {
    doc.paragraph(line, { size: 10.5, lineHeight: 17, rgb: NAVY });
  }
  doc.rule(LINE, 0.5, 4);
}

function signatures(doc, kind) {
  doc.y -= 18;
  doc.ensure(60);
  doc.rightLine('أعدّه:', 10, MUTED);
  doc.y -= 6;
  doc.rightLine('................................................', 10, NAVY);
  doc.y -= 10;
  const engineer = kind === 'survey' ? 'المهندس المساح' : 'المهندس المثمّن';
  [engineer, 'مدير المكتب', 'ختم المكتب'].forEach((label) =>
    doc.rightLine(`${label}: ........................`, 9.5, MUTED)
  );
}

export async function buildFieldReportPdf({ kind, report, caseRow, office, stamp }) {
  const title = TITLES[kind];
  const doc = new PdfDoc(loadFont());
  const version = stamp?.version || 1;
  await header(doc, office, { title, ref: caseRow?.case_no || caseRow?.subject || '', version });

  doc.rightLine(`التاريخ: ${stamp?.dateGreg || ''}${stamp?.dateHijri ? ` — ${stamp.dateHijri}` : ''}`, 9, MUTED);
  doc.rightLine(`الملف: ${caseRow?.subject || ''}${caseRow?.deceased_name ? ` — المورث: ${caseRow.deceased_name}` : ''}`, 9.5, NAVY);
  doc.rightLine(`الحالة: ${report?.status || 'مسودة'} — أعدّه: ${report?.author || '—'}`, 9.5, NAVY);
  doc.rule(LINE, 0.7, 6);

  const d = report?.data || {};
  if (kind === 'survey') {
    section(doc, 'الحصر المساحي ومطابقة البصائر', [
      `حالة المطابقة: ${d.match?.status || '—'}${d.match?.notes ? ` — ${d.match.notes}` : ''}`,
      `المساحة: ${d.area?.quantity ?? '—'} ${d.area?.unit || ''} = ${money(d.area?.sqm)} م²`,
    ]);
    section(doc, 'تصنيف جودة الأرض', [d.quality || '—']);
    const alternatives = Array.isArray(d.divisibility?.alternatives)
      ? d.divisibility.alternatives.map((a) => `${a.text || ''}: ${a.share || ''} ${a.amount ? `— ${money(a.amount)}` : ''}`)
      : [];
    section(doc, 'قابلية القسمة وبدائل التجنيب', [d.divisibility?.verdict || '—', ...alternatives]);
    section(doc, 'الارتفاقات والمنافع المشتركة', [
      `الممرات (المساقط): ${d.easements?.passages || '—'}`,
      `مجاري السيول (المنازل): ${d.easements?.floods || '—'}`,
      `حصص المياه (الشِرب): ${d.easements?.water || '—'}`,
      `المسافات القانونية للنوافذ (المطلات): ${d.easements?.windows || '—'}`,
    ]);
    section(doc, 'المواجهة والتسليم وغرس المعالم', [d.handover?.notes || 'لم تُرفع محاضر المواجهة والتسليم بعد.']);
  } else {
    section(doc, 'الفحص المستندي والقانوني', [
      `الصك: ${d.legal?.deed_no || '—'} · الترخيص: ${d.legal?.license_no || '—'} · المخططات: ${d.legal?.plans || '—'}`,
      `المخالفات/القيود: ${d.legal?.violations || '—'}`,
    ]);
    section(doc, 'المعاينة الميدانية', [
      `مساحة الأرض: ${money(d.field?.land_area)} م² · مساحة البناء: ${money(d.field?.building_area)} م²`,
      `حالة الهيكل والأساسات: ${d.field?.structure || '—'}`,
      `التشطيبات والخدمات: ${d.field?.finishes || '—'}`,
      `العمر الافتراضي: ${d.field?.age ?? '—'} سنة · الإهلاك: ${money(d.field?.depreciation_pct)}%`,
    ]);
    section(doc, 'أساليب التقييم', [
      `التكلفة: إعادة البناء ${money(d.methods?.cost?.rebuild_cost)} − إهلاك ${money(d.methods?.cost?.depreciation)} + الأرض ${money(d.methods?.cost?.land_value)} = ${money(d.methods?.cost?.total)}`,
      `المقارنة: ${money(d.methods?.comparison?.adjusted)} · الدخل: ${money(d.methods?.income?.total)}`,
    ]);
    section(doc, 'القيمة السوقية النهائية', [`${money(d.final_value)} ${d.currency || 'ريال يمني'}`]);
  }

  signatures(doc, kind);
  doc.footer(office);
  if (stamp?.contentHash) {
    doc.stampPages(
      `${stamp.ref || 'تقرير'} · نسخة PDF رقم ${version} · بصمة المحتوى ${String(stamp.contentHash).slice(0, 20)} — للتحقق طابقها مع سجل التقرير`
    );
  }
  return assemblePdf(doc, { office, title: `${title} — ${caseRow?.case_no || ''}`.trim() });
}
