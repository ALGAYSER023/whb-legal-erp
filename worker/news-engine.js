/**
 * مركز الأخبار والتعميمات القضائية + مصادر المزامنة القابلة للتعديل.
 *
 * - lib_sources: كل روابط المصادر (مكتبة وأخبار) قابلة للإضافة والتعديل من الواجهة.
 * - lib_news: أخبار وقرارات وتعميمات ومبادئ محفوظة محليًا للقراءة بلا إنترنت.
 * - المزامنة صامتة: تفشل بهدوء بلا إنترنت، وتُقيَّد بفترة سماح كي لا تثقل الجهاز.
 */
import { decodeHtml, htmlToText, extractLinks } from './library-sync.js';
import { LIB_SOURCES } from '../shared/legal-library.js';

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const clean = (v, max = 4000) => String(v ?? '').trim().slice(0, max);

/** مصادر الأخبار الرسمية والقانونية الافتراضية */
export const NEWS_SOURCES = [
  { key: 'news-moj', name: 'وزارة العدل وحقوق الإنسان', url: 'https://moj.gov.ye/', note: 'تعاميم وقرارات وخدمات الوزارة' },
  { key: 'news-supreme', name: 'المحكمة العليا — صنعاء', url: 'https://ysc.org.ye/', note: 'قرارات ومبادئ ومنشورات المحكمة العليا' },
  { key: 'news-supreme-aden', name: 'المحكمة العليا — عدن', url: 'https://sc-yemen.com/', note: 'أحكام ومبادئ وإصدارات قضائية' },
  { key: 'news-prosecution', name: 'النيابة العامة', url: 'https://agoye.gov.ye/', note: 'تعاميم وكتب دورية وقرارات النيابة' },
  { key: 'news-yemenilaw', name: 'الموقع القانوني اليمني', url: 'https://www.yemenilaw.com/', note: 'تحديثات تشريعية وشروحات قانونية' },
  { key: 'news-algamalilaw', name: 'بوابة المعرفة القانونية', url: 'https://www.algamalilaw.com/', note: 'أخبار قانونية ونماذج وأدلة' },
];

const NEWS_WORDS = /تعميم|قرار|بيان|خبر|أخبار|إعلان|تعديل|قانون|لائحة|مبدأ|مبادئ|حكم|أحكام|منشور|تحديث|دورية|مجلس القضاء|وزارة العدل|النيابة|المحكمة العليا|إصدار/;
const SKIP_WORDS = /تسجيل الدخول|الرئيسية|اتصل بنا|خريطة الموقع|البحث|المزيد|اقرأ|تحميل|PDF|واتساب|فيسبوك|تويتر/;

const KIND_TITLES = {
  circular: 'تعميم',
  decision: 'قرار',
  principle: 'مبدأ/حكم',
  law: 'قانون/لائحة',
  news: 'خبر',
};

export async function ensureNewsSchema(env) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS lib_sources (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      section TEXT NOT NULL DEFAULT 'library',
      categories TEXT,
      note TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS lib_news (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      summary TEXT,
      body TEXT,
      source_key TEXT,
      source_name TEXT,
      kind TEXT NOT NULL DEFAULT 'news',
      published_at TEXT,
      fetched_at TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_lib_news_date ON lib_news(published_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_lib_news_kind ON lib_news(kind)',
    `CREATE TABLE IF NOT EXISTS lib_meta (key TEXT PRIMARY KEY, version TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  ];
  for (const sql of statements) await env.DB.prepare(sql).run();

  const now = stamp();
  for (const [i, s] of LIB_SOURCES.entries()) {
    await env.DB.prepare(
      `INSERT INTO lib_sources (key, name, url, section, categories, note, enabled, is_builtin, sort_order, updated_at)
       VALUES (?,?,?,?,?,?,1,1,?,?)
       ON CONFLICT(key) DO UPDATE SET name = excluded.name, categories = excluded.categories, note = excluded.note, sort_order = excluded.sort_order, updated_at = excluded.updated_at`
    )
      .bind(s.key, s.name, s.url, 'library', JSON.stringify(s.categories || []), s.note || '', i, now)
      .run();
  }
  for (const [i, s] of NEWS_SOURCES.entries()) {
    await env.DB.prepare(
      `INSERT INTO lib_sources (key, name, url, section, categories, note, enabled, is_builtin, sort_order, updated_at)
       VALUES (?,?,?,?,?,?,1,1,?,?)
       ON CONFLICT(key) DO UPDATE SET name = excluded.name, note = excluded.note, sort_order = excluded.sort_order, updated_at = excluded.updated_at`
    )
      .bind(s.key, s.name, s.url, 'news', '[]', s.note || '', 100 + i, now)
      .run();
  }
}

/* ==================== المصادر ==================== */

export async function listSources(env, section = '') {
  const rows = await env.DB.prepare(
    `SELECT * FROM lib_sources ${section ? 'WHERE section = ?' : ''} ORDER BY section, sort_order, name`
  )
    .bind(...(section ? [section] : []))
    .all();
  return (rows.results || []).map((r) => ({
    ...r,
    enabled: Number(r.enabled) === 1,
    is_builtin: Number(r.is_builtin) === 1,
    categories: (() => {
      try {
        return JSON.parse(r.categories || '[]');
      } catch {
        return [];
      }
    })(),
  }));
}

export async function saveSource(env, source) {
  const key = clean(source.key, 60) || `custom-${uid().slice(0, 8)}`;
  const name = clean(source.name, 120);
  const url = clean(source.url, 400);
  if (!name || !/^https?:\/\//i.test(url)) return { error: 'الاسم ورابط http(s) مطلوبان' };
  const section = source.section === 'news' ? 'news' : 'library';
  const existing = await env.DB.prepare('SELECT * FROM lib_sources WHERE key = ?').bind(key).first();
  const now = stamp();
  if (existing) {
    await env.DB.prepare(
      'UPDATE lib_sources SET name = ?, url = ?, section = ?, note = ?, enabled = ?, updated_at = ? WHERE key = ?'
    )
      .bind(name, url, section, clean(source.note, 300), source.enabled === false ? 0 : 1, now, key)
      .run();
    return { key, updated: true };
  }
  await env.DB.prepare(
    'INSERT INTO lib_sources (key, name, url, section, categories, note, enabled, is_builtin, sort_order, updated_at) VALUES (?,?,?,?,?,?,?,0,?,?)'
  )
    .bind(key, name, url, section, '[]', clean(source.note, 300), source.enabled === false ? 0 : 1, 500, now)
    .run();
  return { key, created: true };
}

export async function deleteSource(env, key) {
  const row = await env.DB.prepare('SELECT key, is_builtin FROM lib_sources WHERE key = ?').bind(key).first();
  if (!row) return { error: 'المصدر غير موجود', status: 404 };
  if (Number(row.is_builtin) === 1) return { error: 'المصدر الرسمي المدمج لا يُحذف — يمكن تعديل رابطه أو تعطيله', status: 403 };
  await env.DB.prepare('DELETE FROM lib_sources WHERE key = ?').bind(key).run();
  return { deleted: true };
}

/* ==================== سحب الأخبار ==================== */

async function fetchText(url, timeout = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'WHB-Lex-News/1.0 (+offline judicial news)' },
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 3 * 1024 * 1024) return { error: 'الصفحة كبيرة' };
    const html = decodeHtml(bytes);
    return { html, text: htmlToText(html), url: res.url || url };
  } catch (error) {
    return { error: String(error?.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

function classify(text) {
  const value = String(text || '');
  if (/تعميم|كتب دورية|دورية/.test(value)) return 'circular';
  if (/قرار|مجلس القضاء/.test(value)) return 'decision';
  if (/مبدأ|مبادئ|حكم|أحكام|قاعدة قضائية/.test(value)) return 'principle';
  if (/قانون|لائحة|تشريع|تعديل/.test(value)) return 'law';
  return 'news';
}

function dateFrom(text, fallback) {
  const value = String(text || '');
  let m = /(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(value);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  m = /(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})/.exec(value);
  if (m) return `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  return fallback;
}

async function upsertNews(env, item) {
  const existing = await env.DB.prepare('SELECT id, title, body FROM lib_news WHERE url = ?').bind(item.url).first();
  const now = stamp();
  if (existing) {
    await env.DB.prepare(
      'UPDATE lib_news SET title = ?, summary = ?, body = ?, source_key = ?, source_name = ?, kind = ?, published_at = COALESCE(published_at, ?), fetched_at = ? WHERE id = ?'
    )
      .bind(item.title, item.summary, item.body, item.source_key, item.source_name, item.kind, item.published_at, now, existing.id)
      .run();
    return { updated: true };
  }
  await env.DB.prepare(
    `INSERT INTO lib_news (id, url, title, summary, body, source_key, source_name, kind, published_at, fetched_at, is_read, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,0,?)`
  )
    .bind(uid(), item.url, item.title, item.summary, item.body, item.source_key, item.source_name, item.kind, item.published_at, now, now)
    .run();
  return { created: true };
}

/** مزامنة الأخبار — صامتة، وقد تُقيَّد بفترة سماح (6 ساعات) */
export async function syncNews(env, { sourceKey = '', force = false, minIntervalMs = 6 * 60 * 60 * 1000 } = {}) {
  await ensureNewsSchema(env);
  const last = await env.DB.prepare("SELECT version FROM lib_meta WHERE key = 'news_sync_at'").bind().first().catch(() => null);
  const lastAt = Date.parse(last?.version || '');
  if (!force && lastAt && Date.now() - lastAt < minIntervalMs) {
    return { skipped: true, at: last.version, added: 0, updated: 0, sources: 0 };
  }

  const sources = (await listSources(env, 'news')).filter((s) => s.enabled && (!sourceKey || s.key === sourceKey));
  let added = 0;
  let updated = 0;
  let scanned = 0;
  const failures = [];

  for (const source of sources) {
    const home = await fetchText(source.url);
    if (home.error) {
      failures.push(source.key);
      continue;
    }
    const links = extractLinks(home.html, home.url || source.url)
      .filter((l) => l.label && l.label.length >= 8 && !SKIP_WORDS.test(l.label) && NEWS_WORDS.test(l.label))
      .slice(0, 5);
    /* إن لم تظهر روابط أخبار نحفظ صفحة المصدر نفسها كمادة واحدة */
    const targets = links.length ? links : home.text.length > 200 ? [{ url: home.url || source.url, label: home.text.split('\n').map((l) => l.trim()).find((l) => l.length >= 12) || source.name }] : [];
    for (const target of targets.slice(0, 6)) {
      const page = await fetchText(target.url);
      if (page.error) continue;
      const text = page.text;
      const title = clean(target.label || text.split('\n')[0] || source.name, 200);
      if (!title) continue;
      const body = clean(text, 6000);
      const summary = clean(body.replace(/\s+/g, ' ').slice(0, 420), 420);
      const res = await upsertNews(env, {
        url: target.url,
        title,
        summary,
        body,
        source_key: source.key,
        source_name: source.name,
        kind: classify(`${title} ${summary}`),
        published_at: dateFrom(`${title}\n${text.slice(0, 3000)}`, stamp().slice(0, 10)),
      });
      if (res.created) added += 1;
      else updated += 1;
      scanned += 1;
    }
  }
  await env.DB.prepare(
    `INSERT INTO lib_meta (key, version, updated_at) VALUES ('news_sync_at', ?, ?)
     ON CONFLICT(key) DO UPDATE SET version = excluded.version, updated_at = excluded.updated_at`
  )
    .bind(stamp(), stamp())
    .run();
  return { skipped: false, at: stamp(), added, updated, scanned, sources: sources.length, failures };
}

/* ==================== القراءة ==================== */

export async function listNews(env, { kind = '', limit = 50, offset = 0, unreadOnly = false } = {}) {
  await ensureNewsSchema(env);
  const where = [];
  const binds = [];
  if (kind) {
    where.push('kind = ?');
    binds.push(kind);
  }
  if (unreadOnly) where.push('is_read = 0');
  const rows = await env.DB.prepare(
    `SELECT id, url, title, summary, substr(body, 1, 1500) AS body, source_key, source_name, kind, published_at, fetched_at, is_read
       FROM lib_news ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY COALESCE(published_at, fetched_at) DESC, fetched_at DESC LIMIT ? OFFSET ?`
  )
    .bind(...binds, Math.min(200, Math.max(1, limit)), Math.max(0, offset))
    .all();
  const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM lib_news WHERE is_read = 0').first();
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM lib_news ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`)
    .bind(...binds)
    .first();
  return {
    items: (rows.results || []).map((r) => ({ ...r, is_read: Number(r.is_read) === 1, kind_title: KIND_TITLES[r.kind] || 'خبر' })),
    unread: Number(unread?.n || 0),
    total: Number(total?.n || 0),
    kinds: Object.entries(KIND_TITLES).map(([key, title]) => ({ key, title })),
  };
}

export async function loadNews(env, id, { markRead = true } = {}) {
  await ensureNewsSchema(env);
  const row = await env.DB.prepare('SELECT * FROM lib_news WHERE id = ?').bind(id).first();
  if (!row) return null;
  if (markRead && Number(row.is_read) !== 1) {
    await env.DB.prepare('UPDATE lib_news SET is_read = 1 WHERE id = ?').bind(id).run();
  }
  return { ...row, is_read: true, kind_title: KIND_TITLES[row.kind] || 'خبر' };
}

export async function markAllNewsRead(env) {
  await env.DB.prepare('UPDATE lib_news SET is_read = 1').run();
  return { ok: true };
}

/* ==================== المسارات ==================== */

export async function handleNewsRoutes(ctx) {
  const { request, env, method, seg, perms, sameOrigin } = ctx;
  if (seg[1] !== 'lib') return null;
  if (!(Boolean(perms?.modules?.includes('library')) || perms?.canEdit === true)) {
    return fail('لا تملك صلاحية الوصول إلى المكتبة القانونية', 403);
  }
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);
  const url = new URL(request.url);

  if (seg[2] === 'news' && method === 'GET' && !seg[3]) {
    return ok(
      await listNews(env, {
        kind: url.searchParams.get('kind') || '',
        limit: Number(url.searchParams.get('limit')) || 50,
        offset: Number(url.searchParams.get('offset')) || 0,
        unreadOnly: url.searchParams.get('unread') === '1',
      })
    );
  }

  if (seg[2] === 'news' && seg[3] === 'sync' && method === 'POST') {
    /* مزامنة صامتة مسموحة لكل قارئ للمكتبة، ومقيّدة بفترة سماح */
    const body = await request.json().catch(() => ({}));
    const force = body.force === true && ctx.user?.role === 'admin';
    const res = await syncNews(env, { sourceKey: clean(body.source, 60), force });
    return ok(res);
  }

  if (seg[2] === 'news' && seg[3] === 'read-all' && method === 'POST') {
    return ok(await markAllNewsRead(env));
  }

  if (seg[2] === 'news' && seg[3] && method === 'GET') {
    const row = await loadNews(env, seg[3]);
    if (!row) return fail('الخبر غير موجود', 404);
    return ok(row);
  }

  if (seg[2] === 'news' && seg[3] && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM lib_news WHERE id = ?').bind(seg[3]).run();
    return ok({ deleted: true });
  }

  if (seg[2] === 'sources' && method === 'GET') {
    return ok({ sources: await listSources(env, url.searchParams.get('section') || '') });
  }

  if (seg[2] === 'sources' && method === 'POST') {
    if (ctx.user?.role !== 'admin') return fail('إدارة المصادر متاحة لمدير المكتب فقط', 403);
    const body = await request.json().catch(() => ({}));
    const res = await saveSource(env, body);
    if (res?.error) return fail(res.error, 400);
    return ok(res, 201);
  }

  if (seg[2] === 'sources' && seg[3] && method === 'DELETE') {
    if (ctx.user?.role !== 'admin') return fail('إدارة المصادر متاحة لمدير المكتب فقط', 403);
    const res = await deleteSource(env, seg[3]);
    if (res?.error) return fail(res.error, res.status || 400);
    return ok(res);
  }

  return null;
}
