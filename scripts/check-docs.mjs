#!/usr/bin/env node
/**
 * فحص التوثيق — يمنع عودة المعلومات المتقادمة بعد تصحيحها.
 *
 * يفشل عند وجود:
 *  - معرّفات أمنية غير موجودة، أو أوامر يدوية لم تعد لازمة، أو أسماء/أرقام قديمة
 *    لا يجوز أن تظهر إطلاقًا (قواعد صارمة).
 *  - أرقام وإصدارات تاريخية (مثل «129 وحدة» أو «Vite 5») خارج سطر موسوم بأنه
 *    تاريخي، حتى لا تُقرأ كحالة راهنة.
 *  - إصدار Vite أو react-router مذكور كحالة راهنة ولا يطابق المثبّت فعليًا.
 *  - رابط نسبي مكسور إلى ملف Markdown آخر (مهم عند نقل الوثائق إلى docs/archive).
 *  - تقرير PDF المُقدَّم للعملاء يحمل أرقامًا تخالف STATUS.md (عدد المخاطر
 *    المفتوحة، أو الاختبارات، أو ملفات الاختبار) — فيبقى العميل يرى حالة أقدم.
 *
 * الاستخدام: node scripts/check-docs.mjs   (يعمل على Linux وWindows)
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, normalize, relative } from 'node:path';

const ROOT = process.cwd();
/*
 * --no-build: افحص dist الناتج من نفس الجلسة بدل بناء ثانٍ.
 * يستخدمه npm run verify بعد خطوة البناء، فيتجنّب بناءً مكررًا.
 */
const passthrough = process.argv.includes('--no-build') ? ['--no-build'] : [];

/*
 * حارس الحزمة أولًا: يبني الواجهة (أو يفحص dist الحالي مع --no-build) ويفشل إن
 * تسلّلت علامات مولّد طباعة المحضر (shared/minutes-print.js) إلى dist. المولّد
 * للسيرفر فقط، والواجهة تستورد shared/minute-pages.js وحده. هذا يمنع عودة
 * الاستيراد الثقيل سهوًا.
 */
const bundleCheck = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-bundle.mjs'), ...passthrough], {
  cwd: ROOT,
  stdio: 'inherit',
});
if (bundleCheck.error) {
  console.error(`✖ تعذّر تشغيل فحص الحزمة: ${bundleCheck.error.message}`);
  process.exit(1);
}
if (bundleCheck.status !== 0) process.exit(bundleCheck.status ?? 1);

/** قواعد صارمة: أي ظهور يفشل الفحص، ولو كان في سياق تاريخي. */
const HARD_RULES = [
  {
    re: /CVE-\d{4}-\d{4,}/,
    msg: 'معرّف CVE — استخدم معرّف GHSA المتحقَّق منه (مثل GHSA-7c32-79xj-j3jp أو GHSA-25mm-r35j-6hgm)',
  },
  {
    re: /node\s+node_modules[\\/]electron[\\/]install\.js/,
    msg: 'أمر يدوي لم يعد مطلوبًا — حزمة electron تنزّل ثنائيها تلقائيًا عند أول تشغيل',
  },
  { re: /freebuff[\\/]2caaaea279ec368f56131c52/, msg: 'اسم فرع عمل قديم — الفرع هو main' },
  { re: /wrangler@3\b/, msg: 'wrangler 3 قديم — استخدم @4' },
  { re: /whb\.sqlite/, msg: 'اسم قاعدة البيانات الفعلي whb-legal.db' },
  {
    re: /\bnpm test\b/,
    msg: 'لا يوجد سكربت test — استخدم node --test tests/*.test.mjs tests/*.test.js',
  },
  { re: /128 وحدة/, msg: 'عدد وحدات خاطئ — البناء الحالي يحوّل 157 وحدة' },
  { re: /\bdist:win\b[^\n]*ينزّل Electron/, msg: 'صياغة غير دقيقة — electron-builder ينزّل نسخته، وelectron ينزّل ثنائيه' },
];

/** قواعد تاريخية: مسموحة فقط في سطر يحمل وسمًا تاريخيًا. */
const HISTORICAL_RULES = [
  { re: /129 وحدة/, msg: '129 رقم بناء تاريخي (Vite 5) — وسم السطر بأنه تاريخي أو اذكر 157' },
  { re: /\bVite 5(\.\d+)*\b/, msg: 'Vite الحالي 6 — اذكر 5 في سياق تاريخي فقط' },
  { re: /\bReact Router 6(\.\d+)*\b/, msg: 'react-router الحالي 7 — اذكر 6 في سياق تاريخي فقط' },
  { re: /\b68 (اختبار|وحدة)/, msg: 'عدد قديم (68) — الحالي 90 اختبارًا' },
];

/** كلمات تدل على أن السطر يتحدث عن الماضي، فتُعفى القواعد التاريخية. */
const HISTORICAL_MARKERS = [
  'تاريخي',
  'تاريخية',
  'وقت التدقيق',
  'سجلّ',
  'حُدّث',
  '25 نوفمبر',
  '1 ديسمبر',
  '23 نوفمبر',
  'قبل الإصدار',
];

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'release', 'build', 'data', 'android']);

function collectDocs(dir = ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) collectDocs(full, out);
    else if (name.endsWith('.md')) out.push(full);
  }
  return out;
}

function installedVersion(pkg) {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'node_modules', pkg, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

const viteVersion = installedVersion('vite');
const routerVersion = installedVersion('react-router-dom');

/**
 * يستخرج أهداف الروابط النسبية إلى ملفات Markdown من سطر واحد.
 * يتجاهل: الروابط الخارجية، وروابط المراسي (#)، والمسارات المطلقة،
 * والأنماط المرجعية، وما داخل `inline code`.
 */
function markdownLinkTargets(line) {
  const withoutCode = line.replace(/`[^`]*`/g, '');
  const targets = [];
  const re = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(withoutCode)) !== null) {
    let target = m[1].trim();
    if (!target) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // http:, https:, mailto: …
    if (target.startsWith('//') || target.startsWith('/') || target.startsWith('#')) continue;
    target = target.split('#')[0].split('?')[0];
    if (!/\.md$/i.test(target)) continue;
    targets.push(target);
  }
  return targets;
}

const problems = [];
const docs = collectDocs();
let checkedLinks = 0;

for (const file of docs) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  let inFence = false;
  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;
    // أسوار الكود: لا تُفحص روابطها (أمثلة توضيحية)، لكن تُفحص قواعد المحتوى داخلها
    // لأن أمرًا متقادمًا داخل مثال كود قد ينسخه القارئ حرفيًا.
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (!inFence) {
      for (const raw of markdownLinkTargets(line)) {
        checkedLinks += 1;
        let target;
        try {
          target = decodeURIComponent(raw);
        } catch {
          target = raw;
        }
        const resolved = normalize(join(dirname(file), target));
        if (!existsSync(resolved)) {
          problems.push(`${at} — رابط نسبي مكسور إلى ملف Markdown: ${raw} (المسار المتوقع ${relative(ROOT, resolved)})`);
        }
      }
    }
    for (const rule of HARD_RULES) {
      if (rule.re.test(line)) problems.push(`${at} — ${rule.msg}`);
    }
    const historical = HISTORICAL_MARKERS.some((m) => line.includes(m));
    if (!historical) {
      for (const rule of HISTORICAL_RULES) {
        if (rule.re.test(line)) problems.push(`${at} — ${rule.msg}`);
      }
      // إصدارات «راهنة» يجب أن تطابق المثبّت فعلًا
      const viteClaim = /Vite\s+(\d+\.\d+\.\d+)/.exec(line);
      if (viteClaim && viteVersion && viteClaim[1] !== viteVersion) {
        problems.push(`${at} — Vite مذكور ${viteClaim[1]} والمثبّت ${viteVersion}`);
      }
      const routerClaim = /react-router(?:-dom)?\s+(\d+\.\d+\.\d+)/i.exec(line);
      if (routerClaim && routerVersion && routerClaim[1] !== routerVersion) {
        problems.push(`${at} — react-router مذكور ${routerClaim[1]} والمثبّت ${routerVersion}`);
      }
    }
  });
}

/**
 * تقرير PDF للعملاء يحمل بصمة حالة مقروءة آليًا في /Keywords:
 *   status-manifest openRisks=16 tests=90 testFiles=13 high=3 mid=6 low=7 statusDate=2026-12-02
 * تُقارن بالحالة في STATUS.md، فأي تغيير في الوثيقة بلا إعادة توليد PDF يفشل الفحص.
 */
function checkStatusPdf(fileName) {
  const pdfPath = join(ROOT, 'public', fileName);
  const statusPath = join(ROOT, 'STATUS.md');
  if (!existsSync(pdfPath)) {
    problems.push(`public/${fileName} غير موجود — التقرير المُقدَّم للعملاء مفقود`);
    return;
  }
  if (!existsSync(statusPath)) {
    problems.push('STATUS.md غير موجود — لا يمكن مقارنة تقرير PDF بالحالة');
    return;
  }
  const pdf = readFileSync(pdfPath, 'latin1');
  const stamp = /status-manifest\s+([^)\r\n]+)/.exec(pdf);
  if (!stamp) {
    problems.push(
      `public/${fileName} — لا يحمل بصمة status-manifest، فلا يمكن التحقق أنه مبني من STATUS.md (أعد توليده)`
    );
    return;
  }
  const manifest = {};
  for (const pair of stamp[1].trim().split(/\s+/)) {
    const [k, v] = pair.split('=');
    if (k && v !== undefined) manifest[k] = v;
  }

  const status = readFileSync(statusPath, 'utf8');
  const openSection = status.split(/^## المخاطر المفتوحة/m)[1]?.split(/^## /m)[0] || '';
  const openRows = openSection.split('\n').filter((l) => /^\| R-\d+ \|/.test(l)).length;
  const headingCount = Number((/## المخاطر المفتوحة \((\d+)\)/.exec(status) || [])[1]);
  const severity = {};
  for (const key of ['عالية', 'متوسطة', 'منخفضة']) {
    const m = new RegExp(`### ${key} \\((\\d+)\\)`).exec(status);
    severity[key] = m ? Number(m[1]) : null;
  }
  const testsRow = status.split('\n').find((l) => l.includes('| الاختبارات في CI')) || '';
  const testsMatch = /(\d+)\s*\/\s*(\d+)/.exec(testsRow);
  const tests = testsMatch && testsMatch[1] === testsMatch[2] ? Number(testsMatch[1]) : null;
  const filesMatch = /(\d+) ملف اختبار/.exec(status);

  const expected = {
    openRisks: Number.isFinite(headingCount) ? headingCount : openRows,
    tests,
    testFiles: filesMatch ? Number(filesMatch[1]) : null,
    high: severity['عالية'],
    mid: severity['متوسطة'],
    low: severity['منخفضة'],
  };
  const labels = {
    openRisks: 'المخاطر المفتوحة',
    tests: 'الاختبارات',
    testFiles: 'ملفات الاختبار',
    high: 'مخاطر عالية',
    mid: 'مخاطر متوسطة',
    low: 'مخاطر منخفضة',
  };
  for (const [key, label] of Object.entries(labels)) {
    const want = expected[key];
    if (want === null || want === undefined) continue;
    if (Number(manifest[key]) !== want) {
      problems.push(
        `public/${fileName} — ${label} فيه ${manifest[key] ?? 'غائب'} وSTATUS.md يقول ${want} (أعد توليد التقرير)`
      );
    }
  }
  if (Number.isFinite(headingCount) && openRows !== headingCount) {
    problems.push(`STATUS.md — عنوان المخاطر يقول ${headingCount} والجدول فيه ${openRows} صفًا`);
  }
  if (severity['عالية'] + severity['متوسطة'] + severity['منخفضة'] !== openRows) {
    problems.push(
      `STATUS.md — مجموع الشدّات ${severity['عالية'] + severity['متوسطة'] + severity['منخفضة']} لا يطابق ${openRows} خطرًا مفتوحًا`
    );
  }
}

checkStatusPdf('AUDIT_REPORT.pdf');
checkStatusPdf('FULL_SYSTEM_REPORT.pdf');

if (!existsSync(join(ROOT, 'README.md'))) {
  problems.push('README.md غير موجود — هل يعمل الفحص من جذر المشروع؟');
}

if (problems.length) {
  console.error(`✖ فحص التوثيق: ${problems.length} مخالفة`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error('\nصحّح النص أو وسم السطر بأنه تاريخي إن كان سجلًا قديمًا مقصودًا.');
  process.exit(1);
}

console.log(
  `✔ فحص التوثيق: ${docs.length} ملفًا، ${checkedLinks} رابطًا داخليًا، تقريرا PDF مطابقان لـSTATUS.md، لا معلومات متقادمة` +
    (viteVersion ? ` (Vite ${viteVersion}، react-router ${routerVersion})` : '')
);
