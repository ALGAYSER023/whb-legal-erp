/**
 * محضر صغير على مسافة 80 ملم: التوقيعات تبقى مضمّنة في آخر صفحة كتابة
 * (لا صفحات توقيع مستقلة)، ولا تُقتطع خاناتها ولا أسطر الكتابة ولا ملاحظة
 * الختام، ولا تتداخل الملاحظة مع قاعدة التذييل.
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

const SIGNATURES = [
  { label: 'الأطراف الحاضرون', names: ['أحمد محمد النور', 'محمد صالح الأحمدي'] },
  { label: 'أمين السر', names: ['عبدالله علي'] },
  { label: 'رئيس الهيئة', names: ['القاضي يحيى'] },
];

test('محضر صغير على 80 ملم: التوقيعات والأسطر داخل آخر صفحة كتابة بلا اقتطاع', { timeout: 120000 }, async () => {
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر جلسة صغير',
    ref: 'ARB-SMALL-1',
    dateText: '2026-12-06',
    infoRows: [
      ['المحكمة', 'المحكمة التجارية'],
      ['الجلسة', 'الثانية'],
      ['الموضوع', 'نزاع تجاري'],
    ],
    note: 'تم إثبات ما تقدم وتوقيع الحاضرين.',
    signatureGroups: SIGNATURES,
    pages: 3,
  });

  assert.ok(!/class="sheet minute-sheet min-signature-sheet/.test(html), 'لا صفحات توقيع مستقلة');
  assert.match(html, /padding-top:80mm/);

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(`تعذر تشغيل Chromium لفحص المحضر الصغير.\n${message}`, { cause: error });
    }
    throw error;
  }

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(600);

    const result = await page.evaluate(() => {
      const sheets = [...document.querySelectorAll('.minute-sheet')];
      const last = sheets[sheets.length - 1];
      const clipped = [];
      for (const [index, sheet] of sheets.entries()) {
        const cs = getComputedStyle(sheet);
        const rect = sheet.getBoundingClientRect();
        const contentTop = rect.top + parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
        const contentBottom = rect.bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
        sheet.querySelectorAll('table, tr, h1, .min-kv, .line, .sig-group, .sig-row, .sig-space, .min-note').forEach((el) => {
          const box = el.getBoundingClientRect();
          if (box.height < 1) return;
          if (box.top < contentTop - 1 || box.bottom > contentBottom + 1 || box.bottom > rect.bottom - 1) {
            clipped.push(`${index + 1}: ${el.tagName}.${el.className}`);
          }
        });
      }
      const cs = getComputedStyle(last);
      const rect = last.getBoundingClientRect();
      const box = (selector) => {
        const el = last.querySelector(selector);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: r.top - rect.top, bottom: r.bottom - rect.top };
      };
      const lines = [...last.querySelectorAll('.line')].map((el) => el.getBoundingClientRect().height);
      return {
        sheets: sheets.length,
        signatureSheets: document.querySelectorAll('.min-signature-sheet').length,
        signatureNames: [...last.querySelectorAll('.sig-name')].map((el) => el.textContent.trim()),
        clipped,
        note: box('.min-note'),
        footer: box('.lh-foot'),
        lastLines: lines.length,
        tallestLine: Math.max(...lines),
        linesWithinContent: lines.every((height) => height <= 90),
        contentBottom: rect.height - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth),
      };
    });

    assert.equal(result.sheets, 3);
    assert.equal(result.signatureSheets, 0, 'التوقيعات مضمّنة لا في صفحات مستقلة');
    assert.deepEqual(result.signatureNames.sort(), ['أحمد محمد النور', 'القاضي يحيى', 'عبدالله علي', 'محمد صالح الأحمدي'].sort());
    assert.deepEqual(result.clipped, [], 'لا اقتطاع لأي خط أو جدول أو خانة توقيع أو ملاحظة');
    assert.ok(result.note, 'ملاحظة الختام موجودة');
    assert.ok(result.note.bottom < result.footer.top - 2, 'الملاحظة أعلى من قاعدة التذييل');
    assert.equal(result.lastLines, 6, 'آخر صفحة تحتفظ بستة أسطر كتابة');
    assert.ok(result.linesWithinContent, `لا يتمدد أي سطر فوق 90px (الأطول ${Math.round(result.tallestLine)}px)`);
  } finally {
    await browser.close().catch(() => undefined);
  }
});
