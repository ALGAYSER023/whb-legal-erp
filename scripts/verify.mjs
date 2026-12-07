#!/usr/bin/env node
/**
 * تحقق شامل قبل الدفع — هدف واحد يعوّض خطوات CI عندما يكون GitHub Actions متوقفًا.
 *
 * يشغّل بالترتيب ويتوقف عند أول فشل:
 *   1) البناء (npm run build: tsc -b + Vite)
 *   2) كل ملفات الاختبار tests/*.test.mjs و tests/*.test.js
 *   3) حارس طباعة المحضر A4 (يشغّل Chromium ويصدّر PDF فعليًا)
 *   4) فحص التوثيق وحزمة المتصفح على dist الناتج من هذا الجلسة (بلا بناء ثانٍ،
 *      عبر docs:check --no-build الذي يمرّر --no-build إلى check-bundle)
 *
 * لا خطوة حزمة منفصلة: docs:check يشغّل حارس الحزمة أصلًا، فإعادته مسحًا ثانيًا
 * لـdist تكرار بلا فائدة.
 *
 * يعمل على Linux وWindows: لا يعتمد على توسيع glob في الصدفة، بل يعدّد
 * ملفات الاختبار بـ fs ويمرّرها صراحة إلى node --test.
 *
 * الاستخدام: npm run verify
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const NODE = process.execPath;
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function testFiles() {
  return readdirSync(join(ROOT, 'tests'))
    .filter((name) => name.endsWith('.test.mjs') || name.endsWith('.test.js'))
    .map((name) => join('tests', name))
    .filter((file) => statSync(join(ROOT, file)).isFile())
    .sort();
}

const files = testFiles();
if (files.length === 0) {
  console.error('✖ تحقق: لم يُعثر على أي ملف اختبار في tests/');
  process.exit(1);
}

const steps = [
  { name: 'البناء (TypeScript + Vite)', command: NPM, args: ['run', 'build'] },
  { name: `الاختبارات (${files.length} ملفًا)`, command: NODE, args: ['--test', ...files] },
  { name: 'حارس طباعة المحضر A4', command: NODE, args: ['scripts/check-minutes-a4.mjs'] },
  { name: 'فحص التوثيق وحزمة المتصفح', command: NODE, args: ['scripts/check-docs.mjs', '--no-build'] },
];

for (const [index, step] of steps.entries()) {
  const label = `[${index + 1}/${steps.length}] ${step.name}`;
  console.log(`\n▶ ${label}`);
  const started = Date.now();
  const result = spawnSync(step.command, step.args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.error || result.status !== 0) {
    console.error(`\n✖ ${label} — فشل بعد ${seconds} ثانية`);
    console.error('\n✖ التحقق الشامل فشل — لا يُدفع الفرع قبل إصلاح الخطوة أعلاه');
    process.exit(1);
  }
  console.log(`✔ ${label} — ${seconds} ثانية`);
}

console.log('\n✔ التحقق الشامل نجح: البناء والاختبارات والطباعة والتوثيق والحزمة');
