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
  splitIntoArticles,
  handleLibraryRoutes,
} from '../worker/library-engine.js';
import { parseLawText, htmlToText, extractLinks, guessCategory, syncLibrarySource } from '../worker/library-sync.js';
import { LIB_SOURCES } from '../shared/legal-library.js';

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
  assert.equal(tree.categories.length, 12, 'يجب أن تكون التصنيفات اثني عشر');
  assert.ok(tree.articles >= 60, `عدد المواد قليل: ${tree.articles}`);
  assert.ok(tree.categories.every((c) => c.documents.length > 0), 'تصنيف بلا مستندات');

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
    categoryKey: 'commercial',
    user: ADMIN,
  });
  assert.ok(res.doc_id, 'لم يُنشأ مستند');
  assert.equal(res.articles, 2);
  assert.ok(files.size >= 1, 'لم يُحفظ الملف الأصلي');
  const found = await searchLibrary(env, 'السجل التجاري', { category: 'commercial' });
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
