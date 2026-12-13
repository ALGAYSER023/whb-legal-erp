/**
 * مولّد تقرير PDF فني عن «نظام المكتبة القانونية» وبنية قاعدة البيانات والتوزيع.
 * يقرأ الملفات الفعلية من المستودع ويدرجها كما هي (بلا اختصار)، ثم يطبع HTML إلى PDF
 * بمتصفح Chromium المرفق مع Playwright.
 *
 * التشغيل: node artifacts/build-library-report.mjs
 */
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_HTML = path.join('/tmp', 'library-report.html');
const OUT_PDF = path.join(ROOT, 'WHB-Lex-Legal-Library-Report.pdf');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const count = (rel) => read(rel).replace(/\n$/, '').split('\n').length;

/** مقتطف بالأسطر من ملف — يحفظ النص حرفيًا ويعرض المدى في العنوان */
function code(rel, from = 1, to = null) {
  const lines = read(rel).replace(/\n$/, '').split('\n');
  const start = Math.max(1, from);
  const end = Math.min(to ?? lines.length, lines.length);
  const body = lines.slice(start - 1, end).join('\n');
  const label = end === lines.length && start === 1 ? rel : `${rel}:${start}-${end}`;
  const span = end === lines.length && start === 1 ? `${lines.length} سطرًا — الملف كاملًا` : `${end - start + 1} سطرًا`;
  return `<figure class="code"><figcaption class="cap"><span class="path" dir="ltr">${esc(label)}</span><span class="lines">${span}</span></figcaption><pre dir="ltr">${esc(body)}</pre></figure>`;
}

const full = (rel) => code(rel, 1, count(rel));

const facts = (() => {
  try {
    return JSON.parse(fs.readFileSync('/tmp/db-facts.json', 'utf8'));
  } catch {
    return null;
  }
})();

const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '—';
  }
})();
const branch = (() => {
  try {
    return execSync('git rev-parse --abbrev-ref HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '—';
  }
})();

function dbFactsTable() {
  if (!facts) return '<p class="muted">لم تتوفر قراءة مباشرة لقاعدة البيانات أثناء التوليد.</p>';
  const rows = facts.tables
    .filter((t) => t.name.startsWith('lib_') && !t.name.includes('_fts_'))
    .map((t) => {
      const cols = t.columns.map((c) => `${c.name} ${c.type}${c.pk ? ' PK' : ''}`).join(' · ');
      const idx = t.indexes.length ? t.indexes.join(' · ') : '—';
      return `<tr><td dir="ltr"><code>${esc(t.name)}</code></td><td dir="ltr">${t.rows ?? '—'}</td><td dir="ltr">${esc(idx)}</td><td dir="ltr" class="cols">${esc(cols)}</td></tr>`;
    })
    .join('');
  return `<table class="grid"><thead><tr><th>الجدول</th><th>الصفوف</th><th>الفهارس الفعلية</th><th>الأعمدة (PRAGMA table_info)</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const routeRows = [
  ['GET', '/api/lib/tree', 'قراءة', 'مقبول'],
  ['GET', '/api/lib/search?q=&category=&doc=&limit=&offset=', 'قراءة', 'الحد الأقصى 50 لكل صفحة'],
  ['GET', '/api/lib/articles/:id', 'قراءة', 'مقبول · 404 إن لم توجد'],
  ['GET', '/api/lib/articles/:id/print', 'قراءة', 'HTML بترويسة المكتب'],
  ['GET', '/api/lib/documents/:id', 'قراءة', 'مقبول · 500 مادة'],
  ['GET', '/api/lib/favorites', 'قراءة', 'مقبول'],
  ['POST', '/api/lib/favorites', 'قراءة + sameOrigin', 'إضافة/إزالة مادة'],
  ['DELETE', '/api/lib/favorites/:id', 'قراءة + sameOrigin', 'إزالة من المفضلة'],
  ['GET', '/api/lib/deadlines', 'قراءة', 'قواعد المدد'],
  ['POST', '/api/lib/deadlines/calc', 'قراءة + sameOrigin', 'حساب الميعاد'],
  ['GET', '/api/lib/services', 'قراءة', 'الخدمات والمصادر'],
  ['GET', '/api/lib/suggest?q=', 'قراءة', '5 اقتراحات مع النص'],
  ['GET', '/api/lib/sync/status', 'قراءة', 'سجل آخر مزامنة'],
  ['POST', '/api/lib/sync', 'admin + sameOrigin', 'مزامنة مصدر'],
  ['POST', '/api/lib/upload', 'canWrite + sameOrigin', 'رفع PDF/TXT ≤ 60MB'],
  ['GET', '/api/lib/stats', 'قراءة', 'أعداد المستندات والمواد'],
];
const routesTable = `<table class="grid"><thead><tr><th>الطريقة</th><th>المسار</th><th>الشرط</th><th>النتيجة</th></tr></thead><tbody>${routeRows
  .map((r) => `<tr><td dir="ltr"><code>${r[0]}</code></td><td dir="ltr"><code>${esc(r[1])}</code></td><td>${r[2]}</td><td>${r[3]}</td></tr>`)
  .join('')}</tbody></table>`;

const componentRows = [
  ['/library', 'صفحة المكتبة القانونية الكاملة', 'src/App.tsx:491 و526'],
  ['/mobile/library', 'نفس الصفحة داخل هيكل الجوال', 'src/App.tsx:498'],
  ['src/pages/LegalLibraryPage.tsx', 'الصفحة: فهرس، بحث، عارض، مفضلة، مصادر، حاسبة مدد', '554 سطرًا'],
  ['src/components/CaseLibraryPanel.tsx', 'ربط مراجع المكتبة بالقضية', 'المكوّن'],
  ['src/lib/document-viewer.tsx', 'مزوّل العارض المدمج واعتراض نقرات المرفقات', 'المزوّل'],
  ['src/components/DocumentPreviewModal.tsx', 'عارض PDF/الصور: طباعة، حفظ، تكبير', 'المكوّن'],
  ['public/viewer.html', 'تبويب العارض/الطباعة المستقل', 'الصفحة'],
  ['src/lib/api.ts', 'طبقة الاتصال والتوكن ورفع النماذج', '510 أسطر'],
];
const componentsTable = `<table class="grid"><thead><tr><th>المسار</th><th>الوظيفة</th><th>المرجع</th></tr></thead><tbody>${componentRows
  .map((r) => `<tr><td dir="ltr"><code>${esc(r[0])}</code></td><td>${r[1]}</td><td dir="ltr">${esc(r[2])}</td></tr>`)
  .join('')}</tbody></table>`;

const findings = [
  ['F-01', 'عالٍ', 'لا يُسجَّل التدقيق لعمليات المكتبة', 'الرفع والمزامنة والمفضلة لا تكتب في <code>audit_trail</code>؛ السجل يُكتب فقط لوحدات القضايا والموكلين والجلسات والمستندات والمالية (<code>AUDITED_MODULES</code>) ولمحرك التركات.', 'إضافة <code>auditChange</code> في مساري الرفع والمزامنة، وفي الحذف عند إضافته.'],
  ['F-02', 'متوسط', 'لا استخراج نص من DOCX', 'الرفع يدعم PDF عبر mupdf والنص العادي عبر TextDecoder فقط. لا توجد مكتبة DOCX في التبعيات، وملفات DOCX تُستبعد صراحةً من روابط المزامنة.', 'استخدام <code>unzipper</code> (موجود) لقراءة <code>word/document.xml</code>، أو مكتبة mammoth.'],
  ['F-03', 'متوسط', 'لا مسار DELETE لكتاب أو مادة', 'المسارات المنفذة: قراءة، رفع، مزامنة، مفضلة. لا يمكن حذف مستند رُفع بالخطأ. الحذف الوحيد هو إزالة مادة من المفضلة.', 'إضافة <code>DELETE /api/lib/documents/:id</code> بصلاحية <code>canDelete</code> مع سجل تدقيق وحذف ملف التخزين.'],
  ['F-04', 'متوسط', 'نموذجان متوازيان للمكتبة', 'جدول <code>legal_sources</code>/<code>case_library_links</code> في <code>worker/schema.js</code> يخدم ربط القضية، وجداول <code>lib_*</code> تخدم الفهرس والبحث. لا مفتاح أجنبي بينهما، ولا جسر يربط مادة <code>lib_articles</code> بقضية.', 'توحيد المصدر: ربط <code>case_library_links</code> بمادة المكتبة أو جدول جسر <code>case_lib_articles</code>.'],
  ['F-05', 'متوسط', 'نص المواد غير مشفّر في قاعدة البيانات', '<code>lib_articles.body</code> و<code>norm</code> خارج <code>SENSITIVE_FIELDS</code>، بينما ملفات PDF مشفّرة AES-256-GCM في التخزين. الكتب المُرفوعة قد تحتوي مواد خاصة بالمكتب.', 'إضافة <code>lib_articles.body</code> إلى التشفير الحقلي، مع إبقاء <code>norm</code> صريحًا للبحث أو فهرس مشفّر منفصل.'],
  ['F-06', 'منخفض', 'الاستخراج متزامن داخل الطلب', '<code>extractPdfText</code> يقرأ حتى 800 صفحة في مسار الرفع نفسه قبل الرد. ملف 60MB قد يُطيل الطلب ويحجب بقية الطلبات في العملية.', 'نقل الاستخراج إلى مهمة خلفية مع حالة «قيد الفهرسة» في <code>lib_documents</code>.'],
  ['F-07', 'منخفض', 'حد الرفع 60MB والبحث 400 مرشح', 'الحدود ثابتة في الكود (60MB، 800 صفحة، 400 سطر FTS، سقف 300 نتيجة مصفّاة، 50 نتيجة للصفحة).', 'جعل الحدود إعدادات مكتب في <code>office_settings</code>.'],
];
const findingsTable = `<table class="grid"><thead><tr><th>الرمز</th><th>الأثر</th><th>الملاحظة</th><th>الدليل</th><th>المقترح</th></tr></thead><tbody>${findings
  .map((f) => `<tr><td dir="ltr"><strong>${f[0]}</strong></td><td>${f[1]}</td><td><strong>${esc(f[2])}</strong></td><td>${f[3]}</td><td>${f[4]}</td></tr>`)
  .join('')}</tbody></table>`;

const toc = [
  'ملخص تنفيذي ومنهجية الفحص',
  'قاعدة البيانات: المسار والتهيئة',
  'مخطط المكتبة الكامل (CREATE TABLE والفهارس)',
  'الحالة الفعلية لقاعدة data/whb-legal.db',
  'محرك SQLite: better-sqlite3 عبر LocalD1',
  'سجل التدقيق audit_trail',
  'الخادم: توزيع العمل وبوابة الجلسة',
  'مسارات API الخاصة بالمكتبة',
  'الكود الكامل لمحرك المكتبة',
  'استخراج النصوص والمزامنة',
  'التشفير الساكن للملفات',
  'الصلاحيات وفحص الطلب',
  'الواجهة: الصفحة والمكوّنات',
  'الكود الكامل لصفحة المكتبة',
  'طبقة الاتصال والتوكن',
  'العارض: العارض المدمج وصفحة العارض',
  'package.json وإعدادات electron-builder',
  'Electron: الملف الرئيسي ومشرف الخادم',
  'مسار مجلد data والتوزيع',
  'النتائج والفجوات والتوصيات',
  'ملحق: إعادة التوليد',
];

const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>تقرير فني — نظام المكتبة القانونية وبنية قاعدة البيانات والتوزيع</title>
<style>
  @page { size: A4; margin: 13mm 11mm 15mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  html { overflow-x: clip; }
  body {
    font-family: 'Noto Naskh Arabic', 'Noto Sans Arabic', 'Amiri', serif;
    font-size: 10.4pt; line-height: 1.85; color: #14181f; direction: rtl;
  }
  h1, h2, h3, h4 { font-family: 'Noto Kufi Arabic', 'Noto Sans Arabic', sans-serif; color: #0d1f42; line-height: 1.5; }
  h1 { font-size: 26pt; margin: 0 0 8pt; max-width: 100%; }
  h2 { font-size: 16pt; margin: 22pt 0 6pt; padding-bottom: 4pt; border-bottom: 2px solid #0d1f42; break-after: avoid; }
  h3 { font-size: 12.6pt; margin: 14pt 0 4pt; break-after: avoid; }
  h4 { font-size: 11pt; margin: 10pt 0 3pt; break-after: avoid; }
  p { margin: 4pt 0 7pt; text-align: justify; }
  ul, ol { margin: 4pt 18pt 8pt 0; padding: 0; }
  li { margin: 2pt 0; }
  .muted { color: #5b6675; }
  .small { font-size: 9pt; }
  .page-break { break-after: page; }
  .cover { min-height: 265mm; display: flex; flex-direction: column; justify-content: center; }
  .cover .kicker { font-family: 'Noto Kufi Arabic', sans-serif; letter-spacing: .5pt; font-size: 10pt; color: #b3261e; }
  .cover .sub { font-size: 13pt; color: #31405a; margin: 10pt 0 26pt; }
  .cover .rule { height: 4pt; width: 100%; background: linear-gradient(90deg, #b3261e 0 50%, #0d1f42 50% 100%); margin: 14pt 0 22pt; }
  .meta { width: 100%; border-collapse: collapse; font-size: 9.4pt; }
  .meta th, .meta td { text-align: right; padding: 4pt 6pt; border-bottom: 1px solid #d9dee7; vertical-align: top; }
  .meta th { width: 34%; color: #31405a; font-family: 'Noto Kufi Arabic', sans-serif; font-weight: 500; }
  .toc { columns: 2; column-gap: 10mm; font-size: 10pt; }
  .toc li { margin: 2.2pt 0; }
  .note { background: #f4f6fa; border-right: 3pt solid #0d1f42; padding: 6pt 9pt; margin: 8pt 0; font-size: 9.6pt; break-inside: avoid; }
  .warn { background: #fdf2f1; border-right: 3pt solid #b3261e; padding: 6pt 9pt; margin: 8pt 0; font-size: 9.6pt; break-inside: avoid; }
  table.grid { width: 100%; border-collapse: collapse; font-size: 8.7pt; margin: 6pt 0 12pt; }
  table.grid th, table.grid td { border: 1px solid #ccd3de; padding: 3.5pt 4pt; text-align: right; vertical-align: top; }
  table.grid th { background: #eef2f8; font-family: 'Noto Kufi Arabic', sans-serif; font-weight: 500; }
  table.grid tr { break-inside: avoid; }
  td.cols { font-size: 7.6pt; color: #31405a; }
  code, .path, pre { font-family: 'DejaVu Sans Mono', 'Noto Sans Mono', monospace; }
  code { font-size: 8.4pt; background: #eef1f6; padding: 0 2pt; border-radius: 2pt; }
  figure.code { margin: 6pt 0 10pt; width: 100%; }
  figure.code figcaption.cap { margin: 0; break-after: avoid; display: flex; flex-direction: row; align-items: stretch; }
  .path { flex: 1 1 auto; min-width: 0; direction: ltr; text-align: left; font-size: 7.8pt; color: #fff; background: #0d1f42; padding: 2.6pt 6pt; border-radius: 3pt 0 0 0; overflow: hidden; }
  .lines { flex: 0 0 auto; font-size: 7.2pt; color: #e7ecf5; background: #0d1f42; padding: 2.6pt 8pt; border-radius: 0 3pt 0 0; white-space: nowrap; }
  pre {
    margin: 0; padding: 5pt 7pt; width: 100%;
    background: #f7f8fb; border: 1px solid #d3dae5; border-top: 0;
    border-radius: 0 0 3pt 3pt;
    font-size: 7.05pt; line-height: 1.34; color: #101720;
    white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; unicode-bidi: plaintext;
    direction: ltr; text-align: left; tab-size: 2;
  }
  .footer-note { margin-top: 14pt; padding-top: 6pt; border-top: 1px dashed #ccd3de; font-size: 8.6pt; color: #5b6675; }
  .kv { font-size: 9.4pt; }
</style>
</head>
<body>

<section class="cover">
  <div class="kicker">وَهْب ليكس | WHB Lex — تقرير فني داخلي</div>
  <h1>نظام المكتبة القانونية</h1>
  <div class="sub">البنية الفعلية للكود، قاعدة البيانات، الخادم، الواجهة، والبناء والتوزيع</div>
  <div class="rule"></div>
  <table class="meta">
    <tr><th>المستودع</th><td dir="ltr">/workspace/chats/2caaaea279ec368f56131c52</td></tr>
    <tr><th>الفرع والالتزام</th><td dir="ltr">${esc(branch)} @ ${esc(commit)}</td></tr>
    <tr><th>تاريخ الفحص</th><td>9 ديسمبر 2026</td></tr>
    <tr><th>قاعدة البيانات</th><td dir="ltr">data/whb-legal.db (SQLite · better-sqlite3 13.2 · WAL)</td></tr>
    <tr><th>الخادم</th><td dir="ltr">Hono 4.13 + @hono/node-server 2.1 · Node 22 (engines: ^22)</td></tr>
    <tr><th>الواجهة</th><td dir="ltr">React 18.3 + Vite 6.4 (RTL) · React Router 7</td></tr>
    <tr><th>التوزيع</th><td dir="ltr">Electron 45 + electron-builder 26 (NSIS · Windows x64) · Capacitor Android</td></tr>
    <tr><th>طبيعة التقرير</th><td>مقتطفات حرفية من الملفات كما هي في الالتزام أعلاه، بلا إعادة صياغة أو حذف أسطر.</td></tr>
  </table>
</section>
<div class="page-break"></div>

<h2>المحتويات</h2>
<ol class="toc">${toc.map((t) => `<li>${t}</li>`).join('')}</ol>

<h2 id="s1">1. ملخص تنفيذي ومنهجية الفحص</h2>
<p>المكتبة القانونية في هذا المستودع طبقتان: طبقة قديمة للربط بالقضايا (<code>legal_sources</code> و<code>case_library_links</code>) داخل <code>worker/schema.js</code>، وطبقة الفهرس الذكي الحالية (<code>lib_categories</code>, <code>lib_documents</code>, <code>lib_articles</code>, <code>lib_favorites</code>, <code>lib_sync_log</code>, <code>lib_meta</code>, وفهرس FTS5) تُنشأ وقت التشغيل من <code>worker/library-engine.js</code>. البحث يعمل محليًا بلا إنترنت فوق SQLite، والمزامنة من ثمانية مصادر اختيارية، والرفع اليدوي يستخرج نص PDF عبر mupdf أو يقرأ نصًا عاديًا، ثم يقسّم النص إلى مواد.</p>
<p>الخادم يقدّم المنطق نفسه في نسختين: Cloudflare Worker (<code>worker/index.js</code>) وخادم محلي (<code>server/index.js</code>) يستعمل محوّلي <code>LocalD1</code> فوق better-sqlite3 و<code>LocalBucket</code> فوق مجلد <code>data/storage</code>. الواجهة صفحة واحدة كبيرة (<code>src/pages/LegalLibraryPage.tsx</code>) مع عارض مستندات مدمج (<code>DocumentPreviewModal</code>) وصفحة عارض مستقلة (<code>public/viewer.html</code>). التوزيع عبر Electron يشغّل الخادم كعملية فرعية (utilityProcess) على منفذ حر ويضع البيانات في <code>%APPDATA%/WHB-Legal-ERP/data</code>.</p>
<h3>ما الذي تحقق منه هذا التقرير</h3>
<ul>
  <li>قراءة الملفات المصدرية كاملة، وتضمينها حرفيًا في هذا الملف.</li>
  <li>قراءة مباشرة لقاعدة <code>data/whb-legal.db</code> (وضع للقراءة فقط) لاستخراج الجداول والفهارس والأعمدة وأعداد الصفوف.</li>
  <li>مطابقة المخطط المنفّذ مع أوامر <code>CREATE TABLE</code> في الكود.</li>
  <li>مراجعة مسارات الرفع والاستخراج والتشفير والصلاحيات والتدقيق، وتوثيق الفجوات في القسم الأخير.</li>
</ul>
<div class="note">الغرض من التقرير تشخيصي. لم يُعدَّل أي ملف من ملفات المشروع أثناء إعداده؛ التقرير نفسه ملف مستقل في جذر المستودع مع سكربت توليده.</div>

<h2 id="s2">2. قاعدة البيانات: المسار والتهيئة</h2>
<h3>2.1 مسار ملف تعريف الجداول</h3>
<ul>
  <li><strong>مخطط النظام العام:</strong> <code dir="ltr">worker/schema.js</code> — يصدّر <code>SCHEMA_SQL</code> و<code>ADDITIVE_COLUMNS</code> و<code>ADDITIVE_INDEXES</code>.</li>
  <li><strong>تنفيذ المخطط:</strong> <code dir="ltr">worker/index.js:382</code> الدالة <code>ensureSchema</code> تقسم <code>SCHEMA_SQL</code> على <code>;</code> وتنفّذ كل أمر، ثم تضيف الأعمدة والفهارس التراكمية.</li>
  <li><strong>مخطط المكتبة:</strong> <code dir="ltr">worker/library-engine.js:24</code> الدالة <code>ensureLibSchema</code>، وتُستدعى من <code>worker/index.js:422</code> داخل <code>ensureSchema</code>.</li>
  <li><strong>ملف قاعدة البيانات:</strong> <code dir="ltr">data/whb-legal.db</code> افتراضيًا في الخادم المحلي، أو قيمة <code>WHB_DATA_DIR</code>.</li>
  <li><strong>لا يوجد مجلد migrations:</strong> لا توجد ملفات هجرة مرقّمة. الترقية تعتمد على <code>CREATE TABLE IF NOT EXISTS</code> و<code>ALTER TABLE ... ADD COLUMN</code> من <code>ADDITIVE_COLUMNS</code>.</li>
</ul>
${code('worker/index.js', 380, 430)}
${code('worker/schema.js', 1, 12)}

<h2 id="s3">3. مخطط المكتبة الكامل (CREATE TABLE والفهارس)</h2>
<p>هذه الأوامر هي النص الحرفي داخل <code>ensureLibSchema</code>. تُنشأ عند أول تشغيل، ثم تُغذّى الفئات الاثنتا عشرة من <code>LIB_CATEGORIES</code>، ثم تُستدعى <code>seedLibrary</code> إن تغيّر <code>LIB_SEED_VERSION</code>.</p>
${code('worker/library-engine.js', 23, 90)}
<p>جدول الحالة الصغير <code>lib_meta</code> يُنشأ منفصلًا داخل <code>ensureMeta</code>:</p>
${code('worker/library-engine.js', 102, 114)}
<div class="note">فهرس البحث <code>lib_articles_fts</code> جدول افتراضي FTS5 على عمود <code>norm</code> فقط، مع <code>article_id</code> غير مفهرس. إن غاب FTS5 عن بناء SQLite يكمل الكود ببحث <code>LIKE</code> صامتًا.</div>

<h2 id="s4">4. الحالة الفعلية لقاعدة data/whb-legal.db</h2>
<p>قُرئت القاعدة مباشرة في وضع القراءة فقط. الأعداد التالية من الملف الفعلي في المستودع، لا من الكود:</p>
${dbFactsTable()}
${
  facts
    ? `<p class="small muted">جداول FTS5 المساندة (<code>lib_articles_fts_data</code> وغيرها) موجودة أيضًا؛ تعرضت للاختصار هنا لأنها داخلية لـ SQLite. جدول <code>audit_trail</code> فارغ (0 صف) وجداول <code>legal_sources</code>/<code>case_library_links</code> فارغة أيضًا في هذه القاعدة التطويرية.</p>`
    : ''
}

<h2 id="s5">5. محرك SQLite: better-sqlite3 عبر LocalD1</h2>
<p>المكتبة المستخدمة هي <strong>better-sqlite3</strong> (وليس <code>node:sqlite</code>). يفتحها <code>LocalD1</code> في <code>server/d1.js</code> ويضبط WAL و<code>synchronous=NORMAL</code> و<code>busy_timeout=5000</code> و<code>foreign_keys=ON</code>، ثم يوفّر واجهة D1 غير المتزامنة (<code>prepare/bind/first/all/run/batch</code>) كي يعمل كود Worker نفسه محليًا. عند تمرير مفتاح المكتب يسجّل دالتي <code>whb_enc</code>/<code>whb_dec</code> ومشغّلات تشفير الحقول الحسّاسة.</p>
${code('server/d1.js', 1, 60)}
${code('server/d1.js', 61, 230)}
${code('server/index.js', 46, 66)}

<h2 id="s6">6. سجل التدقيق audit_trail</h2>
<p>جدول التدقيق العام معرّف في <code>worker/schema.js</code>، ودالة الكتابة في <code>worker/index.js</code>. الوحدات المسجّلة محددة في <code>AUDITED_MODULES</code>. <strong>مسارات المكتبة لا تكتب في هذا الجدول اليوم</strong> (لا استدعاء لـ <code>auditChange</code> داخل <code>worker/library-engine.js</code>).</p>
${code('worker/schema.js', 556, 569)}
${code('worker/index.js', 870, 911)}

<h2 id="s7">7. الخادم: توزيع العمل وبوابة الجلسة</h2>
<p><code>server/index.js</code> يبني <code>env</code> الموحّد (<code>DB</code> و<code>FILES</code>) ويمرّر كل طلب <code>/api/*</code> إلى <code>worker.fetch</code> بعد إضافة عنوان العميل الحقيقي. <code>worker/index.js</code> يحلّ الجلسة (كوكي أو Bearer) ويحسب الصلاحيات، ثم يوزّع على المحركات. مسارات المكتبة تُستدعى من السطر 4917.</p>
${code('worker/index.js', 599, 614)}
${code('worker/index.js', 2548, 2555)}
${code('worker/index.js', 4912, 4921)}
${code('server/index.js', 63, 92)}

<h2 id="s8">8. مسارات API الخاصة بالمكتبة</h2>
<p>كل المسارات تبدأ بفحص <code>canRead(perms)</code> ثم شرط <code>sameOrigin</code> لكل طلب غير GET. الرفع يتطلب <code>canWrite</code>، والمزامنة تتطلب دور <code>admin</code>.</p>
${routesTable}
${code('worker/library-engine.js', 666, 672)}

<h2 id="s9">9. الكود الكامل لمحرك المكتبة</h2>
<p>الملف كاملًا: المخطط، التغذية، الشجرة، البحث، الإسناد، المفضلة، حساب المدد، المزامنة، رفع الملفات، تقسيم المواد، الطباعة، والمسارات.</p>
${full('worker/library-engine.js')}

<h2 id="s10">10. استخراج النصوص والمزامنة</h2>
<p>الرفع اليدوي يستدعي <code>extractPdfText</code> لملفات PDF فقط، وإلا فك ترميز UTF-8. المزامنة تقرأ صفحات المصادر، تحوّل HTML إلى نص، تقسم إلى مواد، وتخزن ملفات PDF في التخزين. لا توجد قراءة DOCX في أي مسار. الملف كاملًا:</p>
${full('worker/library-sync.js')}

<h2 id="s11">11. التشفير الساكن للملفات</h2>
<p>ملفات المكتبة تُكتب عبر <code>env.FILES.put</code> إلى <code>LocalBucket</code>، الذي يشفّر المحتوى بـ AES-256-GCM قبل الكتابة (عند تهيئة <code>CryptoBox</code>) ويكتب بيانات وصفية في <code>.meta</code>. الملفات القديمة غير المشفّرة تُقرأ كما هي. المفتاح من مخزن مفاتيح النظام أو ملف هجرة.</p>
${code('server/crypto.js', 1, 90)}
${code('server/files.js')}

<h2 id="s12">12. الصلاحيات وفحص الطلب</h2>
<p><code>permsFor</code> يبني الوحدات من صلاحيات المستخدم المخصصة أو من دورفعه، ويحسب <code>canEdit</code>/<code>canDelete</code>. ثم:</p>
${code('worker/index.js', 741, 758)}
<div class="note">قراءة المكتبة تحتاج وحدة <code>library</code> أو <code>canEdit</code>؛ الكتابة تحتاج الوحدة <strong>و</strong> ألا يكون <code>canEdit === false</code>؛ المزامنة للمدير فقط؛ وكل كتابة تمر بشرط <code>sameOrigin(request)</code> ضد CSRF.</div>

<h2 id="s13">13. الواجهة: الصفحة والمكوّنات</h2>
${componentsTable}
${code('src/App.tsx', 488, 500)}
${code('src/App.tsx', 524, 528)}

<h2 id="s14">14. الكود الكامل لصفحة المكتبة</h2>
<p>الصفحة تجمع الفهرس الشجري، البحث الفوري (تأخير 220ms)، عارض المادة مع الإسناد والسوابق، رفع الملف، المزامنة، المفضلة، حاسبة المدد، وبوابة الخدمات. الرفع يستعمل <code>api.postForm</code>:</p>
${full('src/pages/LegalLibraryPage.tsx')}

<h2 id="s15">15. طبقة الاتصال والتوكن</h2>
<p>كل طلب JSON يرسل <code>Authorization: Bearer &lt;token&gt;</code> من <code>getDeviceToken()</code> إن وُجد، وإلا يعتمد على كوكي الجلسة. روابط الملفات والطباعة تُحمى برموز وصول قصيرة العمر تُصدر من <code>/api/access-token</code> وتُجدّد عند الانتهاء. رفع النماذج يستخدم مهلة 120 ثانية.</p>
${full('src/lib/api.ts')}

<h2 id="s16">16. العارض: العارض المدمج وصفحة العارض</h2>
<p>عارض واحد لكل التطبيق يعترض نقرات روابط <code>/api/files/*</code> وينقلها إلى نافذة معاينة داخلية، مع تجديد رمز الوصول قبل الفتح. صفحة <code>viewer.html</code> تغطي الطباعة والتنزيل في تبويب مستقل.</p>
${full('src/lib/document-viewer.tsx')}
${full('src/components/DocumentPreviewModal.tsx')}
${full('public/viewer.html')}

<h2 id="s17">17. package.json وإعدادات electron-builder</h2>
${full('package.json')}
${full('electron-builder.yml')}

<h2 id="s18">18. Electron: الملف الرئيسي ومشرف الخادم</h2>
<p>نقطة الدخول <code dir="ltr">electron/main.cjs</code> (<code>main</code> في package.json). يشغّل الخادم عبر <code>startLocalServer</code> في <code dir="ltr">electron/server-runtime.cjs</code>، وينتظر جاهزية <code>/api/license</code>، ثم يفتح النافذة على عنوان الخادم.</p>
${full('electron/main.cjs')}
${full('electron/server-runtime.cjs')}

<h2 id="s19">19. مسار مجلد data والتوزيع</h2>
<ul>
  <li><strong>الخادم المحلي:</strong> <code>WHB_DATA_DIR</code> إن وُجد، وإلا <code>&lt;root&gt;/data</code>. الملف: <code>&lt;data&gt;/whb-legal.db</code>، والتخزين <code>&lt;data&gt;/storage</code>، والمفاتيح <code>&lt;data&gt;/keys</code>.</li>
  <li><strong>Electron:</strong> <code>DATA_DIR = process.env.WHB_DATA_DIR || %APPDATA%/WHB-Legal-ERP/data</code>، ويمرّره إلى العملية الفرعية مع <code>WHB_DIST_DIR</code> و<code>PORT</code> و<code>HOST</code> (main.cjs:41-44 و409-422).</li>
  <li><strong>التغليف:</strong> <code>asar: false</code> لأن الخادم عملية Node منفصلة تحتاج <code>server/</code> و<code>worker/</code> و<code>dist/</code> وprebuilds لـ better-sqlite3. الهدف NSIS x64، والمخرجات في <code>release/</code>.</li>
  <li><strong>الجوال:</strong> Capacitor يبني من <code>dist</code> نفسه ويتصل بخادم المكتب عبر عنوان محفوظ ورمز جهاز (Bearer).</li>
</ul>
<div class="warn">نسخة Windows المحمولة تشغّل الخادم على <code>0.0.0.0</code> لخدمة أجهزة المكتب على الشبكة المحلية. حماية الوصول تعتمد على جلسة المستخدم وشرط sameOrigin، لا على حصر الواجهة في localhost.</div>

<h2 id="s20">20. النتائج والفجوات والتوصيات</h2>
${findingsTable}
<h3>ترتيب المعالجة المقترح</h3>
<ol>
  <li>F-01 التدقيق أولًا: أي رفع أو مزامنة بلا سجل يجعل إثبات مصدر النص ضعيفًا أمام القضاء.</li>
  <li>F-03 الحذف: مطلوب تشغيليًا لتصحيح الرفع الخاطئ، ويجب أن يقترن بالتدقيق.</li>
  <li>F-04 توحيد النموذجين قبل أن يتراكم ربط القضايا على الجدول القديم.</li>
  <li>F-02 DOCX ثم F-06 الخلفية ثم F-05 التشفير الحقلي ثم F-07 الإعدادات.</li>
</ol>

<h2 id="s21">21. ملحق: إعادة التوليد</h2>
<p>السكربت المولّد لهذا التقرير محفوظ في المستودع: <code dir="ltr">artifacts/build-library-report.mjs</code>. يقرأ الملفات الفعلية، ويحتاج Chromium من Playwright وخطوط Noto العربية وDejaVu Sans Mono.</p>
${code('artifacts/build-library-report.mjs', 1, 40)}
<div class="footer-note">
  أُعدّ هذا التقرير آليًا من ملفات المستودع عند الالتزام <span dir="ltr">${esc(commit)}</span>. المقتطفات حرفية؛ عدد الأسطر مذكور قبل كل مقطع. الملف الناتج: <span dir="ltr">WHB-Lex-Legal-Library-Report.pdf</span>.
</div>

</body>
</html>`;

fs.mkdirSync(path.dirname(OUT_HTML), { recursive: true });
fs.writeFileSync(OUT_HTML, html, 'utf8');
console.log('HTML', OUT_HTML, (html.length / 1024 / 1024).toFixed(2), 'MB');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.goto(`file://${OUT_HTML}`, { waitUntil: 'load' });
await page.emulateMedia({ media: 'print' });
const pdf = await page.pdf({
  path: OUT_PDF,
  format: 'A4',
  printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: '<div></div>',
  footerTemplate:
    '<div style="width:100%;font-size:7px;color:#6b7480;padding:0 11mm;display:flex;justify-content:space-between;font-family:monospace"><span>WHB Lex — Legal Library Technical Report</span><span class="pageNumber"></span>/<span class="totalPages"></span></div>',
  margin: { top: '13mm', bottom: '15mm', left: '11mm', right: '11mm' },
});
await browser.close();
console.log('PDF', OUT_PDF, (pdf.length / 1024 / 1024).toFixed(2), 'MB');
