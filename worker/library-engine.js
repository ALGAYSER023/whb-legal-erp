/**
 * منظومة المكتبة القانونية الذكية والربط بالسوابق وبوابة الخدمات القضائية.
 *
 * - جداول معزولة: lib_categories / lib_documents / lib_articles / lib_favorites
 *   مع فهرس FTS5 على نص المواد بعد تجريد الجذور العربية (نفس منطق الأرشيف).
 * - تغذية أساسية مدمجة تعمل فور التثبيت بلا إنترنت، ثم مزامنة اختيارية من
 *   المصادر الثمانية المعتمدة (library-sync.js).
 * - كل المخرجات المطبوعة تأخذ اسم المكتب وشعاره وترويسته من إعدادات المكتب.
 */
import { readOffice, sheetStyles, letterheadHeader, letterheadFooter, esc, htmlResponse } from './letterhead.js';
import { normalizeArabic, stemArabic, tokensOf, queryTokens, searchArchive } from './arc-engine.js';
import { engineMessage } from './server-engine.js';
import {
  LIB_SECTIONS,
  LIB_CATEGORIES,
  LIB_CATEGORY_NAMES,
  LIB_SECTION_NAMES,
  LEGACY_CATEGORY_MAP,
  DEADLINE_RULES,
  LIB_SOURCES,
  JUDICIAL_SERVICES,
} from '../shared/legal-library.js';
import { SEED_DOCUMENTS, SEED_ARTICLES, LIB_SEED_VERSION } from './library-seed.js';
import { expandQuery, autoKeywords } from './legal-synonyms.js';

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const text = (v, max = 2000) => String(v ?? '').trim().slice(0, max);

const bodyStem = (value) => tokensOf(value).map(stemArabic).join(' ');

/* ==================== المخطط ==================== */
async function ensureColumn(env, table, column, definition) {
  const cols = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
  if ((cols.results || []).some((c) => c.name === column)) return;
  try {
    await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  } catch {
    /* العمود موجود أو المحرك لا يدعم التعديل */
  }
}

export async function ensureLibSchema(env) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS lib_categories (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      icon TEXT,
      section_key TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS lib_documents (
      id TEXT PRIMARY KEY,
      category_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      source TEXT,
      edition TEXT,
      year INTEGER,
      source_url TEXT,
      doc_key TEXT UNIQUE,
      file_key TEXT,
      file_name TEXT,
      mime TEXT,
      chars INTEGER NOT NULL DEFAULT 0,
      article_count INTEGER NOT NULL DEFAULT 0,
      origin TEXT NOT NULL DEFAULT 'seed',
      is_builtin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS lib_articles (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      category_key TEXT NOT NULL,
      number TEXT NOT NULL,
      title TEXT,
      body TEXT NOT NULL,
      norm TEXT NOT NULL DEFAULT '',
      keywords TEXT,
      chapter TEXT,
      origin TEXT NOT NULL DEFAULT 'seed',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS lib_favorites (
      user_id TEXT NOT NULL,
      article_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, article_id)
    )`,
    `CREATE TABLE IF NOT EXISTS lib_sync_log (
      id TEXT PRIMARY KEY,
      source_key TEXT NOT NULL,
      status TEXT NOT NULL,
      added INTEGER NOT NULL DEFAULT 0,
      updated INTEGER NOT NULL DEFAULT 0,
      message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT
    )`,
    'CREATE INDEX IF NOT EXISTS idx_lib_articles_doc ON lib_articles(doc_id)',
    'CREATE INDEX IF NOT EXISTS idx_lib_articles_cat ON lib_articles(category_key)',
    'CREATE INDEX IF NOT EXISTS idx_lib_docs_cat ON lib_documents(category_key)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_lib_articles_unique ON lib_articles(doc_id, number)',
  ];
  for (const sql of statements) await env.DB.prepare(sql).run();

  /* ترقية قواعد المكتبات القائمة إلى الشجرة الهرمية */
  await ensureColumn(env, 'lib_categories', 'section_key', "TEXT NOT NULL DEFAULT ''");
  await ensureColumn(env, 'lib_documents', 'is_builtin', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn(env, 'lib_articles', 'chapter', 'TEXT');
  for (const [oldKey, newKey] of Object.entries(LEGACY_CATEGORY_MAP)) {
    await env.DB.prepare('UPDATE lib_documents SET category_key = ? WHERE category_key = ?').bind(newKey, oldKey).run();
    await env.DB.prepare('UPDATE lib_articles SET category_key = ? WHERE category_key = ?').bind(newKey, oldKey).run();
  }

  /* فهرس البحث: جدول مستقل لأن norm يُحسب بالتجريد في JS قبل الإدخال */
  try {
    await env.DB.prepare(
      'CREATE VIRTUAL TABLE IF NOT EXISTS lib_articles_fts USING fts5(norm, article_id UNINDEXED, tokenize=\'unicode61\')'
    ).run();
  } catch {
    /* بلا FTS5 نكمل بالبحث LIKE — يبقى النظام صالحًا */
  }

  for (const [i, c] of LIB_CATEGORIES.entries()) {
    await env.DB.prepare(
      `INSERT INTO lib_categories (id, key, name, icon, section_key, sort_order, created_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET name = excluded.name, icon = excluded.icon, section_key = excluded.section_key, sort_order = excluded.sort_order`
    )
      .bind(`cat-${c.key}`, c.key, c.name, c.icon, c.section, i, stamp())
      .run();
  }
  /* إزالة تصنيفات الطبقة القديمة بعد ترحيل مستنداتها */
  const newKeys = LIB_CATEGORIES.map((c) => c.key);
  await env.DB.prepare(
    `DELETE FROM lib_categories WHERE key NOT IN (${newKeys.map(() => '?').join(',')})`
  )
    .bind(...newKeys)
    .run();

  const marker = await env.DB.prepare('SELECT version FROM lib_meta WHERE key = ?').bind('seed_version').first().catch(() => null);
  if (!marker || marker.version !== LIB_SEED_VERSION) await seedLibrary(env);
}

/** جدول صغير لحالة المكتبة (نسخة التغذية الأساسية) */
async function ensureMeta(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS lib_meta (key TEXT PRIMARY KEY, version TEXT NOT NULL, updated_at TEXT NOT NULL)').run();
}

async function setMeta(env, key, version) {
  await ensureMeta(env);
  await env.DB.prepare(
    `INSERT INTO lib_meta (key, version, updated_at) VALUES (?,?,?)
     ON CONFLICT(key) DO UPDATE SET version = excluded.version, updated_at = excluded.updated_at`
  )
    .bind(key, version, stamp())
    .run();
}

/* ==================== التغذية الأساسية ==================== */
export async function seedLibrary(env) {
  await ensureMeta(env);
  const now = stamp();
  let addedDocs = 0;
  let addedArticles = 0;
  const docIds = new Map();
  for (const doc of SEED_DOCUMENTS) {
    const existing = await env.DB.prepare('SELECT id FROM lib_documents WHERE doc_key = ?').bind(`seed:${doc.key}`).first();
    const id = existing?.id || uid();
    docIds.set(doc.key, id);
    if (!existing) addedDocs += 1;
    const categoryKey = LEGACY_CATEGORY_MAP[doc.category] || doc.category;
    await env.DB.prepare(
      `INSERT INTO lib_documents (id, category_key, kind, title, source, edition, year, doc_key, origin, is_builtin, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(doc_key) DO UPDATE SET title = excluded.title, edition = excluded.edition, category_key = excluded.category_key, is_builtin = 1, updated_at = excluded.updated_at`
    )
      .bind(id, categoryKey, doc.kind, doc.title, doc.source_org, doc.edition, doc.year || null, `seed:${doc.key}`, 'seed', 1, now, now)
      .run();
  }

  let order = 0;
  for (const a of SEED_ARTICLES) {
    const docId = docIds.get(a.doc);
    if (!docId) continue;
    const doc = SEED_DOCUMENTS.find((d) => d.key === a.doc);
    const existing = await env.DB.prepare('SELECT id FROM lib_articles WHERE doc_id = ? AND number = ?')
      .bind(docId, a.number)
      .first();
    if (existing) {
      order += 1;
      continue;
    }
    const id = uid();
    const keys = `${a.keywords || ''} ${autoKeywords(`${a.title} ${a.text}`)}`.trim().slice(0, 900);
    const norm = bodyStem(`${a.title} ${a.text} ${keys} ${doc?.title || ''}`);
    const categoryKey = LEGACY_CATEGORY_MAP[doc?.category] || doc?.category || 'laws-constitution';
    await env.DB.prepare(
      `INSERT INTO lib_articles (id, doc_id, category_key, number, title, body, norm, keywords, chapter, origin, sort_order, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(id, docId, categoryKey, a.number, a.title, a.text, norm, keys, a.chapter || null, 'seed', order, now, now)
      .run();
    await indexArticleRow(env, id, norm);
    addedArticles += 1;
    order += 1;
  }
  await refreshDocCounts(env);
  await setMeta(env, 'seed_version', LIB_SEED_VERSION);
  return { documents: addedDocs, articles: addedArticles };
}

async function indexArticleRow(env, id, norm) {
  try {
    await env.DB.prepare('DELETE FROM lib_articles_fts WHERE article_id = ?').bind(id).run();
    await env.DB.prepare('INSERT INTO lib_articles_fts (norm, article_id) VALUES (?,?)').bind(norm, id).run();
  } catch {
    /* بلا FTS5 */
  }
}

async function refreshDocCounts(env) {
  await env.DB.prepare(
    `UPDATE lib_documents SET article_count = (SELECT COUNT(*) FROM lib_articles WHERE doc_id = lib_documents.id),
       chars = (SELECT COALESCE(SUM(length(body)),0) FROM lib_articles WHERE doc_id = lib_documents.id)`
  ).run();
}

export async function upsertArticle(env, { docId, categoryKey, number, title, body, keywords = '', chapter = null, origin = 'sync', sortOrder = 0 }) {
  /* توليد الكلمات المفتاحية والمرادفات تلقائيًا عند الحقن بلا كلمات */
  const keys = String(keywords || '').trim() || autoKeywords(`${title || ''} ${body || ''}`);
  keywords = keys;
  const norm = bodyStem(`${title} ${body} ${keywords}`);
  const existing = await env.DB.prepare('SELECT id FROM lib_articles WHERE doc_id = ? AND number = ?').bind(docId, number).first();
  const now = stamp();
  if (existing) {
    await env.DB.prepare(
      'UPDATE lib_articles SET title = ?, body = ?, norm = ?, keywords = ?, chapter = COALESCE(?, chapter), category_key = ?, updated_at = ? WHERE id = ?'
    )
      .bind(title, body, norm, keywords, chapter, categoryKey, now, existing.id)
      .run();
    await indexArticleRow(env, existing.id, norm);
    return { id: existing.id, updated: true };
  }
  const id = uid();
  await env.DB.prepare(
    `INSERT INTO lib_articles (id, doc_id, category_key, number, title, body, norm, keywords, chapter, origin, sort_order, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(id, docId, categoryKey, number, title, body, norm, keywords, chapter, origin, sortOrder, now, now)
    .run();
  await indexArticleRow(env, id, norm);
  return { id, updated: false };
}

export async function upsertDocument(env, doc) {
  const key = doc.docKey || `sync:${doc.title}`;
  const existing = await env.DB.prepare('SELECT * FROM lib_documents WHERE doc_key = ?').bind(key).first();
  const now = stamp();
  if (existing) {
    await env.DB.prepare(
      `UPDATE lib_documents SET title = ?, category_key = ?, kind = ?, source = ?, source_url = COALESCE(?, source_url),
         file_key = COALESCE(?, file_key), file_name = COALESCE(?, file_name), mime = COALESCE(?, mime),
         is_builtin = CASE WHEN ? = 1 THEN 1 ELSE is_builtin END,
         chars = chars + ?, updated_at = ? WHERE id = ?`
    )
      .bind(
        doc.title,
        doc.categoryKey,
        doc.kind || existing.kind || 'قانون',
        doc.source || existing.source || '',
        doc.sourceUrl || null,
        doc.fileKey || null,
        doc.fileName || null,
        doc.mime || null,
        doc.isBuiltin ? 1 : 0,
        Number(doc.chars || 0),
        now,
        existing.id
      )
      .run();
    return { id: existing.id, created: false };
  }
  const id = uid();
  await env.DB.prepare(
    `INSERT INTO lib_documents (id, category_key, kind, title, source, edition, year, source_url, doc_key, file_key, file_name, mime, chars, origin, is_builtin, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(
      id,
      doc.categoryKey,
      doc.kind || 'قانون',
      doc.title,
      doc.source || '',
      doc.edition || '',
      doc.year || null,
      doc.sourceUrl || null,
      key,
      doc.fileKey || null,
      doc.fileName || null,
      doc.mime || null,
      Number(doc.chars || 0),
      doc.origin || 'sync',
      doc.isBuiltin ? 1 : 0,
      now,
      now
    )
    .run();
  return { id, created: true };
}

/* ==================== الشجرة والبحث ==================== */
export async function libraryTree(env) {
  const [catRows, docRows] = await Promise.all([
    env.DB.prepare('SELECT key, name, icon, section_key, sort_order FROM lib_categories ORDER BY sort_order').all(),
    env.DB.prepare(
      `SELECT d.id, d.category_key, d.title, d.kind, d.year, d.source, d.edition, d.article_count, d.origin, d.is_builtin
         FROM lib_documents d ORDER BY d.category_key, d.year DESC, d.title`
    ).all(),
  ]);
  const docs = docRows.results || [];
  const categories = (catRows.results || []).map((c) => ({
    ...c,
    count: docs.filter((d) => d.category_key === c.key).reduce((n, d) => n + Number(d.article_count || 0), 0),
    documents: docs.filter((d) => d.category_key === c.key),
  }));
  const sectionRows = LIB_SECTIONS.map((section) => {
    const branches = section.branches.map((branch) => {
      const row = categories.find((c) => c.key === branch.key) || { documents: [], count: 0 };
      return {
        ...branch,
        section_key: section.key,
        icon: section.icon,
        count: row.count || 0,
        documents: row.documents || [],
      };
    });
    return {
      ...section,
      count: branches.reduce((n, b) => n + b.count, 0),
      documents: branches.reduce((n, b) => n + b.documents.length, 0),
      branches,
    };
  });
  /* فرع مخزّن بلا تعريف في الشجرة لا يُفقد */
  const known = new Set(LIB_CATEGORIES.map((c) => c.key));
  for (const c of categories) {
    if (known.has(c.key)) continue;
    sectionRows.push({ key: c.section_key || 'other', name: LIB_SECTION_NAMES[c.section_key] || 'فروع أخرى', icon: c.icon || '📁', count: c.count, documents: c.documents.length, branches: [{ ...c, section_key: c.section_key || 'other' }] });
  }
  return {
    sections: sectionRows,
    categories,
    documents: docs.length,
    articles: docs.reduce((n, d) => n + Number(d.article_count || 0), 0),
    builtin: docs.filter((d) => Number(d.is_builtin) === 1).length,
  };
}

/* مجموعات العرض الخمس: القانون، السوابق، المراجع، الإجراءات والمدد، الصيغ */
export const LIB_GROUPS = [
  { key: 'laws', title: 'نصوص المواد القانونية واللوائح ذات الصلة' },
  { key: 'precedents', title: 'السوابق وأحكام ومبادئ المحكمة العليا وتعليقات الشراح' },
  { key: 'references', title: 'المراجع القانونية وكتب الفقه الإسلامي' },
  { key: 'procedure', title: 'شرح الدعوى وإجراءاتها والمدد القانونية' },
  { key: 'forms', title: 'صيغ العقود والنماذج والعرائض الجاهزة' },
];

const GROUP_BY_SECTION = {
  laws: 'laws',
  precedents: 'precedents',
  references: 'references',
  procedure: 'procedure',
  claims: 'procedure',
  deadlines: 'procedure',
  forms: 'forms',
  glossary: 'references',
};

export function groupOfBranch(branchKey) {
  const section = sectionOfBranch(branchKey);
  return GROUP_BY_SECTION[section] || 'laws';
}

export async function searchLibrary(env, rawQuery, { category = '', docId = '', limit = 20, offset = 0 } = {}) {
  const started = Date.now();
  const tokens = queryTokens(rawQuery);
  if (!tokens.length) return { query: rawQuery, total: 0, ms: Date.now() - started, results: [], groups: [] };

  /* توسيع الاستعلام بالمرادفات القانونية والفقهية والعامية */
  const expanded = expandQuery(tokens.map((t) => t.word)).map((e) => ({
    ...e,
    stem: stemArabic(normalizeArabic(e.word)),
  }));
  const terms = [...new Map(expanded.map((e) => [e.stem, e])).values()];
  const ids = [];
  try {
    const match = terms.map((t) => `"${t.stem.replace(/"/g, '')}"*`).join(' OR ');
    const rows = await env.DB.prepare(
      `SELECT article_id, bm25(lib_articles_fts) AS rank FROM lib_articles_fts WHERE norm MATCH ? ORDER BY rank LIMIT 500`
    )
      .bind(match)
      .all();
    for (const r of rows.results || []) ids.push(r.article_id);
  } catch {
    /* بلا FTS5 */
  }
  if (!ids.length && terms.length) {
    /* احتياطي (بلا FTS5): بحث OR بالجذور */
    const syn = terms.slice(0, 12);
    const where = syn.map(() => 'norm LIKE ?').join(' OR ');
    const rows = await env.DB.prepare(`SELECT id FROM lib_articles WHERE ${where} LIMIT 400`)
      .bind(...syn.map((t) => `%${t.stem}%`))
      .all();
    for (const r of rows.results || []) ids.push(r.id);
  }
  const unique = [...new Set(ids)];
  const filtered = [];
  for (let i = 0; i < unique.length && filtered.length < 400; i += 60) {
    const chunk = unique.slice(i, i + 60);
    const rows = await env.DB.prepare(
      `SELECT a.id, a.doc_id, a.number, a.title, a.body, a.keywords, a.category_key,
              d.title AS doc_title, d.kind AS doc_kind, d.year
         FROM lib_articles a JOIN lib_documents d ON d.id = a.doc_id
        WHERE a.id IN (${chunk.map(() => '?').join(',')})`
    )
      .bind(...chunk)
      .all();
    for (const row of rows.results || []) {
      if (category && row.category_key !== category) continue;
      if (docId && row.doc_id !== docId) continue;
      filtered.push(row);
    }
  }
  const scored = filtered
    .map((row) => ({ row, score: matchScore(row, terms) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  const total = scored.length;
  const shaped = scored.map(({ row }) => shapeArticle(row, terms));
  const results = shaped.slice(offset, offset + limit);

  /* تجميع النتائج حسب موضوع الدعوى */
  const groups = LIB_GROUPS.map((group) => {
    const items = shaped.filter((r) => r.group === group.key);
    return { ...group, count: items.length, results: items.slice(0, 12) };
  }).filter((g) => g.count > 0);

  return {
    query: rawQuery,
    tokens: tokens.map((t) => t.stem),
    expanded: [...new Set(expanded.filter((e) => e.source === 'synonym').map((e) => e.word))].slice(0, 30),
    total,
    ms: Date.now() - started,
    results,
    groups,
  };
}

function matchScore(row, terms) {
  const hay = normalizeArabic(`${row.title || ''} ${row.body || ''} ${row.keywords || ''}`);
  const keys = normalizeArabic(row.keywords || '');
  let score = 0;
  for (const t of terms) {
    const weight = Number(t.weight) || 1;
    if (keys.includes(t.stem)) score += 2.2 * weight;
    if (hay.includes(t.stem)) score += 1.5 * weight;
    else if (hay.includes(t.norm)) score += 1.1 * weight;
    else if (hay.split(' ').some((w) => similarityLite(w, t.stem))) score += 0.5 * weight;
  }
  return Math.round(score * 100) / 100;
}

function similarityLite(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (b.length < 3) return false;
  return a.startsWith(b) || b.startsWith(a) || (a.length > 3 && b.startsWith(a.slice(0, 3)) && a.slice(0, 3) === b.slice(0, 3));
}

function shapeArticle(row, tokens) {
  const body = String(row.body || '');
  const low = normalizeArabic(body);
  let at = -1;
  for (const t of tokens) {
    for (const needle of [t.word, t.stem, `ال${t.word}`]) {
      const idx = low.indexOf(normalizeArabic(needle));
      if (idx >= 0 && (at < 0 || idx < at)) at = idx;
    }
  }
  const start = Math.max(0, at - 110);
  const slice = at < 0 ? body.slice(0, 240) : body.slice(start, start + 280);
  const marks = [];
  for (const t of tokens) {
    for (const needle of [t.word, t.stem]) if (needle.length > 1) marks.push(needle);
  }
  const unique = [...new Set(marks)].sort((a, b) => b.length - a.length);
  const re = unique.length ? new RegExp(`(${unique.map(escapeRe).join('|')})`, 'g') : null;
  let snippet = esc(slice);
  if (re) snippet = snippet.replace(re, '<mark>$1</mark>');
  if (!snippet.includes('<mark>') && row.title) snippet = `<mark>${esc(row.title)}</mark> — ${esc(slice)}`;
  const group = groupOfBranch(row.category_key);
  return {
    id: row.id,
    doc_id: row.doc_id,
    doc_title: row.doc_title,
    doc_kind: row.doc_kind,
    year: row.year,
    category_key: row.category_key,
    category: LIB_CATEGORY_NAMES[row.category_key] || row.category_key,
    group,
    group_title: LIB_GROUPS.find((g) => g.key === group)?.title || '',
    keywords: row.keywords || '',
    number: row.number,
    title: row.title,
    snippet: `${start > 0 && at >= 0 ? '…' : ''}${snippet}${at >= 0 && start + 280 < body.length ? '…' : ''}`,
    citation: citationOf(row),
    // نص المادة كاملًا للإدراج المباشر في موضع المؤشر
    text: body.slice(0, 2000),
  };
}

const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function citationOf(row) {
  const doc = row.doc_title || row.docTitle || '';
  const num = String(row.number || '');
  /* «المادة» لا تُقال إلا لرقم مادة فعلي؛ فصول/قواعد/نماذج تُذكر بعنوانها */
  const isArticleNo = /^[\u0660-\u06690-9]+$/.test(num);
  const head = isArticleNo ? `المادة (${num})${row.title ? ` — ${row.title}` : ''}` : `${num}${row.title ? ` — ${row.title}` : ''}`;
  return `${head} من ${doc}${row.year ? ` لسنة ${row.year}` : ''}`.trim();
}

export async function loadArticle(env, id, user) {
  const row = await env.DB.prepare(
    `SELECT a.*, d.title AS doc_title, d.kind AS doc_kind, d.year, d.source, d.edition, d.source_url, d.file_key, d.file_name
       FROM lib_articles a JOIN lib_documents d ON d.id = a.doc_id WHERE a.id = ?`
  )
    .bind(id)
    .first();
  if (!row) return null;
  const favorites = await env.DB.prepare('SELECT 1 AS ok FROM lib_favorites WHERE user_id = ? AND article_id = ?')
    .bind(user.id, id)
    .first();
  const related = await env.DB.prepare(
    `SELECT a.id, a.number, a.title, a.body, a.doc_id, d.title AS doc_title
       FROM lib_articles a JOIN lib_documents d ON d.id = a.doc_id
      WHERE a.category_key = ? AND a.id <> ?
      ORDER BY (a.doc_id = ?) DESC, a.sort_order LIMIT 6`
  )
    .bind(row.category_key, id, row.doc_id)
    .all();
  /* السوابق في أرشيف المكتب التي استندت إلى هذا النص */
  let precedents = [];
  try {
    const found = await searchArchive(env, `${row.title || ''} ${String(row.keywords || '')}`.trim(), { limit: 5 });
    precedents = (found.results || []).map((r) => ({
      arc_id: r.arc_id,
      archive_no: r.archive_no,
      title: r.title,
      page_no: r.page_no,
      snippet: r.snippet,
    }));
  } catch {
    precedents = [];
  }
  return {
    ...row,
    category: LIB_CATEGORY_NAMES[row.category_key] || row.category_key,
    citation: citationOf(row),
    favorite: Boolean(favorites),
    related: related.results || [],
    precedents,
  };
}

/* ==================== المفضلة ==================== */
/** تعديل الكلمات المفتاحية لمادة — للمحرر أو المدير، مع إعادة فهرسة النص */
export async function updateArticleKeywords(env, id, keywords) {
  const row = await env.DB.prepare('SELECT id, title, body FROM lib_articles WHERE id = ?').bind(id).first();
  if (!row) return null;
  const clean = text(keywords, 1200);
  const norm = bodyStem(`${row.title || ''} ${row.body || ''} ${clean}`);
  await env.DB.prepare('UPDATE lib_articles SET keywords = ?, norm = ?, updated_at = ? WHERE id = ?')
    .bind(clean, norm, stamp(), id)
    .run();
  await indexArticleRow(env, id, norm);
  return { id, keywords: clean };
}

export async function toggleFavorite(env, userId, articleId, on) {
  if (on) {
    await env.DB.prepare('INSERT OR IGNORE INTO lib_favorites (user_id, article_id, created_at) VALUES (?,?,?)')
      .bind(userId, articleId, stamp())
      .run();
  } else {
    await env.DB.prepare('DELETE FROM lib_favorites WHERE user_id = ? AND article_id = ?').bind(userId, articleId).run();
  }
  return { favorite: Boolean(on) };
}

export async function listFavorites(env, userId) {
  const rows = await env.DB.prepare(
    `SELECT a.id, a.number, a.title, a.body, d.title AS doc_title, d.year, a.category_key
       FROM lib_favorites f JOIN lib_articles a ON a.id = f.article_id
       JOIN lib_documents d ON d.id = a.doc_id
      WHERE f.user_id = ? ORDER BY f.created_at DESC LIMIT 200`
  )
    .bind(userId)
    .all();
  return (rows.results || []).map((r) => ({
    ...r,
    category: LIB_CATEGORY_NAMES[r.category_key] || r.category_key,
    citation: citationOf(r),
  }));
}

/* ==================== حساب المدد ==================== */
const FRIDAY = 5;

function addDays(date, days, skipFriday = true) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  let left = Math.max(0, Math.trunc(days));
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (skipFriday && d.getUTCDay() === FRIDAY) continue;
    left -= 1;
  }
  return d;
}

export function calcDeadline({ date, rule, days, skipFriday = true }) {
  const base = date ? new Date(`${date}T00:00:00Z`) : new Date();
  if (Number.isNaN(base.getTime())) return null;
  const spec = DEADLINE_RULES.find((r) => r.key === rule) || null;
  const span = Number(days) > 0 ? Number(days) : spec?.days;
  if (!span) return null;
  const due = addDays(base, span, skipFriday);
  const iso = due.toISOString().slice(0, 10);
  const remaining = Math.round((Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()) - Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate())) / 86400000);
  return {
    rule: rule || 'custom',
    label: spec?.label || `مدة ${span} يومًا`,
    basis: spec?.basis || 'مدة يحددها المستخدم',
    days: span,
    start: base.toISOString().slice(0, 10),
    due: iso,
    remaining,
    skipFriday,
    weekday: due.toLocaleDateString('ar-EG', { weekday: 'long', timeZone: 'UTC' }),
  };
}

/* ==================== المزامنة ==================== */
/** مصادر المكتبة من جدول قابل للتعديل، مع الرجوع للثوابت عند غياب الجدول */
export async function librarySourcesFromDb(env) {
  try {
    const rows = await env.DB.prepare(
      "SELECT key, name, url, categories, note, enabled FROM lib_sources WHERE section = 'library' ORDER BY sort_order, name"
    ).all();
    const list = (rows.results || [])
      .filter((r) => Number(r.enabled) !== 0)
      .map((r) => {
        let categories = [];
        try {
          categories = JSON.parse(r.categories || '[]');
        } catch {
          categories = [];
        }
        return { key: r.key, name: r.name, url: r.url, categories, note: r.note || '' };
      });
    if (list.length) return list;
  } catch {
    /* الجدول لم يُنشأ بعد */
  }
  return LIB_SOURCES;
}

export async function librarySyncStatus(env) {
  const rows = await env.DB.prepare('SELECT * FROM lib_sync_log ORDER BY started_at DESC LIMIT 40').all();
  const last = new Map();
  for (const row of rows.results || []) if (!last.has(row.source_key)) last.set(row.source_key, row);
  const sources = await librarySourcesFromDb(env);
  return {
    sources: sources.map((s) => ({
      ...s,
      last: last.get(s.key) || null,
    })),
  };
}

async function logSync(env, sourceKey, patch) {
  const id = uid();
  await env.DB.prepare(
    'INSERT INTO lib_sync_log (id, source_key, status, added, updated, message, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?)'
  )
    .bind(id, sourceKey, patch.status || 'running', patch.added || 0, patch.updated || 0, patch.message || '', patch.startedAt || stamp(), patch.finishedAt || null)
    .run();
  return id;
}

export async function runLibrarySync(env, user, { sourceKey = '' } = {}) {
  const sources = await librarySourcesFromDb(env);
  const targets = sourceKey ? sources.filter((s) => s.key === sourceKey) : sources;
  if (!targets.length) return { error: 'مصدر غير معروف' };
  const results = [];
  /* استيراد مؤجّل لأن محرك المزامنة يستخدم دوال التخزين في هذا الملف */
  const { syncLibrarySource } = await import('./library-sync.js');
  for (const source of targets) {
    const startedAt = stamp();
    const logId = await logSync(env, source.key, { status: 'running', startedAt });
    try {
      const res = await syncLibrarySource(env, source);
      await env.DB.prepare(
        'UPDATE lib_sync_log SET status = ?, added = ?, updated = ?, message = ?, finished_at = ? WHERE id = ?'
      )
        .bind(res.error ? 'failed' : 'done', res.added || 0, res.updated || 0, res.message || '', stamp(), logId)
        .run();
      results.push({ source: source.key, ...res });
    } catch (error) {
      await env.DB.prepare('UPDATE lib_sync_log SET status = ?, message = ?, finished_at = ? WHERE id = ?')
        .bind('failed', String(error?.message || error).slice(0, 300), stamp(), logId)
        .run();
      results.push({ source: source.key, error: String(error?.message || error) });
    }
  }
  await refreshDocCounts(env);
  return { results, at: stamp(), by: user?.username || 'system' };
}

/* ==================== رفع الكتب وملفات PDF ==================== */
/** حل الفرع من القسم: يقبل مفتاح فرع صريحًا أو أول فرع في القسم */
export function resolveBranchKey(sectionKey = '', branchKey = '') {
  if (branchKey && LIB_CATEGORY_NAMES[branchKey]) return branchKey;
  const mapped = LEGACY_CATEGORY_MAP[branchKey];
  if (mapped) return mapped;
  const section = LIB_SECTIONS.find((s) => s.key === sectionKey || s.branches.some((b) => b.key === sectionKey));
  if (section) return section.branches[0].key;
  return 'laws-constitution';
}

export function sectionOfBranch(branchKey = '') {
  return LIB_SECTIONS.find((s) => s.branches.some((b) => b.key === branchKey))?.key || '';
}

/** استخراج نص ملف Word (.docx) — يقرأ word/document.xml من حزمة ZIP */
export async function extractDocxText(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at) => view.getUint16(at, true);
  const u32 = (at) => view.getUint32(at, true);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66560); i -= 1) {
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ملف DOCX غير صالح');
  const total = u16(eocd + 10);
  let ptr = u32(eocd + 16);
  for (let n = 0; n < total; n += 1) {
    if (u32(ptr) !== 0x02014b50) break;
    const method = u16(ptr + 10);
    const compSize = u32(ptr + 20);
    const nameLen = u16(ptr + 28);
    const extraLen = u16(ptr + 30);
    const commentLen = u16(ptr + 32);
    const localOffset = u32(ptr + 42);
    const name = new TextDecoder().decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    if (name === 'word/document.xml') {
      const localName = u16(localOffset + 26);
      const localExtra = u16(localOffset + 28);
      const start = localOffset + 30 + localName + localExtra;
      const data = bytes.subarray(start, start + compSize);
      const xml = method === 0 ? new TextDecoder().decode(data) : await inflateRaw(data);
      return xml
        .replace(/<w:tab\s*\/>/g, '\t')
        .replace(/<w:br\s*\/>/g, '\n')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('لم يُعثر على نص داخل ملف DOCX');
}

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') throw new Error('فك ضغط DOCX غير متاح في هذه البيئة');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

export async function importLibraryFile(env, { bytes, fileName, mime, title, categoryKey, sectionKey, kind = 'كتاب', isBuiltin = false, user }) {
  const isPdf = String(mime || '').toLowerCase() === 'application/pdf' || /\.pdf$/i.test(fileName || '');
  const isDocx = /\.docx$/i.test(fileName || '') || String(mime || '').includes('wordprocessingml');
  let body = '';
  if (isPdf) {
    const { extractPdfText } = await import('./library-sync.js');
    try {
      body = await extractPdfText(bytes);
    } catch (error) {
      return { error: engineMessage(error, 'تعذّر استخراج نص ملف PDF') };
    }
  } else if (isDocx) body = await extractDocxText(bytes);
  else body = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  body = String(body || '').replace(/\r\n/g, '\n').trim();
  if (!body) return { error: 'لم يُستخرج نص من الملف — قد يكون صورة ممسوحة تحتاج OCR' };

  const branchKey = resolveBranchKey(sectionKey, categoryKey);
  const fileKey = `library/${new Date().toISOString().slice(0, 10)}/${uid()}-${(fileName || 'book').replace(/[^\w.\-\u0600-\u06FF]/g, '_')}`;
  await env.FILES.put(fileKey, bytes, { httpMetadata: { contentType: mime || 'application/pdf' } });
  const doc = await upsertDocument(env, {
    docKey: `upload:${fileKey}`,
    title: title || (fileName || '').replace(/\.(pdf|docx?|txt)$/i, '') || 'كتاب قانوني',
    categoryKey: branchKey,
    kind,
    source: isBuiltin ? 'مكتبة أساسية مدمجة — إدارة التطوير' : 'رفع يدوي — المكتب',
    fileName,
    mime: mime || 'application/pdf',
    fileKey,
    chars: body.length,
    origin: 'upload',
    isBuiltin,
  });
  const parts = splitIntoArticles(body, title || fileName || 'الكتاب');
  let added = 0;
  let updated = 0;
  for (const [i, part] of parts.entries()) {
    const res = await upsertArticle(env, {
      docId: doc.id,
      categoryKey: branchKey,
      number: part.number || String(i + 1),
      title: part.title,
      body: part.body,
      chapter: part.chapter || null,
      keywords: '',
      origin: 'upload',
      sortOrder: i,
    });
    if (res.updated) updated += 1;
    else added += 1;
  }
  await refreshDocCounts(env);
  return {
    doc_id: doc.id,
    file_key: fileKey,
    file_name: fileName,
    title: title || fileName,
    section: sectionOfBranch(branchKey),
    branch: branchKey,
    is_builtin: isBuiltin ? 1 : 0,
    articles: parts.length,
    added,
    updated,
  };
}

/** رفع عدة ملفات دفعة واحدة إلى الفرع نفسه */
export async function importLibraryBatch(env, { files = [], sectionKey = '', branchKey = '', kind = 'كتاب', isBuiltin = false, user }) {
  const results = [];
  for (const file of files) {
    if (!file || typeof file === 'string') continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 60 * 1024 * 1024) {
      results.push({ file_name: file.name, error: 'حجم الملف يتجاوز 60 ميغابايت' });
      continue;
    }
    const res = await importLibraryFile(env, {
      bytes,
      fileName: file.name || 'book.pdf',
      mime: file.type || 'application/pdf',
      title: String(file.name || '').replace(/\.(pdf|docx?|txt)$/i, ''),
      sectionKey,
      categoryKey: branchKey,
      kind,
      isBuiltin,
      user,
    });
    results.push(res?.error ? { file_name: file.name, error: res.error } : res);
  }
  return { results, imported: results.filter((r) => r.doc_id).length, failed: results.filter((r) => r.error).length };
}

/** أبواب وفصول الكتاب — لتقسيم العارض */
export function chapterIndex(body) {
  const rows = [];
  const re = /(?:^|\n)[ \t]*((?:الباب|الفصل|القسم|الجزء)\s+[^\n]{1,100})/g;
  let m;
  while ((m = re.exec(String(body || '')))) rows.push({ index: m.index, title: m[1].trim().slice(0, 120) });
  return rows;
}

function chapterAt(chapters, index) {
  let title = null;
  for (const c of chapters) {
    if (c.index > index) break;
    title = c.title;
  }
  return title;
}

/** تقسيم نص كتاب إلى مواد/أقسام قابلة للبحث */
export function splitIntoArticles(body, fallbackTitle = '') {
  const chunks = [];
  const re = /(?:^|\n)\s*(المادة|الماده|مادة|القاعدة|المبدأ|المبدا)\s*[\(\[]?\s*([\u0660-\u06690-9]{1,4})\s*[\)\]]?\s*[:.\-–]?/g;
  const marks = [];
  const chapters = chapterIndex(body);
  let m;
  while ((m = re.exec(body))) marks.push({ index: m.index, head: `${m[1]} (${m[2]})`, number: m[2] });
  if (marks.length < 2) {
    return body
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 40)
      .slice(0, 400)
      .map((p, i) => ({ number: String(i + 1), title: firstLine(p, fallbackTitle), body: p, chapter: chapterAt(chapters, body.indexOf(p)) }));
  }
  for (let i = 0; i < marks.length; i += 1) {
    const start = marks[i].index;
    const end = i + 1 < marks.length ? marks[i + 1].index : body.length;
    const chunk = body.slice(start, end).trim();
    if (chunk.length < 25) continue;
    chunks.push({
      number: marks[i].number,
      title: firstLine(chunk.replace(re, ''), `المادة ${marks[i].number}`),
      body: chunk,
      chapter: chapterAt(chapters, start) || null,
    });
  }
  return chunks;
}

/** تصدير المكتبة الأساسية المدمجة كحزمة Seed لمكتب آخر أو لحزمة التثبيت */
export async function exportLibrarySeed(env, { builtinOnly = false } = {}) {
  const where = builtinOnly ? 'WHERE d.is_builtin = 1' : '';
  const docs = await env.DB.prepare(`SELECT d.* FROM lib_documents d ${where} ORDER BY d.category_key, d.title`).all();
  const ids = (docs.results || []).map((d) => d.id);
  const articles = [];
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const rows = await env.DB.prepare(
      `SELECT id, doc_id, category_key, number, title, body, keywords, chapter, origin, sort_order
         FROM lib_articles WHERE doc_id IN (${chunk.map(() => '?').join(',')}) ORDER BY doc_id, sort_order`
    )
      .bind(...chunk)
      .all();
    articles.push(...(rows.results || []));
  }
  return {
    format: 'whb-lex-library-seed',
    version: LIB_SEED_VERSION,
    exported_at: stamp(),
    sections: LIB_SECTIONS,
    documents: docs.results || [],
    articles,
    files: (docs.results || [])
      .filter((d) => d.file_key)
      .map((d) => ({ doc_id: d.id, file_key: d.file_key, file_name: d.file_name, mime: d.mime })),
    counts: {
      documents: (docs.results || []).length,
      articles: articles.length,
      files: (docs.results || []).filter((d) => d.file_key).length,
    },
  };
}

function firstLine(value, fallback) {
  const line = String(value || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)[0];
  return (line || fallback || '').slice(0, 180);
}

/* ==================== الطباعة ==================== */
const LIB_PRINT_CSS = `
  body { font-family: 'Amiri', 'Times New Roman', serif; color: #1b2430; margin: 32px; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  h2 { font-size: 18px; margin: 18px 0 6px; }
  .meta { color: #5b6675; font-size: 12px; margin-bottom: 16px; }
  .body { font-size: 16px; line-height: 2; text-align: justify; white-space: pre-wrap; }
  .hint { margin-top: 22px; font-size: 11px; color: #6b7480; border-top: 1px dashed #c9d1db; padding-top: 10px; }
  @media print { body { margin: 14mm; } }
`;

async function printArticle(env, arc) {
  const office = await readOffice(env);
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(`${arc.number} — ${arc.title || ''}`)}</title>
  <style>${LIB_PRINT_CSS}${sheetStyles({ office })}</style></head><body>
  ${letterheadHeader(office)}
  <h1>${esc(citationOf(arc))}</h1>
  <div class="meta">${esc(arc.doc_title || '')}${arc.source ? ` · ${esc(arc.source)}` : ''}${arc.edition ? ` · ${esc(arc.edition)}` : ''}</div>
  <div class="body">${esc(arc.body || '')}</div>
  <div class="hint">طُبعت من المكتبة القانونية في ${esc(office.name || 'المكتب')} — نسخة للاسترشاد، ويُراجع الأصل الرسمي عند الاقتباس أمام القضاء.</div>
  ${letterheadFooter(office)}
  </body></html>`;
}

/* ==================== المسارات ==================== */
const canRead = (perms) => Boolean(perms?.modules?.includes('library')) || perms?.canEdit === true;
const canWrite = (perms) => Boolean(perms?.modules?.includes('library')) && perms?.canEdit !== false;

export async function handleLibraryRoutes(ctx) {
  const { request, env, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'lib') return null;
  if (!canRead(perms)) return fail('لا تملك صلاحية الوصول إلى المكتبة القانونية', 403);
  const url = new URL(request.url);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  if (seg[2] === 'tree' && method === 'GET') return ok(await libraryTree(env));

  if (seg[2] === 'sections' && method === 'GET') return ok({ sections: LIB_SECTIONS });

  if (seg[2] === 'search' && method === 'GET') {
    return ok(
      await searchLibrary(env, url.searchParams.get('q') || '', {
        category: url.searchParams.get('category') || '',
        docId: url.searchParams.get('doc') || '',
        limit: Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20)),
        offset: Math.max(0, Number(url.searchParams.get('offset')) || 0),
      })
    );
  }

  if (seg[2] === 'articles' && seg[3] && method === 'GET' && !seg[4]) {
    const row = await loadArticle(env, seg[3], user);
    if (!row) return fail('المادة غير موجودة', 404);
    return ok(row);
  }

  if (seg[2] === 'articles' && seg[3] && seg[4] === 'keywords' && method === 'POST') {
    if (!canWrite(perms)) return fail('تعديل الكلمات المفتاحية من صلاحية المحررين', 403);
    const body = await request.json().catch(() => ({}));
    const res = await updateArticleKeywords(env, seg[3], body.keywords || '');
    if (!res) return fail('المادة غير موجودة', 404);
    return ok(res);
  }

  if (seg[2] === 'articles' && seg[3] && seg[4] === 'print' && method === 'GET') {
    const row = await loadArticle(env, seg[3], user);
    if (!row) return fail('المادة غير موجودة', 404);
    return htmlResponse(await printArticle(env, row));
  }

  if (seg[2] === 'documents' && seg[3] && method === 'GET') {
    const doc = await env.DB.prepare('SELECT * FROM lib_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    const rows = await env.DB.prepare(
      'SELECT id, number, title, body, category_key, chapter, keywords FROM lib_articles WHERE doc_id = ? ORDER BY sort_order LIMIT 500'
    )
      .bind(seg[3])
      .all();
    return ok({
      ...doc,
      section: sectionOfBranch(doc.category_key),
      category: LIB_CATEGORY_NAMES[doc.category_key] || doc.category_key,
      articles: rows.results || [],
    });
  }

  /* حذف مستند: المكتبة الأساسية المدمجة محمية من الحذف */
  if (seg[2] === 'documents' && seg[3] && method === 'DELETE') {
    if (!canWrite(perms)) return fail('حذف المستندات من صلاحية المحررين', 403);
    const doc = await env.DB.prepare('SELECT id, is_builtin FROM lib_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    if (Number(doc.is_builtin) === 1) return fail('المكتبة الأساسية المدمجة لا تُحذف من العميل', 403);
    await env.DB.prepare('DELETE FROM lib_articles WHERE doc_id = ?').bind(doc.id).run();
    await env.DB.prepare('DELETE FROM lib_documents WHERE id = ?').bind(doc.id).run();
    await refreshDocCounts(env);
    return ok({ deleted: true });
  }

  /* تصدير المكتبة الأساسية المدمجة لحزمة التثبيت */
  if (seg[2] === 'export' && seg[3] === 'seed' && method === 'GET') {
    if (user.role !== 'admin') return fail('تصدير المكتبة الأساسية متاح لمدير المكتب فقط', 403);
    const bundle = await exportLibrarySeed(env, { builtinOnly: url.searchParams.get('all') !== '1' });
    return Response.json(bundle, {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="whb-lex-library-seed-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  }

  if (seg[2] === 'favorites' && method === 'GET') return ok({ items: await listFavorites(env, user.id) });

  if (seg[2] === 'favorites' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    if (!body.article_id) return fail('معرّف المادة مطلوب');
    return ok(await toggleFavorite(env, user.id, String(body.article_id), body.on !== false));
  }

  if (seg[2] === 'favorites' && seg[3] && method === 'DELETE') {
    return ok(await toggleFavorite(env, user.id, seg[3], false));
  }

  if (seg[2] === 'deadlines' && method === 'GET') return ok({ rules: DEADLINE_RULES });

  if (seg[2] === 'deadlines' && seg[3] === 'calc' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const result = calcDeadline({ date: body.date, rule: body.rule, days: body.days, skipFriday: body.skipFriday !== false });
    if (!result) return fail('أدخل تاريخًا صحيحًا ومدة أو نوع ميعاد معروف');
    return ok(result);
  }

  if (seg[2] === 'services' && method === 'GET') return ok({ services: JUDICIAL_SERVICES, sources: LIB_SOURCES });

  if (seg[2] === 'suggest' && method === 'GET') {
    const q = url.searchParams.get('q') || '';
    const found = await searchLibrary(env, q, { limit: 8 });
    /* المساعد يحتاج النص كاملًا للإدراج بضغطة واحدة، لا المقتطف فقط */
    const results = [];
    for (const item of found.results) {
      const row = await env.DB.prepare('SELECT body FROM lib_articles WHERE id = ?').bind(item.id).first();
      results.push({ ...item, body: String(row?.body || '').slice(0, 600) });
    }
    const deadlineHints = DEADLINE_RULES.filter((r) => q && (r.label.includes(q) || q.includes(r.label))).slice(0, 3);
    return ok({ results, deadlines: deadlineHints, expanded: found.expanded || [], groups: found.groups || [], ms: found.ms });
  }

  if (seg[2] === 'sync' && seg[3] === 'status' && method === 'GET') return ok(await librarySyncStatus(env));

  if (seg[2] === 'sync' && method === 'POST') {
    if (user.role !== 'admin') return fail('مزامنة المكتبة متاحة لمدير المكتب فقط', 403);
    const body = await request.json().catch(() => ({}));
    const res = await runLibrarySync(env, user, { sourceKey: String(body.source || url.searchParams.get('source') || '') });
    if (res?.error) return fail(res.error, 400);
    return ok(res);
  }

  if (seg[2] === 'upload' && method === 'POST') {
    if (!canWrite(perms)) return fail('رفع الكتب من صلاحية المحررين', 403);
    const form = await request.formData().catch(() => null);
    if (!form) return fail('لم يُرفق ملف');
    const sectionKey = text(form.get('section'), 40);
    const branchKey = text(form.get('branch'), 60) || text(form.get('category'), 60);
    const kind = text(form.get('kind'), 40) || 'كتاب';
    const isBuiltin = String(form.get('is_builtin') || '') === '1';
    const batch = form.getAll('files').filter((f) => f && typeof f !== 'string');
    const single = form.get('file');
    if (!batch.length && single && typeof single !== 'string') batch.push(single);
    if (!batch.length) return fail('لم يُرفق ملف');
    const singleTitle = text(form.get('title'), 200);
    if (batch.length > 1) {
      const res = await importLibraryBatch(env, { files: batch, sectionKey, branchKey, kind, isBuiltin, user });
      return ok(res, 201);
    }
    const file = batch[0];
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 60 * 1024 * 1024) return fail('حجم الملف يتجاوز 60 ميغابايت', 413);
    const res = await importLibraryFile(env, {
      bytes,
      fileName: file.name || 'book.pdf',
      mime: file.type || 'application/pdf',
      title: singleTitle,
      sectionKey,
      categoryKey: branchKey,
      kind,
      isBuiltin,
      user,
    });
    if (res?.error) return fail(res.error, 422);
    return ok(res, 201);
  }

  if (seg[2] === 'stats' && method === 'GET') {
    const [docs, articles, synced] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS n FROM lib_documents').first(),
      env.DB.prepare('SELECT COUNT(*) AS n FROM lib_articles').first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM lib_documents WHERE origin <> 'seed'").first(),
    ]);
    const builtin = await env.DB.prepare('SELECT COUNT(*) AS n FROM lib_documents WHERE is_builtin = 1').first();
    return ok({
      documents: Number(docs?.n || 0),
      articles: Number(articles?.n || 0),
      synced: Number(synced?.n || 0),
      builtin: Number(builtin?.n || 0),
    });
  }

  return null;
}

