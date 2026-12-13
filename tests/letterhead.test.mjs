import test from 'node:test';
import assert from 'node:assert/strict';
import {
  letterheadHeaderHtml,
  letterheadFooterHtml,
  letterheadCss,
  letterheadSheetCss,
  letterheadDocumentHtml,
  letterheadHeaderModel,
  justiceEmblemSvg,
  sanitizeDocumentHtml,
  normalizeOffice,
} from '../shared/letterhead-theme.js';
import { htmlToWordBody, docxResponse } from '../worker/draft-docx.js';
import { PdfDoc, assemblePdf, drawOfficeMark, loadFont } from '../worker/pdf-draft.js';
import { minuteLetterheadOffice, normalizeMinuteLetterhead } from '../shared/minute-letterheads.js';
import { draftBodyValue, MAX_DRAFT_BODY } from '../worker/drafts-extra.js';

const office = {
  name: 'مكتب النور للمحاماة',
  nameEn: 'Al Noor Law Firm',
  specialties: 'للمحاماة والاستشارات القانونية والتحكيم',
  manager: 'أحمد النور',
  license: '12345',
  address: 'صنعاء — شارع القصر',
  phone: '777000111',
  whatsapp: '967777000111',
  email: 'info@noor-law.ye',
  website: 'https://noor-law.ye',
  template: 'royal',
};

test('الأكليشة: الترويسة تحمل الاسمين والتخصصات والترخيص والميزان', () => {
  const html = letterheadHeaderHtml(office);
  assert.match(html, /مكتب النور للمحاماة/);
  assert.match(html, /Al Noor Law Firm/);
  assert.match(html, /للمحاماة والاستشارات القانونية والتحكيم/);
  assert.match(html, /ترخيص: <span[^>]*>12345<\/span>/);
  assert.match(html, /أحمد النور/);
  assert.match(html, /lh-emblem/);
  assert.match(html, /lh-royal/);
  assert.doesNotMatch(html, /وَهْب|WHB\s*Lex/i);
});

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function pdfWithMark(office) {
  const doc = new PdfDoc(loadFont());
  await drawOfficeMark(doc, office, 300, 800, 34);
  return Buffer.from(assemblePdf(doc, { office, title: 'اختبار الشعار' })).toString('latin1');
}

test('PDF: شعار المكتب المرفوع يُرسم ولا يجلبه شعار العدالة', async () => {
  const pdf = await pdfWithMark({ name: 'مكتب الاختبار', mark: 'logo', logo: TINY_PNG });
  assert.match(pdf, /\/Subtype \/Image/, 'الصورة مضمّنة');
  assert.match(pdf, /\/Im1 Do/, 'الصورة مرسومة');
  assert.ok(!pdf.includes('0.769 0.086 0.11 rg'), 'لا يُرسم شعار العدالة بدلًا من الشعار المرفوع');
});

test('PDF: بلا شعار مرفوع يرجع للشعار الافتراضي حتى مع خيار المكتب فقط', async () => {
  const pdf = await pdfWithMark({ name: 'مكتب الاختبار', mark: 'logo', logo: '' });
  assert.match(pdf, /0.769 0.086 0.11 rg/, 'شعار العدالة الافتراضي');
  assert.ok(!pdf.includes('/Subtype /Image'), 'لا صورة');
});

test('PDF: «الشعاران» يرسم شعار العدالة وشعار المكتب معًا', async () => {
  const pdf = await pdfWithMark({ name: 'مكتب الاختبار', mark: 'both', logo: TINY_PNG });
  assert.match(pdf, /0.769 0.086 0.11 rg/, 'شعار العدالة');
  assert.match(pdf, /\/Im1 Do/, 'شعار المكتب');
});

test('ترويسة المحضر: الخيارات الخمسة تغيّر الجهة أعلى الورقة', () => {
  const base = {
    name: 'مكتب النور للمحاماة',
    manager: 'سامي أحمد',
    managerTitle: 'محامي',
    address: 'صنعاء',
    phone: '777000111',
    email: 'info@noor-law.ye',
    logoSrc: TINY_PNG,
  };
  assert.equal(minuteLetterheadOffice(base, 'office').name, 'مكتب النور للمحاماة');
  assert.equal(minuteLetterheadOffice(base, 'lawyer').name, 'سامي أحمد');
  assert.equal(minuteLetterheadOffice(base, 'arbitrator', { arbitrator: 'عبدالله سالم' }).name, 'عبدالله سالم');
  assert.equal(minuteLetterheadOffice(base, 'secretary', { secretary: 'محمد علي' }).name, 'محمد علي');
  const ministry = minuteLetterheadOffice(base, 'ministry');
  assert.equal(ministry.name, 'الجمهورية اليمنية');
  assert.equal(ministry.manager, 'وزارة العدل');
  /* ترويسة الوزارة لا تعرض أي بيانات مكتب خاص */
  assert.equal(ministry.address, '');
  assert.equal(ministry.phone, '');
  assert.equal(ministry.email, '');
  assert.equal(ministry.logoSrc, '');
  assert.equal(ministry.footer, '');
  assert.equal(minuteLetterheadOffice(base, 'unknown').name, base.name, 'أي خيار غير معروف يرجع لترويسة المكتب');
  assert.equal(normalizeMinuteLetterhead('secretary'), 'secretary');
});

test('مولّد PDF يرسم شعار العدالة نفسه في ترويسة العرائض والمذكرات', () => {
  const doc = new PdfDoc({ unitsPerEm: 1000, widths: [], space: 250, lookup: () => 1 });
  doc.emblem(300, 780, 34);
  const ops = doc.content.join('\n');
  assert.match(ops, /0\.07 0\.07 0\.07 rg/, 'القرص الأسود');
  assert.match(ops, /0\.769 0\.086 0\.11 rg/, 'النصف الأحمر');
  assert.match(ops, /re W n/, 'قصّ النصف الأيمن');
});

test('الشعار الافتراضي: قرص أسود وأحمر وسيف، ويُستبدل بشعار المكتب', () => {
  const emblem = justiceEmblemSvg();
  assert.match(emblem, /aria-label="شعار العدالة/);
  assert.match(emblem, /#c4161c/, 'القرص الأحمر');
  assert.match(emblem, /#121212/, 'القرص الأسود');
  /* بلا شعار مرفوع: الافتراضي، ومع شعار «الشعار فقط» بلا ملف يعود للافتراضي أيضًا */
  assert.ok(letterheadHeaderModel(office).showEmblem);
  assert.ok(letterheadHeaderModel({ ...office, mark: 'logo' }).showEmblem);
  const custom = letterheadHeaderModel({ ...office, mark: 'logo', logo: 'data:image/png;base64,AA' });
  assert.equal(custom.showEmblem, false);
  assert.equal(custom.showLogo, true);
});

test('نموذج الترويسة الوحيد: حقول المكوّن والمطبوع متطابقة', () => {
  const model = letterheadHeaderModel(office, { reference: 'R-1', date: '2026/12/06' });
  assert.equal(model.printed, false);
  assert.equal(model.name, 'مكتب النور للمحاماة');
  assert.equal(model.showEmblem, true);
  assert.match(model.emblemSvg, /lh-emblem/);
  assert.deepEqual(
    model.rightLines.map((line) => line.className),
    ['lh-lawyer', 'lh-spec', 'lh-addr', 'lh-lic']
  );
  assert.deepEqual(
    model.leftLines.map((line) => line.value),
    ['Al Noor Law Firm', '777000111', 'info@noor-law.ye', 'R-1', '2026/12/06']
  );
  /* المولّد النصي يستهلك النموذج نفسه، فلا يضيف/يحذف عمودًا في الطباعة */
  const html = letterheadHeaderHtml(office, { reference: 'R-1', date: '2026/12/06' });
  for (const line of [...model.rightLines, ...model.leftLines]) {
    assert.ok(html.includes(line.value || line.text), `السطر مفقود من الطباعة: ${line.value || line.text}`);
  }
});

test('الترويسة الرسمية: بسملة وثلاثة أعمدة وبيانات تواصل ومرجع وتاريخ', () => {
  const html = letterheadHeaderHtml(office, { reference: 'CASE-77', date: '2026/12/06' });
  assert.match(html, /lh-basmala[^>]*>بسم الله الرحمن الرحيم</);
  assert.match(html, /lh-grid/);
  assert.match(html, /هاتف: <span[^>]*>777000111<\/span>/);
  assert.match(html, /info@noor-law\.ye/);
  assert.match(html, /المرجع: <span[^>]*>CASE-77<\/span>/);
  assert.match(html, /التاريخ: <span[^>]*>2026\/12\/06<\/span>/);
  // العنوان والترخيص في عمود المكتب اليمين
  assert.match(html, /صنعاء — شارع القصر/);
  assert.match(html, /ترخيص: <span[^>]*>12345<\/span>/);
});

test('وضع الورق المطبوع مسبقًا: إخفاء الترويسة ومسافة علوية قابلة للضبط بالملم', () => {
  const preprinted = { ...office, paperMode: 'preprinted', paperMarginMm: 55 };
  assert.equal(letterheadHeaderHtml(preprinted), '', 'لا تُطبع أي ترويسة على ورق المكتب الجاهز');

  const html = letterheadDocumentHtml({ office: preprinted, title: 'عريضة', bodyHtml: '<p>نص</p>' });
  assert.match(html, /data-preprinted="1"/);
  assert.match(html, /padding:55mm 14mm 10mm/);
  assert.ok(!/<header class="lh/.test(html), 'البسملة والأعمدة جزء من الترويسة المخفية');
  assert.match(html, /class="lh-foot"/, 'التذييل والترقيم يبقيان في الأسفل');

  const css = letterheadCss({ prePrinted: true, topMm: 55 });
  assert.match(css, /padding:55mm 14mm 10mm/);
  assert.match(css, /data-preprinted/);
});

test('تطبيع بيانات الورق: الميزان هو الشعار الافتراضي والمسافة محدودة بـ80 ملم', () => {
  const defaults = normalizeOffice({ office_name: 'مكتب تجريبي' });
  assert.equal(defaults.mark, 'scales');
  assert.equal(defaults.paperMode, 'letterhead');
  assert.equal(defaults.paperMarginMm, 40);
  assert.equal(normalizeOffice({ paper_margin_mm: 200 }).paperMarginMm, 80);
  assert.equal(normalizeOffice({ paper_mode: 'preprinted' }).paperMode, 'preprinted');
});

test('الأكليشة: اسم المحامي وصفته تحت اسم المكتب والتذييل بلا اسم النظام', () => {
  const html = letterheadHeaderHtml({
    ...office,
    managerTitle: 'المحامي والمستشار القانوني',
  });
  const nameIndex = html.indexOf('مكتب النور للمحاماة');
  const lawyerIndex = html.indexOf('أحمد النور — المحامي والمستشار القانوني');
  assert.ok(nameIndex > -1 && lawyerIndex > nameIndex, 'اسم المحامي يجب أن يلي اسم المكتب');
  const footer = letterheadFooterHtml({ ...office, mobile: '733444555' });
  assert.match(footer, /جوال: <span[^>]*>733444555<\/span>/);
  assert.doesNotMatch(footer, /وَهْب|WHB\s*Lex/i);
});

test('الأكليشة: الموقع الإلكتروني يُخفى تلقائيًا عند تركه فارغًا', () => {
  const footer = letterheadFooterHtml({ ...office, website: '' });
  assert.match(footer, /الهاتف|هاتف:/);
  assert.doesNotMatch(footer, /الموقع الإلكتروني/);
});

test('الأكليشة: سمة خط الترويسة كاملة ولا تُقطع بعلامات الاقتباس', () => {
  for (const template of ['royal', 'classic', 'modern']) {
    const html = letterheadHeaderHtml({ ...office, template }, { font: 'Amiri' });
    const style = /style="([^"]*)"/.exec(html);
    assert.ok(style, `سمة style مفقودة في القالب ${template}`);
    assert.match(style[1], /font-family:'Amiri'/, `خط القالب ${template} غير مضبوط في الترويسة`);
    assert.ok(!/font-family:\s*$/.test(style[1]), `سمة الخط مبتورة في القالب ${template}`);
  }
});

test('الأكليشة: خيار الشعار يستبعد الميزان ويستخدم صورة المكتب', () => {
  const scalesOnly = letterheadHeaderHtml({ ...office, mark: 'scales', logoSrc: 'data:image/png;base64,AA' });
  assert.ok(!scalesOnly.includes('<img'));
  const logoOnly = letterheadHeaderHtml({ ...office, mark: 'logo', logoSrc: 'data:image/png;base64,AA' });
  assert.ok(logoOnly.includes('<img'));
  assert.ok(!logoOnly.includes('lh-emblem'));
});

test('الأكليشة: التذييل سطران + ترقيم عربي', () => {
  const html = letterheadFooterHtml(office);
  assert.match(html, /العنوان|صنعاء/);
  assert.match(html, /هاتف: <span[^>]*>777000111<\/span>/);
  assert.match(html, /واتساب: <span[^>]*>967777000111<\/span>/);
  assert.match(html, /البريد الإلكتروني: <span[^>]*>info@noor-law\.ye<\/span>/);
  assert.match(html, /الموقع الإلكتروني: <span[^>]*>noor-law\.ye<\/span>/);
  assert.match(html, /الصفحة <span class="pn">١<\/span> من/);
});

test('الأكليشة: إطار مزدوج وA4 وثلاثة قوالب وخطوط', () => {
  for (const template of ['royal', 'classic', 'modern']) {
    const css = letterheadCss({ template });
    assert.match(css, /@page \{ size:A4 portrait/);
    assert.match(css, /\.doc-sheet/);
  }
  assert.match(letterheadCss({ template: 'royal' }), /double var\(--lh-gold\)/);
  assert.match(letterheadCss({ template: 'royal' }), /Amiri/);
  assert.match(justiceEmblemSvg(), /svg/);
});

test('الأكليشة: مستند الطباعة كامل مع ترحيل الصفحات وحماية من الحقن', () => {
  const html = letterheadDocumentHtml({
    office,
    title: 'عريضة',
    bodyHtml: sanitizeDocumentHtml('<p>نص</p><script>alert(1)</script><p onclick="x()">آمن</p>'),
  });
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /paginateScript|function run\(\)/);
  assert.match(html, /class="lh-foot"/);
  assert.ok(!html.includes('alert(1)'));
  assert.ok(!html.includes('onclick='));
});

test('الأكليشة: أنماط الورقة مشتركة بين المطبوع ومعاينة المحرر', () => {
  const print = letterheadCss({ template: 'royal' });
  // الإطار المزدوج على الورقة نفسها لا على قائمة محددات ملتصقة
  assert.match(print, /\.doc-sheet::before, \.sheet::before/);
  assert.ok(!print.includes('.doc-sheet, .sheet::before'));
  assert.match(print, /--lh-gold:#c1a24e/);

  const scoped = letterheadSheetCss({ template: 'classic', font: 'Amiri', scope: '.rte-sheet' });
  assert.match(scoped, /\.rte-sheet \.lh-ar \{[^}]*color:var\(--lh-ink\)/);
  assert.match(scoped, /\.rte-sheet \.doc-body p/);
  assert.match(scoped, /\.rte-sheet::before/);
  assert.match(scoped, /--lh-ink:#1b1b1b/);
  assert.ok(!/^:root/m.test(scoped), 'الأنماط المقيّدة لا تلوّن الصفحة كاملة');
  assert.match(scoped, /\.rte-sheet \.lh-foot \{[^}]*position:static/);
});

test('الأكليشة: تطبيع البيانات بلا قيم ثابتة لمكتب بعينه', () => {
  const o = normalizeOffice({ office_name: 'مكتب تجريبي', name_en: 'Test' });
  assert.equal(o.name, 'مكتب تجريبي');
  assert.equal(o.nameEn, 'Test');
  assert.equal(o.template, 'royal');
  assert.equal(normalizeOffice({ template: 'hacked' }).template, 'royal');
});

test('Word: تحويل HTML إلى فقرات RTL وتوليد docx صالح', async () => {
  const xml = htmlToWordBody('<p>المادة <strong>السابعة</strong> من القانون</p><h3>أولاً / الوقائع</h3>');
  assert.match(xml, /<w:bidi\/>/);
  assert.match(xml, /<w:b\/>/);
  assert.match(xml, /أولاً \/ الوقائع/);

  const response = await docxResponse(
    { id: 'd1', title: 'عريضة', kind: 'عريضة دعوى', body: '<p>بسم الله</p>', library_refs: [] },
    office
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.equal(response.headers.get('Content-Type').includes('wordprocessingml'), true);
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
  assert.ok(bytes.length > 1000);
});

/* مذكرة طويلة: ٢٠٠٠ فقرة (~٣٠٠ ألف حرف من HTML) — لا تُقصّ في أي مسار */
function longMemo(paragraphs = 2000) {
  const body =
    '<p style="text-align: justify">حيث إن المادة (١) من القانون المدني تنص على أن العقد شريعة المتعاقدين، ولا يجوز نقضه ولا تعديله إلا باتفاق الطرفين أو للأسباب التي يقررها القانون.</p>';
  const rows = [];
  for (let i = 1; i <= paragraphs; i++) rows.push(body.replace('المادة (١)', `المادة (${i})`));
  rows.push('<p>خاتمة المذكرة: آخر فقرة في المستند الطويل.</p>');
  return rows.join('\n');
}

const LONG_MEMO = longMemo();

test('المتن الطويل: الحفظ يقبل HTML غنيًا بلا قصّ ويحتفظ بآخر فقرة', () => {
  assert.ok(LONG_MEMO.length > 200000, `طول العينة ${LONG_MEMO.length}`);
  const saved = draftBodyValue(LONG_MEMO);
  assert.equal(saved.error, undefined);
  assert.equal(saved.value.length, LONG_MEMO.length);
  assert.ok(saved.value.endsWith('خاتمة المذكرة: آخر فقرة في المستند الطويل.</p>'));

  // الحد الجديد يسع HTML غنيًا أضعاف الحد القديم (٢٠٠٠٠)
  assert.ok(MAX_DRAFT_BODY >= 1000000);
  const atLimit = draftBodyValue('ن'.repeat(MAX_DRAFT_BODY));
  assert.equal(atLimit.value.length, MAX_DRAFT_BODY);

  // التجاوز يُرفض برسالة صريحة ولا يُقصّ بصمت
  const over = draftBodyValue('ن'.repeat(MAX_DRAFT_BODY + 1));
  assert.equal(over.value, undefined);
  assert.match(over.error, /الحد المسموح/);
});

test('المتن الطويل: التنقية والطباعة وWord تحتفظ بالمتن كاملًا', () => {
  const clean = sanitizeDocumentHtml(LONG_MEMO);
  assert.equal(clean.length, LONG_MEMO.length);

  const printed = letterheadDocumentHtml({ office, title: 'مذكرة طويلة', bodyHtml: clean });
  assert.ok(printed.includes('خاتمة المذكرة: آخر فقرة في المستند الطويل.'));
  assert.ok(printed.includes('المادة (2000)'));

  const word = htmlToWordBody(clean);
  assert.ok(word.includes('المادة (1)'));
  assert.ok(word.includes('خاتمة المذكرة: آخر فقرة في المستند الطويل.'));
  assert.ok((word.match(/<w:p>/g) || []).length > 1900);
});

test('الأكليشة: صفة الأمين الشرعي والمحكّم تظهر في الترويسة مع القيد والمنطقة', () => {
  const notary = letterheadHeaderHtml({
    ...office,
    profession: 'notary',
    manager: 'عبد الله الشرعي',
    notaryRegister: 'REG-77',
    notaryArea: 'صنعاء — السبعين',
  });
  assert.match(
    notary,
    /الأمين الشرعي \/ عبد الله الشرعي — رقم القيد\/الترخيص: REG-77 — المنطقة\/العزلة: صنعاء — السبعين/
  );
  assert.equal((notary.match(/رقم القيد\/الترخيص/g) || []).length, 1, 'لا يتكرر رقم القيد في الترويسة');

  const arbitrator = letterheadHeaderHtml({ ...office, profession: 'arbitrator', manager: 'مركز العدل' });
  assert.match(arbitrator, /المحكّم \/ مركز العدل/);

  const lawyer = letterheadHeaderHtml({ ...office, profession: 'lawyer' });
  assert.doesNotMatch(lawyer, /الأمين الشرعي|المحكّم \//);
});
