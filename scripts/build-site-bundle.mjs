/**
 * يبني حزمة العامل المنشورة على Freebuff Sites.
 *
 * منصة النشر تستقبل وحدات ES جاهزة ولا تحلّ استيرادات الحزم أو الملفات النسبية
 * بنفسها، لذلك نجمع `worker/index.js` وكل ما يستورده في ملف واحد بـesbuild.
 * الحزم الخاصة بسطح المكتب/الخادم المحلي (archiver, mupdf, sharp, tesseract.js)
 * تُترك خارج الحزمة: استيرادها مؤجّل وقت التشغيل، ولا تعمل على Workers أصلًا.
 *
 * التشغيل: node scripts/build-site-bundle.mjs
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const outFile = 'dist-worker/worker.js';
fs.mkdirSync(path.dirname(outFile), { recursive: true });

await build({
  entryPoints: ['worker/index.js'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: outFile,
  external: ['archiver', 'mupdf', 'sharp', 'tesseract.js'],
  logLevel: 'info',
});

const manifest = {
  entrypoint: outFile,
  compatibilityDate: '2026-11-01',
  modules: [{ name: outFile, type: 'esm', path: `./${outFile}` }],
  assetsDirectory: './dist',
  spa: true,
};
fs.writeFileSync('site.deploy.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(`site.deploy.json → ${outFile}`);
