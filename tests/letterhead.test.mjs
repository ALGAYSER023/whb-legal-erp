import test from 'node:test';
import assert from 'node:assert/strict';
import {
  letterheadHeaderHtml,
  letterheadFooterHtml,
  letterheadCss,
  letterheadDocumentHtml,
  scalesOfJusticeSvg,
  sanitizeDocumentHtml,
  normalizeOffice,
} from '../shared/letterhead-theme.js';
import { htmlToWordBody, docxResponse } from '../worker/draft-docx.js';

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
  assert.match(html, /lh-scales/);
  assert.match(html, /lh-royal/);
});

test('الأكليشة: خيار الشعار يستبعد الميزان ويستخدم صورة المكتب', () => {
  const scalesOnly = letterheadHeaderHtml({ ...office, mark: 'scales', logoSrc: 'data:image/png;base64,AA' });
  assert.ok(!scalesOnly.includes('<img'));
  const logoOnly = letterheadHeaderHtml({ ...office, mark: 'logo', logoSrc: 'data:image/png;base64,AA' });
  assert.ok(logoOnly.includes('<img'));
  assert.ok(!logoOnly.includes('lh-scales'));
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
  assert.match(scalesOfJusticeSvg(), /svg/);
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
