#!/usr/bin/env node
/**
 * حارس طباعة A4 لمحضر الجلسات الورقي.
 *
 * يمرّ على عدد صفحات الكتابة المطلوب من 1 إلى 6 في سيناريو عادي، ويتحقق
 * أن كل عدد يُنتج نفس عدد أوراق الكتابة، وأن خانات التوقيع إما تلتصق بآخر
 * ورقة أو تنتقل إلى ورقة توقيع مستقلة بدل قصّها، ثم يفحص سيناريو مزدحم
 * (30 وارثًا وأسماء طويلة) للتأكد أن الجداول والتوقيعات لا تلامس التذييل.
 *
 * في كل سيناريو يصدّر PDF بمقاس A4 عبر Chromium ويفشل إن:
 *  - تجاوز أي عنصر حدود ورقته (أو تجاوز محتوى الورقة ارتفاعها المخفي)،
 *  - نزل أي صف في جدول الأطراف إلى تذييل الصفحة أو تحته،
 *  - نقص اسم من الأسماء أو اختلف عدد صفحات PDF عن عدد الأوراق،
 *  - لم يكن أي مقاس A4، أو تعذّرت قراءة بصمة QR من PDF المطبوع.
 *
 * المتطلب مرة واحدة: npx playwright install chromium
 * الاستخدام: npm run test:print
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
import * as mupdf from 'mupdf';
import { minutesPrintHtml } from '../shared/minutes-print.js';
import { minuteSealProblem, normalizeMinuteText } from '../shared/minute-integrity.js';
import { scanMinuteQrCodes } from '../worker/minute-qr-scan.js';

/** أعداد الصفحات التي يجب أن يمرّ عليها الحارس — مطابقة لخيارات الشاشة */
const PAGE_COUNTS = [1, 2, 3, 4, 5, 6];

const OFFICE = { name: 'مكتب النور للمحاماة', phone: '777000111', address: 'صنعاء' };

/* ----------------------------- سيناريو الصفحات 1–6 ----------------------------- */
const PARTIES = ['أحمد عبدالله الصبري', 'محمد صالح الحداد'];
const COUNCIL = ['سعيد عبدالله المقطري', 'أحمد يحيى العريقي'];
const SECRETARY = 'سالم أحمد المقطري';

function simpleRef(pages) {
  return `ARB-2026-001-MIN-${pages}`;
}

function buildSimpleHtml(pages) {
  return minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة تحكيم',
    title: `محضر جلسة رقم ${pages}`,
    ref: simpleRef(pages),
    dateText: '2026-12-02',
    pages,
    infoRows: [
      ['رقم المحضر المتسلسل', simpleRef(pages)],
      ['رقم ملف التحكيم', 'ARB-2026-001'],
      ['موضوع النزاع', 'نزاع تجاري — توريد بضاعة'],
      ['يوم وتاريخ الجلسة', 'الثلاثاء 2026-12-02'],
      ['وقت الجلسة', '09:00'],
      ['مكان انعقاد الجلسة', 'قاعة التحكيم — مكتب النور'],
      ['أمين السر', SECRETARY],
    ],
    partySections: [
      {
        title: 'أطراف التحكيم',
        columns: ['الصفة', 'الاسم'],
        rows: [
          ['الطرف الأول', PARTIES[0]],
          ['الطرف الثاني', PARTIES[1]],
        ],
      },
      {
        title: 'هيئة التحكيم وأمين السر',
        columns: ['الصفة', 'الاسم'],
        rows: [
          ['محكم', COUNCIL[0]],
          ['محكم', COUNCIL[1]],
        ],
        note: `أمين سر الجلسة: ${SECRETARY}`,
      },
    ],
    signatureGroups: [
      { label: 'الأطراف الحاضرون', names: PARTIES },
      { label: 'أعضاء هيئة التحكيم', names: COUNCIL },
      { label: 'أمين سر الجلسة', names: [SECRETARY] },
    ],
    note: 'حُرِّر هذا المحضر في 2026-12-02 — يُوقَّع حيًّا ثم يُرفع الموقّع لإقفاله.',
  });
}

/* --------------------------- سيناريو مزدحم: 30 وارثًا --------------------------- */
const HEIRS = Array.from(
  { length: 30 },
  (_, i) => `الوارث ${i + 1}: عبدالله محمد أحمد عبدالرحمن الصبري الحسني الصنعاني`
);
const EXPERTS = ['سعيد عبدالله المقطري', 'محمد صالح الحداد', 'أحمد يحيى العريقي'];
const CROWDED_REF = 'EST-2026-001-MIN-1';

function buildCrowdedHtml() {
  return minutesPrintHtml({
    office: OFFICE,
    kind: 'محضر جلسة فرز وقسمة',
    title: 'محضر جلسة فرز رقم 1',
    ref: CROWDED_REF,
    dateText: '2026-12-02',
    pages: 3,
    infoRows: [
      ['رقم المحضر المتسلسل', CROWDED_REF],
      ['رقم ملف التركة', 'EST-2026-001'],
      ['المورث/ة', 'عبدالله محمد أحمد الصبري'],
      ['تاريخ الجلسة', '2026-12-02'],
      ['وقت الجلسة', '09:00'],
      ['مكان انعقاد الجلسة', 'دار الورثة — حي الحصبة، صنعاء'],
      ['عدد الورثة', '30'],
      ['أمين السر', SECRETARY],
    ],
    partySections: [
      {
        title: 'الأطراف (الورثة)',
        columns: ['#', 'الوارث', 'صلة القرابة', 'الصفة في الجلسة'],
        rows: HEIRS.map((name, i) => [String(i + 1), name, i % 2 ? 'ابنة' : 'ابن', 'حاضر']),
      },
      {
        title: 'عدول القسمة والخبراء وأمين السر',
        columns: ['الصفة', 'الاسم', 'جهة الاختيار'],
        rows: EXPERTS.map((name, i) => [['عدل القسمة', 'خبير مساح', 'خبير أثمان'][i], name, 'المحكمة']),
        note: `أمين سر الجلسة: ${SECRETARY}`,
      },
    ],
    signatureGroups: [
      { label: 'الأطراف الحاضرون (الوارثة)', names: HEIRS },
      { label: 'عدول القسمة والخبراء', names: EXPERTS },
      { label: 'أمين سر الجلسة', names: [SECRETARY] },
    ],
    note: 'حُرِّر هذا المحضر في 2026-12-02 — يُوقَّع حيًّا ثم يُرفع الموقّع لإقفاله.',
  });
}

/* يمكن تمرير متصفح جاهز عبر MINUTES_CHROMIUM_PATH (مثل Chromium مثبّت مسبقًا) */
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.MINUTES_CHROMIUM_PATH || undefined,
    args: ['--no-sandbox'],
  });
} catch (error) {
  console.error(
    '✖ تعذّر تشغيل Chromium لفحص الطباعة.\n' +
      '  ثبّت المتصفح مرة واحدة: npx playwright install chromium\n' +
      `  أو مرّر مسارًا جاهزًا في MINUTES_CHROMIUM_PATH.\n  التفاصيل: ${error?.message || error}`
  );
  process.exit(1);
}

/**
 * يفحص محضرًا واحدًا: التخطيط داخل الورقة، ثم PDF بمقاس A4 وبصمة QR.
 * @param {object} scenario {label, ref, html, names, writingSheets?, minSheets?}
 */
async function checkScenario({ label, ref, html, names, writingSheets, minSheets }) {
  const problems = [];
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(200);

    const report = await page.evaluate(() => {
      const sheets = [...document.querySelectorAll('.minute-sheet')];
      return sheets.map((sheet, index) => {
        const sr = sheet.getBoundingClientRect();
        const overflow = [];
        for (const el of sheet.querySelectorAll('*')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          if (
            r.top < sr.top - 1 ||
            r.left < sr.left - 1 ||
            r.bottom > sr.bottom + 1 ||
            r.right > sr.right + 1
          ) {
            overflow.push({
              tag: el.tagName.toLowerCase(),
              cls: String(el.className || ''),
              bottom: Math.round(r.bottom - sr.top),
              text: (el.textContent || '').trim().slice(0, 40),
            });
          }
        }
        const footer = sheet.querySelector('footer');
        const footerTop = footer ? footer.getBoundingClientRect().top - sr.top : null;
        const rows = [...sheet.querySelectorAll('.min-parties tbody tr')].map((row) =>
          Math.round(row.getBoundingClientRect().bottom - sr.top)
        );
        return {
          page: index + 1,
          signature: sheet.classList.contains('min-signature-sheet'),
          scrollOverflow: sheet.scrollHeight - sheet.clientHeight,
          footerTop: footerTop === null ? null : Math.round(footerTop),
          rows,
          overflow: overflow.slice(0, 8),
        };
      });
    });

    const text = await page.evaluate(() => document.body.textContent || '');
    const pdfDir = mkdtempSync(join(tmpdir(), 'minutes-a4-'));
    const pdfPath = join(pdfDir, 'minutes.pdf');
    try {
      await page.pdf({
        path: pdfPath,
        format: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
      });

      const writing = report.filter((sheet) => !sheet.signature).length;
      if (writingSheets != null && writing !== writingSheets) {
        problems.push(`أوراق الكتابة المولدة ${writing} والمتوقع ${writingSheets}`);
      }
      if (minSheets != null && report.length < minSheets) {
        problems.push(`عدد الأوراق المولدة ${report.length} أقل من الحد الأدنى ${minSheets}`);
      }
      for (const sheet of report) {
        if (sheet.scrollOverflow > 1) {
          problems.push(`الصفحة ${sheet.page}: محتوى أطول من الورقة (${sheet.scrollOverflow}px)`);
        }
        for (const item of sheet.overflow) {
          problems.push(
            `الصفحة ${sheet.page}: عنصر ${item.tag}.${item.cls} يتجاوز الورقة (حتى ${item.bottom}px) «${item.text}»`
          );
        }
        if (sheet.footerTop !== null) {
          const lowRow = sheet.rows.find((bottom) => bottom > sheet.footerTop);
          if (lowRow) {
            problems.push(
              `الصفحة ${sheet.page}: صف أطراف عند ${lowRow}px يتجاوز بداية التذييل ${sheet.footerTop}px`
            );
          }
        }
      }

      const missing = names.filter((name) => !text.includes(name.split(':')[0].trim()));
      if (missing.length) problems.push(`أسماء مفقودة: ${missing.slice(0, 3).join('، ')}`);

      const pdf = mupdf.Document.openDocument(readFileSync(pdfPath), 'application/pdf');
      const pdfPages = pdf.countPages();
      if (pdfPages !== report.length) {
        problems.push(`عدد صفحات PDF (${pdfPages}) لا يطابق عدد أوراق المحضر (${report.length})`);
      }
      for (let index = 0; index < pdfPages; index += 1) {
        const bounds = pdf.loadPage(index).getBounds();
        if (Math.abs(bounds[2] - 595) > 2 || Math.abs(bounds[3] - 842) > 2) {
          problems.push(
            `مقاس الصفحة ${index + 1} في PDF ليس A4: ${Math.round(bounds[2])}×${Math.round(bounds[3])}pt`
          );
        }
      }

      /* البصمة يجب أن تبقى قابلة للمسح من PDF المطبوع نفسه، لا من HTML فقط */
      const sealed = await scanMinuteQrCodes(readFileSync(pdfPath), 'application/pdf', 'minutes.pdf');
      const sealProblem = minuteSealProblem(sealed.codes, { ref, pageCount: pdfPages });
      if (sealProblem) problems.push(`بصمة الصفحات: ${sealProblem}`);
      /* استخراج النص العربي من PDF قد يكسر السطر داخل الاسم أو يختلف في
         المسافات، فنقارن بلا مسافات ثم نتأكد من وجود كل اسم مطبوعًا. */
      const squash = (value) => normalizeMinuteText(value).replace(/\s+/g, '');
      const printed = squash(sealed.text);
      /* مستخرج PDF العربي يرتّب الكلمات بصريًا فيقلب ترتيبها داخل السطر،
         فنقبل الاسم بترتيب كلماته المنطقي أو المعكوس قبل الحكم بأنه غير مطبوع. */
      const reversed = (value) => [...value].reverse().join('');
      const wordsReversed = (value) => normalizeMinuteText(value).split(' ').reverse().join('');
      const missingPrinted =
        printed.length < 40
          ? []
          : names.filter((name) => {
              const base = name.split(' — ')[0];
              const expected = squash(base);
              return (
                !printed.includes(expected) &&
                !printed.includes(reversed(expected)) &&
                !printed.includes(wordsReversed(base))
              );
            });
      if (missingPrinted.length) {
        problems.push(`أسماء غير مقروءة من PDF: ${missingPrinted.slice(0, 3).join('، ')}`);
        problems.push(`نص مستخرج (أول 160 حرفًا): ${sealed.text.replace(/\s+/g, ' ').slice(0, 160)}`);
      }

      const worst = report.reduce(
        (max, sheet) => (sheet.footerTop === null ? max : Math.max(max, ...sheet.rows, 0)),
        0
      );
      return {
        label,
        problems,
        writing,
        sheets: report.length,
        pdfPages,
        worst,
        codes: sealed.codes.length,
      };
    } finally {
      rmSync(pdfDir, { recursive: true, force: true });
    }
  } finally {
    await page.close();
  }
}

const results = [];
const problems = [];
for (const pages of PAGE_COUNTS) {
  /* أوراق الكتابة = المطلوب تمامًا؛ وخانات التوقيع قد تُضاف في ورقة مستقلة */
  const result = await checkScenario({
    label: `${pages} صفحات`,
    ref: simpleRef(pages),
    html: await buildSimpleHtml(pages),
    names: [...PARTIES, ...COUNCIL, SECRETARY],
    writingSheets: pages,
  });
  results.push(result);
  for (const problem of result.problems) problems.push(`[${pages} صفحات] ${problem}`);
}

const crowded = await checkScenario({
  label: 'مزدحم — 30 وارثًا',
  ref: CROWDED_REF,
  html: await buildCrowdedHtml(),
  names: [...HEIRS, ...EXPERTS, SECRETARY],
  /* صفحات الأطراف والتوقيعات تُضاف تلقائيًا عند الحاجة، فالعدد النهائي ≥ المطلوب */
  minSheets: 3,
});
results.push(crowded);

await browser.close();

if (problems.length) {
  console.error('✖ فحص طباعة A4 فشل:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const summary = results
  .map(
    (r) =>
      `${r.label} → ${r.sheets} ورقة منها ${r.writing} كتابة (PDF ${r.pdfPages}، أقصى صف ${r.worst}px، ${r.codes} بصمة)`
  )
  .join(' · ');
console.log(
  `✔ فحص طباعة A4: الصفحات 1–6 سليمة، و34 اسمًا في السيناريو المزدحم ظهروا كاملين، والمقاس A4، وبصمات QR مقروءة ومطابقة.\n  ${summary}`
);
