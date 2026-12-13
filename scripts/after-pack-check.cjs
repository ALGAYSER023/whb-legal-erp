'use strict';
/**
 * فحص بعد التغليف: يمنع تسلل مفاتيح أو بصمة جهاز أو قاعدة بيانات مكتب إلى
 * حزمة التثبيت. إن وُجد ملف منها يُحذف ويُفشل البناء — فلا يصل مفتاح جهاز
 * المطوّر إلى أجهزة العملاء.
 *
 * البيانات الفعلية تسكن %APPDATA%\\WHB-Legal-ERP\\data وليست داخل resources/app.
 */
const fs = require('node:fs');
const path = require('node:path');

const EXACT = new Set([
  'encryption.key',
  'system.secret',
  '.hardware-id',
  '.hardware-id-cache.json',
  'whb-legal.db',
  'whb-legal.db-wal',
  'whb-legal.db-shm',
]);

function isForbidden(file) {
  const name = path.basename(file).toLowerCase();
  return EXACT.has(name) || name.startsWith('.hardware-id');
}

function walk(dir, out, depth = 0) {
  if (depth > 30) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walk(full, out, depth + 1);
    } else if (isForbidden(full)) {
      out.push(full);
    }
  }
}

/** مسار ملفات التطبيق داخل الحزمة (asar معطّل في هذا المشروع) */
function appDirFor(context) {
  const resources = path.join(context.appOutDir, 'resources');
  for (const candidate of [path.join(resources, 'app'), path.join(resources, 'app.asar.unpacked')]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

/** @param {{ appOutDir: string }} context */
module.exports = async function afterPack(context) {
  const appDir = appDirFor(context);
  if (!appDir) return;

  const found = [];
  for (const rel of ['data', 'keys']) {
    const dir = path.join(appDir, rel);
    if (fs.existsSync(dir)) found.push(dir);
  }
  walk(appDir, found);

  if (!found.length) return;
  for (const target of found) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {
      /* يُفشل البناء أدناه على أي حال */
    }
  }
  throw new Error(
    `حزمة التثبيت تحتوي مفاتيح أو بيانات جهاز يجب ألا تُوزَّع:\n${found.join('\n')}\n` +
      'أزل مجلد data/keys من مجلد المشروع ثم أعد البناء.'
  );
};

module.exports.isForbidden = isForbidden;
