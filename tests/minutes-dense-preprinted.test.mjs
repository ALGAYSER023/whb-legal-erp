/**
 * محضر كثيف على أقصى مسافة ورق مطبوع مسبقًا (80 ملم):
 * أطراف كثيرة بأسماء وعناوين طويلة، وخانات توقيع كثيرة، وبيانات جلسة طويلة.
 *
 * يتحقق في Chromium من أن كل جدول/صف/سطر/خانة توقيع يبقى داخل مساحة المحتوى
 * (لا يتسلل إلى الهامش العلوي المخصص للورق الجاهز ولا يُقتطع أسفل الورقة)،
 * وأن كل أسماء الأطراف والموقّعين تظهر كاملة مرة واحدة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { minutesPrintHtml } from '../shared/minutes-print.js';

const OFFICE = {
  name: 'مكتب النور للمحاماة',
  nameEn: 'Al Noor Law Firm',
  manager: 'أحمد النور',
  managerTitle: 'المحامي والمستشار القانوني',
  license: '12345',
  address: 'صنعاء — شارع القصر',
  phone: '017770001',
  email: 'info@noor-law.ye',
  template: 'royal',
  mark: 'scales',
  paperMode: 'preprinted',
  paperMarginMm: 80,
};

const PARTY_SECTIONS = [1, 2, 3, 4].map((section) => ({
  title: `الطرف ${section} — قائمة الأطراف والورثة`,
  columns: ['الاسم', 'الصفة', 'الهوية', 'العنوان'],
  rows: Array.from({ length: 15 }, (_, index) => [
    `الوريث ${section}-${index + 1} عبدالله محمد صالح الأحمدي`,
    `وريث — فرع ${section}`,
    `ID-${section}-${index + 1}-LONG-REFERENCE-NUMBER`,
    `صنعاء — حي ${section} — شارع طويل جدًا يلتف على أكثر من سطر في الجدول`,
  ]),
}));

const SIGNATURE_GROUPS = Array.from({ length: 6 }, (_, group) => ({
  label: `مجموعة التوقيع ${group + 1}`,
  names: Array.from({ length: 10 }, (_, index) => `الموقّع ${group + 1}-${index + 1} عبدالله محمد صالح الأحمدي الطويل الاسم`),
}));

test('محضر كثيف على 80 ملم: لا صف ولا سطر ولا خانة توقيع يُقتطع', { timeout: 120000 }, async () => {
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر جلسة تحكيم كثيف',
    ref: 'ARB-DENSE-1',
    dateText: '2026-12-06',
    infoRows: Array.from({ length: 10 }, (_, index) => [
      `بيان الجلسة ${index + 1}`,
      `قيمة طويلة للبيان رقم ${index + 1} تختبر التفاف النص داخل جدول البيانات`,
    ]),
    partySections: PARTY_SECTIONS,
    signatureGroups: SIGNATURE_GROUPS,
    note: 'ملاحظة ختامية طويلة لاختبار المساحة السفلية في آخر صفحة.',
    pages: 3,
  });

  assert.ok(!html.includes('<header class="lh'), 'لا ترويسة مطبوعة في وضع الورق الجاهز');
  assert.match(html, /padding-top:80mm/);

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(`تعذر تشغيل Chromium لفحص المحضر الكثيف.\n${message}`, { cause: error });
    }
    throw error;
  }

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(700);

    const result = await page.evaluate(() => {
      const sheets = [...document.querySelectorAll('.minute-sheet')];
      const clipped = [];
      const aboveMargin = [];
      for (const [index, sheet] of sheets.entries()) {
        const cs = getComputedStyle(sheet);
        const rect = sheet.getBoundingClientRect();
        const contentTop = rect.top + parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
        const contentBottom = rect.bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
        sheet
          .querySelectorAll('table, tr, h1, .min-kv, .min-band, .line, .sig-group, .sig-row, .sig-space, .min-note')
          .forEach((el) => {
            const box = el.getBoundingClientRect();
            if (box.height < 1) return;
            const label = `${index + 1}: ${el.tagName}.${el.className} ${(el.textContent || '').trim().slice(0, 40)}`;
            if (box.top < contentTop - 1) aboveMargin.push(label);
            if (box.bottom > contentBottom + 1 || box.bottom > rect.bottom - 1) clipped.push(label);
          });
      }
      const partyNames = [...document.querySelectorAll('.min-parties tbody tr')].map((row) =>
        row.querySelector('td')?.textContent.trim()
      );
      const signatureNames = [...document.querySelectorAll('.sig-name')]
        .map((el) => el.textContent.trim())
        .filter(Boolean);
      const signaturePages = [...document.querySelectorAll('.min-signature-sheet')].map((sheet) => ({
        left: sheet.querySelectorAll('.sig-col')[0]?.children.length || 0,
        right: sheet.querySelectorAll('.sig-col')[1]?.children.length || 0,
      }));
      return {
        sheets: sheets.length,
        clipped,
        aboveMargin,
        partyRows: partyNames.length,
        uniquePartyRows: new Set(partyNames).size,
        signatureRows: signatureNames.length,
        uniqueSignatureRows: new Set(signatureNames).size,
        signaturePages,
        footerPages: sheets.filter((sheet) => sheet.querySelector('.lh-foot .lh-page')).length,
      };
    });

    assert.ok(result.sheets > 3, 'المحضر الكثيف يمتد على عدة صفحات');
    assert.deepEqual(result.clipped, [], 'لا جدول/صف/سطر/توقيع مقتطع أسفل الورقة');
    assert.deepEqual(result.aboveMargin, [], 'لا محتوى يتسلل إلى المسافة العلوية للورق الجاهز');
    assert.equal(result.partyRows, 60, 'كل أطراف المحضر موجودون');
    assert.equal(result.uniquePartyRows, 60, 'لا تكرار ولا فقدان في الأطراف');
    assert.equal(result.signatureRows, 60, 'كل خانات التوقيع موجودة');
    assert.equal(result.uniqueSignatureRows, 60, 'لا تكرار ولا فقدان في الموقّعين');
    assert.ok(result.signaturePages.length > 0, 'توجد صفحات توقيع عند كثرة الموقّعين');
    assert.ok(
      result.signaturePages.every((page) => page.left > 0 && page.right > 0),
      'كل صفحة توقيع تستعمل العمودين بدل عمود واحد شبه فارغ'
    );
    assert.ok(result.signaturePages.length <= 6, `صفحات التوقيع مكتنزة (${result.signaturePages.length} صفحات)`);
    assert.equal(result.footerPages, result.sheets, 'لكل صفحة تذييل ورقمها');
  } finally {
    await browser.close().catch(() => undefined);
  }
});

test('أسماء قصيرة كثيرة على 80 ملم: كل صفحة توقيع تستعمل العمودين', { timeout: 120000 }, async () => {
  const names = Array.from({ length: 20 }, (_, index) => `طرف ${index + 1}`);
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر أسماء قصيرة',
    ref: 'ARB-SHORT-1',
    dateText: '2026-12-06',
    signatureGroups: [{ label: 'الأطراف الحاضرون', names }],
    pages: 2,
  });

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(`تعذر تشغيل Chromium لفحص الأسماء القصيرة.\n${message}`, { cause: error });
    }
    throw error;
  }

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(600);
    const result = await page.evaluate(() => {
      const sheets = [...document.querySelectorAll('.min-signature-sheet')];
      const clipped = [];
      for (const sheet of sheets) {
        const cs = getComputedStyle(sheet);
        const rect = sheet.getBoundingClientRect();
        const top = rect.top + parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
        const bottom = rect.bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
        sheet.querySelectorAll('.sig-group, .sig-row').forEach((el) => {
          const box = el.getBoundingClientRect();
          if (box.height > 0 && (box.top < top - 1 || box.bottom > bottom + 1)) clipped.push(el.className);
        });
      }
      return {
        layouts: sheets.map((sheet) => [...sheet.querySelectorAll('.sig-col')].map((column) => column.children.length)),
        names: [...document.querySelectorAll('.sig-name')].map((el) => el.textContent.trim()),
        clipped,
      };
    });

    assert.ok(result.layouts.length >= 1, 'يوجد صفحات توقيع');
    assert.ok(
      result.layouts.every((columns) => columns[0] > 0 && columns[1] > 0),
      `كل صفحة توقيع تستعمل العمودين: ${JSON.stringify(result.layouts)}`
    );
    assert.equal(result.names.length, 20);
    assert.equal(new Set(result.names).size, 20);
    assert.deepEqual(result.clipped, []);
  } finally {
    await browser.close().catch(() => undefined);
  }
});
