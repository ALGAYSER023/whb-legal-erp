/**
 * منظومة الأرشيف الذكي والبحث النصي الفائق والربط الآلي بالسوابق
 * Smart Archiving & Legal Knowledge Base — يعمل محليًا بلا إنترنت.
 *
 * - ملفات مشفّرة ساكنًا AES-256-GCM عبر مخزن FILES نفسه، وبصمة SHA-256 لكل
 *   مستند تُحسب من البايتات الفعلية وتُتحقق منها عند الطلب (كشف العبث).
 * - قفل عدم قابلية التعديل: المستند المقفل لا يُحذف ولا تُعدّل بياناته إلا
 *   لمدير المكتب الأصيل (role === 'admin')، وكل استثناء يُسجّل في الأحداث.
 * - فهرس SQLite FTS5 على نص الصفحات بعد تجريد الجذور العربية، مع تطبيع
 *   الحروف وتجاوز البحث الضبابي لأخطاء الـOCR.
 * - المخرجات المطبوعة تأخذ اسم المكتب وشعاره وترويسته من إعدادات المكتب.
 */
import { readOffice, sheetStyles, letterheadHeader, letterheadFooter, esc, htmlResponse } from './letterhead.js';
import { arabicTagged, maxSerial, searchVariants, yearPatterns } from './arabic-number.js';
import { ENGINE_MESSAGES, engineMessage, loadDesktopEngine, serverEnv } from './server-engine.js';
import {
  ARCHIVE_KINDS,
  ARCHIVE_KIND_LABELS,
  CASE_CATEGORIES,
  DOC_KINDS,
  STAGES,
  CASE_STATES,
  CLIENT_ROLES,
  isPdfDoc,
  isImageDoc,
} from '../shared/archive.js';

export { ARCHIVE_KINDS, ARCHIVE_KIND_LABELS, CASE_CATEGORIES, DOC_KINDS, STAGES, CASE_STATES, CLIENT_ROLES };

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const today = () => stamp().slice(0, 10);
const text = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const parseJson = (value, fallback) => {
  if (!value) return fallback;
  try {
    return JSON.parse(value) ?? fallback;
  } catch {
    return fallback;
  }
};

/* محركّات الوسائط الثقيلة تُحمّل عند الحاجة فقط وتُحفظ بعد أول تحميل */
let sharpModule;
let mupdfModule;
let tesseractModule;
const loadSharp = () =>
  (sharpModule ??= loadDesktopEngine(() => import('sharp').then((m) => m.default), ENGINE_MESSAGES.ocr));
const loadMupdf = () =>
  (mupdfModule ??= loadDesktopEngine(() => import('mupdf'), ENGINE_MESSAGES.pdfPages));
const loadTesseract = () =>
  (tesseractModule ??= loadDesktopEngine(() => import('tesseract.js'), ENGINE_MESSAGES.ocr));

/* ==================== تطبيع النص العربي وتجريد الجذور ==================== */
const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u06DD]/g;
const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

/** تطبيع للمقارنة: حروف موحّدة، بلا تشكيل ولا تطويل، أرقام لاتينية */
export function normalizeArabic(input) {
  let s = String(input ?? '');
  s = s.replace(ARABIC_DIGITS, (d) => {
    const code = d.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
  s = s
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .toLowerCase();
  return s.replace(/\s+/g, ' ').trim();
}

const STOP_WORDS = new Set(
  'من في على عن الي الى مع هذا هذه ذلك التي الذي الذين ما لا لم لن قد كان كانت يكون ان او و ثم كما بين عند بعد قبل كل بعض غير حيث هو هي هم نحن انت انا'.split(
    ' '
  )
);

/** تجريد جذري خفيف: أداة التعريف واللواصق واللواحق الشائعة (وهيب/وهب، قسمة/التقسيم/متقاسمين) */
export function stemArabic(word) {
  let w = normalizeArabic(word);
  if (!w || w.length < 3) return w;
  for (let pass = 0; pass < 2; pass += 1) {
    let stripped = false;
    for (const prefix of ['وال', 'بال', 'كال', 'فال', 'است', 'مت', 'لل', 'ال', 'و', 'ف', 'ل', 'ت', 'ن', 'م', 'ي']) {
      if (w.length - prefix.length >= 3 && w.startsWith(prefix)) {
        w = w.slice(prefix.length);
        stripped = true;
        break;
      }
    }
    if (!stripped) break;
  }
  for (const suffix of ['هما', 'هم', 'ها', 'كم', 'كن', 'نا', 'ون', 'ين', 'ات', 'ان', 'يه', 'ه', 'ي']) {
    if (w.length - suffix.length >= 3 && w.endsWith(suffix)) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  /* حروف العلة الداخلية: تقسيم/قاسم/وهيب ← قسم/قسم/وهب */
  if (w.length >= 4) {
    const skeleton = w.replace(/[اوي]/g, '');
    if (skeleton.length >= 3) w = skeleton;
  }
  return w.replace(/ا+$/g, '');
}

export function tokensOf(input) {
  return normalizeArabic(input)
    .split(' ')
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

export function queryTokens(query) {
  const seen = new Set();
  const out = [];
  for (const word of tokensOf(query)) {
    const stem = stemArabic(word);
    if (stem.length > 1 && !seen.has(stem)) {
      seen.add(stem);
      out.push({ word, stem });
    }
  }
  return out;
}

/** تشابه دايس على الثنائيات — يتجاوز «وهيب/وهب» و«قسمه/تقسيم» */
export function similarity(a, b) {
  const s1 = normalizeArabic(a);
  const s2 = normalizeArabic(b);
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;
  const grams = (s) => {
    const set = new Map();
    for (let i = 0; i < s.length - 1; i += 1) {
      const g = s.slice(i, i + 2);
      set.set(g, (set.get(g) || 0) + 1);
    }
    return set;
  };
  const g1 = grams(s1);
  const g2 = grams(s2);
  let overlap = 0;
  for (const [g, count] of g1) overlap += Math.min(count, g2.get(g) || 0);
  const dice = (2 * overlap) / (s1.length - 1 + s2.length - 1);

  /* مسافة التحرير تتجاوز حرفًا زائدًا أو ناقصًا كما في «وهيب/وهب» */
  const prev = Array.from({ length: s2.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s1.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= s2.length; j += 1) {
      const saved = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (s1[i - 1] === s2[j - 1] ? 0 : 1));
      diag = saved;
    }
  }
  const edit = 1 - prev[s2.length] / Math.max(s1.length, s2.length);
  return Math.max(dice, edit);
}

/** صفحة مقسّمة: يقبل \f أو مصفوفة صفحات أو نصًا واحدًا */
export function splitPages(input) {
  if (Array.isArray(input)) return input.map((p) => String(p ?? ''));
  const raw = String(input ?? '');
  if (raw.includes('\f')) return raw.split('\f');
  return [raw];
}

/* ==================== المخطط ==================== */
export async function ensureArcSchema(env) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS arc_cases (
      id TEXT PRIMARY KEY,
      archive_no TEXT NOT NULL UNIQUE,
      archive_kind TEXT NOT NULL,
      court_case_no TEXT,
      title TEXT NOT NULL,
      subject TEXT,
      category TEXT NOT NULL,
      open_year INTEGER,
      client_name TEXT NOT NULL,
      client_role TEXT,
      client_phone TEXT,
      client_id_no TEXT,
      opponents_json TEXT NOT NULL DEFAULT '[]',
      lawyer_id TEXT,
      lawyer_name TEXT,
      court TEXT,
      bench TEXT,
      experts TEXT,
      stage TEXT,
      status TEXT,
      judgment_date TEXT,
      summary TEXT,
      tags TEXT,
      source_case_id TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      locked INTEGER NOT NULL DEFAULT 0,
      locked_at TEXT,
      locked_by TEXT,
      search_text TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE INDEX IF NOT EXISTS idx_arc_cases_kind ON arc_cases(archive_kind, open_year)`,
    `CREATE INDEX IF NOT EXISTS idx_arc_cases_source ON arc_cases(source_case_id)`,
    `CREATE TABLE IF NOT EXISTS arc_documents (
      id TEXT PRIMARY KEY,
      arc_id TEXT NOT NULL,
      doc_kind TEXT NOT NULL,
      title TEXT,
      file_key TEXT NOT NULL,
      file_name TEXT,
      mime TEXT,
      size INTEGER NOT NULL DEFAULT 0,
      sha256 TEXT NOT NULL,
      pages INTEGER NOT NULL DEFAULT 0,
      ocr_text TEXT NOT NULL DEFAULT '',
      ocr_status TEXT NOT NULL DEFAULT 'pending',
      ocr_engine TEXT,
      tags TEXT,
      upload_source TEXT NOT NULL DEFAULT 'web',
      immutable INTEGER NOT NULL DEFAULT 1,
      uploaded_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_arc_docs_case ON arc_documents(arc_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_arc_docs_hash ON arc_documents(sha256)`,
    `CREATE TABLE IF NOT EXISTS arc_pages (
      id TEXT PRIMARY KEY,
      arc_id TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      page_no INTEGER NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      norm TEXT NOT NULL DEFAULT '',
      UNIQUE(doc_id, page_no)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_arc_pages_case ON arc_pages(arc_id, page_no)`,
    `CREATE VIRTUAL TABLE IF NOT EXISTS arc_fts USING fts5(
      norm,
      page_id UNINDEXED,
      doc_id UNINDEXED,
      arc_id UNINDEXED,
      page_no UNINDEXED,
      tokenize='unicode61 remove_diacritics 2'
    )`,
    `CREATE TABLE IF NOT EXISTS arc_events (
      id TEXT PRIMARY KEY,
      arc_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT,
      ref_id TEXT,
      happened_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_arc_events_case ON arc_events(arc_id, happened_at)`,
    `CREATE TABLE IF NOT EXISTS arc_links (
      id TEXT PRIMARY KEY,
      arc_id TEXT NOT NULL,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(arc_id, source, source_id)
    )`,
  ];
  for (const sql of statements) {
    try {
      await env.DB.prepare(sql).run();
    } catch {
      /* نسخة SQLite قد لا تدعم FTS5 — يبقى البحث بـ LIKE */
    }
  }
}

/* ==================== أدوات مساعدة ==================== */
const caseSearchText = (row) =>
  normalizeArabic(
    [
      row.archive_no,
      row.court_case_no,
      row.title,
      row.subject,
      row.category,
      row.client_name,
      row.client_role,
      (row.opponents || []).map((o) => `${o.name} ${o.role || ''}`).join(' '),
      row.tags,
      row.summary,
      row.court,
      row.bench,
      row.lawyer_name,
      row.experts,
      row.status,
    ]
      .filter(Boolean)
      .join(' ')
  );

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function fileBytes(env, key) {
  const obj = await env.FILES?.get?.(key);
  if (!obj) return null;
  return new Uint8Array(obj.arrayBuffer ? await obj.arrayBuffer() : await new Response(obj.body).arrayBuffer());
}

export async function nextArchiveNo(env, kind, year = new Date().getFullYear()) {
  // رقم حافظة عربي تسلسلي سنوي: ح-٢٠٢٦-٠٠٠١ بلا حروف لاتينية
  const next = (await maxSerial(env, 'arc_cases', 'archive_no', yearPatterns(year))) + 1;
  return arabicTagged('ح', year, next, 4);
}

const canRead = (perms) => Boolean(perms?.modules?.includes('archive'));

async function loadCase(env, id) {
  const row = await env.DB.prepare('SELECT * FROM arc_cases WHERE id = ?').bind(id).first();
  if (!row) return null;
  const [docs, events] = await Promise.all([
    env.DB.prepare('SELECT * FROM arc_documents WHERE arc_id = ? ORDER BY created_at ASC').bind(id).all(),
    env.DB.prepare('SELECT * FROM arc_events WHERE arc_id = ? ORDER BY happened_at DESC').bind(id).all(),
  ]);
  return {
    ...row,
    opponents: parseJson(row.opponents_json, []),
    documents: (docs.results || []).map((d) => ({ ...d, tags: d.tags ? String(d.tags).split('،').map((t) => t.trim()) : [] })),
    events: events.results || [],
  };
}

async function auditArc(env, user, arcId, action, refId = null) {
  await env.DB.prepare(
    `INSERT INTO arc_events (id, arc_id, kind, title, ref_id, happened_at, created_at) VALUES (?,?,?,?,?,?,?)`
  )
    .bind(uid(), arcId, 'audit', `${user.name || user.username || 'مستخدم'}: ${action}`, refId, stamp(), stamp())
    .run()
    .catch(() => {});
}

async function indexDocument(env, arcId, docId, body, pageCountHint = 0) {
  const pages = splitPages(body);
  const count = Math.max(pages.length, pageCountHint || 0, 0);
  await env.DB.prepare('DELETE FROM arc_pages WHERE doc_id = ?').bind(docId).run();
  await env.DB.prepare('DELETE FROM arc_fts WHERE doc_id = ?').bind(docId).run().catch(() => {});
  for (let i = 0; i < pages.length; i += 1) {
    const raw = String(pages[i] || '').trim();
    if (!raw) continue;
    const norm = tokensOf(raw).map(stemArabic).join(' ');
    const pageId = uid();
    await env.DB.prepare('INSERT INTO arc_pages (id, arc_id, doc_id, page_no, body, norm) VALUES (?,?,?,?,?,?)')
      .bind(pageId, arcId, docId, i + 1, raw, norm)
      .run();
    await env.DB.prepare(
      `INSERT INTO arc_fts (rowid, norm, page_id, doc_id, arc_id, page_no)
       SELECT rowid, ?, ?, ?, ?, ? FROM arc_pages WHERE id = ?`
    )
      .bind(norm, pageId, docId, arcId, i + 1, pageId)
      .run()
      .catch(() => {});
  }
  return Math.max(pages.filter((p) => String(p).trim()).length, count);
}

function markSnippet(raw, tokens) {
  const source = String(raw || '');
  let best = -1;
  let bestToken = '';
  for (const t of tokens) {
    const idx = normalizeArabic(source).indexOf(normalizeArabic(t.stem));
    if (idx >= 0 && (best < 0 || idx < best)) {
      best = idx;
      bestToken = t.stem;
    }
  }
  if (best < 0) return esc(source.slice(0, 220)) + (source.length > 220 ? '…' : '');
  const start = Math.max(0, best - 90);
  const slice = source.slice(start, start + 260);
  const words = slice.split(/\s+/);
  const marked = words
    .map((w) => {
      const nw = normalizeArabic(w);
      const hit = tokens.some((t) => {
        if (nw.includes(normalizeArabic(t.stem))) return true;
        const bare = nw.replace(/^و/, '');
        return similarity(bare, t.stem) >= 0.62;
      });
      return hit ? `<mark>${esc(w)}</mark>` : esc(w);
    })
    .join(' ');
  return `${start > 0 ? '…' : ''}${marked}${start + 260 < source.length ? '…' : ''}`;
}

/* ==================== البحث الفائق ==================== */
/** جلب صفوف بمعرّفاتها دفعة واحدة بدل استعلام لكل نتيجة */
async function rowsByIds(env, table, ids = []) {
  if (!ids.length) return [];
  try {
    const rows = await env.DB.prepare(`SELECT * FROM ${table} WHERE id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids)
      .all();
    return rows.results || [];
  } catch {
    return [];
  }
}

/** شكل النتيجة الواحد: تستخدمه ضربات الصفحات وضربات بيانات القضية */
function hitResult(arc, tokens, { doc = null, hit = null, page = null, matchField = 'نص الصفحة' } = {}) {
  const body = page?.body || doc?.ocr_text || arc.summary || arc.subject || arc.title;
  return {
    arc_id: arc.id,
    archive_no: arc.archive_no,
    title: arc.title,
    category: arc.category,
    archive_kind: arc.archive_kind,
    open_year: arc.open_year,
    client_name: arc.client_name,
    opponents: parseJson(arc.opponents_json, []),
    doc_id: doc?.id || '',
    doc_kind: doc?.doc_kind || '',
    doc_title: doc ? doc.title || doc.file_name : 'بيانات القضية',
    page_no: Number(hit?.page_no) || 0,
    match_field: matchField,
    snippet: markSnippet(body, tokens),
    score: Number(hit?.score ?? 1.5),
  };
}

/** ضربات الصفحات: FTS5 أولًا ثم بحث ضبابي بالجذور يتجاوز أخطاء الـOCR */
async function collectHits(env, tokens, limit) {
  const hits = new Map();
  const ftsQuery = tokens.map((t) => `"${t.stem.replace(/"/g, '')}"*`).join(' OR ');
  try {
    const rows = await env.DB.prepare(
      `SELECT page_id, doc_id, arc_id, page_no, bm25(arc_fts) AS rank
         FROM arc_fts WHERE arc_fts MATCH ? ORDER BY rank LIMIT ?`
    )
      .bind(ftsQuery, Math.max(limit * 6, 40))
      .all();
    for (const row of rows.results || []) {
      hits.set(`${row.doc_id}|${row.page_no}`, { ...row, score: -Number(row.rank || 0) });
    }
  } catch {
    /* بلا FTS5 نكمل بالبحث المرن أدناه */
  }
  if (hits.size >= limit) return hits;

  for (const t of tokens.slice(0, 3)) {
    const prefix = t.stem.slice(0, 2);
    if (prefix.length < 2) continue;
    let rows = [];
    try {
      const res = await env.DB.prepare(
        `SELECT id AS page_id, doc_id, arc_id, page_no, norm FROM arc_pages
          WHERE norm LIKE ? ORDER BY page_no ASC LIMIT 300`
      )
        .bind(`%${prefix}%`)
        .all();
      rows = res.results || [];
    } catch {
      rows = [];
    }
    for (const row of rows) {
      const words = String(row.norm || '').split(' ');
      const score = words.some((w) => similarity(w, t.stem) >= 0.62) ? 0.5 : words.some((w) => w.startsWith(t.stem)) ? 0.8 : 0;
      if (score) hits.set(`${row.doc_id}|${row.page_no}`, { ...row, score });
    }
  }
  return hits;
}

/** مطابقة بيانات القضية نفسها (الاسم/الرقم/الوسم/الملخص) */
async function findCaseMatches(env, rawQuery, { category = '', kind = '' } = {}) {
  const extra = [category ? 'AND category = ?' : '', kind ? 'AND archive_kind = ?' : ''].join(' ');
  try {
    const rows = await env.DB.prepare(
      `SELECT * FROM arc_cases WHERE search_text LIKE ? ${extra} ORDER BY updated_at DESC LIMIT 25`
    )
      .bind(`%${normalizeArabic(rawQuery)}%`, ...[category, kind].filter(Boolean))
      .all();
    return new Map((rows.results || []).map((row) => [row.id, row]));
  } catch {
    return new Map();
  }
}

/**
 * بحث موحّد داخل: أسماء الأطراف، أرقام القضايا والأرشيف، الوسوم، وملخص الحكم
 * ونص الصفحات المستخرج. يُرجع رقم الصفحة ومقتطفًا مُميّزًا، ويقيس الزمن فعليًا.
 */
export async function searchArchive(env, rawQuery, { limit = 20, category = '', kind = '' } = {}) {
  const started = Date.now();
  const tokens = queryTokens(rawQuery);
  const summaryTokens = tokens.map((t) => t.stem);
  if (!tokens.length) return { query: rawQuery, tokens: summaryTokens, total: 0, ms: Date.now() - started, results: [] };

  const hits = await collectHits(env, tokens, limit);
  const caseHits = await findCaseMatches(env, rawQuery, { category, kind });
  const pageHits = [...hits.values()].slice(0, 40);

  const [docRows, arcRows, pageRows] = await Promise.all([
    rowsByIds(env, 'arc_documents', [...new Set(pageHits.map((h) => h.doc_id))].slice(0, 60)),
    rowsByIds(env, 'arc_cases', [...new Set([...pageHits.map((h) => h.arc_id), ...caseHits.keys()])].slice(0, 60)),
    rowsByIds(env, 'arc_pages', [...new Set(pageHits.map((h) => h.page_id))]),
  ]);
  const docs = new Map(docRows.map((d) => [d.id, d]));
  const cases = new Map(arcRows.map((c) => [c.id, c]));
  const pages = new Map(pageRows.map((p) => [p.id, p]));

  const results = [];
  for (const hit of pageHits) {
    const doc = docs.get(hit.doc_id);
    const arc = cases.get(hit.arc_id);
    if (!doc || !arc) continue;
    if (category && arc.category !== category) continue;
    if (kind && arc.archive_kind !== kind) continue;
    results.push(hitResult(arc, tokens, { doc, hit, page: pages.get(hit.page_id) }));
  }
  for (const arc of caseHits.values()) {
    if (results.some((r) => r.arc_id === arc.id)) continue;
    results.push(hitResult(arc, tokens, { matchField: 'بيانات الأرشيف' }));
  }
  results.sort((a, b) => b.score - a.score);

  return { query: rawQuery, tokens: summaryTokens, total: results.length, ms: Date.now() - started, results: results.slice(0, limit) };
}

/* ==================== الاقتراح الذكي للسوابق ==================== */
export async function similarArchive(env, { query = '', arcId = '', limit = 6 } = {}) {
  let seed = query;
  let category = '';
  if (arcId) {
    const row = await env.DB.prepare('SELECT * FROM arc_cases WHERE id = ?').bind(arcId).first();
    if (row) {
      seed = [row.title, row.subject, row.summary, row.tags, row.category].filter(Boolean).join(' ');
      category = row.category;
    }
  }
  if (!tokensOf(seed).length) return { items: [], ms: 0, seed };

  const found = await searchArchive(env, seed, { limit: limit * 5 });
  const candidates = await rowsByIds(
    env,
    'arc_cases',
    [...new Set(found.results.map((r) => r.arc_id).filter((id) => id && id !== arcId))].slice(0, limit * 5)
  );
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const seen = new Set([arcId]);
  const items = [];
  for (const r of found.results) {
    if (items.length >= limit) break;
    if (seen.has(r.arc_id)) continue;
    const arc = byId.get(r.arc_id);
    if (!arc) continue;
    if (category && arc.category !== category) continue;
    seen.add(r.arc_id);
    items.push({
      ...r,
      year: arc.open_year || null,
      status: arc.status || '',
      court: arc.court || '',
      citation: [arc.archive_no, arc.court, arc.open_year].filter(Boolean).join(' — '),
      insert_text:
        (arc.summary || '').trim() ||
        `نقتبس من الأرشيف رقم ${arc.archive_no} (${arc.title}) ما قرّره ${arc.court || 'القضاء'} بتاريخ ${
          arc.judgment_date || '...'
        }: ${String(r.snippet || '').replace(/<\/?mark>/g, '')}`,
    });
  }
  return { items, ms: found.ms, seed };
}

/* ==================== الترويسة والغلاف والطباعة ==================== */
const PRINT_CSS = `
  * { box-sizing: border-box; }
  body { margin:0; padding:18px; font-family:"Amiri","Segoe UI",Tahoma,sans-serif; background:#f4f1ea; color:#14232b; }
  .sheet { background:#fff; width:210mm; min-height:290mm; margin:0 auto 16px; padding:16mm; position:relative; box-shadow:0 6px 24px rgba(0,0,0,.08); }
  .lh { display:flex; align-items:center; gap:14px; justify-content:space-between; }
  .lh-logo { height:64px; width:auto; }
  .lh-name { margin:0; font-size:21px; color:#0f3b33; }
  .lh-sub { font-size:12px; color:#6b7a72; }
  .lh-contact { font-size:11px; color:#33413a; text-align:left; direction:ltr; }
  .gold-rule { height:3px; background:linear-gradient(90deg,#c1a24e,#0f3b33); margin:10px 0 16px; }
  .doc-foot { position:absolute; bottom:10mm; right:16mm; left:16mm; font-size:10px; color:#7a847e; border-top:1px solid #e2ded2; padding-top:6px; text-align:center; }
  h1 { font-size:20px; margin:6px 0 14px; }
  h2 { font-size:15px; margin:16px 0 6px; color:#0f3b33; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th, td { border:1px solid #d8d2c2; padding:6px 8px; text-align:right; vertical-align:top; }
  th { background:#f6f2e6; }
  .muted { color:#7a847e; }
  .small { font-size:11px; }
  .cover-no { font-size:30px; letter-spacing:1px; color:#0f3b33; font-weight:700; direction:ltr; text-align:center; }
  .qr { display:flex; justify-content:center; margin:10px 0; }
  .qr svg { width:150px; height:150px; }
  .barcode { font-family:monospace; letter-spacing:4px; text-align:center; font-size:18px; }
  .actions { text-align:center; margin:10px auto 18px; }
  .actions button { padding:8px 18px; border-radius:8px; border:1px solid #0f3b33; background:#0f3b33; color:#fff; cursor:pointer; }
  .wm::before { content:attr(data-wm); position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
    transform:rotate(-32deg); font-size:38px; color:rgba(15,59,51,.10); font-weight:700; pointer-events:none; z-index:5; white-space:nowrap; }
  .doc-frame { width:100%; height:240mm; border:1px solid #e2ded2; }
  .page-img { width:100%; display:block; border:1px solid #e2ded2; margin-bottom:10px; }
  @media print { body { background:#fff; padding:0; } .sheet { box-shadow:none; margin:0; width:auto; min-height:auto; } .actions { display:none; } @page { size:A4; margin:12mm; } }
`;

async function qrSvg(value) {
  try {
    const { default: QRCode } = await import('qrcode');
    return await QRCode.toString(value, { type: 'svg', margin: 1, width: 150, errorCorrectionLevel: 'M' });
  } catch {
    return '';
  }
}

const pageShell = (office, title, body) => `<!doctype html><html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${PRINT_CSS}${sheetStyles({ office })}</style></head>
<body>${body}${letterheadFooter(office)}</body></html>`;

async function printCover(env, arc) {
  const office = await readOffice(env);
  const qr = await qrSvg(`${arc.archive_no}|${arc.title}`);
  const parties = (arc.opponents || []).map((o) => `${esc(o.name)}${o.role ? ` (${esc(o.role)})` : ''}`).join('، ') || '—';
  const docs = arc.documents
    .map(
      (d, i) =>
        `<tr><td>${i + 1}</td><td>${esc(d.doc_kind)}</td><td>${esc(d.title || d.file_name || '')}</td><td class="small">${esc(
          String(d.sha256 || '').slice(0, 16)
        )}…</td></tr>`
    )
    .join('');
  const body = `<div class="actions"><button onclick="window.print()">طباعة الغلاف</button></div>
  <div class="sheet">
    ${letterheadHeader(office)}
    <h1>غلاف ملف أرشيف — ${esc(ARCHIVE_KIND_LABELS[arc.archive_kind] || arc.archive_kind)}</h1>
    <div class="qr">${qr || '<div class="barcode">' + esc(arc.archive_no) + '</div>'}</div>
    <div class="cover-no">${esc(arc.archive_no)}</div>
    <p class="muted small" style="text-align:center">${esc(arc.sha_label || 'امسح الرمز للوصول إلى الملف داخل المنظومة')}</p>
    <table>
      <tr><th>عنوان القضية</th><td>${esc(arc.title)}</td></tr>
      <tr><th>رقم القضية بالمحكمة</th><td>${esc(arc.court_case_no || '—')}</td></tr>
      <tr><th>التصنيف</th><td>${esc(arc.category)}</td></tr>
      <tr><th>الموكل</th><td>${esc(arc.client_name)}${arc.client_role ? ` (${esc(arc.client_role)})` : ''}</td></tr>
      <tr><th>الخصم والأطراف</th><td>${parties}</td></tr>
      <tr><th>المحكمة / الجهة</th><td>${esc(arc.court || '—')}${arc.stage ? ` — ${esc(arc.stage)}` : ''}</td></tr>
      <tr><th>الحالة</th><td>${esc(arc.status || '—')}</td></tr>
      <tr><th>سنة الفتح</th><td>${esc(arc.open_year || '—')}</td></tr>
      <tr><th>الوسوم</th><td>${esc(arc.tags || '—')}</td></tr>
    </table>
    <h2>محتويات الملف (${arc.documents.length} مستند)</h2>
    <table><thead><tr><th>#</th><th>النوع</th><th>العنوان</th><th>البصمة</th></tr></thead><tbody>${
      docs || '<tr><td colspan="4">لا مستندات</td></tr>'
    }</tbody></table>
    <p class="small muted" style="margin-top:18px">حُرّر هذا الغلاف بتاريخ ${esc(today())} — ويُلصق على الملف الورقي ويُربط بمسح رمزه.</p>
  </div>`;
  return pageShell(office, `غلاف ${arc.archive_no}`, body);
}

async function printDocument(env, arc, doc, pagesParam) {
  const office = await readOffice(env);
  const watermark = `صورة طبق الأصل — أرشيف ${office.name}`;
  const isImage = String(doc.mime || '').startsWith('image/');
  const fileUrl = `/api/files/${String(doc.file_key).split('/').map(encodeURIComponent).join('/')}`;
  const range = String(pagesParam || '').trim();
  const viewer = isImage
    ? `<img class="page-img" src="${fileUrl}" alt="صفحة">`
    : `<iframe class="doc-frame" src="${fileUrl}#page=${esc(range || '1')}&toolbar=0" title="مستند"></iframe>`;
  const body = `<div class="actions"><button onclick="window.print()">طباعة بعلامة مائية</button></div>
  <div class="sheet wm" data-wm="${esc(watermark)}">
    ${letterheadHeader(office)}
    <h1>${esc(doc.title || doc.file_name || doc.doc_kind)}</h1>
    <p class="small muted">${esc(arc.archive_no)} · ${esc(arc.title)} · ${esc(doc.doc_kind)}${
      range ? ` · الصفحات: ${esc(range)}` : ''
    } · بصمة SHA-256: <span dir="ltr">${esc(String(doc.sha256).slice(0, 24))}…</span></p>
    ${viewer}
    <p class="small muted">طُبعت من أرشيف ${esc(office.name)} بتاريخ ${esc(today())} — نسخة مقيّدة لا تُعتمد إلا بمطابقة البصمة في السجل.</p>
  </div>`;
  return pageShell(office, `طباعة ${arc.archive_no}`, body);
}

/**
 * ينشئ مجلد أرشيف للقضية (مرة واحدة) ويربط مستنداتها ومحاضر جلساتها.
 * يُستدعى تلقائيًا عند إنشاء القضية/تحديثها وعند الرفع الميداني.
 */
export async function syncCaseToArchive(env, user, caseId) {
  const row = await env.DB.prepare(
      `SELECT c.*, cl.name AS client_name FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id WHERE c.id = ?`
    )
      .bind(caseId)
      .first();
    if (!row) return { error: 'القضية غير موجودة', status: 404 };
    const year = Number(String(row.opened_at || row.created_at || '').slice(0, 4)) || new Date().getFullYear();
    if (
      row.assigned_lawyer_id &&
      (user.role === 'lawyer' || user.role === 'trainee') &&
      row.assigned_lawyer_id !== user.id
    ) {
      return { error: 'القضية غير مسندة إليك', status: 403 };
    }
    let arc = await env.DB.prepare('SELECT * FROM arc_cases WHERE source_case_id = ?').bind(caseId).first();
    if (!arc) {
      const id = uid();
      const archiveNo = await nextArchiveNo(env, 'ساري', year);
      const fields = {
        title: row.subject || row.case_number || 'قضية',
        subject: row.subject || '',
        category: EST_CATEGORY[row.case_type] || 'مدني',
        client_name: row.client_name || 'موكل',
        opponents: row.opponent_name ? [{ name: row.opponent_name, role: 'مدعى عليه' }] : [{ name: 'غير محدد', role: '' }],
        tags: row.case_type || '',
        court: row.court || '',
        open_year: year,
        summary: '',
        status: '',
        archive_no: archiveNo,
      };
      await env.DB.prepare(
        `INSERT INTO arc_cases (id, archive_no, archive_kind, court_case_no, title, subject, category, open_year,
          client_name, client_role, opponents_json, lawyer_id, lawyer_name, court, status, summary, tags, source_case_id,
          created_by, created_at, updated_at, locked, search_text)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`
      )
        .bind(
          id,
          archiveNo,
          'ساري',
          row.case_number || '',
          fields.title,
          fields.subject,
          fields.category,
          year,
          fields.client_name,
          'مدعي',
          JSON.stringify(fields.opponents),
          row.assigned_lawyer_id || '',
          '',
          fields.court,
          '',
          '',
          fields.tags,
          caseId,
          user.id,
          stamp(),
          stamp(),
          caseSearchText(fields)
        )
        .run();
      arc = { id, archive_no: archiveNo };
      await auditArc(env, user, id, 'فتح مجلد أرشيف تلقائي للقضية');
    }

    /* ربط مستندات القضية والجلسات بالمجلد دون تكرار (بالبصمة) */
    const linked = [];
    const docs = await env.DB.prepare(
      `SELECT id, title, file_key, file_name, mime, size, file_hash, created_at FROM case_documents WHERE case_id = ?`
    )
      .bind(caseId)
      .all();
    for (const d of docs.results || []) {
      if (!d.file_key) continue;
      const exists = await env.DB.prepare('SELECT id FROM arc_documents WHERE arc_id = ? AND file_key = ?')
        .bind(arc.id, d.file_key)
        .first();
      if (exists) continue;
      const created = await addDocument(env, user, arc.id, {
        file_key: d.file_key,
        doc_kind: d.title || 'مستند قضية',
        title: d.title,
        file_name: d.file_name,
        mime: d.mime,
        size: d.size,
        pages: 1,
        ocr_text: '',
        ocr_status: 'pending',
        tags: '',
        upload_source: 'sync',
      });
      if (created) linked.push(created.id);
    }
    const hearings = await env.DB.prepare(
      `SELECT id, date, minutes_key, minutes_name, minutes_mime, minutes_uploaded_at FROM hearings WHERE case_id = ? AND minutes_key IS NOT NULL`
    )
      .bind(caseId)
      .all();
    for (const h of hearings.results || []) {
      const exists = await env.DB.prepare('SELECT id FROM arc_documents WHERE arc_id = ? AND file_key = ?')
        .bind(arc.id, h.minutes_key)
        .first();
      if (exists) continue;
      const created = await addDocument(env, user, arc.id, {
        file_key: h.minutes_key,
        doc_kind: 'محضر جلسة',
        title: `محضر الجلسة ${h.date || ''}`.trim(),
        file_name: h.minutes_name,
        mime: h.minutes_mime,
        pages: 1,
        ocr_text: '',
        ocr_status: 'pending',
        tags: '',
        upload_source: 'sync',
      });
      if (created) linked.push(created.id);
    }
  return { arc_id: arc.id, archive_no: arc.archive_no, linked: linked.length, case: await loadCase(env, arc.id) };
}

/**
 * قراءة ضوئية لملف في المخزن (صورة أو PDF) — تُستخدم في الأرشيف والتوثيق.
 * تعيد النص والصفحات بلا كتابة في قاعدة البيانات.
 */
export async function recognizeStoredFile(env, { fileKey, mime, fileName } = {}) {
  const isPdf = isPdfDoc(mime, fileName);
  if (!isImageDoc(mime) && !isPdf) {
    const error = new Error('القراءة الضوئية متاحة للصور وملفات PDF الممسوحة فقط');
    error.status = 422;
    throw error;
  }
  const bytes = await fileBytes(env, fileKey);
  if (!bytes) {
    const error = new Error('ملف المستند غير موجود في المخزن');
    error.status = 404;
    throw error;
  }
  let pdf = null;
  if (isPdf) {
    pdf = await pdfPagesToImages(bytes, {
      maxPages: Math.max(1, num(serverEnv('WHB_OCR_PDF_MAX_PAGES'), 100)),
      dpi: Math.max(96, Math.min(400, num(serverEnv('WHB_OCR_PDF_DPI'), 200))),
    });
    if (!pdf.images.length) {
      const error = new Error('ملف PDF بلا صفحات قابلة للقراءة');
      error.status = 422;
      throw error;
    }
  }
  let worker;
  try {
    const tesseract = await loadTesseract();
    worker = await tesseract.createWorker('ara', 1, {
      langPath: serverEnv('WHB_OCR_LANG_PATH') || undefined,
      cachePath: serverEnv('WHB_OCR_CACHE') || undefined,
      gzip: false,
    });
    const parts = [];
    const inputs = pdf ? pdf.images : [bytes];
    for (const input of inputs) {
      try {
        const prepared = pdf ? input : await preprocessScan(input);
        const result = await worker.recognize(Buffer.from(prepared));
        parts.push(String(result?.data?.text || '').trim());
      } catch {
        parts.push('');
      }
    }
    return {
      text: parts.join('\n\f\n').trim(),
      pages: pdf ? pdf.rendered : 1,
      pdf: Boolean(pdf),
    };
  } finally {
    await worker?.terminate?.().catch?.(() => {});
  }
}

/** نسخة صامتة للمزامنة التلقائية — لا تُفشل حفظ القضية */
export async function ensureArcFolder(env, user, caseId) {
  try {
    return await syncCaseToArchive(env, user, caseId);
  } catch {
    return null;
  }
}

/* ==================== أرشفة ملفات القسمة والتركات والتحكيم ==================== */

const arcSchemaReady = new WeakSet();
async function readyArcSchema(env) {
  if (!env?.DB) return;
  if (arcSchemaReady.has(env.DB)) return;
  await ensureArcSchema(env);
  arcSchemaReady.add(env.DB);
}

/**
 * ينشئ/يحدّث مجلد أرشيف لملف من وحدة مستقلة (قسمة/تركة أو تحكيم) ويربط مستنداته
 * وحوافظه ومحاضره مرة واحدة بلا تكرار (بمفتاح الملف في المخزن).
 * يُستدعى تلقائيًا بعد أي تعديل على ملف القسمة أو التحكيم.
 */
async function syncModuleFolder(env, user, spec) {
  await readyArcSchema(env);
  const sourceKey = `${spec.source}:${spec.caseId}`;
  const year = Number(String(spec.opened_at || '').slice(0, 4)) || new Date().getFullYear();
  const opponents = (spec.opponents || [])
    .map((o) => ({ name: text(o?.name, 200), role: text(o?.role, 60) }))
    .filter((o) => o.name)
    .slice(0, 40);
  if (!opponents.length) opponents.push({ name: 'غير محدد', role: '' });
  const fields = {
    title: text(spec.title, 300) || 'ملف',
    subject: text(spec.subject, 500),
    category: CASE_CATEGORIES.includes(spec.category) ? spec.category : 'مدني',
    open_year: Math.min(2100, Math.max(1900, year)),
    client_name: text(spec.client_name, 200) || 'غير محدد',
    client_role: CLIENT_ROLES.includes(spec.client_role) ? spec.client_role : '',
    court: text(spec.court, 200),
    stage: STAGES.includes(spec.stage) ? spec.stage : '',
    status: text(spec.status, 200),
    summary: text(spec.summary, 900),
    tags: text(spec.tags, 400),
  };
  const searchText = caseSearchText({ ...fields, opponents, archive_no: '' });
  const now = stamp();
  let arc = await env.DB.prepare('SELECT * FROM arc_cases WHERE source_case_id = ?').bind(sourceKey).first();
  let created = false;
  if (arc) {
    if (!arc.locked) {
      await env.DB.prepare(
        `UPDATE arc_cases SET title=?, subject=?, category=?, open_year=?, client_name=?, client_role=?, opponents_json=?,
           court=?, stage=?, status=?, summary=?, tags=?, search_text=?, updated_at=? WHERE id=?`
      )
        .bind(
          fields.title,
          fields.subject,
          fields.category,
          fields.open_year,
          fields.client_name,
          fields.client_role,
          JSON.stringify(opponents),
          fields.court,
          fields.stage,
          fields.status,
          fields.summary,
          fields.tags,
          searchText,
          now,
          arc.id
        )
        .run();
    }
  } else {
    const id = uid();
    const archiveNo = await nextArchiveNo(env, 'ساري', fields.open_year);
    await env.DB.prepare(
      `INSERT INTO arc_cases (id, archive_no, archive_kind, court_case_no, title, subject, category, open_year,
        client_name, client_role, opponents_json, lawyer_id, lawyer_name, court, bench, experts, stage, status,
        judgment_date, summary, tags, source_case_id, created_by, created_at, updated_at, locked, search_text)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`
    )
      .bind(
        id,
        archiveNo,
        'ساري',
        text(spec.court_case_no, 120),
        fields.title,
        fields.subject,
        fields.category,
        fields.open_year,
        fields.client_name,
        fields.client_role,
        JSON.stringify(opponents),
        text(spec.lawyer_id, 60),
        text(spec.lawyer_name, 200),
        fields.court,
        '',
        '',
        fields.stage,
        fields.status,
        '',
        fields.summary,
        fields.tags,
        sourceKey,
        user.id,
        now,
        now,
        searchText
      )
      .run();
    arc = { id, archive_no: archiveNo };
    created = true;
    await auditArc(env, user, id, spec.audit_title || 'فتح مجلد أرشيف تلقائي');
  }

  const linked = [];
  for (const doc of spec.docs || []) {
    const fileKey = text(doc?.file_key, 300);
    if (!fileKey) continue;
    const exists = await env.DB.prepare('SELECT id FROM arc_documents WHERE arc_id = ? AND file_key = ?')
      .bind(arc.id, fileKey)
      .first();
    if (exists) continue;
    try {
      const stored = await addDocument(env, user, arc.id, {
        file_key: fileKey,
        doc_kind: DOC_KINDS.includes(doc.doc_kind) ? doc.doc_kind : 'أخرى',
        title: text(doc.title, 200),
        file_name: text(doc.file_name, 200),
        mime: text(doc.mime, 120),
        size: num(doc.size, 0),
        tags: text(doc.tags, 300),
        upload_source: spec.source,
      });
      if (stored) linked.push(stored.id);
    } catch {
      /* ملف مرفوع بلا كائن في المخزن — يُتجاوز ولا يُفشل المزامنة */
    }
  }
  return { arc_id: arc.id, archive_no: arc.archive_no, created, linked: linked.length };
}

/** أرشفة ملف قسمة/تركة مع حوافظه ومحاضره ووثائقه */
export async function syncEstateToArchive(env, user, caseId) {
  const row = await env.DB.prepare('SELECT * FROM est_cases WHERE id = ?').bind(caseId).first();
  if (!row) return { error: 'ملف القسمة غير موجود', status: 404 };
  const [heirs, sessions, exhibits, liabilities, survey, distributions, fieldReports] = await Promise.all([
    env.DB.prepare('SELECT name, relation FROM est_heirs WHERE case_id = ? ORDER BY heir_seq ASC').bind(caseId).all(),
    env.DB.prepare('SELECT seq, minute_no, session_date, minutes_file_key, minutes_file_name FROM est_sessions WHERE case_id = ? ORDER BY seq ASC').bind(caseId).all(),
    env.DB.prepare('SELECT ref_code, doc_type, title, file_key, file_name, mime, size FROM est_exhibits WHERE case_id = ? ORDER BY session_seq ASC, ref_code ASC').bind(caseId).all(),
    env.DB.prepare('SELECT title, receipt_file_key, receipt_file_name FROM est_liabilities WHERE case_id = ?').bind(caseId).all(),
    env.DB.prepare('SELECT surveyor, report_file_key, report_file_name, map_file_key, map_file_name FROM est_survey_data WHERE case_id = ?').bind(caseId).all(),
    env.DB.prepare('SELECT kind, title, signed_file_key, signed_file_name FROM est_distributions WHERE case_id = ?').bind(caseId).all(),
    /* نسخ PDF المولّدة تلقائيًا لتقارير الميدان (تثمين/مسح) */
    env.DB.prepare(
      'SELECT kind, status, pdf_key, pdf_sha256, pdf_size, pdf_version FROM est_field_reports WHERE case_id = ? AND pdf_key IS NOT NULL'
    )
      .bind(caseId)
      .all()
      .catch(() => ({ results: [] })),
  ]);
  /* إعادة الحفظ تستبدل النسخة المؤرشفة: يبقى أحدث PDF لكل تقرير دون تكديس نسخ قديمة */
  const pdfKeys = new Set((fieldReports.results || []).map((r) => r.pdf_key).filter(Boolean));
  try {
    const arc = await env.DB.prepare('SELECT id FROM arc_cases WHERE source_case_id = ?').bind(`est:${caseId}`).first();
    if (arc) {
      const old = await env.DB.prepare(
        'SELECT id, file_key FROM arc_documents WHERE arc_id = ? AND (file_key LIKE ? OR file_key LIKE ?)'
      )
        .bind(arc.id, `prints/est/${caseId}/valuation-%`, `prints/est/${caseId}/survey-%`)
        .all();
      for (const d of old.results || []) {
        if (pdfKeys.has(d.file_key)) continue;
        await env.DB.prepare('DELETE FROM arc_documents WHERE id = ?').bind(d.id).run();
      }
    }
  } catch {
    /* وحدة الأرشيف غير مهيأة بعد — تتولى المزامنة إنشاءها */
  }
  const docs = [
    { file_key: row.proof_file_key, file_name: row.proof_file_name, doc_kind: 'بصيرة ملكية', title: 'حصر الورثة', tags: 'قسمة تركة' },
    { file_key: row.commission_file_key, file_name: row.commission_file_name, doc_kind: 'أخرى', title: 'صورة التكليف', tags: 'قسمة تركة' },
  ];
  for (const s of sessions.results || []) {
    docs.push({
      file_key: s.minutes_file_key,
      file_name: s.minutes_file_name,
      doc_kind: 'محضر جلسة',
      title: `محضر جلسة ${s.minute_no || s.seq || ''}${s.session_date ? ` — ${s.session_date}` : ''}`.trim(),
      tags: 'محضر قسمة',
    });
  }
  for (const x of exhibits.results || []) {
    docs.push({
      file_key: x.file_key,
      file_name: x.file_name,
      mime: x.mime,
      size: x.size,
      doc_kind: 'أخرى',
      title: `${x.ref_code || ''} — ${x.title || 'حافظة'}`.trim(),
      tags: `${x.doc_type || 'حافظة'} • حافظة وارث`,
    });
  }
  for (const l of liabilities.results || []) {
    docs.push({ file_key: l.receipt_file_key, file_name: l.receipt_file_name, doc_kind: 'أخرى', title: `سند ${l.title || ''}`.trim(), tags: 'خصوم التركة' });
  }
  for (const sv of survey.results || []) {
    docs.push({ file_key: sv.report_file_key, file_name: sv.report_file_name, doc_kind: 'تقرير خبير', title: `تقرير مسح${sv.surveyor ? ` — ${sv.surveyor}` : ''}`, tags: 'مسح' });
    docs.push({ file_key: sv.map_file_key, file_name: sv.map_file_name, doc_kind: 'أخرى', title: 'خريطة مسح', tags: 'مسح' });
  }
  for (const d of distributions.results || []) {
    docs.push({ file_key: d.signed_file_key, file_name: d.signed_file_name, doc_kind: 'فصل فرز وقسمة', title: d.title || `فرز ${d.kind || ''}`.trim(), tags: 'فرز وقسمة' });
  }
  /* تقرير التثمين PDF يُربط تلقائيًا بمستندات الملف بمجرد حفظه */
  for (const r of fieldReports.results || []) {
    docs.push({
      file_key: r.pdf_key,
      file_name: `WHB-${row.case_no}-${r.kind}-v${r.pdf_version || 1}.pdf`,
      mime: 'application/pdf',
      size: r.pdf_size || 0,
      doc_kind: 'تقرير خبير',
      title: r.kind === 'valuation' ? 'تقرير التثمين العقاري' : 'تقرير المسح الميداني والحصر المساحي',
      tags: `${r.kind === 'valuation' ? 'تثمين' : 'مسح'} • PDF مؤرشف`,
    });
  }
  const heirRows = heirs.results || [];
  return syncModuleFolder(env, user, {
    source: 'est',
    caseId,
    court_case_no: row.case_no,
    opened_at: row.opened_at,
    title: `قسمة وتركة ${row.deceased_name}`.trim(),
    subject: row.subject,
    category: 'قسمة وتركات',
    client_name: `ورثة ${row.deceased_name}`.trim(),
    client_role: 'وريث',
    court: '',
    stage: 'قسمة فرز شرعي',
    status: row.status,
    summary: `${row.subject || 'قسمة تركة'} — المورث ${row.deceased_name} — ${heirRows.length} وارثًا — الحالة: ${row.status || 'قيد الحصر'}`,
    tags: ['قسمة', 'تركة', row.case_no, row.school].filter(Boolean).join(' '),
    opponents: heirRows.map((h) => ({ name: h.name, role: 'وريث' })),
    docs,
    audit_title: `فتح مجلد أرشيف تلقائي لملف القسمة ${row.case_no}`,
  });
}

/** أرشفة ملف تحكيم مع اتفاقه وحوافظه ومحاضره وحكمه */
export async function syncArbToArchive(env, user, caseId) {
  const row = await env.DB.prepare('SELECT * FROM arb_cases WHERE id = ?').bind(caseId).first();
  if (!row) return { error: 'ملف التحكيم غير موجود', status: 404 };
  const [parties, sessions, exhibits, awards, post] = await Promise.all([
    env.DB.prepare('SELECT side, sort_order, name FROM arb_parties WHERE case_id = ? ORDER BY sort_order ASC').bind(caseId).all(),
    env.DB.prepare('SELECT seq, minute_no, session_date, minutes_file_key, minutes_file_name FROM arb_sessions WHERE case_id = ? ORDER BY seq ASC').bind(caseId).all(),
    env.DB.prepare('SELECT ref_code, doc_type, title, file_key, file_name, mime, size FROM arb_exhibits WHERE case_id = ? ORDER BY session_seq ASC, ref_code ASC').bind(caseId).all(),
    env.DB.prepare('SELECT award_no, status, signed_file_key, signed_file_name FROM arb_awards WHERE case_id = ?').bind(caseId).first(),
    env.DB.prepare('SELECT delivery_receipt_key, delivery_receipt_name, deposit_receipt_key, deposit_receipt_name FROM arb_post_award WHERE case_id = ?').bind(caseId).first(),
  ]);
  const docs = [
    { file_key: row.agreement_file_key, file_name: row.agreement_file_name, doc_kind: 'أخرى', title: 'اتفاق التحكيم', tags: 'اتفاق تحكيم' },
  ];
  for (const s of sessions.results || []) {
    docs.push({
      file_key: s.minutes_file_key,
      file_name: s.minutes_file_name,
      doc_kind: 'محضر جلسة',
      title: `محضر جلسة تحكيم ${s.minute_no || s.seq || ''}${s.session_date ? ` — ${s.session_date}` : ''}`.trim(),
      tags: 'محضر تحكيم',
    });
  }
  for (const x of exhibits.results || []) {
    docs.push({
      file_key: x.file_key,
      file_name: x.file_name,
      mime: x.mime,
      size: x.size,
      doc_kind: 'أخرى',
      title: `${x.ref_code || ''} — ${x.title || 'حافظة'}`.trim(),
      tags: `${x.doc_type || 'حافظة'} • حافظة تحكيم`,
    });
  }
  if (awards) docs.push({ file_key: awards.signed_file_key, file_name: awards.signed_file_name, doc_kind: 'حكم قضائي نهائي', title: `حكم التحكيم ${awards.award_no || ''}`.trim(), tags: 'حكم تحكيم' });
  if (post) {
    docs.push({ file_key: post.delivery_receipt_key, file_name: post.delivery_receipt_name, doc_kind: 'أخرى', title: 'محضر تسليم الحكم', tags: 'إيداع' });
    docs.push({ file_key: post.deposit_receipt_key, file_name: post.deposit_receipt_name, doc_kind: 'أخرى', title: 'إيصال الإيداع', tags: 'إيداع' });
  }
  const partyRows = parties.results || [];
  const claimants = partyRows.filter((p) => p.side === 'CL');
  const respondents = partyRows.filter((p) => p.side !== 'CL');
  return syncModuleFolder(env, user, {
    source: 'arb',
    caseId,
    court_case_no: row.case_no,
    opened_at: row.opened_at,
    title: `تحكيم — ${row.subject}`.trim(),
    subject: row.subject,
    category: 'تحكيم',
    client_name: claimants.map((p) => p.name).join('، ') || 'المحتكم',
    client_role: 'محكم له',
    court: 'هيئة التحكيم',
    stage: 'لجنة تحكيم',
    status: row.status,
    summary: `${row.subject || 'نزاع تحكيمي'} — ${claimants.length} محتكم و${respondents.length} محتكم ضدهم — ${row.tribunal_type || 'محكم فرد'} — الحالة: ${row.status || 'قيد التداول'}`,
    tags: ['تحكيم', row.case_no, row.tribunal_type, row.status].filter(Boolean).join(' '),
    opponents: respondents.map((p) => ({ name: p.name, role: 'محكم عليه' })),
    docs,
    lawyer_id: row.created_by,
    audit_title: `فتح مجلد أرشيف تلقائي لملف التحكيم ${row.case_no}`,
  });
}

/** نسختان صامتتان للربط التلقائي — لا تُفشلان حفظ الملف */
export async function ensureEstateArcFolder(env, user, caseId) {
  try {
    return await syncEstateToArchive(env, user, caseId);
  } catch {
    return null;
  }
}

export async function ensureArbArcFolder(env, user, caseId) {
  try {
    return await syncArbToArchive(env, user, caseId);
  } catch {
    return null;
  }
}

/* ---------- الواجهتان القديمتان: المواريث والتحكيم (جداول 2024) ---------- */

const LEGACY_DOC_KIND = (category) => {
  const c = String(category || '');
  if (/محضر/.test(c)) return 'محضر جلسة';
  if (/حصر|بصيرة/.test(c)) return 'بصيرة ملكية';
  if (/خبير|تقرير/.test(c)) return 'تقرير خبير';
  if (/حكم/.test(c)) return 'حكم قضائي نهائي';
  if (/فرز|قسمة/.test(c)) return 'فصل فرز وقسمة';
  if (/عريضة|دعوى/.test(c)) return 'عريضة دعوى';
  return 'أخرى';
};

/** أرشفة ملف ميراث من الواجهة القديمة (/estates/legacy) مع مستنداته */
export async function syncLegacyEstateToArchive(env, user, estateId) {
  const row = await env.DB.prepare('SELECT * FROM estate_cases WHERE id = ?').bind(estateId).first();
  if (!row) return { error: 'ملف الميراث غير موجود', status: 404 };
  const [heirs, documents] = await Promise.all([
    env.DB.prepare('SELECT name, relation FROM estate_heirs WHERE estate_id = ? ORDER BY sort_order ASC').bind(estateId).all(),
    env.DB.prepare('SELECT category, title, file_key, file_name, mime, size FROM estate_documents WHERE estate_id = ? ORDER BY created_at ASC').bind(estateId).all(),
  ]);
  const docs = (documents.results || []).map((d) => ({
    file_key: d.file_key,
    file_name: d.file_name,
    mime: d.mime,
    size: d.size,
    doc_kind: LEGACY_DOC_KIND(d.category),
    title: d.title || d.category,
    tags: d.category,
  }));
  const heirRows = heirs.results || [];
  return syncModuleFolder(env, user, {
    source: 'estate',
    caseId: estateId,
    court_case_no: row.ref,
    opened_at: row.created_at,
    title: `قسمة وتركة ${row.deceased_name}`.trim(),
    subject: row.division_basis || row.notes || `تركة ${row.deceased_name}`,
    category: 'قسمة وتركات',
    client_name: `ورثة ${row.deceased_name}`.trim(),
    client_role: 'وريث',
    court: row.court || '',
    stage: 'قسمة فرز شرعي',
    status: row.status,
    summary: `تركة ${row.deceased_name} — ${heirRows.length} وارثًا — ${row.authority_type || 'اختيار رضائي'} — الحالة: ${row.status || 'قيد الحصر'}`,
    tags: ['قسمة', 'تركة', row.ref].filter(Boolean).join(' '),
    opponents: heirRows.map((h) => ({ name: h.name, role: 'وريث' })),
    docs,
    audit_title: `فتح مجلد أرشيف تلقائي لملف الميراث ${row.ref || ''}`.trim(),
  });
}

/** أرشفة ملف تحكيم من الواجهة القديمة (/arbitration/legacy) مع اتفاقه ومستنداته وحكمه */
export async function syncLegacyArbToArchive(env, user, arbId) {
  const row = await env.DB.prepare('SELECT * FROM arbitration_cases WHERE id = ?').bind(arbId).first();
  if (!row) return { error: 'ملف التحكيم غير موجود', status: 404 };
  const parties = parseJson(row.parties_json, []);
  const docsJson = parseJson(row.docs_json, []);
  const agreement = parseJson(row.agreement_json, {});
  const award = parseJson(row.award_json, null) || {};
  const docs = docsJson
    .filter((d) => d && d.file_key)
    .map((d) => ({
      file_key: d.file_key,
      file_name: d.file_name,
      mime: d.mime,
      size: d.size,
      doc_kind: LEGACY_DOC_KIND(d.category),
      title: d.title || d.category || 'مستند تحكيم',
      tags: d.category || 'مستند تحكيم',
    }));
  if (agreement.signed_key) {
    docs.push({ file_key: agreement.signed_key, file_name: agreement.signed_name, doc_kind: 'أخرى', title: agreement.title || 'اتفاقية تحكيم موقعة', tags: 'اتفاق تحكيم' });
  }
  if (award.award_key) {
    docs.push({ file_key: award.award_key, file_name: award.award_name, doc_kind: 'حكم قضائي نهائي', title: `حكم التحكيم ${row.ref || ''}`.trim(), tags: 'حكم تحكيم' });
  }
  const list = Array.isArray(parties) ? parties : [];
  const claimants = list.filter((p) => /مدعي|محتكم|طالب|المحتكم/.test(String(p?.role || p?.side || '')) && !/ضده|عليه/.test(String(p?.role || '')));
  const respondents = list.filter((p) => /مدعى عليه|محتكم ضده|ضد/.test(String(p?.role || p?.side || '')));
  return syncModuleFolder(env, user, {
    source: 'arbx',
    caseId: arbId,
    court_case_no: row.ref,
    opened_at: row.opened_at || row.created_at,
    title: `تحكيم — ${row.title || row.subject}`.trim(),
    subject: row.subject,
    category: 'تحكيم',
    client_name: (claimants.length ? claimants : list).map((p) => p?.name).filter(Boolean).join('، ') || 'المحتكم',
    client_role: 'محكم له',
    court: 'هيئة التحكيم',
    stage: 'لجنة تحكيم',
    status: row.status,
    summary: `${row.subject || 'نزاع تحكيمي'} — ${row.tribunal_type || 'هيئة ثلاثية'} — الحالة: ${row.status || 'قيد الإعداد'}`,
    tags: ['تحكيم', row.ref, row.tribunal_type, row.status].filter(Boolean).join(' '),
    opponents: respondents.map((p) => ({ name: p?.name, role: 'محكم عليه' })),
    docs,
    audit_title: `فتح مجلد أرشيف تلقائي لملف التحكيم ${row.ref || ''}`.trim(),
  });
}

export async function ensureLegacyEstateArcFolder(env, user, id) {
  try {
    return await syncLegacyEstateToArchive(env, user, id);
  } catch {
    return null;
  }
}

export async function ensureLegacyArbArcFolder(env, user, id) {
  try {
    return await syncLegacyArbToArchive(env, user, id);
  } catch {
    return null;
  }
}

/* ---------- الأرشفة الرجعية: كل الملفات القائمة تُمنح مجلداتها ---------- */

const SYSTEM_ACTOR = { id: 'system', name: 'الأرشفة التلقائية', username: 'system', role: 'admin' };
const ARC_BACKFILL_VERSION = '2026-12-01-arc-auto-folders';

/**
 * يمسح كل ملفات المكتب القائمة (قضايا، قسمة/تركات، تحكيم، والواجهتين القديمتين)
 * وينشئ لكل ملف مجلد أرشيف ويربط حوافظه ومحاضره ومستنداته. يعمل مرة واحدة لكل
 * قاعدة بيانات، ويُعاد تشغيله يدويًا من /api/arc/sync/all.
 */
export async function backfillArchive(env, { force = false, user = SYSTEM_ACTOR } = {}) {
  await readyArcSchema(env);
  if (!force) {
    const done = await env.DB.prepare('SELECT 1 AS done FROM schema_migrations WHERE version = ?')
      .bind(ARC_BACKFILL_VERSION)
      .first()
      .catch(() => null);
    if (done) return { skipped: true };
  }
  const totals = { folders: 0, updated: 0, linked: 0, failed: 0, scanned: 0 };
  const sources = [
    ['cases', syncCaseToArchive],
    ['est_cases', syncEstateToArchive],
    ['arb_cases', syncArbToArchive],
    ['estate_cases', syncLegacyEstateToArchive],
    ['arbitration_cases', syncLegacyArbToArchive],
  ];
  for (const [table, sync] of sources) {
    let rows = [];
    try {
      rows = (await env.DB.prepare(`SELECT id FROM ${table}`).all()).results || [];
    } catch {
      continue;
    }
    for (const row of rows) {
      totals.scanned += 1;
      try {
        const res = await sync(env, user, row.id);
        if (!res || res.error) {
          totals.failed += 1;
          continue;
        }
        if (res.created) totals.folders += 1;
        else totals.updated += 1;
        totals.linked += Number(res.linked || 0);
      } catch {
        totals.failed += 1;
      }
    }
  }
  await env.DB.prepare(
    `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)
     ON CONFLICT(version) DO UPDATE SET applied_at = excluded.applied_at`
  )
    .bind(ARC_BACKFILL_VERSION, stamp())
    .run()
    .catch(() => {});
  return totals;
}

/**
 * معالجة أولية للمسح الضوئي قبل القراءة الضوئية:
 * تدرّج رمادي، تحسين تباين، تقويم ميلان تقريبي باختيار الزاوية الأعلى تباينًا
 * في صفوف الصورة، ثم ثنائية وتنقية شوائب خفيفة. تعمل محليًا عبر sharp،
 * وتعود بالبايتات الأصلية إن لم يكن متاحًا.
 */
async function preprocessScan(bytes) {
  if (serverEnv('WHB_OCR_PREPROCESS') === '0') return bytes;
  try {
    const sharp = await loadSharp();
    const base = sharp(Buffer.from(bytes)).rotate().grayscale().normalize();
    const probe = await base
      .clone()
      .resize({ width: 700, withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    let bestAngle = 0;
    let bestScore = -1;
    for (const angle of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) {
      const turned = await sharp(probe.data, { raw: probe.info })
        .rotate(angle, { background: '#fff' })
        .raw()
        .toBuffer({ resolveWithObject: true });
      const { width, height } = turned.info;
      const rows = new Float64Array(height);
      for (let y = 0; y < height; y += 1) {
        let sum = 0;
        for (let x = 0; x < width; x += 1) sum += 255 - turned.data[y * width + x];
        rows[y] = sum;
      }
      let mean = 0;
      for (const v of rows) mean += v;
      mean /= height;
      let variance = 0;
      for (const v of rows) variance += (v - mean) ** 2;
      variance /= height;
      if (variance > bestScore) {
        bestScore = variance;
        bestAngle = angle;
      }
    }
    return await base
      .clone()
      .rotate(bestAngle, { background: '#fff' })
      .median(1)
      .sharpen()
      .threshold(170)
      .png()
      .toBuffer();
  } catch {
    return bytes;
  }
}

/**
 * تحويل صفحات PDF الممسوحة إلى صور PNG قبل القراءة الضوئية.
 * يعمل داخل الخادم عبر WASM (mupdf) — بلا poppler أو أي أداة نظام،
 * فلا حاجة إلى تحويل يدوي لملفات PDF الكبيرة.
 */
export async function pdfPagesToImages(bytes, { maxPages = 100, dpi = 200 } = {}) {
  const mupdf = await loadMupdf();
  const doc = mupdf.Document.openDocument(Buffer.from(bytes), 'application/pdf');
  const total = doc.countPages();
  const limit = Math.min(total, Math.max(1, maxPages));
  const scale = Math.max(0.5, Math.min(4, dpi / 72));
  const images = [];
  for (let i = 0; i < limit; i += 1) {
    const page = doc.loadPage(i);
    try {
      const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceGray, false, false);
      images.push(Buffer.from(pix.asPNG()));
      pix.destroy?.();
    } finally {
      page.destroy?.();
    }
  }
  doc.destroy?.();
  return { images, total, rendered: images.length };
}

/* ==================== المسارات ==================== */
export async function handleArcRoutes(ctx) {
  const { request, env, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'arc') return null;
  if (!canRead(perms)) return fail('لا تملك صلاحية الوصول إلى الأرشيف الذكي', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);
  const url = new URL(request.url);

  /* ---- لوحة ملخصة ---- */
  if (seg[2] === 'summary' && method === 'GET') {
    const [cases, docs, pages, recent] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS n FROM arc_cases').first(),
      env.DB.prepare('SELECT COUNT(*) AS n FROM arc_documents').first(),
      env.DB.prepare('SELECT COUNT(*) AS n FROM arc_pages').first(),
      env.DB.prepare('SELECT * FROM arc_cases ORDER BY updated_at DESC LIMIT 6').all(),
    ]);
    return ok({
      cases: Number(cases?.n || 0),
      documents: Number(docs?.n || 0),
      pages: Number(pages?.n || 0),
      recent: recent.results || [],
    });
  }

  if (seg[2] === 'search' && method === 'GET') {
    return ok(
      await searchArchive(env, url.searchParams.get('q') || '', {
        category: url.searchParams.get('category') || '',
        kind: url.searchParams.get('kind') || '',
        limit: Math.min(50, Math.max(1, num(url.searchParams.get('limit'), 20))),
      })
    );
  }

  if (seg[2] === 'similar' && method === 'GET') {
    return ok(
      await similarArchive(env, {
        query: url.searchParams.get('q') || '',
        arcId: url.searchParams.get('arc') || '',
        limit: Math.min(12, Math.max(1, num(url.searchParams.get('limit'), 6))),
      })
    );
  }

  /* ---- القائمة ---- */
  if (seg[2] === 'cases' && !seg[3] && method === 'GET') {
    const q = text(url.searchParams.get('q'), 200);
    const kind = ARCHIVE_KINDS.includes(url.searchParams.get('kind')) ? url.searchParams.get('kind') : '';
    const category = CASE_CATEGORIES.includes(url.searchParams.get('category')) ? url.searchParams.get('category') : '';
    const clauses = [];
    const params = [];
    if (kind) {
      clauses.push('archive_kind = ?');
      params.push(kind);
    }
    if (category) {
      clauses.push('category = ?');
      params.push(category);
    }
    if (q) {
      const groups = searchVariants(q).map(() => '(search_text LIKE ? OR archive_no LIKE ?)');
      clauses.push('(' + groups.join(' OR ') + ')');
      for (const variant of searchVariants(q)) params.push(`%${normalizeArabic(variant)}%`, `%${variant}%`);
    }
    const rows = await env.DB.prepare(
      `SELECT * FROM arc_cases ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''} ORDER BY updated_at DESC LIMIT 300`
    )
      .bind(...params)
      .all();
    const docs = await env.DB.prepare('SELECT arc_id, COUNT(*) AS n FROM arc_documents GROUP BY arc_id').all();
    const counts = new Map((docs.results || []).map((d) => [d.arc_id, Number(d.n)]));
    return ok(
      (rows.results || []).map((r) => ({
        ...r,
        opponents: parseJson(r.opponents_json, []),
        documents: counts.get(r.id) || 0,
        search_text: undefined,
        opponents_json: undefined,
      }))
    );
  }

  /* ---- إنشاء/تحديث قيد أرشفة (بقيود التحقق الإجبارية) ---- */
  if (seg[2] === 'cases' && !seg[3] && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const id = text(body.id, 60);
    const existing = id ? await loadCase(env, id) : null;
    if (id && !existing) return fail('ملف الأرشيف غير موجود', 404);
    if (existing?.locked && user.role !== 'admin') {
      return fail('ملف الأرشيف مقفل للقراءة فقط — التعديل لمدير المكتب الأصيل', 423);
    }

    const kind = ARCHIVE_KINDS.includes(body.archive_kind) ? body.archive_kind : 'ساري';
    const opponents = (Array.isArray(body.opponents) ? body.opponents : [])
      .map((o) => ({ name: text(o?.name, 200), role: text(o?.role, 60) }))
      .filter((o) => o.name)
      .slice(0, 40);
    const year = Math.min(2100, Math.max(1900, num(body.open_year, new Date().getFullYear())));
    const fields = {
      archive_kind: kind,
      court_case_no: text(body.court_case_no, 120),
      title: text(body.title, 300),
      subject: text(body.subject, 500),
      category: CASE_CATEGORIES.includes(body.category) ? body.category : '',
      open_year: year,
      client_name: text(body.client_name, 200),
      client_role: CLIENT_ROLES.includes(body.client_role) ? body.client_role : '',
      client_phone: text(body.client_phone, 40),
      client_id_no: text(body.client_id_no, 40),
      lawyer_id: text(body.lawyer_id, 60),
      lawyer_name: text(body.lawyer_name, 200),
      court: text(body.court, 200),
      bench: text(body.bench, 200),
      experts: text(body.experts, 300),
      stage: STAGES.includes(body.stage) ? body.stage : '',
      status: CASE_STATES.includes(body.status) ? body.status : '',
      judgment_date: text(body.judgment_date, 10),
      summary: text(body.summary, 900),
      tags: text(body.tags, 400),
    };
    const missing = [];
    if (!fields.client_name) missing.push('اسم الموكل');
    if (!opponents.length) missing.push('اسم الخصم');
    if (!fields.category) missing.push('تصنيف القضية');
    if (!fields.title) missing.push('عنوان القضية');
    const pendingFiles = (Array.isArray(body.files) ? body.files : [])
      .filter((f) => text(f?.file_key, 300))
      .slice(0, 200);
    const documents = existing?.documents || [];
    if (!documents.length && !pendingFiles.length) missing.push('ملف PDF/صور السكانر');
    if (missing.length) return fail(`لا يمكن حفظ قيد الأرشفة قبل إدخال: ${missing.join('، ')}`, 400);

    const now = stamp();
    const searchText = caseSearchText({ ...fields, opponents, archive_no: existing?.archive_no || '' });
    if (existing) {
      await env.DB.prepare(
        `UPDATE arc_cases SET archive_kind=?, court_case_no=?, title=?, subject=?, category=?, open_year=?,
           client_name=?, client_role=?, client_phone=?, client_id_no=?, opponents_json=?, lawyer_id=?, lawyer_name=?,
           court=?, bench=?, experts=?, stage=?, status=?, judgment_date=?, summary=?, tags=?, search_text=?, updated_at=?
         WHERE id = ?`
      )
        .bind(
          fields.archive_kind,
          fields.court_case_no,
          fields.title,
          fields.subject,
          fields.category,
          fields.open_year,
          fields.client_name,
          fields.client_role,
          fields.client_phone,
          fields.client_id_no,
          JSON.stringify(opponents),
          fields.lawyer_id,
          fields.lawyer_name,
          fields.court,
          fields.bench,
          fields.experts,
          fields.stage,
          fields.status,
          fields.judgment_date,
          fields.summary,
          fields.tags,
          searchText,
          now,
          id
        )
        .run();
      for (const file of pendingFiles) await addDocument(env, user, id, file);
      await auditArc(env, user, id, 'تحديث قيد الأرشفة');
      return ok(await loadCase(env, id));
    }

    const archiveNo = await nextArchiveNo(env, kind, year);
    const newId = uid();
    await env.DB.prepare(
      `INSERT INTO arc_cases
        (id, archive_no, archive_kind, court_case_no, title, subject, category, open_year, client_name, client_role,
         client_phone, client_id_no, opponents_json, lawyer_id, lawyer_name, court, bench, experts, stage, status,
         judgment_date, summary, tags, source_case_id, created_by, created_at, updated_at, locked, search_text)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`
    )
      .bind(
        newId,
        archiveNo,
        fields.archive_kind,
        fields.court_case_no,
        fields.title,
        fields.subject,
        fields.category,
        fields.open_year,
        fields.client_name,
        fields.client_role,
        fields.client_phone,
        fields.client_id_no,
        JSON.stringify(opponents),
        fields.lawyer_id,
        fields.lawyer_name,
        fields.court,
        fields.bench,
        fields.experts,
        fields.stage,
        fields.status,
        fields.judgment_date,
        fields.summary,
        fields.tags,
        text(body.source_case_id, 60),
        user.id,
        now,
        now,
        caseSearchText({ ...fields, opponents, archive_no: archiveNo })
      )
      .run();
    for (const file of pendingFiles) await addDocument(env, user, newId, file);
    await auditArc(env, user, newId, 'إنشاء قيد أرشفة');
    return ok(await loadCase(env, newId), 201);
  }

  /* ---- مزامنة تلقائية مع قضية قائمة ---- */
  if (seg[2] === 'sync' && seg[3] === 'case' && seg[4] && method === 'POST') {
    const result = await syncCaseToArchive(env, user, seg[4]);
    if (result.error) return fail(result.error, result.status || 400);
    return ok(result);
  }

  /* ---- مزامنة ملف قسمة/تركة أو تحكيم مع الأرشيف ---- */
  if (seg[2] === 'sync' && (seg[3] === 'est' || seg[3] === 'arb') && seg[4] && method === 'POST') {
    const result = seg[3] === 'est' ? await syncEstateToArchive(env, user, seg[4]) : await syncArbToArchive(env, user, seg[4]);
    if (result.error) return fail(result.error, result.status || 400);
    return ok(result);
  }

  /* ---- مزامنة ملفات الواجهتين القديمتين ---- */
  if (seg[2] === 'sync' && (seg[3] === 'estate' || seg[3] === 'arbx') && seg[4] && method === 'POST') {
    const result = seg[3] === 'estate' ? await syncLegacyEstateToArchive(env, user, seg[4]) : await syncLegacyArbToArchive(env, user, seg[4]);
    if (result.error) return fail(result.error, result.status || 400);
    return ok(result);
  }

  /* ---- أرشفة رجعية لكل الملفات القائمة (قضايا وقسمة وتركات وتحكيم) ---- */
  if (seg[2] === 'sync' && seg[3] === 'all' && method === 'POST') {
    if (user.role !== 'admin') return fail('الأرشفة الشاملة من صلاحية مدير المكتب', 403);
    return ok(await backfillArchive(env, { force: true, user }));
  }

  /* ---- ملف واحد ---- */
  if (seg[2] === 'cases' && seg[3] && !seg[4] && method === 'GET') {
    const arc = await loadCase(env, seg[3]);
    if (!arc) return fail('ملف الأرشيف غير موجود', 404);
    const pages = await env.DB.prepare('SELECT COUNT(*) AS n FROM arc_pages WHERE arc_id = ?').bind(seg[3]).first();
    return ok({ ...arc, pages_indexed: Number(pages?.n || 0) });
  }

  /* ---- قفل الملف (مدير المكتب) ---- */
  if (seg[2] === 'cases' && seg[3] && seg[4] === 'lock' && method === 'POST') {
    if (user.role !== 'admin') return fail('قفل ملف الأرشيف من صلاحية مدير المكتب الأصيل', 403);
    const arc = await env.DB.prepare('SELECT id, locked FROM arc_cases WHERE id = ?').bind(seg[3]).first();
    if (!arc) return fail('ملف الأرشيف غير موجود', 404);
    await env.DB.prepare('UPDATE arc_cases SET locked = 1, locked_at = ?, locked_by = ?, updated_at = ? WHERE id = ?')
      .bind(stamp(), user.id, stamp(), seg[3])
      .run();
    await auditArc(env, user, seg[3], 'قفل ملف الأرشيف للقراءة فقط');
    return ok(await loadCase(env, seg[3]));
  }

  /* ---- طباعة الغلاف ---- */
  if (seg[2] === 'cases' && seg[3] && seg[4] === 'cover' && method === 'GET') {
    const arc = await loadCase(env, seg[3]);
    if (!arc) return fail('ملف الأرشيف غير موجود', 404);
    return htmlResponse(await printCover(env, arc));
  }

  /* ---- إضافة مستند بعد رفع الملف ---- */
  if (seg[2] === 'cases' && seg[3] && seg[4] === 'docs' && method === 'POST') {
    const arc = await env.DB.prepare('SELECT * FROM arc_cases WHERE id = ?').bind(seg[3]).first();
    if (!arc) return fail('ملف الأرشيف غير موجود', 404);
    if (arc.locked && user.role !== 'admin') return fail('ملف الأرشيف مقفل — الإضافة لمدير المكتب الأصيل', 423);
    const body = await request.json().catch(() => ({}));
    const doc = await addDocument(env, user, seg[3], body);
    if (!doc) return fail('تعذّر إضافة المستند — تحقق من مفتاح الملف في المخزن', 400);
    return ok(doc, 201);
  }

  if (seg[2] === 'docs' && seg[3] && method === 'GET' && !seg[4]) {
    const doc = await env.DB.prepare('SELECT * FROM arc_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    const pages = await env.DB.prepare('SELECT page_no, body FROM arc_pages WHERE doc_id = ? ORDER BY page_no')
      .bind(seg[3])
      .all();
    return ok({ ...doc, tags: doc.tags ? String(doc.tags).split('،').map((t) => t.trim()) : [], pages: pages.results || [] });
  }

  /* ---- حفظ نص التدقيق اليدوي بعد الـOCR ---- */
  if (seg[2] === 'docs' && seg[3] && method === 'PATCH') {
    const doc = await env.DB.prepare('SELECT * FROM arc_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    if (doc.immutable && user.role !== 'admin') {
      return fail('المستند مقفل للقراءة فقط — تصحيح النص لمدير المكتب الأصيل', 423);
    }
    const body = await request.json().catch(() => ({}));
    const ocrText = body.ocr_text != null ? String(body.ocr_text) : doc.ocr_text;
    const tags = body.tags != null ? String(body.tags).slice(0, 300) : doc.tags;
    const pageCount = await indexDocument(env, doc.arc_id, doc.id, ocrText);
    await env.DB.prepare(
      `UPDATE arc_documents SET ocr_text = ?, ocr_status = ?, pages = ?, tags = ?, updated_at = ? WHERE id = ?`
    )
      .bind(ocrText, pageCount ? 'reviewed' : 'pending', pageCount, tags, stamp(), doc.id)
      .run();
    await auditArc(env, user, doc.arc_id, 'تدقيق نص مستند', doc.id);
    return ok({ id: doc.id, pages: pageCount });
  }

  /* ---- تشغيل OCR محليًا (Tesseract.js إن كان مثبتًا مع حزمة العربية) ---- */
  if (seg[2] === 'docs' && seg[3] && seg[4] === 'ocr' && method === 'POST') {
    const doc = await env.DB.prepare('SELECT * FROM arc_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    const isPdf = isPdfDoc(doc.mime, doc.file_name);
    if (!isImageDoc(doc.mime) && !isPdf) {
      return fail('القراءة الضوئية متاحة للصور وملفات PDF الممسوحة فقط', 422);
    }
    const bytes = await fileBytes(env, doc.file_key);
    if (!bytes) return fail('ملف المستند غير موجود في المخزن', 404);
    let pdf = null;
    if (isPdf) {
      try {
        pdf = await pdfPagesToImages(bytes, {
          maxPages: Math.max(1, num(serverEnv('WHB_OCR_PDF_MAX_PAGES'), 100)),
          dpi: Math.max(96, Math.min(400, num(serverEnv('WHB_OCR_PDF_DPI'), 200))),
        });
      } catch (error) {
        return fail(engineMessage(error, 'تعذّر تحويل صفحات PDF إلى صور'), 422);
      }
      if (!pdf.images.length) return fail('ملف PDF بلا صفحات قابلة للقراءة', 422);
    }
    let worker;
    try {
      const tesseract = await loadTesseract();
      worker = await tesseract.createWorker('ara', 1, {
        langPath: serverEnv('WHB_OCR_LANG_PATH') || undefined,
        cachePath: serverEnv('WHB_OCR_CACHE') || undefined,
        /* الحزمة المرفقة غير مضغوطة */
        gzip: false,
      });
      const parts = [];
      let failedPages = 0;
      const inputs = pdf ? pdf.images : [bytes];
      for (const input of inputs) {
        try {
          /* صفحات PDF مرسومة آليًا ونقية — تُمرّر كما هي؛ تنقية sharp تُشوّه المسح الخفيف */
          const prepared = pdf ? input : await preprocessScan(input);
          const result = await worker.recognize(Buffer.from(prepared));
          parts.push(String(result?.data?.text || '').trim());
        } catch {
          failedPages += 1;
          parts.push('');
        }
      }
      /* فاصل الصفحات \f يجعل الفهرس يخزّن كل صفحة على حدة ويحفظ رقمها في نتائج البحث */
      const ocrText = parts.join('\n\f\n').trim();
      const pageCount = await indexDocument(env, doc.arc_id, doc.id, ocrText, pdf ? pdf.rendered : 0);
      await env.DB.prepare(
        `UPDATE arc_documents SET ocr_text = ?, ocr_status = 'ocr', pages = ?, ocr_engine = 'tesseract-ara', updated_at = ? WHERE id = ?`
      )
        .bind(ocrText, pageCount, stamp(), doc.id)
        .run();
      await auditArc(env, user, doc.arc_id, 'قراءة ضوئية آلية', doc.id);
      return ok({
        id: doc.id,
        pages: pageCount,
        chars: ocrText.length,
        text: ocrText,
        pdf: Boolean(pdf),
        pdf_pages: pdf ? pdf.total : undefined,
        rendered_pages: pdf ? pdf.rendered : undefined,
        truncated: Boolean(pdf && pdf.rendered < pdf.total),
        failed_pages: failedPages,
      });
    } catch (error) {
      return fail(engineMessage(error, 'تعذّر تشغيل القراءة الضوئية'), 503);
    } finally {
      await worker?.terminate?.().catch?.(() => {});
    }
  }

  /* ---- التحقق من البصمة (كشف العبث) ---- */
  if (seg[2] === 'docs' && seg[3] && seg[4] === 'verify' && method === 'GET') {
    const doc = await env.DB.prepare('SELECT * FROM arc_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    const bytes = await fileBytes(env, doc.file_key);
    if (!bytes) return fail('ملف المستند غير موجود في المخزن', 404);
    const current = await sha256Hex(bytes);
    return ok({ id: doc.id, stored: doc.sha256, current, intact: current === doc.sha256 });
  }

  /* ---- حذف مستند: مدير المكتب فقط، ويُسجَّل ---- */
  if (seg[2] === 'docs' && seg[3] && method === 'DELETE') {
    if (user.role !== 'admin') return fail('الحذف من صلاحية مدير المكتب الأصيل فقط', 403);
    const doc = await env.DB.prepare('SELECT * FROM arc_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    await env.DB.prepare('DELETE FROM arc_pages WHERE doc_id = ?').bind(doc.id).run();
    await env.DB.prepare('DELETE FROM arc_fts WHERE doc_id = ?').bind(doc.id).run().catch(() => {});
    await env.DB.prepare('DELETE FROM arc_documents WHERE id = ?').bind(doc.id).run();
    await auditArc(env, user, doc.arc_id, 'حذف مستند من الأرشيف', doc.id);
    return ok({ id: doc.id, deleted: true });
  }

  /* ---- طباعة مائية ---- */
  if (seg[2] === 'docs' && seg[3] && seg[4] === 'print' && method === 'GET') {
    const doc = await env.DB.prepare('SELECT * FROM arc_documents WHERE id = ?').bind(seg[3]).first();
    if (!doc) return fail('المستند غير موجود', 404);
    const arc = await loadCase(env, doc.arc_id);
    if (!arc) return fail('ملف الأرشيف غير موجود', 404);
    return htmlResponse(await printDocument(env, arc, doc, url.searchParams.get('pages')));
  }

  return fail('مسار الأرشيف غير معروف', 404);
}

const EST_CATEGORY = {
  'قسمة وتركات': 'قسمة وتركات',
  'مدني': 'مدني',
  'تجاري': 'تجاري',
  'عقارات': 'عقارات وأراضٍ',
  'أحوال شخصية': 'أحوال شخصية',
  'جزائي': 'جزائي',
  'تحكيم': 'تحكيم',
};

/** إضافة مستند: بصمة من البايتات الفعلية + فهرسة صفحات النص */
export async function addDocument(env, user, arcId, body) {
  const fileKey = text(body.file_key, 300);
  if (!fileKey) return null;
  const arc = await env.DB.prepare('SELECT * FROM arc_cases WHERE id = ?').bind(arcId).first();
  if (!arc) return null;
  const meta = env.FILES?.head ? await env.FILES.head(fileKey).catch(() => null) : null;
  const bytes = await fileBytes(env, fileKey);
  if (!bytes) return null;
  const sha256 = await sha256Hex(bytes);
  const kind = DOC_KINDS.includes(body.doc_kind) ? body.doc_kind : 'أخرى';
  const ocrText = String(body.ocr_text || '');
  const id = uid();
  const now = stamp();
  await env.DB.prepare(
    `INSERT INTO arc_documents
      (id, arc_id, doc_kind, title, file_key, file_name, mime, size, sha256, pages, ocr_text, ocr_status, tags,
       upload_source, immutable, uploaded_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`
  )
    .bind(
      id,
      arcId,
      kind,
      text(body.title || body.file_name, 200),
      fileKey,
      text(body.file_name, 200),
      text(body.mime || meta?.httpMetadata?.contentType || 'application/octet-stream', 120),
      bytes.length || num(body.size, 0),
      sha256,
      0,
      ocrText,
      ocrText ? 'reviewed' : 'pending',
      text(body.tags, 300),
      text(body.upload_source, 20) || 'web',
      user.id,
      now,
      now
    )
    .run();
  if (ocrText.trim()) {
    const pages = await indexDocument(env, arcId, id, ocrText);
    await env.DB.prepare('UPDATE arc_documents SET pages = ? WHERE id = ?').bind(pages, id).run();
  }
  await auditArc(env, user, arcId, `أرشفة مستند (${kind})`, id);
  return { id, sha256, size: bytes.length, doc_kind: kind };
}

/**
 * قراءة ضوئية خلفية لمستند مؤرشف (Tesseract.js عربي) ثم فهرسته في arc_fts.
 * تُستدعى بعد الرفع الذكي دون انتظار، فلا يتوقف الحفظ على زمن القراءة.
 * تحدّث نص OCR في الأرشيف الذكي ومستند القضية وسجل الأرشيف معًا.
 */
export async function runArcOcr(env, docId) {
  // مفتاح تعطيل للاختبارات الآلية فقط (لا يؤثر على النسخة التشغيلية)
  if (env.WHB_OCR_DISABLE === '1') return { skipped: true };
  const doc = await env.DB.prepare('SELECT * FROM arc_documents WHERE id = ?').bind(docId).first();
  if (!doc) return { error: 'المستند غير موجود', status: 404 };
  const isPdf = isPdfDoc(doc.mime, doc.file_name);
  if (!isImageDoc(doc.mime) && !isPdf) {
    await env.DB.prepare("UPDATE arc_documents SET ocr_status = 'skipped', updated_at = ? WHERE id = ?")
      .bind(stamp(), docId)
      .run()
      .catch(() => {});
    return { error: 'القراءة الضوئية متاحة للصور وملفات PDF فقط', status: 422 };
  }
  try {
    const bytes = await fileBytes(env, doc.file_key);
    if (!bytes) return { error: 'الملف غير موجود في المخزن', status: 404 };
    let pdf = null;
    if (isPdf) {
      pdf = await pdfPagesToImages(bytes, {
        maxPages: Math.max(1, num(serverEnv('WHB_OCR_PDF_MAX_PAGES'), 100)),
        dpi: Math.max(96, Math.min(400, num(serverEnv('WHB_OCR_PDF_DPI'), 200))),
      });
      if (!pdf.images.length) throw new Error('PDF بلا صفحات قابلة للقراءة');
    }
    const tesseract = await loadTesseract();
    const worker = await tesseract.createWorker('ara', 1, {
      langPath: serverEnv('WHB_OCR_LANG_PATH') || undefined,
      cachePath: serverEnv('WHB_OCR_CACHE') || undefined,
      gzip: false,
    });
    const parts = [];
    try {
      for (const input of pdf ? pdf.images : [bytes]) {
        try {
          const prepared = pdf ? input : await preprocessScan(input);
          const result = await worker.recognize(Buffer.from(prepared));
          parts.push(String(result?.data?.text || '').trim());
        } catch {
          parts.push('');
        }
      }
    } finally {
      await worker.terminate().catch(() => {});
    }
    const ocrText = parts.join('\n\f\n').trim();
    const pageCount = await indexDocument(env, doc.arc_id, doc.id, ocrText, pdf ? pdf.rendered : 0);
    await env.DB.prepare(
      "UPDATE arc_documents SET ocr_text = ?, ocr_status = 'ocr', pages = ?, ocr_engine = 'tesseract-ara', updated_at = ? WHERE id = ?"
    )
      .bind(ocrText, pageCount, stamp(), docId)
      .run();
    if (doc.file_key) {
      await env.DB.prepare('UPDATE case_documents SET ocr_text = ?, ocr_status = ? WHERE file_key = ?')
        .bind(ocrText, ocrText ? 'ocr' : 'empty', doc.file_key)
        .run()
        .catch(() => {});
      await env.DB.prepare('UPDATE archive_documents SET ocr_text = ? WHERE file_key = ?')
        .bind(ocrText, doc.file_key)
        .run()
        .catch(() => {});
    }
    return { ok: true, pages: pageCount, chars: ocrText.length, text: ocrText };
  } catch (error) {
    const message = engineMessage(error, 'تعذّرت القراءة الضوئية لهذا المستند');
    await env.DB.prepare("UPDATE arc_documents SET ocr_status = 'failed', updated_at = ? WHERE id = ?")
      .bind(stamp(), docId)
      .run()
      .catch(() => {});
    await env.DB.prepare("UPDATE case_documents SET ocr_status = 'failed' WHERE file_key = ?")
      .bind(doc.file_key)
      .run()
      .catch(() => {});
    return { error: message, status: 422 };
  }
}
