#!/usr/bin/env node
/**
 * تجهيز SQLite-WASM لمحرّك الجهاز.
 *
 * حزمة sql.js ملف Emscripten ضخم يُسقط Rollup عند تحليله (Maximum call stack).
 * لذلك لا تُستورد كوحدة، بل تُنسخ إلى public/local-engine/ وقت البناء
 * وتُحمَّل بوسم <script> من أصل التطبيق نفسه (بلا شبكة وبلا eval).
 *
 * يُضاف سطر تصدير عالمي واحد بعد النص الأصلي حتى يجد المحرّك initSqlJs،
 * ولا يُعدَّل أي منطق داخل المكتبة.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'node_modules', 'sql.js', 'dist');
const TARGET = join(ROOT, 'public', 'local-engine');

const script = join(SOURCE, 'sql-wasm.js');
const wasm = join(SOURCE, 'sql-wasm.wasm');

if (!existsSync(script) || !existsSync(wasm)) {
  console.error('✖ sql.js غير مثبّت — نفّذ npm ci أولًا');
  process.exit(1);
}

mkdirSync(TARGET, { recursive: true });

const source = readFileSync(script, 'utf8');
const tail = "\n;if (typeof window !== 'undefined') window.initSqlJs = initSqlJs;\n";
if (!source.includes('window.initSqlJs')) writeFileSync(join(TARGET, 'sql-wasm.js'), source + tail);
copyFileSync(wasm, join(TARGET, 'sql-wasm.wasm'));

console.log('✔ SQLite-WASM جاهز في public/local-engine/');
