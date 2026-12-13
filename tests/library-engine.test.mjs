/**
 * اختبار منظومة المكتبة القانونية الذكية: المخطط والتغذية الأساسية،
 * البحث العربي السريع، المفضلة، المدد، تقسيم المواد، ومحرك المزامنة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import {
  ensureLibSchema,
  searchLibrary,
  libraryTree,
  loadArticle,
  toggleFavorite,
  listFavorites,
  calcDeadline,
  importLibraryFile,
  importLibraryBatch,
  extractDocxText,
  updateArticleKeywords,
  LIB_GROUPS,
  splitIntoArticles,
  exportLibrarySeed,
  handleLibraryRoutes,
} from '../worker/library-engine.js';
import { parseLawText, htmlToText, extractLinks, guessCategory, syncLibrarySource } from '../worker/library-sync.js';
import { LIB_SOURCES, LIB_SECTIONS, LIB_CATEGORIES } from '../shared/legal-library.js';
import { autoKeywords, expandQuery, synonymsOf } from '../worker/legal-synonyms.js';

const ADMIN = { id: 'u-lib-admin', username: 'admin', name: 'مدير', role: 'admin' };
const PERMS = { modules: ['library', 'archive'], canEdit: true, canDelete: true };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-lib-'));
const db = new LocalD1(path.join(tmp, 'lib.db'));
const files = new Map();
const env = {
  DB: db,
  FILES: {
    put: async (key, bytes) => {
      files.set(key, new Uint8Array(bytes));
      return { key };
    },
    get: async (key) => (files.has(key) ? { arrayBuffer: async () => files.get(key).buffer.slice(0) } : null),
  },
};

async function call(method, url, body) {
  const request = new Request(`http://localhost${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const res = await handleLibraryRoutes({
    request,
    env,
    method,
    seg: url.split('?')[0].split('/').filter(Boolean),
    user: ADMIN,
    perms: PERMS,
    sameOrigin: () => true,
  });
  const data = res ? await res.json() : null;
  return { status: res?.status || 0, data };
}

test('المكتبة القانونية: التغذية الأساسية والشجرة والبحث السريع', async () => {
  await ensureLibSchema(env);
  const tree = await libraryTree(env);
  assert.equal(tree.sections.length, 8, 'يجب أن تكون الأقسام الرئيسية ثمانية');
  assert.equal(tree.categories.length, LIB_CATEGORIES.length, 'عدد الفروع لا يطابق الشجرة');
  assert.ok(tree.articles >= 60, `عدد المواد قليل: ${tree.articles}`);
  assert.ok(tree.sections.every((s) => s.branches.length >= 1), 'قسم بلا فروع');
  assert.ok(tree.builtin > 0, 'لا مستندات مدمجة في الشجرة');
  assert.deepEqual(
    tree.sections.map((s) => s.key),
    LIB_SECTIONS.map((s) => s.key),
    'ترتيب الأقسام الرئيسية غير مطابق'
  );

  for (const q of ['استئناف', 'نفقة', 'تحكيم', 'شيك', 'قواعد قضائية']) {
    const res = await searchLibrary(env, q, { limit: 10 });
    assert.ok(res.total > 0, `لا نتائج للبحث عن: ${q}`);
    assert.ok(res.results[0].snippet.includes('<mark>'), `لا تمييز في نتائج: ${q}`);
    assert.ok(res.results[0].citation.length > 5, 'إسناد ناقص');
    assert.ok(res.ms < 500, `البحث بطيء: ${res.ms}ms`);
  }

  /* تجريد الجذور: صيغة مختلفة للكلمة نفسها */
  const stemmed = await searchLibrary(env, 'المستأنف', { limit: 5 });
  assert.ok(stemmed.total > 0, 'تجريد الجذور لم يعمل');
});

test('المكتبة القانونية: تحميل مادة مع المرتبط والسوابق والمفضلة', async () => {
  const found = await searchLibrary(env, 'الاستئناف', { limit: 1 });
  const id = found.results[0].id;
  const article = await loadArticle(env, id, ADMIN);
  assert.ok(article.citation.includes('المادة') || article.citation.includes('مدة'), 'الإسناد الرسمي غير مكتمل');
  assert.ok(Array.isArray(article.related));
  assert.equal(article.favorite, false);

  const fav = await call('POST', '/api/lib/favorites', { article_id: id });
  assert.equal(fav.status, 200);
  assert.equal(fav.data.favorite, true);
  const favorites = await listFavorites(env, ADMIN.id);
  assert.equal(favorites.length, 1);

  const off = await call('DELETE', `/api/lib/favorites/${id}`);
  assert.equal(off.data.favorite, false);
});

test('المكتبة القانونية: حاسبة المدد تتجاوز الجمعة', async () => {
  const appeal = calcDeadline({ date: '2026-01-01', rule: 'appeal' });
  assert.equal(appeal.days, 15);
  /* 1 يناير 2026 خميس: 15 يومًا مع تجاوز الجُمع = 19 يناير */
  assert.equal(appeal.due, '2026-01-19');
  assert.equal(appeal.weekday, 'الاثنين');

  const noSkip = calcDeadline({ date: '2026-01-01', days: 15, skipFriday: false });
  assert.equal(noSkip.due, '2026-01-16');

  assert.equal(calcDeadline({ date: 'bad-date', days: 5 }), null);
  const viaApi = await call('POST', '/api/lib/deadlines/calc', { date: '2026-02-01', rule: 'arbitration-deposit' });
  assert.equal(viaApi.data.days, 30);
});

test('المكتبة القانونية: تقسيم المواد من نص تشريعي', () => {
  const raw = `قانون تجريبي
المادة (1) نطاق التطبيق
تُطبق أحكام هذا القانون على المعاملات التجارية كافة في الجمهورية.
المادة (2) التعريفات
يُقصد بالأعمال التجارية كل عمل يتعلق بالأوراق التجارية أو الشراء بقصد إعادة البيع.
القاعدة (3) مبدأ القضاء
العبرة في العقود بالمعاني لا بالألفاظ، ويُفسر العقد بما يحقق مقصود الطرفين.`;
  const parsed = parseLawText(raw, 'قانون تجريبي');
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].number, '1');
  assert.equal(parsed[2].number, '3');

  const fromBook = splitIntoArticles(raw);
  assert.ok(fromBook.length >= 3, 'تقسيم الكتاب إلى مواد فشل');
});

test('المكتبة القانونية: استيراد ملف نصي وتصنيفه ورفعه للمخزن', async () => {
  const body = new TextEncoder().encode(
    'المادة (1) نطاق القانون\nتُطبق أحكام هذا القانون على الشركات التجارية.\n\nالمادة (2) السجل التجاري\nيجب قيد التاجر في السجل التجاري قبل مباشرة نشاطه.'
  );
  const res = await importLibraryFile(env, {
    bytes: body,
    fileName: 'book.txt',
    mime: 'text/plain',
    title: 'كتاب تجاري للاختبار',
    sectionKey: 'laws',
    categoryKey: 'laws-private',
    user: ADMIN,
  });
  assert.ok(res.doc_id, 'لم يُنشأ مستند');
  assert.equal(res.articles, 2);
  assert.equal(res.section, 'laws');
  assert.ok(files.size >= 1, 'لم يُحفظ الملف الأصلي');
  const found = await searchLibrary(env, 'السجل التجاري', { category: 'laws-private' });
  assert.ok(found.total > 0, 'المحتوى المستورد غير مفهرس');
});

test('المكتبة القانونية: مزامنة مصدر عبر شبكة وهمية', async () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>قوانين</title></head><body>
    <a href="/law1.html">قانون المرافعات والتنفيذ المدني</a>
    <a href="/law2.html">قانون التجارة</a>
  </body></html>`;
  const lawPage = `<html><body><h1>قانون المرافعات</h1>
    <p>المادة (1) نطاق التطبيق</p><p>تُطبق أحكام هذا القانون على جميع الدعاوى المدنية والتجارية أمام المحاكم.</p>
    <p>المادة (2) الاختصاص</p><p>تختص المحكمة المختصة بنظر الدعوى وفق قواعد الاختصاص القيمي والنوعي والمكاني.</p></body></html>`;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const body = String(url).endsWith('law1.html') ? lawPage : html;
    return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  try {
    const source = LIB_SOURCES.find((s) => s.key === 'agoye');
    const res = await syncLibrarySource(env, source);
    assert.ok(res.added >= 2, `المزامنة لم تضف مواد: ${JSON.stringify(res)}`);
    const found = await searchLibrary(env, 'الاختصاص القيمي');
    assert.ok(found.total > 0, 'مواد المزامنة غير مفهرسة');
    assert.ok(found.results.some((r) => r.doc_kind), 'المستند غير مرتبط');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('المكتبة القانونية: أدوات التحليل والتصنيف', () => {
  const text = htmlToText('<div>المادة (1) <b>نص</b> &amp; تعليق</div><script>alert(1)</script>');
  assert.ok(text.includes('المادة (1)') && text.includes('&'));
  assert.ok(!text.includes('alert'));
  const links = extractLinks('<a href="/a.pdf">ملف</a><a href="#top">أعلى</a>', 'https://x.test/');
  assert.equal(links.length, 1);
  assert.equal(links[0].url, 'https://x.test/a.pdf');
  assert.equal(guessCategory('ميعاد الاستئناف خمسة عشر يومًا', ['procedure', 'deadlines']), 'deadlines');
});

test('المكتبة القانونية: المسارات ترفض غير المصرح وتقبل المخول', async () => {
  const denied = await handleLibraryRoutes({
    request: new Request('http://localhost/api/lib/tree'),
    env,
    method: 'GET',
    seg: ['api', 'lib', 'tree'],
    user: ADMIN,
    perms: { modules: [], canEdit: false },
    sameOrigin: () => true,
  });
  assert.equal(denied.status, 403);
  const services = await call('GET', '/api/lib/services');
  assert.equal(services.status, 200);
  assert.ok(services.data.services.length >= 5);
  const stats = await call('GET', '/api/lib/stats');
  assert.ok(stats.data.articles >= 60);

  /* المساعد داخل المحرر يحتاج نص المادة كاملًا للإدراج */
  const suggest = await call('GET', `/api/lib/suggest?q=${encodeURIComponent('فسخ عقد بيع عقار لعدم الوفاء بالثمن')}`);
  assert.equal(suggest.status, 200);
  assert.ok((suggest.data.results || []).length > 0, 'لا اقتراحات للمحرر');
  assert.ok(String(suggest.data.results[0].body || '').length > 30, 'الاقتراح بلا نص قابل للإدراج');
});

test('المكتبة القانونية: استبعاد قوائم التنقل من المزامنة وصياغة الإسناد', async () => {
  const { looksLikeContent } = await import('../worker/library-sync.js');
  assert.equal(looksLikeContent('الرئيسية\nالقوانين\nالتعاميم\nخدمات\nاتصل بنا\nخريطة الموقع\nالبحث'), false);
  assert.equal(
    looksLikeContent(
      'تُعد خدمة الدعاوى الإلكترونية من الخدمات التي تقدمها وزارة العدل وحقوق الإنسان، وتتيح للمواطن تقديم دعواه ومتابعة إجراءاتها إلكترونيًا دون الحضور إلى مبنى الوزارة، وفق شروط وإجراءات محددة.'
    ),
    true
  );

  /* إسناد القاعدة لا يقال فيه «المادة» */
  const found = await searchLibrary(env, 'مبدأ', { limit: 5 });
  const principle = found.results.find((r) => /قاعدة|مبدأ/.test(r.number));
  assert.ok(principle, 'لا قاعدة قضائية في النتائج');
  assert.ok(!principle.citation.startsWith('المادة'), `إسناد خاطئ: ${principle.citation}`);
});

test('المكتبة القانونية: رفع متعدد إلى الفرع مع مكتبة مدمجة محمية وتصدير Seed', async () => {
  const text = (title) =>
    `الباب الأول — أحكام عامة
المادة (1) ${title}
نص تجريبي لمادة أولى يتعلق بالمعاملات والأحكام العامة في القانون.
المادة (2) نطاق التطبيق
تُطبق الأحكام على جميع المعاملات المدنية والتجارية دون استثناء.
الفصل الثاني — الإجراءات
المادة (3) الإجراء
تتبع الإجراءات المقررة قانونًا أمام المحكمة المختصة.`;
  const make = (name) => ({ name, type: 'text/plain', arrayBuffer: async () => new TextEncoder().encode(text(name)).buffer });
  const batch = await importLibraryBatch(env, {
    files: [make('book-a.txt'), make('book-b.txt')],
    sectionKey: 'laws',
    branchKey: 'laws-regulations',
    isBuiltin: true,
    user: ADMIN,
  });
  assert.equal(batch.imported, 2);
  const tree = await libraryTree(env);
  const branch = tree.sections.find((s) => s.key === 'laws').branches.find((b) => b.key === 'laws-regulations');
  assert.equal(branch.documents.length, 2, 'الملفات لم تُفهرس في الفرع المختار');
  assert.ok(branch.documents.every((d) => Number(d.is_builtin) === 1), 'نوع المحتوى المدمج لم يُحفظ');

  const docId = branch.documents[0].id;
  const doc = await call('GET', `/api/lib/documents/${docId}`);
  assert.equal(doc.status, 200);
  assert.equal(doc.data.section, 'laws');
  assert.ok(doc.data.articles.some((a) => a.chapter === 'الفصل الثاني — الإجراءات'), 'أبواب وفصول المستند لم تُستخرج');

  const blocked = await call('DELETE', `/api/lib/documents/${docId}`);
  assert.equal(blocked.status, 403, 'المكتبة المدمجة يجب أن تُحمى من الحذف');

  const bundle = await exportLibrarySeed(env, { builtinOnly: true });
  assert.equal(bundle.format, 'whb-lex-library-seed');
  assert.ok(bundle.counts.documents >= 2);
  assert.ok(bundle.counts.articles >= 6);
  assert.ok(Array.isArray(bundle.sections) && bundle.sections.length === 8);

  const exportRes = await call('GET', '/api/lib/export/seed');
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.data.format, 'whb-lex-library-seed');
});

test('المحرك الذكي: توسيع المرادفات والعامية والنتائج المجمعة', async () => {
  const colloquial = await searchLibrary(env, 'حق العيال والمصروف', { limit: 8 });
  assert.ok(colloquial.total > 0, 'البحث بالعامية لم يرجع نتائج');
  assert.ok(colloquial.expanded.length > 0, 'لم يُوسّع الاستعلام بمرادفات');
  const expanded = expandQuery(['عيال']).map((e) => e.word);
  assert.ok(expanded.includes('حضانة') || expanded.includes('نفقة'), expanded.join(','));

  const money = await searchLibrary(env, 'فلوس الشيك', { limit: 8 });
  assert.ok(money.total > 0, 'العامية «فلوس» لم تصل إلى الشيك');

  const appeal = await searchLibrary(env, 'استئناف الحكم', { limit: 10 });
  assert.ok(appeal.groups.length >= 1, 'لا نتائج مجمعة');
  const keys = appeal.groups.map((g) => g.key);
  assert.ok(keys.every((k) => LIB_GROUPS.some((g) => g.key === k)), `مجموعة غير معروفة: ${keys}`);
  assert.ok(appeal.groups.every((g) => g.results.every((r) => r.group === g.key)), 'نتيجة في مجموعة خاطئة');
  assert.ok(appeal.expanded.length > 0);
});

test('المحرك الذكي: توليد الكلمات المفتاحية وتعديلها وإعادة الفهرسة', async () => {
  const body = new TextEncoder().encode(
    'المادة (1) فصل تعسفي وتعويض العامل\nإذا أنهى صاحب العمل عقد العامل دون سبب مشروع استحق العامل التعويض ومكافأة نهاية الخدمة والأجور المتأخرة.'
  );
  const res = await importLibraryFile(env, {
    bytes: body,
    fileName: 'labour.txt',
    mime: 'text/plain',
    title: 'دليل العامل في الفصل التعسفي',
    sectionKey: 'claims',
    categoryKey: 'claims-labor',
    user: ADMIN,
  });
  const doc = await call('GET', `/api/lib/documents/${res.doc_id}`);
  const keywords = String(doc.data.articles[0].keywords || '');
  assert.ok(keywords.split(' ').filter(Boolean).length >= 10, `كلمات قليلة: ${keywords}`);
  assert.ok(keywords.includes('راتب') || keywords.includes('شغل') || keywords.includes('أجر'), 'لا مرادفات عامية');

  const generated = autoKeywords('شيك بدون رصيد احتيال نصب على التاجر').split(' ');
  assert.ok(generated.length >= 10);
  assert.ok(generated.includes('كمبيالة') || generated.includes('سند'));
  assert.ok(synonymsOf('سجن').includes('حبس'));

  const articleId = doc.data.articles[0].id;
  const saved = await call('POST', `/api/lib/articles/${articleId}/keywords`, { keywords: 'زعفران مقترح فريد' });
  assert.equal(saved.status, 200);
  const found = await searchLibrary(env, 'زعفران', { limit: 3 });
  assert.equal(found.total, 1, 'الكلمة المضافة لم تُفهرس');
  assert.equal(found.results[0].id, articleId);
});

test('المكتبة القانونية: استخراج نص DOCX من حزمة ZIP', async () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>المادة (1)</w:t></w:r><w:r><w:t> نص من وورد</w:t></w:r></w:p><w:p><w:r><w:t>مادة ثانية</w:t></w:r></w:p></w:body></w:document>';
  const name = Buffer.from('word/document.xml');
  const data = Buffer.from(xml, 'utf8');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(0, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const localPart = Buffer.concat([local, name, data]);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const centralPart = Buffer.concat([central, name]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  const zip = new Uint8Array(Buffer.concat([localPart, centralPart, eocd]));
  const text = await extractDocxText(zip);
  assert.ok(text.includes('المادة (1) نص من وورد'), text);
  assert.ok(text.includes('مادة ثانية'));
});

test('المكتبة القانونية: رفع مرجع خاص قابل للحذف', async () => {
  const body = new TextEncoder().encode('المادة (1) مرجع خاص\nنص مرجع خاص بمكتب المحاماة يُحذف عند الحاجة.');
  const res = await importLibraryFile(env, {
    bytes: body,
    fileName: 'private.txt',
    mime: 'text/plain',
    title: 'مرجع المكتب الخاص',
    sectionKey: 'references',
    categoryKey: 'refs-civil',
    isBuiltin: false,
    user: ADMIN,
  });
  assert.equal(res.is_builtin, 0);
  const deleted = await call('DELETE', `/api/lib/documents/${res.doc_id}`);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.deleted, true);
});
