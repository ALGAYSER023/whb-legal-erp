#!/usr/bin/env node
/**
 * فحص حزمة المتصفح — يبني الواجهة ثم يفشل إن ظهرت علامات مولّد طباعة المحضر
 * (shared/minutes-print.js) داخل dist، لأن المولّد مخصّص للسيرفر فقط ولا يجوز
 * أن يعود إلى حزمة المتصفح.
 *
 * يفشل أيضًا إن لم يُنتج البناء أي ملفات، حتى لا يمر الفحص على dist قديم.
 *
 * الاستخدام:
 *   node scripts/check-bundle.mjs            يبني ثم يفحص
 *   node scripts/check-bundle.mjs --no-build يفحص dist الحالي بلا بناء
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');

/** علامات لا تخرج من shared/minutes-print.js إلى أي أصل في المتصفح */
const MARKERS = [
  'minutesPrintHtml',
  'min-signature-sheet',
  'minute-sheet',
  'خانات التوقيع',
];

const SCAN_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.html']);

function collectFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) collectFiles(full, out);
    else if (SCAN_EXTENSIONS.has(name.slice(name.lastIndexOf('.')))) out.push(full);
  }
  return out;
}

function fail(message) {
  console.error(`✖ فحص الحزمة: ${message}`);
  process.exit(1);
}

function build() {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['run', 'build'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) fail(`تعذّر تشغيل البناء: ${result.error.message}`);
  if (result.status !== 0) fail(`فشل البناء (رمز ${result.status ?? 'غير معروف'})`);
}

if (!process.argv.includes('--no-build')) build();

if (!existsSync(DIST)) fail('لا يوجد مجلد dist بعد البناء');

const files = collectFiles(DIST);
if (files.length === 0) fail('البناء لم يُنتج أي ملفات في dist');

const leaks = [];
for (const file of files) {
  const content = readFileSync(file, 'utf8');
  /*
   * محرّك الجهاز (راية VITE_LOCAL_ENGINE) يشغّل مسارات worker/index.js كما هي،
   * ومنها طباعة المحاضر، فيحمل المولّد داخل حزمة الجهاز وحدها. نسمح به فقط
   * للـchunk المعروف بعلامته الصريحة واسمه؛ أي تسلّل إلى الحزمة الرئيسية يبقى فشلًا.
   */
  const isLocalEngineChunk =
    /[/\\]browser-[^/\\]+\.js$/.test(file) && content.includes('whb-local-engine');
  for (const marker of MARKERS) {
    if (content.includes(marker) && !isLocalEngineChunk) {
      leaks.push(`${relative(ROOT, file)} — «${marker}»`);
    }
  }
}

if (leaks.length) {
  fail(
    `مولّد طباعة المحضر تسلّل إلى حزمة المتصفح:\n  ${leaks.join(
      '\n  '
    )}\nاستورد shared/minute-pages.js فقط في الواجهة، واترك shared/minutes-print.js للسيرفر.`
  );
}

console.log(`✔ فحص الحزمة: ${files.length} ملفًا في dist بلا علامات من مولّد طباعة المحضر.`);
