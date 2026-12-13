/**
 * مولّد PDF لمطبوعات القسمة (تراكيز/فروز/استمارة تسليم) من نفس بيانات قالب
 * الطباعة في est-engine.js: ترويسة المكتب، البيان، تصحيح المسألة الجامع،
 * ثم صفحة لكل وارث، مع سطر بصمة المحتوى والنسخة في كل صفحة لربط الملف
 * بسجل الأكليشة وإثبات أن النسخة الموقّعة لم تتغيّر بعد الطباعة.
 */
import { PdfDoc, assemblePdf, drawOfficeMark, loadFont, NAVY, GOLD, MUTED, LINE, PAGE_W, PAGE_H, MARGIN } from './pdf-draft.js';
import { caseCapacityText } from '../shared/signer-capacity.js';

const KIND_TITLES = {
  tarkeaz: 'تركيز الأسهم بين الورثة',
  farz: 'فروز القسمة',
  delivery: 'استمارة تسليم الفروز',
};

const n = (value) => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** «٩ أسهم» / «٥ سهماً» — مطابقة العدد في المطبوعات الشرعية */
function sharesText(count) {
  const value = Number(count || 0);
  const word = value === 1 ? 'سهم' : value === 2 ? 'سهمان' : value >= 3 && value <= 10 ? 'أسهم' : 'سهماً';
  return `${n(value)} ${word}`;
}

const heirShares = (heir) => (heir.share ? sharesText(heir.share) : `${n(heir.percent)}%`);

function boundsText(asset) {
  return [
    ['شمالًا', asset.boundary_north],
    ['جنوبًا', asset.boundary_south],
    ['شرقًا', asset.boundary_east],
    ['غربًا', asset.boundary_west],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `${label} ${value}`)
    .join('، ');
}

function assetDescription(asset) {
  const parts = [asset.title];
  if (asset.location) parts.push(asset.location);
  if (asset.plot_no) parts.push(`قطعة رقم ${asset.plot_no} في المخطط الهندسي`);
  const bounds = boundsText(asset);
  if (bounds) parts.push(`الحدود: ${bounds}`);
  const deed = String(asset.deed_no || '').replace(/^\s*بصيرة\s*/, '').trim();
  if (deed) parts.push(`بصيرة ${deed}`);
  return parts.join(' — ');
}

const UNIT_FACTOR = { 'قصبة هادوي': 29.16, 'حبل': 29.16, 'قصبة عشاري': 20.25, 'متر مربع': 1 };

function heirAreaText(asset, pct) {
  if (asset.unit === 'جزاف') return 'جزاف';
  const area = (Number(asset.area_sqm || 0) * pct) / (UNIT_FACTOR[asset.unit] ?? 1);
  return `${n(Number(area.toFixed(2)))} ${asset.unit}`;
}

async function header(doc, office, { kind, stamp }) {
  await drawOfficeMark(doc, office, PAGE_W / 2, PAGE_H - MARGIN - 4, 34);
  doc.y -= 42;
  doc.rightLine(office.name, 16, NAVY);
  const lawyer = [office.manager, office.managerTitle].filter(Boolean).join(' — ');
  if (lawyer) doc.rightLine(lawyer, 10, NAVY);
  if (office.specialties) doc.rightLine(office.specialties, 8, GOLD);
  const contact = [office.address, office.phone ? `هاتف: ${office.phone}` : '', office.mobile ? `جوال: ${office.mobile}` : '', office.email]
    .filter(Boolean)
    .join(' · ');
  if (contact) doc.rightLine(contact, 8, MUTED);
  doc.rule(GOLD, 1.6, 4);
  doc.rightLine(
    `المرجع: ${stamp.ref} · النسخة ${stamp.version} · ${stamp.dateGreg}${stamp.dateHijri ? ` — ${stamp.dateHijri}` : ''}`,
    8,
    MUTED,
    4
  );
  doc.centerLine(KIND_TITLES[kind] || 'مطبوع قسمة', 15, NAVY, 12);
  doc.centerLine(`بصمة المحتوى: ${stamp.contentHash.slice(0, 16)}`, 8, MUTED);
}

function sectionTitle(doc, text) {
  doc.ensure(28);
  doc.y -= 6;
  doc.rightLine(text, 11, NAVY);
  doc.rule(LINE, 0.6, 2);
}

function preamble(doc, data) {
  const c = data.case;
  const t = data.inheritance.totals;
  const rows = data.inheritance.rows.filter((r) => r.percent > 0);
  const appraisers = (data.experts || []).filter((e) => e.role === 'عدل' && e.name).map((e) => e.name).join('، ');
  const engineers = (data.experts || [])
    .filter((e) => e.role === 'مهندس مساح' && e.name)
    .map((e) => e.name)
    .join('، ');
  const heirsList = rows
    .map((r) => `${r.name} (${r.share ? sharesText(r.share) : `${r.percent}%`} — ${n(r.amount)} ريال)`)
    .join('، ');
  doc.paragraph(
    `بخصوص تركة المرحوم/ة ${c.deceased_name} — ملف التركة رقم ${c.case_no} — بعد حصر المتروك ومسحه وتقييمه${
      appraisers ? ` على يد العدول ${appraisers}` : ''
    }${engineers ? ` والمهندسين ${engineers}` : ''}، وبلغ إجمالي أثمان التركة ${n(t.gross)} ريال، وبعد خصم الديون ونفقات القسمة ${n(
      t.debts
    )} ريال يكون الصافي ${n(t.net)} ريال.`,
    { size: 10, lineHeight: 16, gapBefore: 4 }
  );
  doc.paragraph(
    `وقد صحت المسألة الميراثية من ${sharesText(t.shares_total)}${
      t.shares_corrected ? ` بالتصحيح الجامع (أصلها ${sharesText(t.shares_original)})` : ''
    }، قيمة السهم ${n(t.share_value)} ريال، وكان نصيب كل وارث كما يلي: ${heirsList}.`,
    { size: 10, lineHeight: 16, gapBefore: 2 }
  );
}

function correction(doc, data) {
  const t = data.inheritance.totals;
  const deceased = t.manasikh || [];
  if (!t.shares_corrected || !deceased.length) return;
  const factor = Number.isInteger(t.shares_total / t.shares_original) ? t.shares_total / t.shares_original : null;
  sectionTitle(doc, 'تصحيح المسألة الجامع');
  doc.paragraph(
    `لأن نصيب ${deceased.map((d) => d.name).join(' و')} لم ينقسم على أصل المسألة (${n(
      t.shares_original
    )})، صُحّحت المسألة بالجامع إلى ${n(t.shares_total)}${
      factor ? ` (أي ${n(t.shares_original)} × ${factor})` : ''
    }، وقيمة السهم ${n(t.share_value)} ريال.`,
    { size: 9.5, lineHeight: 15, gapBefore: 4 }
  );
  for (const d of deceased) {
    doc.paragraph(`${d.name}: نصيبه ${n(d.base_share)} من ${n(t.shares_original)} — ورثته: ${d.heirs.join('، ')}.`, {
      size: 9,
      lineHeight: 14,
      rgb: NAVY,
    });
  }
}

function heirAllocation(doc, data, heir) {
  const pct = heir.percent / 100;
  const debtsShare = (Number(data.inheritance.totals.debts || 0) * heir.percent) / 100;
  doc.ensure(90);
  doc.y -= 10;
  doc.rightLine(`المتعين لـ${heir.name} — ${heirShares(heir)} (${n(heir.amount)} ريال)`, 11.5, NAVY);
  const capacity = caseCapacityText(data, heir.name);
  if (capacity) doc.rightLine(capacity, 8.5, MUTED);
  doc.rule(LINE, 0.6, 2);
  for (const asset of data.assets) {
    doc.ensure(30);
    doc.paragraph(`• ${assetDescription(asset)}`, { size: 9, lineHeight: 13.5, gapBefore: 2 });
    doc.paragraph(`المساحة: ${heirAreaText(asset, pct)} — الثمن: ${n(asset.value * pct)} ريال`, {
      size: 8.5,
      lineHeight: 12,
      rgb: MUTED,
    });
  }
  if (debtsShare > 0) {
    doc.rightLine(`نصيبه من الديون ونفقات القسمة: ${n(debtsShare)} ريال`, 9, MUTED, 3);
  }
  doc.rightLine(`إجمالي المتعين: ${n(heir.amount)} ريال`, 10, NAVY, 3);
  doc.paragraph('ويبقى ما لم يُفرز مشاعًا بين الورثة، شاملًا المنافع والحقوق المرتبطة بالأعيان المذكورة.', {
    size: 8.5,
    lineHeight: 12,
    rgb: MUTED,
    gapBefore: 2,
  });
}

function heirFarz(doc, data, heir) {
  const pct = heir.percent / 100;
  const debtsShare = (Number(data.inheritance.totals.debts || 0) * heir.percent) / 100;
  const items = data.assets.map((asset) => {
    const plot = asset.plot_no ? `، المبينة في المخطط الهندسي برقم (${asset.plot_no})` : '';
    const bounds = boundsText(asset);
    return `إليه من ${asset.title}${asset.location ? ` (${asset.location})` : ''}${plot}${
      bounds ? ` — ${bounds}` : ''
    } بقدر ${heirAreaText(asset, pct)} بثمن ${n(asset.value * pct)} ريال`;
  });
  doc.ensure(90);
  doc.y -= 10;
  doc.rightLine(`فرز ${heir.name} — ${heirShares(heir)} (${n(heir.amount)} ريال)`, 11.5, NAVY);
  const capacity = caseCapacityText(data, heir.name);
  if (capacity) doc.rightLine(capacity, 8.5, MUTED);
  doc.rule(LINE, 0.6, 2);
  doc.paragraph(
    `فالذي تعيّن لـ(${heir.name}) من تركة مورثه، والنصيب الشرعي ${heirShares(heir)} من أصل ${
      data.inheritance.totals.shares_total ? n(data.inheritance.totals.shares_total) : '—'
    }، بما قيمته ${n(heir.amount)} ريال، هو ما يلي: ${
      items.length ? items.join('، ') : 'لا أصول محصورة في الملف بعد'
    }.`,
    { size: 9.5, lineHeight: 15, gapBefore: 3 }
  );
  if (debtsShare > 0) {
    doc.paragraph(
      `وبعد خصم نصيبه من الديون ونفقات القسمة (${n(debtsShare)} ريال) يكون صافي المتعين له ${n(heir.amount)} ريال.`,
      { size: 9, lineHeight: 14, gapBefore: 2 }
    );
  }
  doc.paragraph(
    'وما لم يُفرز يبقى على الشيوع بين جميع الورثة من الحقوق والمنافع والمنقولات، وأجاز كل وارث ما تعيّن له وما تعيّن لغيره، والله ولي التوفيق.',
    { size: 9, lineHeight: 14, gapBefore: 2 }
  );
}

function deliveryTable(doc, data) {
  const saved = data.distributions?.delivery?.payload?.allocations;
  const rows = saved && saved.length ? saved : data.inheritance.rows.filter((r) => r.percent > 0);
  doc.paragraph(
    `أقرّ الوارث الموقّع أدناه باستلام نصيبه المفرَّز في ملف التركة رقم ${data.case.case_no}${
      data.inheritance.totals.shares_total ? ` — المصحّحة من ${sharesText(data.inheritance.totals.shares_total)}` : ''
    }، وخلوّ ذمة المكتب من أي التزام لاحق بشأنه.`,
    { size: 10, lineHeight: 16, gapBefore: 4 }
  );
  for (const row of rows) {
    doc.ensure(56);
    doc.rightLine(row.name, 10, NAVY, 4);
    const capacity = caseCapacityText(data, row.name, { capacity: row.capacity, capacity_basis: row.capacity_basis });
    if (capacity) doc.rightLine(capacity, 8, MUTED);
    const shares = row.share != null ? `${sharesText(row.share)} (${n(row.percent)}%)` : `${n(row.percent)}%`;
    const items = row.allocation || data.assets.map((a) => a.title).join(' / ');
    doc.paragraph(`النصيب: ${shares} — المساحة: ${n(row.area_sqm)} م² — الصافي: ${n(row.amount)} ريال`, {
      size: 8.5,
      lineHeight: 12,
      rgb: MUTED,
    });
    doc.paragraph(`الأعيان المتعينة: ${items}`, { size: 8.5, lineHeight: 12, rgb: MUTED });
    doc.rightLine(`تاريخ الاستلام: ${row.delivered_at || '................'} — التوقيع: ................`, 8.5, MUTED, 2);
    doc.rule(LINE, 0.4, 2);
  }
}

function signatures(doc, labels) {
  doc.ensure(70);
  doc.y -= 16;
  doc.rightLine(labels.join('        '), 9.5, NAVY);
  doc.rule(LINE, 0.5, 26);
}

/**
 * يبني PDF الأكليشة ويعيد البايتات.
 * @param {{data:any, kind:string, heir?:string, office:any, stamp:{version:number, ref:string, dateGreg:string, dateHijri:string, contentHash:string}}} args
 */
export async function buildEstatePdf({ data, kind, heir = '', office, stamp }) {
  const doc = new PdfDoc(loadFont());
  await header(doc, office, { kind, stamp });

  if (kind === 'delivery') {
    deliveryTable(doc, data);
    signatures(doc, ['أمين السر', 'ختم المكتب']);
  } else {
    preamble(doc, data);
    correction(doc, data);
    const rows = data.inheritance.rows.filter((r) => r.percent > 0);
    const list = kind === 'farz' && heir ? rows.filter((r) => r.name === heir) : rows;
    const selected = list.length ? list : rows;
    for (const row of selected) {
      if (kind === 'tarkeaz') heirAllocation(doc, data, row);
      else heirFarz(doc, data, row);
      doc.ensure(50);
    }
    signatures(doc, ['القسّامون', 'عدول القسمة', 'المتقاسمون', 'ختم المكتب']);
  }

  doc.footer(office);
  doc.stampPages(
    `${stamp.ref} · نسخة PDF رقم ${stamp.version} · بصمة المحتوى ${stamp.contentHash.slice(0, 20)} — للتحقق طابقها مع سجل الأكليشة`
  );
  return assemblePdf(doc, { office, title: `${KIND_TITLES[kind] || 'مطبوع قسمة'} — ${data.case.case_no}` });
}
