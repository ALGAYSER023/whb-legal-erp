/**
 * كشف الحساب الطويل: ترحيل متعدد الصفحات بلا اقتطاع صفوف.
 *
 * يولّد كشفًا بـ140 حركة طويلة الأسطر ويطبعه فعليًا في Chromium، ثم يتحقق من:
 * - أكثر من صفحة A4، وترقيم «الصفحة ١ من N» في كل صفحة.
 * - تكرار الترويسة والتذييل ورأس الجدول في كل صفحة.
 * - ظهور كل صف مرة واحدة كاملة داخل مساحة الصفحة (بلا قصّ أعلى أو أسفل).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { statementHtml } from '../worker/clients-extra.js';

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
};

const longText = (i) =>
  `حركة مالية رقم ${i} — بيان طويل لاختبار الترحيل: أتعاب ومصاريف ومراجعة مستندات ` +
  `وسندات قبض وصرف وترحيل أرصدة بين القضايا، مع تفاصيل إضافية للتأكد من أن الصف ` +
  `كامل ولا يُقتطع عند انتقال الجدول إلى صفحة جديدة.`;

function longStatement(count = 140) {
  const movements = Array.from({ length: count }, (_, index) => {
    const i = index + 1;
    return {
      date: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
      case_number: `CASE-${String(i).padStart(3, '0')}`,
      kind: 'أتعاب قضية',
      description: longText(i),
      reference: `ROW-${String(i).padStart(3, '0')}`,
      debit: i % 2 ? 1000 + i : 0,
      credit: i % 2 ? 0 : 500 + i,
      balance: 10000 + i,
      currency: 'YER',
    };
  });
  return {
    client: { id: 'client-long', name: 'شركة النور التجريبية', code: 'C-UI-1' },
    filters: { from: '2026-01-01', to: '2026-12-31', currency: '' },
    currencies: [
      {
        currency: 'YER',
        agreed_fees: 500000,
        court_expenses: 25000,
        receipts: 300000,
        outstanding: 225000,
        trust_balance: 50000,
      },
    ],
    movements,
  };
}

test('كشف حساب طويل متعدد الصفحات: الصفوف كاملة والترويسة والترقيم في كل صفحة', { timeout: 120000 }, async () => {
  const data = longStatement(140);
  const response = statementHtml(data, OFFICE);
  assert.ok(response instanceof Response);
  const html = await response.text();

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(
        'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص كشف الحساب الطويل.\n' +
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
      const sheets = [...document.querySelectorAll('.doc-sheet')];
      const rows = [...document.querySelectorAll('.stmt-table tbody tr')];
      const clipped = [];
      rows.forEach((row) => {
        const sheet = row.closest('.doc-sheet');
        const body = sheet?.querySelector('.doc-body');
        if (!sheet || !body) {
          clipped.push('صف خارج الورقة');
          return;
        }
        const r = row.getBoundingClientRect();
        const b = body.getBoundingClientRect();
        const s = sheet.getBoundingClientRect();
        if (r.top < b.top - 1 || r.bottom > b.bottom + 1 || r.bottom > s.bottom + 1) {
          clipped.push(row.textContent.trim().slice(0, 60));
        }
      });
      return {
        pages: Number(document.body.dataset.pages || sheets.length),
        sheetCount: sheets.length,
        rowCount: rows.length,
        clipped,
        headers: sheets.filter((s) => s.querySelector('.lh-basmala')).length,
        footers: sheets.filter((s) => s.querySelector('.lh-foot')).length,
        tablesWithHead: sheets.filter((s) => s.querySelector('.stmt-table thead th')).length,
        labels: sheets.map((s) => s.querySelector('.lh-page')?.textContent.trim() || ''),
        references: [...new Set([...document.querySelectorAll('.stmt-table tbody tr')].map((r) => r.children[3]?.textContent.trim()))],
      };
    });

    assert.ok(result.pages > 1, `الكشف الطويل يجب أن يمتد لعدة صفحات (فعلًا ${result.pages})`);
    assert.equal(result.sheetCount, result.pages);
    assert.equal(result.rowCount, 140, 'كل الحركات موجودة مرة واحدة');
    assert.deepEqual(result.clipped, [], 'لا صف مقصوص عند حدود الصفحة');
    assert.equal(result.headers, result.pages, 'الترويسة تتكرر في كل صفحة');
    assert.equal(result.footers, result.pages, 'التذييل يتكرر في كل صفحة');
    assert.equal(result.tablesWithHead, result.pages, 'رأس الجدول يتكرر في كل صفحة');
    assert.equal(result.labels.length, result.pages);
    result.labels.forEach((label, index) => {
      assert.match(label, /^الصفحة\s+[٠-٩]+\s+من\s+[٠-٩]+$/, `ترقيم الصفحة ${index + 1}`);
    });
    assert.equal(result.references.length, 140, 'لا تكرار ولا فقدان لمراجع الصفوف');
  } finally {
    await browser.close().catch(() => undefined);
  }
});

test('كشف حساب ٦٠ حركة على ورق مطبوع مسبقًا 80ملم: لا اقتطاع والتذييل والترقيم في كل صفحة', { timeout: 120000 }, async () => {
  const data = longStatement(60);
  const response = statementHtml(data, { ...OFFICE, paperMode: 'preprinted', paperMarginMm: 80 });
  const html = await response.text();

  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(
        'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص كشف الحساب المطبوع مسبقًا.\n' +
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
      const sheets = [...document.querySelectorAll('.doc-sheet')];
      const rows = [...document.querySelectorAll('.stmt-table tbody tr')];
      const clipped = [];
      rows.forEach((row) => {
        const sheet = row.closest('.doc-sheet');
        const body = sheet?.querySelector('.doc-body');
        if (!sheet || !body) {
          clipped.push('صف خارج الورقة');
          return;
        }
        const r = row.getBoundingClientRect();
        const b = body.getBoundingClientRect();
        const s = sheet.getBoundingClientRect();
        if (r.top < b.top - 1 || r.bottom > b.bottom + 1 || r.bottom > s.bottom + 1) {
          clipped.push(row.textContent.trim().slice(0, 60));
        }
      });
      return {
        pages: sheets.length,
        rowCount: rows.length,
        clipped,
        headers: sheets.filter((s) => s.querySelector('.lh-basmala')).length,
        footers: sheets.filter((s) => s.querySelector('.lh-foot')).length,
        tablePages: sheets.filter((s) => s.querySelector('.stmt-table tbody tr')).length,
        tablesWithHead: sheets.filter(
          (s) => s.querySelector('.stmt-table tbody tr') && s.querySelector('.stmt-table thead th')
        ).length,
        tailPages: sheets.filter((s) => !s.querySelector('.stmt-table tbody tr')).map((s) => ({
          hasSign: Boolean(s.querySelector('.sign')),
          text: s.querySelector('.doc-body')?.textContent.trim() || '',
        })),
        labels: sheets.map((s) => s.querySelector('.lh-page')?.textContent.trim() || ''),
        overflows: sheets.filter((s) => s.querySelector('.doc-body').scrollHeight - s.querySelector('.doc-body').clientHeight > 2).length,
      };
    });

    assert.ok(result.pages > 1, `الكشف يجب أن يمتد لعدة صفحات (فعلًا ${result.pages})`);
    assert.equal(result.rowCount, 60, 'كل الحركات موجودة مرة واحدة');
    assert.deepEqual(result.clipped, [], 'لا صف مقصوص عند حدود الصفحة على ورق 80ملم');
    assert.equal(result.overflows, 0, 'لا محتوى فائض مخفي داخل أي صفحة');
    assert.equal(result.headers, 0, 'الترويسة غير مطبوعة لأن الورق مطبوع مسبقًا');
    assert.equal(result.footers, result.pages, 'التذييل يتكرر في كل صفحة');
    assert.equal(result.tablesWithHead, result.tablePages, 'رأس الجدول يتكرر في كل صفحة تحمل صفوفًا');
    assert.ok(result.tailPages.length <= 1, 'لا صفحات بلا صفوف سوى صفحة التوقيع الختامية إن لزمت');
    result.tailPages.forEach((p) => {
      assert.ok(p.hasSign && p.text.length < 80, 'الصفحة الختامية تحمل خانات التوقيع وحدها بلا صفوف مقتطعة');
    });
    result.labels.forEach((label, index, all) => {
      assert.match(label, /^الصفحة\s+[٠-٩]+\s+من\s+[٠-٩]+$/, `ترقيم الصفحة ${index + 1}`);
      assert.ok(label.includes(String(all.length).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d])), `إجمالي الصفحات في الترقيم ${index + 1}`);
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
});
