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
 *
 * الاستخدام: node scripts/check-docs.mjs   (يعمل على Linux وWindows)
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';

const ROOT = process.cwd();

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
  { re: /\b68 (اختبار|وحدة)/, msg: 'عدد قديم (68) — الحالي 83 اختبارًا' },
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
  `✔ فحص التوثيق: ${docs.length} ملفًا، ${checkedLinks} رابطًا داخليًا، لا معلومات متقادمة` +
    (viteVersion ? ` (Vite ${viteVersion}، react-router ${routerVersion})` : '')
);
