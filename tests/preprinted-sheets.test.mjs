/**
 * وضع «الورق المطبوع مسبقًا» على المحاضر والتقارير:
 * تُخفى الترويسة، وتُترك المسافة العلوية بالملم في كل ورقة، ويبقى التذييل.
 * يتحقق من HTML ومن القياس الفعلي في Chromium.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { minutesPrintHtml } from '../shared/minutes-print.js';
import { printReport } from '../worker/reports-extra.js';

const OFFICE = {
  name: 'مكتب النور للمحاماة',
  nameEn: 'Al Noor Law Firm',
  manager: 'أحمد النور',
  managerTitle: 'المحامي والمستشار القانوني',
  license: '12345',
  address: 'صنعاء — شارع القصر',
  phone: '017770001',
  mobile: '777000111',
  email: 'info@noor-law.ye',
  template: 'royal',
  mark: 'scales',
  paperMode: 'preprinted',
  paperMarginMm: 50,
};

const REPORT = {
  key: 'test',
  title: 'تقرير تجريبي',
  description: 'تقرير لفحص وضع الورق المطبوع مسبقًا',
  today: '2026-12-06',
  generated_at: '2026-12-06T09:00:00.000Z',
  filters: { from: '2026-01-01', to: '2026-12-31', currency_name: 'ريال يمني', lawyer_name: 'الكل' },
  summary: [{ label: 'عدد القضايا', value: 12, format: 'number' }],
  sections: [
    {
      title: 'القضايا',
      columns: [
        { key: 'case_no', label: 'رقم القضية', align: 'left' },
        { key: 'subject', label: 'الموضوع', align: 'right' },
      ],
      rows: [{ case_no: 'CASE-1', subject: 'نزاع تجاري' }],
    },
  ],
  notes: ['ملاحظة تجريبية'],
};

async function minutesHtml(office) {
  return minutesPrintHtml({
    office,
    kind: 'محضر جلسة',
    title: 'محضر جلسة تجريبي',
    ref: 'MIN-1',
    dateText: '2026-12-06',
    infoRows: [['المحكمة', 'المحكمة التجارية']],
    signatureGroups: [{ title: 'الأطراف', names: ['أحمد', 'محمد'] }],
    pages: 2,
  });
}

test('المحاضر والتقارير: وضع الورق المطبوع مسبقًا يخفي الترويسة ويترك 50 ملم', { timeout: 120000 }, async () => {
  const minutes = await minutesHtml(OFFICE);
  assert.ok(!minutes.includes('<header class="lh'), 'لا ترويسة في المحضر');
  assert.match(minutes, /padding-top:50mm/, 'مسافة المحضر العلوية');
  assert.match(minutes, /class="lh-foot"/, 'تذييل المحضر يبقى');
  assert.ok((minutes.match(/class="sheet minute-sheet/g) || []).length >= 2, 'كل صفحات المحضر');

  const report = printReport(REPORT, OFFICE);
  assert.ok(!report.includes('<header class="lh'), 'لا ترويسة في التقرير');
  assert.match(report, /padding:50mm 11mm 9mm/, 'مسافة التقرير العلوية');
  assert.match(report, /class="lh-foot"/, 'تذييل التقرير يبقى');

  /* الوضع العادي ما زال يطبع الترويسة (لا انحدار) */
  const normal = await minutesHtml({ ...OFFICE, paperMode: 'letterhead' });
  assert.match(normal, /<header class="lh/, 'الوضع العادي يعرض الترويسة');
  assert.doesNotMatch(normal, /padding-top:50mm/);

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(`تعذر تشغيل Chromium لفحص وضع الورق المطبوع مسبقًا.\n${message}`, { cause: error });
    }
    throw error;
  }

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
    for (const [label, html] of [
      ['المحضر', minutes],
      ['التقرير', report],
    ]) {
      await page.setContent(html, { waitUntil: 'load' });
      await page.waitForTimeout(400);
      const measured = await page.evaluate(() => {
        const sheet = document.querySelector('.sheet');
        return {
          paddingTop: sheet ? getComputedStyle(sheet).paddingTop : '',
          headers: document.querySelectorAll('.lh').length,
          footers: document.querySelectorAll('.lh-foot').length,
          sheets: document.querySelectorAll('.sheet').length,
        };
      });
      assert.equal(measured.paddingTop, '188.976px', `${label}: 50 ملم مسافة علوية`);
      assert.equal(measured.headers, 0, `${label}: لا ترويسة`);
      assert.ok(measured.footers >= 1, `${label}: التذييل موجود`);
      assert.ok(measured.sheets >= 1, `${label}: ورقات A4`);
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
});
