#!/usr/bin/env node
/**
 * حارس طباعة A4 لمحضر الجلسات الورقي.
 *
 * يبني محضرًا فعليًا بـ30 وارثًا وأسماء طويلة وصفحات توقيعات، يصدّره PDF
 * بمقاس A4 عبر Chromium، ثم يفشل إن:
 *  - تجاوز أي عنصر حدود ورقته (أو تجاوز محتوى الورقة ارتفاعها المخفي)،
 *  - نزل أي صف في جدول الأطراف إلى تذييل الصفحة أو تحته،
 *  - نقص أي اسم من الأسماء الثلاثين،
 *  - اختلف عدد صفحات PDF عن عدد أوراق المحضر.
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
import { minuteSealProblem, missingMinuteNames } from '../shared/minute-integrity.js';
import { scanMinuteQrCodes } from '../worker/minute-qr-scan.js';

const HEIRS = Array.from(
  { length: 30 },
  (_, i) => `الوارث ${i + 1}: عبدالله محمد أحمد عبدالرحمن الصبري الحسني الصنعاني`
);

const html = await minutesPrintHtml({
  office: { name: 'مكتب النور للمحاماة', phone: '777000111', address: 'صنعاء' },
  kind: 'محضر جلسة فرز وقسمة',
  title: 'محضر جلسة فرز رقم 1',
  ref: 'EST-2026-001-MIN-1',
  dateText: '2026-12-02',
  pages: 3,
  infoRows: [
    ['رقم المحضر المتسلسل', 'EST-2026-001-MIN-1'],
    ['رقم ملف التركة', 'EST-2026-001'],
    ['المورث/ة', 'عبدالله محمد أحمد الصبري'],
    ['تاريخ الجلسة', '2026-12-02'],
    ['وقت الجلسة', '09:00'],
    ['مكان انعقاد الجلسة', 'دار الورثة — حي الحصبة، صنعاء'],
    ['عدد الورثة', '30'],
    ['أمين السر', 'سالم أحمد المقطري'],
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
      rows: [
        ['عدل القسمة', 'سعيد عبدالله المقطري', 'المحكمة'],
        ['خبير مساح', 'محمد صالح الحداد', 'الأطراف'],
        ['خبير أثمان', 'أحمد يحيى العريقي', 'المحكمة'],
      ],
      note: 'أمين سر الجلسة: سالم أحمد المقطري',
    },
  ],
  signatureGroups: [
    { label: 'الأطراف الحاضرون (الوارثة)', names: HEIRS },
    {
      label: 'عدول القسمة والخبراء',
      names: ['سعيد عبدالله المقطري', 'محمد صالح الحداد', 'أحمد يحيى العريقي'],
    },
    { label: 'أمين سر الجلسة', names: ['سالم أحمد المقطري'] },
  ],
  note: 'حُرِّر هذا المحضر في 2026-12-02 — يُوقَّع حيًّا ثم يُرفع الموقّع لإقفاله.',
});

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
const page = await browser.newPage();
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
          top: Math.round(r.top - sr.top),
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
      height: Math.round(sr.height),
      scrollOverflow: sheet.scrollHeight - sheet.clientHeight,
      footerTop: footerTop === null ? null : Math.round(footerTop),
      rows,
      overflow: overflow.slice(0, 8),
    };
  });
});

const text = await page.evaluate(() => document.body.textContent || '');
const pdfPath = join(mkdtempSync(join(tmpdir(), 'minutes-a4-')), 'minutes-30.pdf');
await page.pdf({
  path: pdfPath,
  format: 'A4',
  printBackground: true,
  preferCSSPageSize: true,
});
await browser.close();

const problems = [];
for (const sheet of report) {
  if (sheet.scrollOverflow > 1) {
    problems.push(`الصفحة ${sheet.page}: محتوى أطول من الورقة (${sheet.scrollOverflow}px)`);
  }
  if (sheet.overflow.length) {
    for (const item of sheet.overflow) {
      problems.push(
        `الصفحة ${sheet.page}: عنصر ${item.tag}.${item.cls} يتجاوز الورقة (حتى ${item.bottom}px) «${item.text}»`
      );
    }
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

const missing = HEIRS.map((_, i) => i + 1).filter((n) => !text.includes(`الوارث ${n}:`));
if (missing.length) problems.push(`أسماء مفقودة: ${missing.join('، ')}`);

const pdf = mupdf.Document.openDocument(readFileSync(pdfPath), 'application/pdf');
const pdfPages = pdf.countPages();
if (pdfPages !== report.length) {
  problems.push(`عدد صفحات PDF (${pdfPages}) لا يطابق عدد أوراق المحضر (${report.length})`);
}
const bounds = pdf.loadPage(0).getBounds();
if (Math.abs(bounds[2] - 595) > 2 || Math.abs(bounds[3] - 842) > 2) {
  problems.push(`مقاس PDF ليس A4: ${Math.round(bounds[2])}×${Math.round(bounds[3])}pt`);
}
/* البصمة يجب أن تبقى قابلة للمسح من PDF المطبوع نفسه، لا من HTML فقط */
const sealed = await scanMinuteQrCodes(readFileSync(pdfPath), 'application/pdf', 'minutes-30.pdf');
const sealProblem = minuteSealProblem(sealed.codes, { ref: 'EST-2026-001-MIN-1', pageCount: pdfPages });
if (sealProblem) problems.push(`بصمة الصفحات: ${sealProblem}`);
const missingPrinted = missingMinuteNames(sealed.text, [
  ...HEIRS,
  'سعيد عبدالله المقطري',
  'محمد صالح الحداد',
  'أحمد يحيى العريقي',
  'سالم أحمد المقطري',
]);
if (missingPrinted.length) problems.push(`أسماء غير مقروءة من PDF: ${missingPrinted.slice(0, 3).join('، ')}`);
rmSync(dirname(pdfPath), { recursive: true, force: true });

if (problems.length) {
  console.error('✖ فحص طباعة A4 فشل:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const worst = report.reduce(
  (max, sheet) => (sheet.footerTop === null ? max : Math.max(max, ...sheet.rows, 0)),
  0
);
console.log(
  `✔ فحص طباعة A4: ${report.length} صفحة، ${HEIRS.length} وارثًا، أقصى نهاية صف ${worst}px من أعلى الورقة، PDF مطابق لعدد الأوراق، وبصمات QR الـ${sealed.codes.length} مقروءة ومطابقة.`
);
