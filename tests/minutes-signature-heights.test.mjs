/**
 * خانات التوقيع على ورق مطبوع مسبقًا بمسافة 80ملم.
 *
 * يقدّر مولّد الطباعة ارتفاع الخانة من عدد الأسماء وعدد أسطر كل اسم معًا،
 * فلا تُحسب الخانة أقصر من ارتفاعها الحقيقي فتُقتطع. يتحقق هنا في Chromium:
 * - عشرات الأسماء القصيرة: كل خانة كاملة، والعمودان مستعملان في كل صفحة.
 * - أسماء طويلة تلتف ثلاثة أسطر: لا خانة ولا سطر توقيع يُقتطع.
 * - وسوم الاستمرارية مرقّمة «(تابع ٢)» «(تابع ٣)»: لا تكرار لوسم متطابق.
 * - عنوان صفحات التوقيع نفسه متسلسل: «خانات التوقيع» ثم «(تابع ٢)» «(تابع ٣)»…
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

async function launch() {
  try {
    return await chromium.launch();
  } catch (error) {
    const message = String(error?.message || error);
    if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
      throw new Error(
        'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص خانات التوقيع.\n' +
          'ثبّت المتصفح وتوابعه أولًا: npx playwright install --with-deps chromium\n' +
          `\nتفاصيل الخطأ:\n${message}`,
        { cause: error }
      );
    }
    throw error;
  }
}

async function measure(page, html) {
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  return page.evaluate(() => {
    const sheets = [...document.querySelectorAll('.min-signature-sheet')];
    const clipped = [];
    const overlapping = [];
    for (const sheet of sheets) {
      const cs = getComputedStyle(sheet);
      const rect = sheet.getBoundingClientRect();
      const top = rect.top + parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
      const bottom = rect.bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
      for (const column of sheet.querySelectorAll('.sig-col')) {
        const cells = [...column.querySelectorAll('.sig-group')];
        for (const [index, cell] of cells.entries()) {
          const box = cell.getBoundingClientRect();
          if (box.height > 0 && (box.top < top - 1 || box.bottom > bottom + 1)) {
            clipped.push(`صفحة ${sheets.indexOf(sheet) + 1}: ${cell.querySelector('.sig-label')?.textContent}`);
          }
          if (index > 0) {
            const previous = cells[index - 1].getBoundingClientRect();
            if (box.top < previous.bottom - 0.5) {
              overlapping.push(`${cell.querySelector('.sig-label')?.textContent} فوق الخانة السابقة`);
            }
          }
        }
      }
      sheet.querySelectorAll('.sig-row, .sig-space').forEach((el) => {
        const box = el.getBoundingClientRect();
        if (box.height > 0 && box.bottom > bottom + 1) {
          clipped.push(`صف/مساحة: ${(el.textContent || '').trim().slice(0, 30)}`);
        }
      });
    }
    return {
      pages: sheets.length,
      layouts: sheets.map((sheet) => [...sheet.querySelectorAll('.sig-col')].map((column) => column.children.length)),
      names: [...document.querySelectorAll('.sig-name')].map((el) => el.textContent.trim()).filter(Boolean),
      clipped,
      overlapping,
      footers: sheets.filter((sheet) => sheet.querySelector('.lh-foot .lh-page')).length,
    };
  });
}

test('عشرات الأسماء القصيرة على 80ملم: كل خانة كاملة والعمودان مستعملان', { timeout: 120000 }, async () => {
  const names = Array.from({ length: 40 }, (_, index) => `طرف ${index + 1}`);
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر أسماء قصيرة كثيرة',
    ref: 'ARB-SHORT-40',
    dateText: '2026-12-06',
    signatureGroups: [{ label: 'الأطراف الحاضرون', names }],
    pages: 2,
  });

  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
    const result = await measure(page, html);

    assert.ok(result.pages >= 2, `صفحات التوقيع متعددة (${result.pages})`);
    assert.ok(
      result.layouts.every((columns) => columns[0] > 0 && columns[1] > 0),
      `كل صفحة توقيع تستعمل العمودين: ${JSON.stringify(result.layouts)}`
    );
    assert.equal(result.names.length, 40, 'كل الأسماء موجودة مرة واحدة');
    assert.equal(new Set(result.names).size, 40, 'لا تكرار ولا فقدان في الأسماء');
    assert.deepEqual(result.clipped, [], 'لا خانة ولا سطر توقيع مقتطع');
    assert.deepEqual(result.overlapping, [], 'لا خانة تتراكب مع أخرى في العمود نفسه');
    assert.equal(result.footers, result.pages, 'ترقيم الصفحات وتذييلها في كل صفحة');
  } finally {
    await browser.close().catch(() => undefined);
  }
});

test('مجموعات متعددة على 80ملم: تُملأ الصفحة بالعمودين بلا صفحة شبه فارغة لكل مجموعة', { timeout: 120000 }, async () => {
  const base = 'عبدالله محمد صالح أحمد الحميري الطويل الاسم ';
  const groups = Array.from({ length: 6 }, (_, group) => ({
    label: `مجموعة التوقيع ${group + 1}`,
    names: Array.from({ length: 4 }, (_, index) =>
      `${base.repeat(3).slice(0, 58)} ${group * 10 + index + 1}`
    ),
  }));
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر مجموعات متعددة',
    ref: 'ARB-GROUPS-6',
    dateText: '2026-12-06',
    signatureGroups: groups,
    pages: 2,
  });

  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
    const result = await measure(page, html);

    assert.equal(result.names.length, 24, 'كل الأسماء موجودة مرة واحدة');
    assert.equal(new Set(result.names).size, 24, 'لا تكرار ولا فقدان في الأسماء');
    assert.ok(result.pages <= 2, `الـ24 اسمًا تُرصّ في صفحتين بدل صفحة لكل مجموعة (${result.pages})`);
    assert.ok(
      result.layouts.every((columns) => columns[0] > 0 && columns[1] > 0),
      `كل صفحة توقيع تستعمل العمودين بلا عمود شبه فارغ: ${JSON.stringify(result.layouts)}`
    );
    assert.deepEqual(result.clipped, [], 'لا خانة مقتطعة بعد الرصّ');
    assert.deepEqual(result.overlapping, [], 'لا تراكب بين الخانات');
  } finally {
    await browser.close().catch(() => undefined);
  }
});

test('أسماء طويلة الأسطر على 80ملم: ارتفاع الخانة يحسب أسطر كل اسم فلا اقتطاع', { timeout: 120000 }, async () => {
  const base = 'عبدالله محمد صالح أحمد الحميري الطويل الاسم ';
  /* 60 حرفًا: اسم يلتف سطرين، وكان التقدير القديم يضع خانتين منه في عمود فيُقتطع */
  const names = Array.from({ length: 12 }, (_, index) =>
    `${base.repeat(3).slice(0, 58)} ${index + 1}`
  );
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر أسماء ملتفة',
    ref: 'ARB-WRAP-12',
    dateText: '2026-12-06',
    signatureGroups: [{ label: 'الموقّعون', names }],
    pages: 2,
  });

  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
    const result = await measure(page, html);

    assert.ok(result.pages >= 1, 'توجد صفحات توقيع');
    assert.equal(result.names.length, 12, 'كل الأسماء موجودة مرة واحدة');
    assert.equal(new Set(result.names).size, 12, 'لا تكرار ولا فقدان في الأسماء');
    assert.deepEqual(result.clipped, [], 'لا خانة ملتفة تُقتطع أسفل الورقة');
    assert.deepEqual(result.overlapping, [], 'لا خانة تتراكب مع أخرى في العمود نفسه');
    assert.ok(
      result.layouts.every((columns) => columns[0] > 0 && columns[1] > 0),
      `كل صفحة توقيع تستعمل العمودين مع الأسماء الملتفة: ${JSON.stringify(result.layouts)}`
    );
  } finally {
    await browser.close().catch(() => undefined);
  }
});

test('وسوم الاستمرارية مرقّمة بلا تكرار: (تابع ٢) (تابع ٣)…', { timeout: 60000 }, async () => {
  const AR_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  const western = (value) => Number([...value].map((digit) => AR_DIGITS.indexOf(digit)).join(''));
  const base = 'عبدالله محمد صالح أحمد الحميري الطويل الاسم ';
  const long = (index) => `${base.repeat(3).slice(0, 58)} ${index}`;
  const groups = [
    { label: 'الموقّعون', names: Array.from({ length: 12 }, (_, index) => long(index + 1)) },
    { label: 'الهيئة', names: Array.from({ length: 6 }, (_, index) => long(100 + index)) },
  ];
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر وسوم متسلسلة',
    ref: 'ARB-LABELS',
    dateText: '2026-12-06',
    signatureGroups: groups,
    pages: 2,
  });

  /* نطاق النص وحده: شريط الأنماط يحمل اسم الصنف نفسه فلا يُحتسب */
  const body = html.slice(html.indexOf('<body>'));
  const labels = [...body.matchAll(/class="sig-label">([^<]*)</g)].map((match) => match[1].trim());
  const names = [...body.matchAll(/class="sig-name">([^<]*)</g)]
    .map((match) => match[1].trim())
    .filter(Boolean);

  assert.ok(labels.length > 2, `توجد أجزاء استمرارية لتُرّقم: ${JSON.stringify(labels)}`);
  assert.equal(new Set(labels).size, labels.length, `لا وسم مكرر في المحضر: ${JSON.stringify(labels)}`);
  assert.ok(
    !labels.some((label) => /\(تابع\)$/.test(label)),
    `لا وسم استمرارية غير مرقّم: ${JSON.stringify(labels)}`
  );

  for (const group of groups) {
    const sequence = labels.filter((label) => label.startsWith(group.label));
    assert.equal(sequence[0], group.label, `الجزء الأول بلا وسم: ${group.label}`);
    sequence.slice(1).forEach((label, index) => {
      const match = new RegExp(`^${group.label} \\(تابع ([٠-٩]+)\\)$`).exec(label);
      assert.ok(match, `وسم استمرارية بالصيغة المرقّمة: ${label}`);
      assert.equal(western(match[1]), index + 2, `ترقيم متسلسل بلا فجوة في «${group.label}»: ${sequence.join(' | ')}`);
    });
  }

  assert.equal(names.length, 18, 'كل الأسماء موجودة مرة واحدة');
  assert.deepEqual(names, groups.flatMap((group) => group.names), 'ترتيب الأسماء محفوظ عبر الأجزاء');
});

test('عنوان صفحات التوقيع متسلسل بلا تكرار: «خانات التوقيع» ثم (تابع ٢) (تابع ٣)…', { timeout: 60000 }, async () => {
  const AR_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  const western = (value) => Number([...value].map((digit) => AR_DIGITS.indexOf(digit)).join(''));
  const html = await minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: 'محضر عناوين توقيع متسلسلة',
    ref: 'ARB-SHEET-LABELS',
    dateText: '2026-12-06',
    signatureGroups: [
      { label: 'الموقّعون', names: Array.from({ length: 80 }, (_, index) => `طرف ${index + 1}`) },
    ],
    pages: 2,
  });

  /* شريط الأنماط يحمل اسم الصنف نفسه فلا يُحتسب: نطاق النص وحده */
  const body = html.slice(html.indexOf('<body>'));
  const headings = body
    .split('class="sheet minute-sheet')
    .filter((sheet) => sheet.includes('min-signature-sheet'))
    .map((sheet) => /class="min-cont">([^<]*)</.exec(sheet)[1].trim());

  assert.ok(headings.length >= 3, `صفحات توقيع متعددة لتُرّقم عناوينها: ${JSON.stringify(headings)}`);
  assert.equal(headings[0], 'خانات التوقيع', 'العنوان الأول بلا وسم استمرارية');
  assert.equal(new Set(headings).size, headings.length, `لا عنوان مكرر: ${JSON.stringify(headings)}`);
  assert.ok(
    !headings.some((heading) => heading === 'خانات التوقيع (تابع)'),
    `لا عنوان استمرارية غير مرقّم: ${JSON.stringify(headings)}`
  );
  headings.slice(1).forEach((heading, index) => {
    const match = /^خانات التوقيع \(تابع ([٠-٩]+)\)$/.exec(heading);
    assert.ok(match, `عنوان استمرارية بالصيغة المرقّمة: ${heading}`);
    assert.equal(western(match[1]), index + 2, `ترقيم متسلسل بلا فجوة: ${headings.join(' | ')}`);
  });
});
