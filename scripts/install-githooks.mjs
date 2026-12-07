#!/usr/bin/env node
/**
 * يربط خطاف pre-push المودَع في .githooks/ بالمستودع الحالي.
 *
 * يُشغَّل مرة واحدة بعد الاستنساخ أو بعد تحديث الخطافات:
 *   npm run hooks:install
 *
 * لا يفشل إن لم تكن المساحة مستودع git (مثل حزمة منشورة أو مجلد بناء)،
 * ولا يغيّر إعدادًا موجودًا إذا كان يشير إلى مجلد خطافات مخصص آخر.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const GIT = process.platform === 'win32' ? 'git.exe' : 'git';

function git(args) {
  return spawnSync(GIT, args, { cwd: ROOT, encoding: 'utf8' });
}

const inside = git(['rev-parse', '--is-inside-work-tree']);
if (inside.status !== 0 || inside.stdout.trim() !== 'true') {
  console.log('hooks: تخطي — ليس مجلد عمل git');
  process.exit(0);
}

if (!existsSync(join(ROOT, '.githooks', 'pre-push'))) {
  console.log('hooks: تخطي — لا يوجد .githooks/pre-push');
  process.exit(0);
}

const current = git(['config', '--get', 'core.hooksPath']);
const value = current.status === 0 ? current.stdout.trim() : '';
if (value && value !== '.githooks' && value !== join(ROOT, '.githooks')) {
  console.log(`hooks: موجود مسبقًا (${value}) — لم يُغيَّر`);
  process.exit(0);
}

const set = git(['config', 'core.hooksPath', '.githooks']);
if (set.status !== 0) {
  console.error('hooks: تعذّر ضبط core.hooksPath');
  process.exit(1);
}
console.log('hooks: ✔ pre-push مربوط عبر core.hooksPath=.githooks');
