/**
 * تقرير طويل على ورق مطبوع مسبقًا بمسافة 80ملم: ترحيل متعدد الصفحات بلا اقتطاع.
 *
 * يبني تقريرًا حقيقيًا عبر printReport (120 صفًا + قسم إجماليات + ملاحظات)،
 * يطبعه فعليًا في Chromium، ثم يتحقق من:
 * - تعدد صفحات A4، وظهور كل صف مرة واحدة كاملة داخل مساحة المتن.
 * - عدم وجود محتوى فائض مخفي داخل `.flow` في أي صفحة.
 * - تكرار التذييل وترقيم «الصفحة ١ من N» داخل حدود كل صفحة.
 * - إعادة رأس الجدول (thead) في كل صفحة تحمل صفوفًا.
 * - إخفاء الترويسة لأن الورق مطبوع مسبقًا.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { printReport } from '../worker/reports-extra.js';

const OFFICE = {
  name: 'مكتب النور للمحاماة',
  nameEn: 'Al Noor Law Firm',
  specialty: 'للمحاماة والاستشارات القانونية',
  manager: 'أحمد النور',
  address: 'صنعاء — شارع القصر',
  phone: '017770001',
  mobile: '777000111',
  email: 'info@noor-law.ye',
  template: 'royal',
  mark: 'scales',
};

function longReport(rows = 120) {
  return {
    key: 'aging',
    title: 'أعمار الديون والأتعاب المتأخرة',
    description: 'تقرير طويل متعدد الصفحات على ورق مطبوع مسبقًا',
    generated_at: '2026-12-06T09:00:00.000Z',
    today: '2026-12-06',
    filters: { from: '2026-01-01', to: '2026-12-06', currency_name: 'الكل', lawyer_name: 'الكل', window: 7 },
    summary: [
      { label: 'إجمالي المتبقي', value: 1234567, format: 'money', currency: 'YER' },
      { label: 'عدد البنود', value: rows, format: 'int' },
      { label: 'عدد الموكلين', value: 42, format: 'int' },
      { label: 'أقدم دين', value: 210, format: 'int', note: 'يومًا' },
    ],
    sections: [
      {
        key: 'details',
        title: 'تفاصيل الأعمار',
        columns: [
          { key: 'client', label: 'الموكل' },
          { key: 'invoice', label: 'الفاتورة' },
          { key: 'due_date', label: 'تاريخ الاستحقاق' },
          { key: 'days', label: 'الأيام', align: 'center' },
          { key: 'remaining', label: 'المتبقي', format: 'money' },
        ],
        rows: Array.from({ length: rows }, (_, i) => ({
          record_id: `inv-${i + 1}`,
          client: `موكل رقم ${i + 1}`,
          invoice: `INV-${String(i + 1).padStart(4, '0')}`,
          due_date: '2026-05-01',
          currency: 'YER',
          days: 30 + (i % 60),
          remaining: 1000 + i,
        })),
      },
      {
        key: 'totals',
        title: 'الإجمالي حسب الفئة',
        columns: [
          { key: 'bucket', label: 'الفئة' },
          { key: 'total', label: 'الإجمالي', format: 'money' },
        ],
        rows: [
          { bucket: '0–30 يومًا', currency: 'YER', total: 5000 },
          { bucket: '31–60 يومًا', currency: 'YER', total: 15000 },
          { bucket: 'أكثر من 60 يومًا', currency: 'YER', total: 25000 },
        ],
      },
    ],
    notes: ['هذا تقرير اختباري طويل للتأكد من الترحيل على ورق 80ملم.', 'التذييل والترقيم يجب أن يظهرا في كل صفحة.'],
  };
}

test('تقرير طويل على 80ملم: الجداول والتذييل والترقيم كاملة في كل صفحة', { timeout: 120000 }, async () => {
  const report = longReport(120);
  const html = printReport(report, { ...OFFICE, paperMode: 'preprinted', paperMarginMm: 80 });

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(
        'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص التقرير الطويل على 80ملم.\n' +
          'ثبّت المتصفح وتوابعه أولًا: npx playwright install --with-deps chromium\n' +
          `\nتفاصيل الخطأ:\n${message}`,
        { cause: error }
      );
    }
    throw error;
  }

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(800);

    const result = await page.evaluate(() => {
      const sheets = [...document.querySelectorAll('.sheet.report')];
      const rows = [...document.querySelectorAll('tbody tr')];
      const clipped = [];
      rows.forEach((row) => {
        const sheet = row.closest('.sheet.report');
        const flow = sheet?.querySelector('.flow');
        if (!sheet || !flow) {
          clipped.push('صف خارج الورقة');
          return;
        }
        const r = row.getBoundingClientRect();
        const f = flow.getBoundingClientRect();
        const s = sheet.getBoundingClientRect();
        if (r.top < f.top - 1 || r.bottom > f.bottom + 1 || r.bottom > s.bottom + 1) {
          clipped.push(row.textContent.trim().slice(0, 60));
        }
      });
      const labels = sheets.map((s) => s.querySelector('.lh-page')?.textContent.trim() || '');
      const footerInside = sheets.every((s) => {
        const foot = s.querySelector('.lh-foot');
        const pager = s.querySelector('.lh-page');
        if (!foot || !pager) return false;
        const sr = s.getBoundingClientRect();
        return foot.getBoundingClientRect().bottom <= sr.bottom + 0.5 && pager.getBoundingClientRect().bottom <= sr.bottom + 0.5;
      });
      return {
        pages: sheets.length,
        sheetCount: sheets.length,
        rowCount: rows.length,
        dataRows: [...document.querySelectorAll('tbody td')].filter((td) => td.textContent.startsWith('موكل رقم')).length,
        clipped,
        overflow: sheets.filter((s) => {
          const flow = s.querySelector('.flow');
          return flow.scrollHeight - flow.clientHeight > 2;
        }).length,
        headers: sheets.filter((s) => s.querySelector('.page-head')).length,
        footers: sheets.filter((s) => s.querySelector('.lh-foot')).length,
        pagerCount: sheets.filter((s) => s.querySelector('.lh-page')).length,
        footerInside,
        tablePages: sheets.filter((s) => s.querySelector('tbody tr')).length,
        tablesWithHead: sheets.filter(
          (s) => s.querySelector('tbody tr') && s.querySelector('thead th')
        ).length,
        labels,
      };
    });

    const expectedRows = 120 + 3;
    assert.ok(result.pages > 1, `التقرير الطويل يجب أن يمتد لعدة صفحات (فعلًا ${result.pages})`);
    assert.equal(result.sheetCount, result.pages);
    assert.equal(result.rowCount, expectedRows, 'كل صفوف التقرير موجودة مرة واحدة');
    assert.equal(result.dataRows, 120, 'لا فقدان ولا تكرار لصفوف البيانات');
    assert.deepEqual(result.clipped, [], 'لا صف مقصوص عند حدود الصفحة على 80ملم');
    assert.equal(result.overflow, 0, 'لا محتوى فائض مخفي داخل أي صفحة');
    assert.equal(result.headers, 0, 'الترويسة غير مطبوعة لأن الورق مطبوع مسبقًا');
    assert.equal(result.footers, result.pages, 'التذييل موجود في كل صفحة');
    assert.equal(result.pagerCount, result.pages, 'خانات الترقيم موجودة في كل صفحة');
    assert.ok(result.footerInside, 'التذييل والترقيم داخل حدود الصفحة بلا اقتطاع');
    assert.equal(result.tablesWithHead, result.tablePages, 'رأس الجدول يتكرر في كل صفحة تحمل صفوفًا');
    result.labels.forEach((label, index) => {
      assert.match(label, /^الصفحة\s+[٠-٩]+\s+من\s+[٠-٩]+$/, `ترقيم الصفحة ${index + 1}`);
      assert.ok(
        label.includes(String(result.pages).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d])),
        `إجمالي الصفحات في ترقيم الصفحة ${index + 1}`
      );
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
});
