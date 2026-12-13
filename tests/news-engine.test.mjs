/**
 * اختبار قسم الأخبار والتعميمات القضائية: المصادر القابلة للتعديل، المزامنة
 * الصامتة، الحفظ المحلي، الترتيب، الشارة، والقراءة دون إنترنت.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import {
  ensureNewsSchema,
  listSources,
  saveSource,
  deleteSource,
  syncNews,
  listNews,
  loadNews,
  markAllNewsRead,
  handleNewsRoutes,
} from '../worker/news-engine.js';

const ADMIN = { id: 'u-news-admin', username: 'admin', name: 'مدير', role: 'admin' };
const PERMS = { modules: ['library'], canEdit: true };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-news-'));
const db = new LocalD1(path.join(tmp, 'news.db'));
const env = { DB: db };

async function call(method, url, body, { user = ADMIN, perms = PERMS, sameOrigin = true } = {}) {
  const request = new Request(`http://localhost${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const res = await handleNewsRoutes({
    request,
    env,
    method,
    seg: url.split('?')[0].split('/').filter(Boolean),
    user,
    perms,
    sameOrigin: () => sameOrigin,
  });
  const data = res ? await res.json() : null;
  return { status: res?.status || 0, data };
}

test('الأخبار: مصادر مدمجة قابلة للتعديل وإضافة مصدر جديد', async () => {
  await ensureNewsSchema(env);
  const sources = await listSources(env);
  assert.ok(sources.filter((s) => s.section === 'library').length >= 8);
  assert.ok(sources.filter((s) => s.section === 'news').length >= 5);
  assert.ok(sources.every((s) => s.is_builtin || !s.key.startsWith('news-')));

  const edited = await saveSource(env, {
    key: 'news-moj',
    name: 'وزارة العدل وحقوق الإنسان',
    url: 'https://moj.gov.ye/news',
    section: 'news',
    enabled: true,
  });
  assert.equal(edited.updated, true);
  const after = (await listSources(env, 'news')).find((s) => s.key === 'news-moj');
  assert.equal(after.url, 'https://moj.gov.ye/news');

  const added = await saveSource(env, { name: 'مصدر محلي', url: 'https://example.test/', section: 'news' });
  assert.ok(added.created);
  const blocked = await deleteSource(env, 'news-moj');
  assert.equal(blocked.status, 403);
  const removed = await deleteSource(env, added.key);
  assert.equal(removed.deleted, true);
});

test('الأخبار: مزامنة صامتة تحفظ التعميمات والقرارات محليًا وترتبها', async () => {
  const home = `<!doctype html><html><body>
    <a href="/circular.html">تعميم رقم (5) بشأن مواعيد العمل في المحاكم</a>
    <a href="/decision.html">قرار مجلس القضاء الأعلى بشأن الترقيات القضائية</a>
    <a href="/principle.html">مبدأ قضائي حديث في التنفيذ الجبري</a>
  </body></html>`;
  const pages = {
    '/circular.html': '<html><body><h1>تعميم رقم 5</h1><p>صادر بتاريخ 2026-12-08 بشأن مواعيد العمل في المحاكم خلال الشهر الكريم.</p></body></html>',
    '/decision.html': '<html><body><h1>قرار الترقيات</h1><p>قرر مجلس القضاء الأعلى بتاريخ 2026-12-10 ترقية عدد من القضاة وفق القانون.</p></body></html>',
    '/principle.html': '<html><body><h1>مبدأ التنفيذ</h1><p>مبدأ قضائي صادر بتاريخ 2026-12-01 بشأن الحجز التحفظي والتنفيذ الجبري.</p></body></html>',
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const pathname = new URL(String(url)).pathname;
    const body = pathname === '/' ? home : pages[pathname] || home;
    return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  try {
    const res = await syncNews(env, { force: true, sourceKey: 'news-moj' });
    assert.ok(res.added >= 3, JSON.stringify(res));
    const list = await listNews(env, { limit: 20 });
    assert.ok(list.items.length >= 3);
    assert.equal(list.items[0].published_at, '2026-12-10', 'الترتيب حسب التاريخ');
    assert.ok(list.items.some((i) => i.kind === 'circular'));
    assert.ok(list.items.some((i) => i.kind === 'decision'));
    assert.ok(list.items[0].body.length > 10, 'لا نص محفوظ للقراءة دون إنترنت');
    assert.equal(list.unread, list.items.length);

    const first = list.items[0];
    const detail = await loadNews(env, first.id);
    assert.ok(detail.body.includes('مجلس القضاء') || detail.body.includes('قرار'));
    const updated = await listNews(env, { limit: 20 });
    assert.equal(updated.unread, list.items.length - 1, 'القراءة لا تُنقص الشارة');

    await markAllNewsRead(env);
    assert.equal((await listNews(env)).unread, 0);

    /* الفترة السماحية تمنع سحبًا متكررًا */
    const quiet = await syncNews(env, {});
    assert.equal(quiet.skipped, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('الأخبار: المسارات والصلاحيات والشارة', async () => {
  const list = await call('GET', '/api/lib/news?limit=5');
  assert.equal(list.status, 200);
  assert.ok(list.data.items.length > 0);
  assert.equal(typeof list.data.unread, 'number');

  const denied = await call('GET', '/api/lib/news', null, { perms: { modules: [], canEdit: false } });
  assert.equal(denied.status, 403);

  const sources = await call('GET', '/api/lib/sources?section=news');
  assert.equal(sources.status, 200);
  assert.ok(sources.data.sources.length >= 5);

  const sneaky = await call('POST', '/api/lib/sources', { name: 'x', url: 'https://x.test/' }, { sameOrigin: false });
  assert.equal(sneaky.status, 403);

  const nonAdmin = await call('POST', '/api/lib/sources', { name: 'x', url: 'https://x.test/' }, {
    user: { ...ADMIN, role: 'lawyer' },
  });
  assert.equal(nonAdmin.status, 403);

  const sync = await call('POST', '/api/lib/news/sync', {});
  assert.equal(sync.status, 200);
});
