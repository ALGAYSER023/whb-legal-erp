/**
 * خادم API — مبني على مخطط D1 الحقيقي للمكتب (مطابقة 2026-11-23).
 * المصادقة: PBKDF2-SHA256 (600000 دورة للحسابات الجديدة وتغيير كلمة المرور)،
 * مع دعم التحقق من التجزئات القديمة وإعادة تجزئتها عند الدخول:
 *   pbkdf2$600000$<salt base64url>$<hash base64>
 * الجلسات: جدول sessions (token_hash = SHA-256 hex للنص السري، user_id، expires_at).
 * كل عمليات المخطط إضافية فقط (CREATE ... IF NOT EXISTS / ADD COLUMN عند النقص).
 */
import {
  MODULES,
  ROLE_PERMS,
  READONLY_ROLES,
  ROLE_LABELS,
  CURRENCIES,
  DEFAULT_REMINDER_TEMPLATE,
} from '../shared/modules.js';
import { SCHEMA_SQL, ADDITIVE_COLUMNS, ADDITIVE_INDEXES } from './schema.js';
import { arabicTagged, maxSerial, searchVariants, toLatinDigits, yearPatterns } from './arabic-number.js';
import { normalizeMinuteLetterhead } from '../shared/minute-letterheads.js';
import { trialGate } from './trial.js';
import { buildPdfFromJpegs, jpegSize } from './pdf.js';
import { handleEstateRoutes } from './estates-extra.js';
import { handleArbitrationRoutes } from './arbitration-extra.js';
import { handleNotaryRoutes } from './notary.js';
import {
  handleArbRoutes,
  ensureArbSchema,
  ensureArbAssignmentSchema,
  replaceArbSessionAssignments,
  arbSessionScope,
} from './arb-engine.js';
import {
  inviteDeepLink,
  inviteWebLink,
  inviteMessage,
  normalizeInviteServer,
  normalizeInviteCode,
  INVITE_CODE_LENGTH,
  INVITE_TTL_MINUTES,
} from '../shared/invite-code.js';
import { handleEstRoutes, handleEstFieldRoutes, ensureEstSchema, dutyForRole } from './est-engine.js';
import {
  handleArcRoutes,
  ensureArcSchema,
  ensureArcFolder,
  ensureEstateArcFolder,
  ensureArbArcFolder,
  ensureLegacyEstateArcFolder,
  ensureLegacyArbArcFolder,
  backfillArchive,
} from './arc-engine.js';
import { handleLibraryRoutes, ensureLibSchema } from './library-engine.js';
import { handleNewsRoutes, ensureNewsSchema } from './news-engine.js';
import { handleClientRoutes } from './clients-extra.js';
import { handleAuditRoutes } from './audit-extra.js';
import { handleReportsRoutes } from './reports-extra.js';
import { handleFinanceRoutes } from './finance-extra.js';
import { handleDraftRoutes } from './drafts-extra.js';
import { handleCaseLibraryRoutes } from './cases-library-extra.js';
import { handleCaseExtraRoutes, nextCaseNumber, nextPoaNumber, nextClientCode } from './cases-extra.js';
import { handleClientAgencyRoutes } from './client-agencies.js';
import {
  archiveClientEntry,
  ensureClientArcFolder,
  ensureClientArchiveSchema,
} from './client-archive.js';
import { notifyUpload } from './upload-notify.js';
import { handleSmartRoutes } from './smart-upload.js';
import { printCaseDocumentsIndex } from './case-index.js';
import { htmlResponse } from './letterhead.js';
import { idempotentUploadKey, uploadObjectName } from './uploads.js';
import {
  COURT_DIRECTORY,
  GOVERNORATES,
  VENUE_TYPES,
  FIRST_INSTANCE_SECTIONS,
  FIRST_SPECIALIZED_COURTS,
  APPEAL_DIVISIONS,
  SUPREME_CIRCUITS,
  SUPREME_PANELS,
  POLICE_UNITS,
  PROSECUTION_DEGREES,
} from '../shared/courts-directory.js';
import { handleCloudRoutes, handleBackupPreview } from './cloud-extra.js';
import { BRAND } from '../shared/brand.js';
import { OFFICE_LINK_FIELDS, normalizeOfficeUrl, normalizeWhatsAppNumber } from '../shared/office-links.js';
import { normalizeMark } from '../shared/letterhead-theme.js';

/** عملات المكتب الموحّدة — القائمة نفسها المستخدمة في الواجهة */
/** نافذة معدّل محاولات استيراد حزم الجلسات — لكل مستخدم */
const syncImportWindow = new Map();

const DEFAULT_RATE_TO_YER = { YER: 1, USD: 1600, SAR: 425, LYD: 330 };
const DEFAULT_CURRENCY_RATES = CURRENCIES.map(([code, name]) => [code, name, DEFAULT_RATE_TO_YER[code]]).filter(
  ([code]) => Number.isFinite(DEFAULT_RATE_TO_YER[code])
);
const CURRENCY_CODES = CURRENCIES.map(([code]) => code);
const CURRENCY_NAMES = Object.fromEntries(CURRENCIES);

/** تُصفَّر بعد استعادة قاعدة بيانات خارجية كي تُعاد التهيئة على الملف الجديد */
export function resetSchemaCache() {
  schemaReady = null;
  colCache.clear();
  ftsReady.clear();
}

/* ------------------------------------------------------------------ */
/* رؤوس الأمان                                                         */
/* ------------------------------------------------------------------ */
const CSP =
  "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
  "script-src 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self';";

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function secured(res, { allowFrame = false } = {}) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  if (allowFrame) {
    // ملفات R2 تُعرض داخل إطار المعاينة الداخلية من نفس الأصل فقط
    out.headers.set('X-Frame-Options', 'SAMEORIGIN');
    out.headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self';");
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* أدوات عامة                                                          */
/* ------------------------------------------------------------------ */
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

const err = (message, status = 400) => json({ error: message }, status);

const nowIso = () => new Date().toISOString();
const today = () => nowIso().slice(0, 10);
const uuid = () => crypto.randomUUID();
const rand = (n) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)))
    .map((b) => b.toString(36).replace(/[^a-z0-9]/gi, '0'))
    .join('')
    .slice(0, n)
    .toUpperCase();

function b64(bytes, urlSafe = false) {
  let s = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  if (urlSafe) s = s.replace(/\+/g, '-').replace(/\//g, '_');
  return s.replace(/=+$/, '');
}

function unb64(seg) {
  const s = String(seg).replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return Uint8Array.from(atob(s + pad), (c) => c.charCodeAt(0));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ------------------------------------------------------------------ */
/* كلمات المرور — مطابقة تنسيق الإنتاج                                 */
/* ------------------------------------------------------------------ */
const PBKDF2_ITERATIONS = 600000;
const PBKDF2_SCHEME = 'pbkdf2';

async function pbkdf2(password, saltBytes, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_SCHEME}$${PBKDF2_ITERATIONS}$${b64(salt, true)}$${b64(hash)}`;
}

/** يتحقق من تجزئة بصيغة الإنتاج: pbkdf2$iter$salt$hash (قواعد بيانات قديمة قد تحمل تنسيقًا آخر) */
async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored) return false;
  const parts = stored.split('$');
  if (parts.length === 4 && parts[0].toLowerCase() === PBKDF2_SCHEME) {
    const iterations = Number(parts[1]) || PBKDF2_ITERATIONS;
    if (iterations < 1000 || iterations > 2000000) return false;
    try {
      const derived = await pbkdf2(password, unb64(parts[2]), iterations);
      return safeEqual(b64(derived), String(parts[3]).replace(/=+$/, ''));
    } catch {
      return false;
    }
  }
  // توافق احتياطي: sha256$salt$hash
  if (parts.length === 3 && parts[0].toLowerCase() === 'sha256') {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts[1] + password));
    return safeEqual(b64(digest), String(parts[2]).replace(/=+$/, ''));
  }
  return false;
}

async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* رموز الدعوة: 24 حرفًا من أبجدية 32 حرفًا = 120 بت عشوائية */
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newInviteCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(INVITE_CODE_LENGTH));
  return Array.from(bytes, (byte) => INVITE_ALPHABET[byte % INVITE_ALPHABET.length]).join('');
}

function inviteModulesFor(target) {
  let modules = ROLE_PERMS[target.role] || [];
  try {
    const parsed = JSON.parse(target.permissions || '{}');
    if (Array.isArray(parsed?.modules)) modules = parsed.modules;
  } catch {
    /* صلاحيات الصفة الافتراضية */
  }
  return Array.isArray(modules) ? modules : [];
}

/* ------------------------------------------------------------------ */
/* قاعدة البيانات                                                      */
/* ------------------------------------------------------------------ */
let schemaReady = null;
const colCache = new Map();

async function tableColumns(env, table) {
  if (colCache.has(table)) return colCache.get(table);
  try {
    const info = await env.DB.prepare(`PRAGMA table_info("${table}")`).all();
    const cols = (info.results || []).map((c) => c.name);
    colCache.set(table, cols);
    return cols;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* فهرس البحث النصي الكامل — المكتبة القانونية والأرشيف (R-30)          */
/* ------------------------------------------------------------------ */

/**
 * تطبيع عربي للاستعلام: إزالة التشكيل والتطويل وتوحيد الألف والياء،
 * ثم تجريد السوابق (ال، وال، بال، كال، ف، و، ب، ل، ك) واللواحق
 * (ون، ين، ات، ها، هم، هن، نا، ة، ي) لدعم مطابقة الجذور عبر FTS5.
 */
function normalizeArabicToken(word) {
  return String(word || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .toLowerCase();
}

function stripArabicAffixes(value) {
  let word = value;
  for (const prefix of ['وال', 'بال', 'كال']) {
    if (word.length > 5 && word.startsWith(prefix)) {
      word = word.slice(3);
      break;
    }
  }
  if (word.length > 4 && word.startsWith('ال')) word = word.slice(2);
  if (word.length > 4 && /^[وفبلك]/.test(word)) word = word.slice(1);
  for (const suffix of ['هما', 'هما', 'ون', 'ين', 'ات', 'ها', 'هم', 'هن', 'نا', 'يه', 'ه', 'ي']) {
    if (word.length > 4 && word.endsWith(suffix)) {
      word = word.slice(0, -suffix.length);
      break;
    }
  }
  return word;
}

/** استعلام MATCH يضم الصيغة الأصلية وجذرها مع مطابقة البادئة */
export function arabicFtsQuery(text) {
  const tokens = String(text || '')
    .split(/\s+/)
    .map((t) => t.replace(/["*()]/g, '').trim())
    .filter(Boolean)
    .slice(0, 12);
  return tokens
    .map((token) => {
      const normalized = normalizeArabicToken(token);
      const variants = new Set([token, normalized, stripArabicAffixes(normalized)]);
      const parts = [...variants].filter((v) => v.length > 1).map((v) => `"${v}"*`);
      return parts.length ? `(${parts.join(' OR ')})` : '';
    })
    .filter(Boolean)
    .join(' AND ');
}

const FTS_INDEXES = [
  {
    key: 'library',
    table: 'legal_sources_fts',
    source: 'legal_sources',
    columns: ['reference', 'law', 'text', 'court', 'source_org'],
  },
  {
    key: 'archive',
    table: 'archive_documents_fts',
    source: 'archive_documents',
    columns: ['title', 'ocr_text', 'client', 'opponent', 'court', 'archive_no', 'barcode'],
  },
];
const SEARCH_FTS = Object.fromEntries(FTS_INDEXES.map((idx) => [idx.key, idx]));
const ftsReady = new Set();

/**
 * فهرس FTS5 للمكتبة القانونية والأرشيف الذكي، بمحتوى خارجي ومشغّلات مزامنة
 * تُحدِّث الفهرس تلقائيًا مع كل إدراج/تعديل/حذف. في البيئات التي لا تدعم
 * FTS5 يبقى البحث بـ LIKE بدل تعطيل الوحدة.
 */
async function ensureSearchFts(env) {
  const rebuildMarker = await env.DB.prepare(
    "SELECT 1 AS ok FROM schema_migrations WHERE version = '2026-12-04-search-fts-v2'"
  )
    .first()
    .catch(() => null);
  for (const idx of FTS_INDEXES) {
    try {
      if (!rebuildMarker) {
        // ترقية الفهرس القديم إلى tokenizer يزيل التشكيل ويدعم الجذور
        await env.DB.prepare(`DROP TRIGGER IF EXISTS ${idx.source}_ai`).run().catch(() => {});
        await env.DB.prepare(`DROP TRIGGER IF EXISTS ${idx.source}_ad`).run().catch(() => {});
        await env.DB.prepare(`DROP TRIGGER IF EXISTS ${idx.source}_au`).run().catch(() => {});
        await env.DB.prepare(`DROP TABLE IF EXISTS ${idx.table}`).run().catch(() => {});
      }
      const columnList = idx.columns.join(', ');
      await env.DB.prepare(
        `CREATE VIRTUAL TABLE IF NOT EXISTS ${idx.table} USING fts5(${columnList}, content='${idx.source}', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2')`
      ).run();
      const newValues = idx.columns.map((c) => `new.${c}`).join(', ');
      const oldValues = idx.columns.map((c) => `old.${c}`).join(', ');
      const colNames = idx.columns.join(', ');
      await env.DB.prepare(
        `CREATE TRIGGER IF NOT EXISTS ${idx.source}_ai AFTER INSERT ON ${idx.source} BEGIN
           INSERT INTO ${idx.table}(rowid, ${colNames}) VALUES (new.rowid, ${newValues});
         END`
      ).run();
      await env.DB.prepare(
        `CREATE TRIGGER IF NOT EXISTS ${idx.source}_ad AFTER DELETE ON ${idx.source} BEGIN
           INSERT INTO ${idx.table}(${idx.table}, rowid, ${colNames}) VALUES ('delete', old.rowid, ${oldValues});
         END`
      ).run();
      await env.DB.prepare(
        `CREATE TRIGGER IF NOT EXISTS ${idx.source}_au AFTER UPDATE ON ${idx.source} BEGIN
           INSERT INTO ${idx.table}(${idx.table}, rowid, ${colNames}) VALUES ('delete', old.rowid, ${oldValues});
           INSERT INTO ${idx.table}(rowid, ${colNames}) VALUES (new.rowid, ${newValues});
         END`
      ).run();
      await env.DB.prepare(`INSERT INTO ${idx.table}(${idx.table}) VALUES('rebuild')`).run();
      ftsReady.add(idx.key);
    } catch {
      ftsReady.delete(idx.key);
    }
  }
  if (!rebuildMarker && ftsReady.size) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES ('2026-12-04-search-fts-v2', ?)"
    )
      .bind(nowIso())
      .run();
  }
}

const schemaByDb = new WeakMap();

export async function ensureSchema(env) {
  const db = env.DB;
  // كل قاعدة بيانات تُهيّأ مرة واحدة — يسمح ببيئات متعددة (اختبارات، خادم محلي)
  if (db && schemaByDb.has(db)) return schemaByDb.get(db);
  if (!db && schemaReady) return schemaReady;
  const pending = (async () => {
    const stmts = SCHEMA_SQL.split(';').map((s) => s.trim()).filter(Boolean);
    for (const sql of stmts) await env.DB.prepare(sql).run();

    for (const [table, column, def] of ADDITIVE_COLUMNS) {
      const cols = await tableColumns(env, table);
      if (cols.length && !cols.includes(column)) {
        await env.DB.prepare(`ALTER TABLE "${table}" ADD COLUMN ${column} ${def}`).run();
        colCache.delete(table);
      }
    }
    for (const sql of ADDITIVE_INDEXES) {
      try {
        await env.DB.prepare(sql).run();
      } catch {
        /* فهرس موجود أو غير قابل للإنشاء — لا يوقف العمل */
      }
    }
    // الدليل القضائي المحلي — يُضاف الناقص عند كل ترقية دون حذف تعديلات المكتب
    const courtRows = await env.DB.prepare('SELECT COUNT(*) AS n FROM court_directory').first().catch(() => null);
    if (Number(courtRows?.n) < COURT_DIRECTORY.length) {
      for (let i = 0; i < COURT_DIRECTORY.length; i += 40) {
        const chunk = COURT_DIRECTORY.slice(i, i + 40);
        await env.DB.batch(
          chunk.map((row) =>
            env.DB.prepare(
              'INSERT OR IGNORE INTO court_directory (id, governorate, kind, name, parent, active) VALUES (?,?,?,?,?,1)'
            ).bind(row.id, row.governorate, row.kind, row.name, row.parent || null)
          )
        );
      }
    }
    await ensureArbSchema(env);
    await ensureEstSchema(env);
    await ensureArcSchema(env);
    await ensureLibSchema(env);
    await ensureNewsSchema(env);
    await ensureSearchFts(env);
    // مجلد أرشفة تلقائي لكل ملف قائم (قضايا، قسمة وتركات، تحكيم) — مرة واحدة لكل قاعدة
    await backfillArchive(env).catch(() => {});
    await env.DB.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES ('2026-11-23-rebuild-v2', ?)"
    )
      .bind(nowIso())
      .run();
    for (const [code, name, rate] of DEFAULT_CURRENCY_RATES) {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO currency_rates (code, name, rate_to_yer, updated_at) VALUES (?,?,?,?)'
      )
        .bind(code, name, rate, nowIso())
        .run();
    }
    // ترقية الأسعار الافتراضية القديمة (530/141) إلى أسعار واقعية — لا يُمس أي سعر عدّله المستخدم
    const rateMigrated = await env.DB.prepare(
      "SELECT 1 AS done FROM schema_migrations WHERE version = '2026-11-23-currency-defaults-v2'"
    ).first();
    if (!rateMigrated) {
      await env.DB.prepare('UPDATE currency_rates SET rate_to_yer = 1600, updated_at = ? WHERE code = ? AND rate_to_yer = 530')
        .bind(nowIso(), 'USD')
        .run();
      await env.DB.prepare('UPDATE currency_rates SET rate_to_yer = 425, updated_at = ? WHERE code = ? AND rate_to_yer = 141')
        .bind(nowIso(), 'SAR')
        .run();
      await env.DB.prepare(
        "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES ('2026-11-23-currency-defaults-v2', ?)"
      )
        .bind(nowIso())
        .run();
    }
  })();
  if (db) schemaByDb.set(db, pending);
  schemaReady = pending;
  try {
    await pending;
  } catch (e) {
    if (db) schemaByDb.delete(db);
    schemaReady = null;
    throw e;
  }
  return pending;
}

/* ------------------------------------------------------------------ */
/* الجلسات والصلاحيات                                                  */
/* ------------------------------------------------------------------ */
const SESSION_COOKIE = 'whb_session';
const SESSION_DAYS = 7;

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function cookieHeader(request, token, maxAge) {
  // Secure فقط على HTTPS — الخادم المحلي على شبكة المكتب يعمل عبر HTTP
  const secure = new URL(request.url).protocol === 'https:' ? ' Secure;' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${maxAge}`;
}

/** بادئات تطبيق الجوال الأصلية — تُعامل كأصل موثوق، والمصادقة تبقى برمز الجهاز */
export const APP_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'https://127.0.0.1',
]);

function appOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  return APP_ORIGINS.has(origin) || EXTRA_ORIGINS.has(origin) ? origin : '';
}

/** رؤوس CORS لتطبيق الجوال فقط — لا تُفتح للإنترنت */
function withCors(request, res) {
  const origin = appOrigin(request);
  if (!origin) return res;
  const out = new Response(res.body, res);
  out.headers.set('Access-Control-Allow-Origin', origin);
  out.headers.set(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, X-Est-Token, X-Backup-Passphrase'
  );
  out.headers.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
  out.headers.set('Access-Control-Max-Age', '600');
  out.headers.append('Vary', 'Origin');
  return out;
}

function bearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

/**
 * رموز وصول قصيرة العمر لروابط الملفات والطباعة فقط.
 * ليست جلسات: لا تُقبل في Authorization، ولا تصلح إلا لطلب GET/HEAD على المسار
 * نفسه (بما في ذلك الاستعلام) الذي صدرت له. مدة الصلاحية قصيرة حتى لا يتحول
 * رابط مسرّب إلى وصول دائم.
 */
const ACCESS_TOKEN_TTL_SECONDS = 10 * 60;
/* رابط مشاركة محضر مكتوب: أسبوع، ومقصور على مسارات الطباعة فقط. */
const SHARE_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const PRINT_ACCESS_PATH = /\/(?:print|voucher|docx|export|approved|cover)(?:\/|$)/i;

/** فئة المسار تُستخرج من المسار نفسه، ولا تُقبل من العميل. */
function accessScopeForPath(value) {
  let path;
  try {
    path = new URL(String(value), 'http://access.local').pathname;
  } catch {
    return null;
  }
  if (path.startsWith('/api/files/')) return 'files';
  if (path.startsWith('/api/') && !path.startsWith('/api/files/') && PRINT_ACCESS_PATH.test(path)) return 'print';
  return null;
}

/**
 * مفتاح المسار الكامل: المسار + الاستعلام بعد حذف رمز الوصول وترتيب المعاملات.
 * ربط الاستعلام يمنع إعادة استخدام رمز طباعة جلسة على جلسة أخرى بالمسار نفسه.
 */
function canonicalAccessPath(pathname, search = '') {
  const params = new URLSearchParams(search);
  params.delete('access_token');
  params.sort();
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}`;
}

/** المسار الكامل المخزن يجب أن يطابق طلب GET/HEAD نفسه حرفيًا. */
function accessTokenAllows(scope, requestPath, tokenPath) {
  const path = String(requestPath || '');
  return (
    typeof tokenPath === 'string' &&
    tokenPath === path &&
    accessScopeForPath(path) === scope
  );
}

/** يقبل مسار API فقط، ويرفض الروابط المطلقة أو الأجزاء أو رمزًا داخل المسار. */
function normalizeAccessPath(value) {
  const raw = String(value || '').trim();
  if (!raw.startsWith('/api/')) return null;
  try {
    const url = new URL(raw, 'http://access.local');
    if (url.origin !== 'http://access.local' || url.hash || url.searchParams.has('access_token')) return null;
    return canonicalAccessPath(url.pathname, url.search);
  } catch {
    return null;
  }
}

async function accessTokenUser(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return null;
  const raw = url.searchParams.get('access_token');
  if (!raw) return null;
  const requestPath = canonicalAccessPath(url.pathname, url.search);
  const row = await env.DB.prepare(
    `SELECT u.id, u.name, u.username, u.email, u.role, u.active, u.permissions, u.created_at, t.scope, t.path
       FROM access_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.expires_at > ? AND u.active = 1`
  )
    .bind(await sha256hex(raw), nowIso())
    .first();
  if (!row || !accessTokenAllows(row.scope, requestPath, row.path)) return null;
  return row;
}

export async function currentUser(request, env) {
  const token = readCookie(request, SESSION_COOKIE) || bearerToken(request);
  if (!token) return accessTokenUser(request, env);
  const hash = await sha256hex(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.name, u.username, u.email, u.role, u.active, u.permissions, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`
  )
    .bind(hash, nowIso())
    .first();
  return row || null;
}

async function createSession(request, env, userId, days = SESSION_DAYS) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32)), true);
  const expires = new Date(Date.now() + days * 864e5).toISOString();
  await env.DB.prepare(
    'INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)'
  )
    .bind(await sha256hex(token), userId, expires, nowIso())
    .run();
  return token;
}

/** تحويل صارم لأعلام JSON — النص "false" لا يُعتبر صلاحية */
function parseFlag(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function parsePermissions(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
    if (parsed && typeof parsed === 'object') {
      const out = {};
      for (const key of ['canDelete', 'can_delete', 'delete']) {
        if (key in parsed) {
          out.canDelete = parseFlag(parsed[key]);
          break;
        }
      }
      if (Array.isArray(parsed.modules)) {
        const allowed = new Set(Object.keys(MODULES));
        out.modules = parsed.modules.filter((m) => typeof m === 'string' && (allowed.has(m) || m === 'tasks'));
      }
      return out;
    }
    return {};
  } catch {
    return {};
  }
}

export function canDelete(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const p = parsePermissions(user.permissions);
  if (Array.isArray(p)) return p.includes('delete') || p.includes('*');
  return parseFlag(p.canDelete);
}

/** ترتيب الاستعادة: الآباء أولًا ثم الأبناء (والحذف بالعكس) */
const RESTORE_ORDER = [
  'users',
  'clients',
  'cases',
  'hearings',
  'case_documents',
  'client_documents',
  'case_deadlines',
  'client_trust_transactions',
  'finance_agreements',
  'finance_charges',
  'finance_invoices',
  'finance_invoice_items',
  'finance_transactions',
  'arbitration_cases',
  'arb_cases',
  'arb_parties',
  'arb_sessions',
  'arb_exhibits',
  'arb_awards',
  'arb_post_award',
  'est_cases',
  'est_experts',
  'est_heirs',
  'est_assets',
  'est_liabilities',
  'est_survey_data',
  'est_sessions',
  'est_exhibits',
  'est_distributions',
  'estate_cases',
  'estate_heirs',
  'estate_parcels',
  'estate_sessions',
  'estate_documents',
  'estate_assignments',
  'estate_audit_log',
  'archive_documents',
  'legal_sources',
  'tasks',
  'notifications',
  'operation_log',
  'login_failures',
  'office_settings',
  'currency_rates',
  'schema_migrations',
  'sessions',
  'login_invites',
];

/** تنفيذ جمل D1 على دفعات صغيرة (حد الـ batch في D1) */
async function runStatementBatches(env, statements, size = 20) {
  for (let i = 0; i < statements.length; i += size) {
    await env.DB.batch(statements.slice(i, i + size));
  }
}

/**
 * صلاحية التعديل النهائي — منفصلة تمامًا عن الحذف.
 * المتدرب للقراءة ورفع المسودات فقط؛ الحذف يبقى بصلاحيته المستقلة (canDelete).
 */
export function canEdit(user) {
  if (!user) return false;
  return !READONLY_ROLES.includes(user.role);
}

/** الأدوار المصرّح لها بالاطلاع على البيانات المالية — المدير والمحاسب فقط */
export const FINANCE_ROLES = ['admin', 'accountant'];

export function canViewFinance(user) {
  return Boolean(user) && FINANCE_ROLES.includes(user.role);
}

/** الأدوار التي لا ترى إلا القضايا المسندة إليها والموكلين المرتبطين بها */
export function isScopedStaff(staff) {
  return Boolean(staff) && (staff.role === 'lawyer' || staff.role === 'trainee');
}

export function permsFor(user) {
  const custom = parsePermissions(user.permissions);
  const customModules = !Array.isArray(custom) && Array.isArray(custom.modules) ? custom.modules : null;
  const modules = user.role !== 'admin' && customModules ? customModules : (ROLE_PERMS[user.role] || []);
  return {
    modules,
    canDelete: canDelete(user),
    canEdit: canEdit(user),
    canWrite: (perm) => modules.includes(perm),
  };
}

function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    full_name: u.name,
    username: u.username,
    email: u.email || null,
    role: u.role,
    active: Number(u.active) || 0,
    can_delete: canDelete(u) ? 1 : 0,
    can_edit: canEdit(u) ? 1 : 0,
  };
}

/** عدّ المديرين النشطين (مع استثناء اختياري) — لحماية آخر مدير نشط */
async function activeAdminCount(env, excludeId) {
  const row = excludeId
    ? await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE lower(role) = 'admin' AND active = 1 AND id <> ?")
        .bind(excludeId)
        .first()
    : await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE lower(role) = 'admin' AND active = 1").first();
  return Number(row?.n) || 0;
}

/** هل البريد مستخدمًا في حساب آخر؟ (مقارنة غير حساسة لحالة الأحرف) */
async function emailTaken(env, email, excludeId) {
  const value = String(email || '').trim();
  if (!value) return false;
  const row = excludeId
    ? await env.DB.prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND id <> ? LIMIT 1')
        .bind(value, excludeId)
        .first()
    : await env.DB.prepare('SELECT id FROM users WHERE lower(email) = lower(?) LIMIT 1').bind(value).first();
  return Boolean(row);
}

/** هل يمكن إسناد القضية لهذا العضو؟ (مدير/محامٍ/متدرب نشط) */
async function isAssignableStaff(env, id) {
  if (!id) return false;
  const row = await env.DB.prepare(
    "SELECT 1 AS ok FROM users WHERE id = ? AND active = 1 AND role IN ('admin','lawyer','trainee')"
  )
    .bind(id)
    .first();
  return Boolean(row);
}

/**
 * أصول إضافية موثوقة لنشر الخادم خلف وكيل عكسي يغيّر Host (نفق/بروكسي)،
 * تُضبط صراحةً في متغير البيئة WHB_ALLOWED_ORIGINS مفصولة بفواصل.
 * لا تُفعَّل افتراضيًا، ولا تُستنتج من ترويسات الطلب.
 */
export const EXTRA_ORIGINS = new Set(
  (typeof process !== 'undefined' && process.env && process.env.WHB_ALLOWED_ORIGINS
    ? String(process.env.WHB_ALLOWED_ORIGINS)
    : ''
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  // تطبيق الجوال الأصلي (Capacitor) — الحماية تبقى بجلسة الجهاز
  if (APP_ORIGINS.has(origin)) return true;
  if (EXTRA_ORIGINS.has(origin)) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* تسجيل العمليات                                                      */
/* ------------------------------------------------------------------ */
/** عنوان العميل الفعلي خلف وكيل عكسي، أو local في تشغيل سطح المكتب. */
function clientIp(request) {
  const raw =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For') ||
    request.headers.get('X-Real-IP') ||
    '';
  return String(raw).split(',')[0].trim().slice(0, 80) || 'local';
}

async function logOperation(env, staff, request, status) {
  try {
    const url = new URL(request.url);
    await env.DB.prepare(
      `INSERT INTO operation_log (id, user_id, user_name, role, method, path, status, ip, user_agent, at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        uuid(),
        staff?.id || null,
        staff?.name || null,
        staff?.role || null,
        request.method,
        url.pathname.slice(0, 200),
        status,
        clientIp(request),
        (request.headers.get('User-Agent') || '').slice(0, 200),
        nowIso()
      )
      .run();
  } catch {
    /* لا نُفشل الطلب بسبب سجل العمليات */
  }
}

/* ------------------------------------------------------------------ */
/* سجل التدقيق القانوني — قبل/بعد                                      */
/* ------------------------------------------------------------------ */
const AUDITED_MODULES = new Set(['cases', 'clients', 'hearings', 'documents', 'transactions']);

function auditJson(value) {
  if (value === undefined || value === null) return null;
  try {
    const text = JSON.stringify(value);
    return text.length > 20000 ? `${text.slice(0, 20000)}…` : text;
  } catch {
    return null;
  }
}

/** يسجل التغيير ولا يُفشل الطلب إن تعذّر التسجيل */
async function auditChange(env, staff, { table, recordId, action, before, after, ip = '' }) {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_trail
         (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, ip, at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        uuid(),
        table,
        String(recordId),
        action,
        staff?.id || null,
        staff?.name || null,
        staff?.role || null,
        auditJson(before),
        auditJson(after),
        ip || null,
        nowIso()
      )
      .run();
  } catch (e) {
    console.error('audit log failed', e && e.message ? e.message : e);
  }
}

/** يزامن cases.next_hearing مع أقرب جلسة قادمة غير ملغاة */
async function syncNextHearing(env, caseId) {
  if (!caseId) return;
  try {
    const next = await env.DB.prepare(
      `SELECT MIN(substr(date, 1, 10)) AS next_date FROM hearings
        WHERE case_id = ? AND status <> 'ملغاة' AND substr(date, 1, 10) >= ?`
    )
      .bind(caseId, today())
      .first();
    await env.DB.prepare('UPDATE cases SET next_hearing = ? WHERE id = ?')
      .bind(next?.next_date || null, caseId)
      .run();
  } catch {
    /* لا نُفشل العملية الأصلية بسبب المزامنة */
  }
}

/* ------------------------------------------------------------------ */
/* الحقول والعزل                                                       */
/* ------------------------------------------------------------------ */
/**
 * حدود منطقية للحقول الرقمية الحسّاسة — تمنع Infinity وNaN والمبالغ/الأحجام المستحيلة.
 * المبالغ بالريال اليمني وأعلى سقف 1e12 (تريليون) لتفادي الأخطاء الواضحة لا للحد من أعمال حقيقية.
 */
const NUMERIC_LIMITS = {
  amount: [0, 1e12, 'المبلغ'],
  fee_total: [0, 1e12, 'قيمة الأتعاب'],
  fee_paid: [0, 1e12, 'المدفوع من الأتعاب'],
  session_fee: [0, 1e12, 'قيمة الجلسة'],
  total_amount: [0, 1e12, 'المبلغ الإجمالي'],
  per_session_amount: [0, 1e12, 'قيمة الجلسة'],
  estate_value: [0, 1e12, 'قيمة التركة'],
  debts: [0, 1e12, 'الديون'],
  size: [0, 25 * 1024 * 1024, 'حجم الملف'],
  minutes_size: [0, 25 * 1024 * 1024, 'حجم المحضر'],
  voucher_size: [0, 25 * 1024 * 1024, 'حجم السند'],
  signed_size: [0, 25 * 1024 * 1024, 'حجم الاتفاقية'],
  attachment_size: [0, 25 * 1024 * 1024, 'حجم المرفق'],
  file_size: [0, 25 * 1024 * 1024, 'حجم الملف'],
  year: [1900, 2100, 'السنة'],
  weight: [0, 1, 'الوزن الاستدلالي'],
  pages: [1, 100000, 'عدد الصفحات'],
  deadline_months: [1, 120, 'مدة التحكيم'],
};

function cleanBody(module, body, { partial }) {
  const def = MODULES[module];
  const out = {};
  for (const [key, spec] of Object.entries(def.fields)) {
    if (!(key in body)) continue;
    const type = spec[0];
    let value = body[key];
    if (value === '' || value === null || value === undefined) {
      // نترك القيمة الفارغة للحقول الرقمية والقوائم كي يُطبَّق الافتراضي في القاعدة
      if (type === 'number' || type === 'select') continue;
      value = null;
    }
    if (value !== null) {
      if (type === 'number') {
        const n = Number(value);
        if (!Number.isFinite(n)) return { error: `قيمة غير صالحة للحقل «${spec[1]}»` };
        const limit = NUMERIC_LIMITS[key];
        if (limit && (n < limit[0] || n > limit[1])) {
          return {
            error: `قيمة غير منطقية للحقل «${limit[2] || spec[1]}» — المسموح من ${limit[0]} إلى ${limit[1]}`,
          };
        }
        if (!limit && Math.abs(n) > 1e15) return { error: `قيمة خارج النطاق للحقل «${spec[1]}»` };
        value = n;
      } else if (type === 'select') {
        const allowed = (spec[2] || []).map((o) => (Array.isArray(o) ? o[0] : o));
        if (allowed.length && !allowed.includes(value)) return { error: `قيمة غير مسموحة للحقل «${spec[1]}»` };
        value = String(value);
      } else {
        value = String(value);
      }
    }
    out[key] = value;
  }

  if (!partial) {
    for (const req of def.required || []) {
      const v = out[req] ?? body[req];
      if (v === undefined || v === null || v === '') {
        return { error: `الحقل «${def.fields[req]?.[1] || req}» مطلوب` };
      }
    }
  }
  return { values: out };
}

/** حقول الأتعاب في القضية — للمدير والمحاسب فقط */
const CASE_FINANCE_FIELDS = ['fee_total', 'fee_paid', 'fee_mode', 'fee_stage', 'fee_currency', 'session_fee'];

function stripCaseFinance(row) {
  if (!row) return row;
  const out = { ...row };
  for (const field of CASE_FINANCE_FIELDS) delete out[field];
  return out;
}

/** عزل القضية والموكل: المحامي والمتدرب لا يريان إلا ما أُسند إليهما */
export function scopeFor(module, staff) {
  if (!isScopedStaff(staff)) return { sql: '', params: [] };

  if (module === 'cases') {
    return { sql: ' AND assigned_lawyer_id = ?', params: [staff.id] };
  }
  if (module === 'hearings' || module === 'documents') {
    return {
      sql: ' AND case_id IN (SELECT id FROM cases WHERE assigned_lawyer_id = ?)',
      params: [staff.id],
    };
  }
  if (module === 'clients') {
    return {
      sql: ' AND (id IN (SELECT client_id FROM cases WHERE assigned_lawyer_id = ?) OR created_by = ?)',
      params: [staff.id, staff.id],
    };
  }
  if (module === 'archive') {
    // الأرشيف يعكس مستندات القضايا — يُعزل بنفس رقم القضية المسندة أو ما رفعه العضو
    return {
      sql: ' AND (court_case_no IN (SELECT case_number FROM cases WHERE assigned_lawyer_id = ?) OR created_by = ?)',
      params: [staff.id, staff.id],
    };
  }
  if (module === 'tasks') {
    return { sql: ' AND (assignee IS NULL OR assignee = ?)', params: [staff.id] };
  }
  return { sql: '', params: [] };
}

/* ------------------------------------------------------------------ */
/* التهيئة التلقائية عند الإنشاء                                       */
/* ------------------------------------------------------------------ */
/**
 * رقم أرشيف مستندات عربي تسلسلي سنوي: أ-٢٠٢٦-٠٠٠١ بلا حروف لاتينية.
 * يقرأ أعلى رقم عربي أو قديم بنفس السنة ثم يزيده واحدًا.
 */
async function nextSequential(env, table, column, prefix, width = 4) {
  const year = new Date().getFullYear();
  const patterns = yearPatterns(year);
  const next = (await maxSerial(env, table, column, patterns)) + 1;
  return arabicTagged('أ', year, next, width);
}

const ARCHIVE_FILE_TYPES = new Set(['قضية منتهية', 'حكم', 'عقد', 'استشارة', 'مراسلة', 'أخرى']);

/**
 * أرشفة تلقائية لأي ملف يُضاف إلى قضية: رقم أرشيف متسلسل + باركود مشتق
 * + ترتيب الملف داخل ملف القضية (1، 2، 3…).
 * فشل الأرشفة لا يُفشل حفظ المستند في ملف القضية.
 */
async function archiveCaseDocument(env, user, caseRow, doc) {
  if (!caseRow || !doc?.key) return null;
  const year = new Date().getFullYear();
  let archiveNo = await nextSequential(env, 'archive_documents', 'archive_no', '', 4);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const clash = await env.DB.prepare('SELECT id FROM archive_documents WHERE barcode = ? OR archive_no = ?')
      .bind(archiveNo, archiveNo)
      .first();
    if (!clash) break;
    archiveNo = arabicTagged('أ', year, Number(toLatinDigits(archiveNo).split('-').pop() || 0) + 1, 4);
  }
  const last = await env.DB.prepare('SELECT MAX(case_file_order) AS n FROM archive_documents WHERE court_case_no = ?')
    .bind(String(caseRow.case_number || ''))
    .first();
  const order = Number(last?.n || 0) + 1;
  const id = uuid();
  const now = nowIso();
  const type = ARCHIVE_FILE_TYPES.has(String(doc.type)) ? String(doc.type) : 'أخرى';
  await env.DB.prepare(
    `INSERT INTO archive_documents
       (id, title, year, type, archive_kind, barcode, archive_no, court_case_no, court, client, opponent,
        status, file_key, file_name, file_mime, file_size, file_uploaded_at, created_by,
        added_at, created_at, updated_at, case_file_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      String(doc.title || doc.name || 'مستند').slice(0, 160),
      year,
      type,
      'أرشيف قضايا',
      archiveNo,
      archiveNo,
      caseRow.case_number || null,
      caseRow.court || null,
      caseRow.client_name || null,
      caseRow.opponent_name || null,
      'مقيد',
      doc.key,
      String(doc.name || 'مستند').slice(0, 160),
      doc.mime || 'application/octet-stream',
      Number(doc.size) || 0,
      now,
      user.id,
      now,
      now,
      now,
      order
    )
    .run();
  return { id, archive_no: archiveNo, barcode: archiveNo, case_file_order: order };
}

async function autofill(env, module, values, staff) {
  const year = new Date().getFullYear();
  switch (module) {
    case 'clients':
      // رمز تسلسلي مستمر CLT-0001 يربط الموكل بقضاياه ووكالاته في بطاقته
      if (!values.code) values.code = await nextClientCode(env);
      // من أنشأ الموكّل يراه حتى قبل فتح قضية باسمه (مع بقاء عزل بقية الموكلين)
      if (staff?.id) values.created_by = staff.id;
      break;
    case 'cases':
      // ترقيم متسلسل من أعلى رقم في القضايا أو الأرشيف القديم — لا أرقام عشوائية
      if (!values.case_number) values.case_number = await nextCaseNumber(env, year);
      if (!values.poa_number) values.poa_number = await nextPoaNumber(env, year);
      if (!values.opened_at) values.opened_at = today();
      // عمود court القديم يبقى مملوءًا بمكان النظر المختار من الجهة الهرمية
      if (!values.court) {
        values.court = String(values.venue_entity || values.venue_branch || values.prosecution_degree || '').trim();
      }
      if (!values.assigned_lawyer_id && (staff.role === 'lawyer' || staff.role === 'trainee'))
        values.assigned_lawyer_id = staff.id;
      break;
    case 'documents':
      if (!values.file_name) values.file_name = 'ملف';
      if (!values.mime) values.mime = 'application/octet-stream';
      break;
    case 'archive': {
      // رقم الأرشيف عربي تسلسلي سنوي، والباركود هو الرقم نفسه
      if (!values.archive_no) {
        let candidate = await nextSequential(env, 'archive_documents', 'archive_no', '', 4);
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const clash = await env.DB.prepare('SELECT id FROM archive_documents WHERE barcode = ?')
            .bind(candidate)
            .first();
          if (!clash) break;
          candidate = arabicTagged('أ', year, Number(toLatinDigits(candidate).split('-').pop() || 0) + 1, 4);
        }
        values.archive_no = candidate;
      }
      if (!values.barcode) values.barcode = values.archive_no;
      if (!values.year) values.year = year;
      values.added_at = nowIso();
      break;
    }
    case 'transactions':
      if (!values.txn_date) values.txn_date = today();
      break;
    case 'arbitration':
      if (!values.ref) values.ref = `WHB-ARB-${year}-${rand(4)}`;
      if (!values.opened_at) values.opened_at = today();
      if (!values.deadline_start) values.deadline_start = values.opened_at;
      break;
    case 'estates':
      if (!values.ref) values.ref = `WHB-EST-${year}-${rand(4)}`;
      break;
    case 'heirs':
      if (!values.sort_order) values.sort_order = 0;
      break;
    case 'tasks':
      if (values.done === undefined) values.done = '0';
      break;
    default:
      break;
  }
  return values;
}

/** يقتصر على الأعمدة الموجودة فعليًا في الجدول */
function existingOnly(cols, obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (cols.includes(k)) out[k] = v;
  return out;
}

/* ------------------------------------------------------------------ */
/* المهل والعملات وتعارض المصالح                                       */
/* ------------------------------------------------------------------ */
function addDays(isoDate, days) {
  const base = String(isoDate || today()).slice(0, 10);
  const d = new Date(`${base}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return base;
  d.setUTCDate(d.getUTCDate() + (Number(days) || 0));
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromDate, toDate) {
  const a = new Date(`${String(toDate).slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${String(fromDate).slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / 864e5);
}

async function readRates(env) {
  const map = {};
  try {
    const rows = await env.DB.prepare('SELECT code, name, rate_to_yer, updated_at FROM currency_rates').all();
    for (const r of rows.results || []) {
      const rate = Number(r.rate_to_yer);
      map[r.code] = {
        code: r.code,
        name: r.name,
        // سعر مفقود أو غير صالح يبقى null — لا تحويل صامت 1:1
        rate: Number.isFinite(rate) && rate > 0 ? rate : null,
        updated_at: r.updated_at,
      };
    }
  } catch {
    /* الجدول غير مهيأ بعد */
  }
  // العملات المعتمدة موجودة دائمًا بأسعارها الافتراضية إن لم تُحفظ بعد
  for (const [code, name, rate] of DEFAULT_CURRENCY_RATES) {
    if (!map[code]) map[code] = { code, name, rate, updated_at: null };
  }
  if (!map.YER) map.YER = { code: 'YER', name: CURRENCY_NAMES.YER || 'ريال يمني', rate: 1, updated_at: null };
  return map;
}

/** يبحث اسمًا في الموكلين (حاليين وسابقين) وفي أسماء الخصوم المسجلة بقضايا سابقة */
async function findConflicts(env, rawName) {
  const name = String(rawName || '').trim();
  if (name.length < 3) return [];
  const like = `%${name}%`;
  const asClient = await env.DB.prepare(
    `SELECT id, code, name, status, phone FROM clients
      WHERE name LIKE ? ORDER BY created_at DESC LIMIT 10`
  )
    .bind(like)
    .all()
    .catch(() => ({ results: [] }));
  const asOpponent = await env.DB.prepare(
    `SELECT c.id, c.case_number, c.subject, c.court, c.status, c.opponent_name
       FROM cases c
      WHERE c.opponent_name IS NOT NULL AND c.opponent_name LIKE ?
      ORDER BY c.opened_at DESC LIMIT 10`
  )
    .bind(like)
    .all()
    .catch(() => ({ results: [] }));

  const matches = [];
  for (const row of asClient.results || []) {
    matches.push({
      type: 'client',
      severity: row.status === 'نشط' ? 'high' : 'medium',
      title: row.status === 'نشط' ? 'خصم مسجَّل كموكل حالي' : 'خصم مسجَّل كموكل سابق',
      ref: row.code,
      name: row.name,
      detail: `حالة الموكّل: ${row.status || '—'}${row.phone ? ` · ${row.phone}` : ''}`,
      id: row.id,
    });
  }
  for (const row of asOpponent.results || []) {
    matches.push({
      type: 'opponent',
      severity: 'medium',
      title: 'الاسم مسجَّل كخصم في قضية سابقة',
      ref: row.case_number,
      name: row.opponent_name,
      detail: `${row.subject || 'قضية'} — ${row.court || 'المحكمة'} (${row.status || '—'})`,
      id: row.id,
    });
  }
  return matches;
}

/** يمنع جدولة جلستين لنفس المحامي في نفس التاريخ والوقت */
async function hearingClash(env, { caseId, date, time, excludeId }) {
  if (!caseId || !date || !time) return null;
  const target = await env.DB.prepare('SELECT assigned_lawyer_id, case_number, subject FROM cases WHERE id = ?')
    .bind(caseId)
    .first();
  if (!target || !target.assigned_lawyer_id) return null;
  const clash = await env.DB.prepare(
    `SELECT h.id, h.date, h.time, c2.case_number, c2.subject, u.name AS lawyer_name
       FROM hearings h
       JOIN cases c2 ON c2.id = h.case_id
       LEFT JOIN users u ON u.id = c2.assigned_lawyer_id
      WHERE h.date = ? AND h.time = ? AND h.id <> ? AND c2.assigned_lawyer_id = ?
      LIMIT 1`
  )
    .bind(date, time, excludeId || '', target.assigned_lawyer_id)
    .first();
  if (!clash) return null;
  return {
    message: `تعارض في الموعد: ${clash.lawyer_name || 'المحامي المسؤول'} لديه جلسة أخرى في ${clash.date} الساعة ${clash.time} (قضية ${clash.case_number} — ${clash.subject})`,
    clash,
  };
}

async function readOfficeSettings(env) {
  const rows = await env.DB.prepare('SELECT setting_key, setting_value FROM office_settings').all();
  const map = {};
  for (const r of rows.results || []) map[r.setting_key] = r.setting_value;
  let letter = {};
  try {
    letter = JSON.parse(map.minute_letterhead || '{}') || {};
  } catch {
    letter = {};
  }
  const rem = parseReminderSettings(map);
  // اسم المكتب من الترخيص ما لم تُخصّصه الإعدادات — لنسخة تُباع لأي مكتب
  const licensedOffice = env?.LICENSE?.office;
  const licenseName =
    typeof licensedOffice === 'string' ? licensedOffice : String(licensedOffice?.name || '').trim();
  const configuredName = String(letter.officeName || '').trim();
  const proceduralName =
    configuredName === BRAND.full || /WHB\s*Lex/i.test(configuredName) || /وَهْب\s*ليكس/.test(configuredName);
  /* الصفة المهنية تُضبط قبل الاسم: تُستخدم للاسم الافتراضي إن لم يُخصّص بعد */
  const profession = ['lawyer', 'notary', 'arbitrator', 'mixed'].includes(letter.profession)
    ? letter.profession
    : 'lawyer';
  const defaultName =
    {
      lawyer: 'مكتب المحاماة',
      notary: 'الأمين الشرعي',
      arbitrator: 'مركز التحكيم',
      mixed: 'مكتب المحاماة والتوثيق',
    }[profession] || 'مكتب المحاماة';
  const resolvedName =
    configuredName && !proceduralName ? configuredName : licenseName || defaultName;
  const officeLinks = {};
  for (const field of OFFICE_LINK_FIELDS) {
    officeLinks[field.key] =
      field.kind === 'phone' ? normalizeWhatsAppNumber(letter[field.key]) : normalizeOfficeUrl(letter[field.key]);
  }
  return {
    office_name: resolvedName,
    profession,
    notary_register: letter.notaryRegister || '',
    notary_area: letter.notaryArea || '',
    name_en: letter.officeNameEn || '',
    specialties: letter.specialties || letter.department || '',
    manager_name: letter.managerName || '',
    manager_title: letter.managerTitle || '',
    license_no: letter.licenseNo || '',
    template: ['royal', 'classic', 'modern'].includes(letter.template) ? letter.template : 'royal',
    mark: normalizeMark(letter.mark),
    paper_mode: letter.paperMode === 'preprinted' ? 'preprinted' : 'letterhead',
    paper_margin_mm:
      Math.min(80, Math.max(0, Number(letter.paperMarginMm ?? 40) || 0)),
    font: letter.font || '',
    department: letter.department || '',
    address: letter.address || '',
    phone: letter.phone || '',
    mobile: letter.mobile || '',
    email: letter.email || '',
    letterhead:
      [resolvedName, String(letter.department || '').trim()].filter(Boolean).join(' — ') || 'مكتب المحاماة',
    logo_key: letter.logoKey || '',
    minute_default_letterhead: normalizeMinuteLetterhead(map.minute_default_letterhead),
    ...officeLinks,
    brand_name: BRAND.full,
    brand_tagline: BRAND.tagline,
    currency: 'YER',
    reminder_days: reminderDays(rem.days),
    reminder_template: String(rem.template || DEFAULT_REMINDER_TEMPLATE).slice(0, 4000),
    sms_enabled: Boolean(rem.sms_enabled),
    sms_url: String(rem.sms_url || ''),
    sms_token_set: Boolean(rem.sms_token),
    auto_client_reminder: Boolean(rem.auto_client_reminder),
  };
}

/* ------------------------------------------------------------------ */
/* حقيبة الجلسة وتذكيرات الجلسات                                       */
/* ------------------------------------------------------------------ */
const REMINDER_SETTINGS_KEY = 'hearing_reminders';
const BAG_FIELDS = ['prev_decision', 'office_commitments', 'opponent_commitments', 'manager_instructions'];

export function reminderDays(value) {
  return Number(value) === 4 ? 4 : 3;
}

function parseReminderSettings(map) {
  try {
    return JSON.parse(map?.[REMINDER_SETTINGS_KEY] || '{}') || {};
  } catch {
    return {};
  }
}

async function readReminderConfig(env) {
  const rows = await env.DB.prepare('SELECT setting_key, setting_value FROM office_settings WHERE setting_key = ?')
    .bind(REMINDER_SETTINGS_KEY)
    .all();
  const map = {};
  for (const r of rows.results || []) map[r.setting_key] = r.setting_value;
  const parsed = parseReminderSettings(map);
  return {
    days: reminderDays(parsed.days),
    template: String(parsed.template || DEFAULT_REMINDER_TEMPLATE).slice(0, 4000),
    sms_enabled: Boolean(parsed.sms_enabled),
    sms_url: String(parsed.sms_url || '').trim(),
    sms_token: String(parsed.sms_token || ''),
    auto_client_reminder: Boolean(parsed.auto_client_reminder),
  };
}

export function renderReminderTemplate(template, vars) {
  return String(template || DEFAULT_REMINDER_TEMPLATE).replace(
    /\{(client|case_number|court|date|time|office|commitments|next_date)\}/g,
    (_m, key) => String(vars[key] ?? '')
  );
}

/** يرفق مهام المحامي المكلف بكل جلسة (مهام القضية نفسها + المهام العامة) */
async function attachBagTasks(env, items) {
  if (!items.length) return items;
  const lawyerIds = [...new Set(items.map((h) => h.assigned_lawyer_id).filter(Boolean))];
  if (!lawyerIds.length) return items.map((h) => ({ ...h, tasks: [] }));
  const rows = await env.DB.prepare(
    `SELECT id, title, due, priority, done, assignee, case_ref FROM tasks
      WHERE done = 0 AND assignee IN (${lawyerIds.map(() => '?').join(',')})
      ORDER BY (due IS NULL), due ASC LIMIT 500`
  )
    .bind(...lawyerIds)
    .all();
  const tasks = rows.results || [];
  return items.map((h) => ({
    ...h,
    tasks: tasks
      .filter(
        (t) =>
          t.assignee === h.assigned_lawyer_id &&
          (!t.case_ref || t.case_ref === h.case_number || t.case_ref === h.case_id)
      )
      .map((t) => ({ ...t, general: !t.case_ref })),
  }));
}

async function hearingBagItems(env, user, { days = 30, limit = 100 } = {}) {
  const from = today();
  const to = addDays(from, Math.min(Math.max(Number(days) || 30, 1), 180));
  const scope = isScopedStaff(user) ? ' AND c.assigned_lawyer_id = ?' : '';
  const rows = await env.DB.prepare(
    `SELECT h.id, h.case_id, h.date, h.time, h.status, h.decision, h.next_date,
            COALESCE(NULLIF(h.prev_decision, ''),
              (SELECT h2.decision FROM hearings h2
                WHERE h2.case_id = h.case_id AND h2.date < h.date
                  AND h2.decision IS NOT NULL AND h2.decision <> ''
                ORDER BY h2.date DESC, h2.created_at DESC LIMIT 1)) AS prev_decision,
            h.office_commitments, h.opponent_commitments, h.manager_instructions,
            h.judge_name, h.circuit_name,
            c.case_number, c.subject, c.court, c.assigned_lawyer_id, c.next_hearing,
            cl.id AS client_id, cl.name AS client_name, cl.phone AS client_phone, cl.whatsapp AS client_whatsapp,
            u.name AS lawyer_name
       FROM hearings h
       JOIN cases c ON c.id = h.case_id
       LEFT JOIN clients cl ON cl.id = c.client_id
       LEFT JOIN users u ON u.id = c.assigned_lawyer_id
      WHERE h.date >= ? AND h.date <= ? AND h.status NOT IN ('منعقدة','ملغاة')${scope}
      ORDER BY h.date ASC, h.time ASC LIMIT ?`
  )
    .bind(from, to, ...(isScopedStaff(user) ? [user.id] : []), limit)
    .all();
  return attachBagTasks(env, rows.results || []);
}

function reminderTitle(item, daysLeft) {
  return `تذكير جلسة بعد ${daysLeft} ${daysLeft === 1 ? 'يوم' : 'أيام'} — قضية ${item.case_number}`;
}

function reminderBody(item, daysLeft, office) {
  const lines = [
    `القضية ${item.case_number}${item.subject ? ` — ${item.subject}` : ''}`,
    `المحكمة: ${item.court || '—'}${item.circuit_name ? ` / ${item.circuit_name}` : ''}`,
    `الموعد: ${item.date}${item.time ? ` الساعة ${item.time}` : ''} (بعد ${daysLeft} ${daysLeft === 1 ? 'يوم' : 'أيام'})`,
    `المحامي المكلف: ${item.lawyer_name || '—'}`,
  ];
  if (item.prev_decision) lines.push(`قرار الجلسة السابقة: ${item.prev_decision}`);
  if (item.office_commitments) lines.push(`التزامات المكتب: ${item.office_commitments}`);
  if (item.opponent_commitments) lines.push(`التزامات الخصم: ${item.opponent_commitments}`);
  if (item.manager_instructions) lines.push(`تعليمات مدير المكتب: ${item.manager_instructions}`);
  if (item.tasks?.length) {
    lines.push(`المهام المفتوحة (${item.tasks.length}): ${item.tasks.map((t) => t.title).join(' · ')}`);
  }
  if (office) lines.push(`— ${office}`);
  return lines.join('\n').slice(0, 4000);
}

async function insertReminder(env, row) {
  await env.DB.prepare(
    `INSERT INTO hearing_reminders
       (id, hearing_id, case_id, user_id, recipient, channel, target, title, body, status, error, days_before, created_at, sent_at, read_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(
      uuid(),
      row.hearing_id,
      row.case_id || null,
      row.user_id || null,
      row.recipient,
      row.channel,
      row.target || null,
      row.title,
      row.body,
      row.status || 'pending',
      row.error ? String(row.error).slice(0, 300) : null,
      row.days_before || 0,
      nowIso(),
      row.sent_at || null,
      null
    )
    .run();
}

async function postReminderWebhook(cfg, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(cfg.sms_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.sms_token ? { Authorization: `Bearer ${cfg.sms_token}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text().catch(() => '');
    return {
      ok: res.ok,
      status: res.status,
      error: res.ok ? null : String(text || `HTTP ${res.status}`).slice(0, 300),
    };
  } catch (e) {
    return { ok: false, status: 0, error: String(e?.message || e).slice(0, 300) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * محرك الإشعارات: ينشئ تنبيهًا داخليًا لمدير المكتب والمحامي المكلف قبل الجلسة
 * بـ 3 أو 4 أيام (مرة واحدة لكل جلسة ومستلم)، ويرسل تذكير الموكل تلقائيًا عبر
 * بوابة SMS/Webhook إن فُعّلت. آمن لإعادة التشغيل: لا يكرر ما أُرسل.
 */
export async function runHearingReminders(env, options = {}) {
  const cfg = await readReminderConfig(env);
  const windowDays = reminderDays(options.days ?? cfg.days);
  const from = today();
  const to = addDays(from, windowDays);
  const office = (await readOfficeSettings(env)).office_name;
  const rows = await env.DB.prepare(
    `SELECT h.id, h.case_id, h.date, h.time, h.status, h.decision, h.next_date,
            COALESCE(NULLIF(h.prev_decision, ''),
              (SELECT h2.decision FROM hearings h2
                WHERE h2.case_id = h.case_id AND h2.date < h.date
                  AND h2.decision IS NOT NULL AND h2.decision <> ''
                ORDER BY h2.date DESC, h2.created_at DESC LIMIT 1)) AS prev_decision,
            h.office_commitments, h.opponent_commitments, h.manager_instructions,
            c.case_number, c.subject, c.court, c.assigned_lawyer_id,
            cl.name AS client_name, cl.phone AS client_phone, cl.whatsapp AS client_whatsapp,
            u.name AS lawyer_name
       FROM hearings h
       JOIN cases c ON c.id = h.case_id
       LEFT JOIN clients cl ON cl.id = c.client_id
       LEFT JOIN users u ON u.id = c.assigned_lawyer_id
      WHERE h.date >= ? AND h.date <= ? AND h.status NOT IN ('منعقدة','ملغاة')`
  )
    .bind(from, to)
    .all();
  const items = await attachBagTasks(env, rows.results || []);
  const admins = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1")
    .all()
    .catch(() => ({ results: [] }));
  const result = { checked: items.length, created: 0, client_sent: 0, client_failed: 0, days: windowDays };

  for (const item of items) {
    const daysLeft = Math.max(0, daysBetween(from, item.date) ?? windowDays);
    // تنبيه واحد لكل مستخدم: المحامي المكلف قد يكون مديرًا أيضًا
    const recipients = new Map();
    if (item.assigned_lawyer_id) recipients.set(item.assigned_lawyer_id, { userId: item.assigned_lawyer_id, recipient: 'lawyer' });
    for (const admin of admins.results || []) {
      if (!recipients.has(admin.id)) recipients.set(admin.id, { userId: admin.id, recipient: 'manager' });
    }

    for (const target of recipients.values()) {
      const exists = await env.DB.prepare(
        "SELECT id FROM hearing_reminders WHERE hearing_id = ? AND user_id = ? AND recipient = ? AND channel = 'inapp' LIMIT 1"
      )
        .bind(item.id, target.userId, target.recipient)
        .first();
      if (exists) continue;
      await insertReminder(env, {
        hearing_id: item.id,
        case_id: item.case_id,
        user_id: target.userId,
        recipient: target.recipient,
        channel: 'inapp',
        title: reminderTitle(item, daysLeft),
        body: reminderBody(item, daysLeft, office),
        status: 'sent',
        days_before: daysLeft,
        sent_at: nowIso(),
      });
      result.created += 1;
    }

    if (!cfg.auto_client_reminder || !cfg.sms_url) continue;
    const phone = String(item.client_whatsapp || item.client_phone || '').replace(/[^\d]/g, '');
    if (phone.length < 8) continue;
    const already = await env.DB.prepare(
      "SELECT id FROM hearing_reminders WHERE hearing_id = ? AND recipient = 'client' AND channel IN ('webhook','sms') LIMIT 1"
    )
      .bind(item.id)
      .first();
    if (already) continue;
    const message = renderReminderTemplate(cfg.template, {
      client: item.client_name || 'الموكل',
      case_number: item.case_number,
      court: item.court || '',
      date: item.date,
      time: item.time || '',
      office,
      commitments: item.office_commitments || '',
    });
    const sent = await postReminderWebhook(cfg, {
      to: phone,
      message,
      client: item.client_name || '',
      case_number: item.case_number,
      hearing_date: item.date,
      hearing_time: item.time || '',
    });
    await insertReminder(env, {
      hearing_id: item.id,
      case_id: item.case_id,
      recipient: 'client',
      channel: 'webhook',
      target: phone,
      title: 'تذكير الموكل الآلي',
      body: message,
      status: sent.ok ? 'sent' : 'failed',
      error: sent.error,
      days_before: daysLeft,
      sent_at: nowIso(),
    });
    if (sent.ok) result.client_sent += 1;
    else result.client_failed += 1;
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* ربط الملفات بالمستخدم والقضية — تحقق مركزي                         */
/* كل file_key مرتبط بسجل فعلي (قضية/موكل/رافع) ولا يُفتح إلا لمن يملك */
/* صلاحية الوصول إلى تلك القضية تحديدًا أو إلى ذلك الموكل.            */
/* ------------------------------------------------------------------ */
const FILE_LINK_PERMS = {
  documents: ['documents', 'cases'],
  minutes: ['hearings', 'cases'],
  clients: ['clients'],
  archive: ['archive'],
  arbitration: ['arbitration'],
};

/** يحدّد القضية/الموكل/الرافع الذي يملك هذا الملف من جداول الربط */
async function fileLink(env, key) {
  if (!key) return null;
  const doc = await env.DB.prepare(
    `SELECT d.case_id AS case_id, d.client_id AS client_id, d.uploaded_by AS owner_id, 'documents' AS kind
       FROM case_documents d WHERE d.file_key = ? LIMIT 1`
  )
    .bind(key)
    .first();
  if (doc) return doc;

  const minutes = await env.DB.prepare(
    `SELECT h.case_id AS case_id, c.client_id AS client_id, NULL AS owner_id, 'minutes' AS kind
       FROM hearings h JOIN cases c ON c.id = h.case_id
      WHERE h.minutes_key = ? LIMIT 1`
  )
    .bind(key)
    .first();
  if (minutes) return minutes;

  const clientDoc = await env.DB.prepare(
    `SELECT NULL AS case_id, cd.client_id AS client_id, cd.uploaded_by AS owner_id, 'clients' AS kind
       FROM client_documents cd WHERE cd.file_key = ? LIMIT 1`
  )
    .bind(key)
    .first();
  if (clientDoc) return clientDoc;

  const archive = await env.DB.prepare(
    `SELECT (SELECT id FROM cases WHERE case_number = a.court_case_no LIMIT 1) AS case_id,
            NULL AS client_id, a.created_by AS owner_id, 'archive' AS kind
       FROM archive_documents a WHERE a.file_key = ? LIMIT 1`
  )
    .bind(key)
    .first();
  if (archive) return archive;

  const agreement = await env.DB.prepare(
    `SELECT NULL AS case_id, NULL AS client_id, NULL AS owner_id, 'finance' AS kind
       FROM finance_agreements WHERE signed_key = ? LIMIT 1`
  )
    .bind(key)
    .first();
  if (agreement) return agreement;

  const voucher = await env.DB.prepare(
    `SELECT NULL AS case_id, NULL AS client_id, NULL AS owner_id, 'finance' AS kind
       FROM finance_transactions WHERE voucher_key = ? LIMIT 1`
  )
    .bind(key)
    .first();
  if (voucher) return voucher;

  const source = await env.DB.prepare(
    `SELECT NULL AS case_id, NULL AS client_id, NULL AS owner_id, 'library' AS kind
       FROM legal_sources WHERE attachment_key = ? LIMIT 1`
  )
    .bind(key)
    .first();
  if (source) return source;

  // ملفات التحكيم المعزولة: اتفاق التحكيم، المحاضر الموقّعة، حوافظ الأطراف،
  // الحكم الموقّع، وسندات التسليم والإيداع.
  try {
    const arb = await env.DB.prepare(
      `SELECT case_id, 'arbitration' AS kind FROM (
         SELECT id AS case_id, agreement_file_key AS k FROM arb_cases
         UNION ALL SELECT case_id, minutes_file_key FROM arb_sessions
         UNION ALL SELECT case_id, file_key FROM arb_exhibits
         UNION ALL SELECT case_id, signed_file_key FROM arb_awards
         UNION ALL SELECT case_id, delivery_receipt_key FROM arb_post_award
         UNION ALL SELECT case_id, deposit_receipt_key FROM arb_post_award
       ) WHERE k = ? LIMIT 1`
    )
      .bind(key)
      .first();
    if (arb?.case_id) return { case_id: null, client_id: null, owner_id: null, kind: 'arbitration', arb_case_id: arb.case_id };
  } catch {
    /* جداول التحكيم لم تُهيأ بعد */
  }

  return null;
}

/** صفة التكليف في ملف التركة المقابلة لكل دور */
const ESTATE_DUTY_BY_ROLE = {
  surveyor: 'survey',
  appraiser: 'valuation',
  divider: 'divider',
  adel: 'divider',
  clerk: 'clerk',
};

/**
 * استبدال تكليفات عضو الفريق: ملفات التركة (بدورتها) والقضايا العادية
 * (بعمود assigned_lawyer_id). يُستدعى من إنشاء/تعديل الحساب ومن شاشة التكليفات.
 */
async function replaceStaffAssignments(env, actor, userId, role, body) {
  const duty = ESTATE_DUTY_BY_ROLE[role] || '';
  const estateIds = Array.isArray(body.estate_case_ids)
    ? [...new Set(body.estate_case_ids.filter((id) => typeof id === 'string' && id))]
    : null;
  if (estateIds) {
    await env.DB.prepare('DELETE FROM est_case_assignments WHERE user_id = ?').bind(userId).run();
    for (const caseId of estateIds) {
      const exists = await env.DB.prepare('SELECT id FROM est_cases WHERE id = ?').bind(caseId).first();
      if (!exists) continue;
      await env.DB.prepare(
        `INSERT OR IGNORE INTO est_case_assignments (id, case_id, user_id, duty, assigned_by, created_at)
         VALUES (?,?,?,?,?,?)`
      )
        .bind(uuid(), caseId, userId, duty || 'viewer', actor.id, nowIso())
        .run();
    }
  }
  const caseIds = Array.isArray(body.case_ids)
    ? [...new Set(body.case_ids.filter((id) => typeof id === 'string' && id))]
    : null;
  if (caseIds) {
    await env.DB.prepare('UPDATE cases SET assigned_lawyer_id = NULL WHERE assigned_lawyer_id = ?').bind(userId).run();
    for (const caseId of caseIds) {
      await env.DB.prepare('UPDATE cases SET assigned_lawyer_id = ? WHERE id = ?').bind(userId, caseId).run();
    }
  }
  return { estate_case_ids: estateIds || [], case_ids: caseIds || [] };
}

async function canAccessCaseRecord(env, user, caseId) {
  if (!caseId) return false;
  if (!isScopedStaff(user)) return true;
  const row = await env.DB.prepare('SELECT 1 AS ok FROM cases WHERE id = ? AND assigned_lawyer_id = ?')
    .bind(caseId, user.id)
    .first();
  return Boolean(row);
}

async function canAccessClientRecord(env, user, clientId) {
  if (!clientId) return false;
  if (!isScopedStaff(user)) return true;
  const scoped = scopeFor('clients', user);
  const row = await env.DB.prepare(`SELECT 1 AS ok FROM clients WHERE id = ?${scoped.sql}`)
    .bind(clientId, ...scoped.params)
    .first();
  return Boolean(row);
}

/** هل يملك المستخدم صلاحية فتح هذا الملف تحديدًا؟ */
async function canReadFile(env, user, key) {
  const link = await fileLink(env, key);
  if (!link) return false;

  const modules = ROLE_PERMS[user.role] || [];
  const needed = FILE_LINK_PERMS[link.kind];
  if (needed && !needed.some((p) => modules.includes(p))) return false;
  if (link.kind === 'finance' && !canViewFinance(user)) return false;
  if (link.kind === 'library' && !modules.includes('library')) return false;
  // التحكيم معزول عن قضايا المكتب: الوصول لوحدة التحكيم فقط (تم التحقق أعلاه)
  if (link.kind === 'arbitration') return true;

  // القضية أولًا: صلاحية الوصول لهذه القضية تحديدًا
  if (link.case_id) return canAccessCaseRecord(env, user, link.case_id);
  if (link.client_id) return canAccessClientRecord(env, user, link.client_id);
  if (link.owner_id) return link.owner_id === user.id || user.role === 'admin';
  return user.role === 'admin';
}

/** لا يُربط إلا ملف موجود فعليًا في R2 ورفعه المستخدم الحالي (أو المدير) */
async function fileUploadProblem(env, user, key) {
  if (typeof key !== 'string' || !key.startsWith('uploads/')) return 'مفتاح ملف غير صالح';
  if (!env.FILES) return 'مخزن الملفات غير مربوط (FILES)';
  const obj = await env.FILES.head(key).catch(() => null);
  if (!obj) return 'الملف غير موجود في المخزن — أعد رفعه';
  const uploader = obj.customMetadata?.uploadedBy || '';
  if (uploader !== user.id && user.role !== 'admin') return 'لا تملك صلاحية ربط ملف رفعه غيرك';
  return '';
}

/** الملف الواحد يُربط بسجل واحد فقط (نفس القضية/الموكل مسموح) */
async function fileLinkConflict(env, key, { caseId, clientId } = {}) {
  const link = await fileLink(env, key);
  if (!link) return '';
  if (caseId && link.case_id === caseId) return '';
  if (clientId && link.client_id === clientId) return '';
  return 'هذا الملف مرتبط بسجل آخر — لا يمكن إعادة ربطه';
}

/* ------------------------------------------------------------------ */
/* النسخ الاحتياطي والاستعادة — تدفّق NDJSON بذاكرة محدودة             */
/* لا تُجمع قاعدة البيانات في الذاكرة: تصدير صفحة بصفحة، واستعادة أجزاء */
/* مُخزَّنة في R2 مع نسخة أمان تلقائية وتراجع تلقائي عند الفشل.        */
/* ------------------------------------------------------------------ */
const BACKUP_NDJSON = 'whb-legal-backup-ndjson';
const SAFETY_PREFIX = 'backups/safety';
const RESTORE_STAGE_PREFIX = 'backups/uploads';
const RESTORE_PART_LIMIT = 12 * 1024 * 1024;
const RESTORE_TOTAL_LIMIT = 250 * 1024 * 1024;
const RESTORE_ROW_LIMIT = 600000;
let restoreInProgress = false;

async function listLiveTables(env) {
  const found = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all();
  return (found.results || [])
    .map((r) => String(r.name || ''))
    .filter((name) => /^[A-Za-z0-9_]+$/.test(name))
    // جداول FTS5 الظل لا تُنسخ/تُستعاد كجداول عادية — تُبنى تلقائيًا من legal_sources
    .filter((name) => name !== 'legal_sources_fts' && !name.startsWith('legal_sources_fts_'));
}

/** ترتيب موحّد: الآباء أولًا حسب RESTORE_ORDER ثم الباقي أبجديًا */
function orderedTableList(live) {
  const set = new Set(live);
  const out = RESTORE_ORDER.filter((t) => set.has(t));
  for (const name of [...live].sort()) if (!out.includes(name)) out.push(name);
  return out;
}

/** توليد نسخة NDJSON: رأس + صفحة صفوف لكل سطر + سطر ختامي */
async function* backupLines(env) {
  const live = await listLiveTables(env);
  const ordered = orderedTableList(live);
  yield JSON.stringify({ format: BACKUP_NDJSON, version: 2, created_at: nowIso(), tables: ordered }) + '\n';
  const counts = {};
  const page = 200;
  for (const table of ordered) {
    counts[table] = 0;
    let offset = 0;
    for (;;) {
      let rows = [];
      let fallback = false;
      try {
        rows =
          (await env.DB.prepare(`SELECT * FROM "${table}" ORDER BY rowid LIMIT ? OFFSET ?`).bind(page, offset).all())
            .results || [];
      } catch {
        fallback = true;
        if (offset === 0) rows = (await env.DB.prepare(`SELECT * FROM "${table}"`).all()).results || [];
      }
      if (!rows.length) break;
      counts[table] += rows.length;
      yield JSON.stringify({ table, rows }) + '\n';
      if (fallback || rows.length < page) break;
      offset += page;
      if (offset >= 500000) break;
    }
  }
  yield JSON.stringify({ done: true, counts }) + '\n';
}

/** يحوّل مولد أسطر إلى تدفّق استجابة بضغط عكسي طبيعي */
function streamFromLines(lines) {
  const encoder = new TextEncoder();
  const iterator = lines[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(value));
      } catch (e) {
        controller.error(e);
      }
    },
  });
}

/** قراءة أسطر NDJSON من تدفّق واحد دون تجميع الملف كاملًا */
async function* readLines(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        yield line;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield buffer;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

/** قراءة أسطر NDJSON من أجزاء R2 بالترتيب مع الحفاظ على الأسطر العابرة للأجزاء */
async function* readLinesFromParts(env, keys) {
  const decoder = new TextDecoder();
  let buffer = '';
  for (const key of keys) {
    const obj = await env.FILES.get(key);
    if (!obj) throw new Error('جزء من النسخة مفقود في المخزن');
    const reader = obj.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          yield line;
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield buffer;
}

/** فحص كامل للنسخة قبل المساس بأي بيانات (بدون تجميعها في الذاكرة) */
async function validateBackupLines(env, lines) {
  const live = new Set(await listLiveTables(env));
  const ordered = orderedTableList([...live]);
  const colsCache = new Map();
  let header = null;
  let rowTotal = 0;
  let activeAdmin = false;
  let lastOrder = -1;
  const headerTables = new Set();

  for await (const raw of lines) {
    if (!raw.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'ملف النسخة تالف (سطر JSON غير صالح)', status: 400 };
    }
    if (!header) {
      if (!obj || obj.format !== BACKUP_NDJSON || Number(obj.version) !== 2 || !Array.isArray(obj.tables)) {
        return { ok: false, error: 'صيغة النسخة غير مدعومة — استخدم نسخة من هذا الإصدار', status: 400 };
      }
      for (const rawName of obj.tables) {
        const name = String(rawName);
        if (!live.has(name)) return { ok: false, error: `جدول غير موجود: ${name}`, status: 400 };
        if (headerTables.has(name)) return { ok: false, error: `جدول مكرر في النسخة: ${name}`, status: 400 };
        headerTables.add(name);
        const index = ordered.indexOf(name);
        if (index < 0 || index < lastOrder) {
          return { ok: false, error: 'ترتيب جداول النسخة غير صالح', status: 400 };
        }
        lastOrder = index;
      }
      header = obj;
      continue;
    }
    if (obj?.done) continue;
    const table = String(obj?.table || '');
    if (!headerTables.has(table)) return { ok: false, error: `جدول غير متوقع في النسخة: ${table}`, status: 400 };
    if (table === 'sessions' || table === 'login_failures') continue;
    if (!Array.isArray(obj.rows)) return { ok: false, error: `بيانات غير صالحة للجدول ${table}`, status: 400 };
    rowTotal += obj.rows.length;
    if (rowTotal > RESTORE_ROW_LIMIT) {
      return { ok: false, error: 'عدد الصفوف في النسخة يتجاوز الحد المسموح', status: 413 };
    }
    let cols = colsCache.get(table);
    if (!cols) {
      cols = await tableColumns(env, table);
      colsCache.set(table, cols);
    }
    for (const row of obj.rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return { ok: false, error: 'صف غير صالح في النسخة', status: 400 };
      }
      for (const key of Object.keys(row)) {
        if (!/^[A-Za-z0-9_]+$/.test(key) || !cols.includes(key)) {
          return { ok: false, error: `عمود غير معروف «${key}» في الجدول ${table}`, status: 400 };
        }
      }
      if (table === 'users' && String(row.role).toLowerCase() === 'admin' && Number(row.active) === 1) {
        activeAdmin = true;
      }
    }
  }

  if (!header) return { ok: false, error: 'النسخة فارغة', status: 400 };
  if (!activeAdmin) return { ok: false, error: 'النسخة لا تحتوي أي مدير نشط — رُفضت الاستعادة', status: 400 };
  return { ok: true, tables: [...headerTables], rows: rowTotal };
}

/**
 * تطبيق نسخة على قاعدة البيانات: حذف الأبناء قبل الآباء ثم إدراج بالترتيب.
 * الاستدعاء على نسخة مُتحقَّق منها فقط (المرفوعة أو نسخة الأمان).
 */
async function applyBackupLines(env, lines, currentUserId) {
  const live = await listLiveTables(env);
  const liveSet = new Set(live);
  const ordered = orderedTableList(live);

  const first = await lines.next();
  if (first.done) throw new Error('النسخة فارغة');
  let header;
  try {
    header = JSON.parse(first.value);
  } catch {
    throw new Error('رأس النسخة غير صالح');
  }
  if (!header || header.format !== BACKUP_NDJSON || Number(header.version) !== 2 || !Array.isArray(header.tables)) {
    throw new Error('صيغة النسخة غير مدعومة');
  }

  const tables = [];
  let lastOrder = -1;
  for (const rawName of header.tables) {
    const name = String(rawName);
    if (!liveSet.has(name)) throw new Error(`جدول غير موجود: ${name}`);
    const index = ordered.indexOf(name);
    if (index < 0 || index < lastOrder) throw new Error('ترتيب جداول النسخة غير صالح');
    lastOrder = index;
    tables.push(name);
  }

  const deleteTables = tables.slice().reverse();
  for (const extra of ['sessions', 'login_failures']) {
    if (liveSet.has(extra) && !deleteTables.includes(extra)) deleteTables.unshift(extra);
  }
  await runStatementBatches(
    env,
    deleteTables.map((table) => env.DB.prepare(`DELETE FROM "${table}"`)),
    20
  );

  let currentUserRestored = false;
  let activeTable = null;
  let statements = [];
  const flush = async () => {
    if (!statements.length) return;
    const chunk = statements;
    statements = [];
    await runStatementBatches(env, chunk, 20);
  };

  for await (const raw of lines) {
    if (!raw.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      throw new Error('سطر تالف في النسخة أثناء الاستعادة');
    }
    if (obj?.done) break;
    const table = String(obj?.table || '');
    if (!tables.includes(table)) throw new Error(`جدول غير متوقع أثناء الاستعادة: ${table}`);
    if (!Array.isArray(obj.rows)) throw new Error(`بيانات غير صالحة للجدول ${table}`);
    // الجلسات ومحاولات الدخول تُحذف ولا تُستعاد من النسخة أبدًا
    if (table === 'sessions' || table === 'login_failures') {
      await flush();
      activeTable = table;
      continue;
    }
    if (activeTable !== table) {
      await flush();
      activeTable = table;
    }
    for (const row of obj.rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('صف غير صالح في النسخة');
      const keys = Object.keys(row);
      if (!keys.length) continue;
      for (const key of keys) if (!/^[A-Za-z0-9_]+$/.test(key)) throw new Error(`عمود غير صالح: ${key}`);
      if (
        table === 'users' &&
        row.id === currentUserId &&
        String(row.role).toLowerCase() === 'admin' &&
        Number(row.active) === 1
      ) {
        currentUserRestored = true;
      }
      statements.push(
        env.DB.prepare(
          `INSERT OR REPLACE INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys
            .map(() => '?')
            .join(', ')})`
        ).bind(...keys.map((k) => row[k]))
      );
      if (statements.length >= 50) await flush();
    }
  }
  await flush();
  return { currentUserRestored, tables: tables.length };
}

/** نسخة أمان كاملة إلى R2 قبل أي خطوة مدمّرة (بدون تجميعها في الذاكرة) */
async function writeSafetyBackup(env) {
  if (!env.FILES) throw new Error('مخزن الملفات غير مربوط (FILES)');
  const stamp = nowIso().replace(/[:.]/g, '-');
  const key = `${SAFETY_PREFIX}/${stamp}-${uuid()}.ndjson`;
  await env.FILES.put(key, streamFromLines(backupLines(env)), {
    httpMetadata: { contentType: 'application/x-ndjson' },
    customMetadata: { kind: 'safety-backup', createdAt: nowIso() },
  });
  return key;
}

/** الاحتفاظ بآخر نسختي أمان فقط لعدم استهلاك حصة R2 */
async function pruneSafetyBackups(env, keep = 2) {
  try {
    const listed = await env.FILES.list({ prefix: `${SAFETY_PREFIX}/`, limit: 100 });
    const objects = (listed.objects || [])
      .map((o) => String(o.key))
      .sort()
      .reverse();
    for (const key of objects.slice(keep)) await env.FILES.delete(key);
  } catch {
    /* التنظيف لا يوقف الاستعادة */
  }
}

async function writeRestoreJournal(env, data) {
  if (!env.FILES) return;
  try {
    await env.FILES.put('backups/restore-journal.json', JSON.stringify({ ...data, at: nowIso() }), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });
  } catch {
    /* سجل الاستعادة مساعد ولا يوقف العملية */
  }
}

function restorePartKey(sessionId, index) {
  return `${RESTORE_STAGE_PREFIX}/${sessionId}/part-${String(index).padStart(4, '0')}.ndjson`;
}

function validRestoreSession(id) {
  return /^[0-9a-fA-F-]{36}$/.test(id);
}

/* ------------------------------------------------------------------ */
/* معالج الـ API                                                       */
/* ------------------------------------------------------------------ */
async function handleApi(request, env, url) {
  const path = url.pathname.replace(/\/+$/, '') || '/api';
  const method = request.method.toUpperCase();
  const seg = path.split('/').filter(Boolean);

  if (!env.DB) return err('قاعدة البيانات غير مربوطة (DB)', 500);
  await ensureSchema(env);

  /* ---- عام ---- */
  if (path === '/api/health') return json({ ok: true, service: 'whb-lex', at: nowIso() });

  if (path === '/api/settings/public' && method === 'GET') {
    const s = await readOfficeSettings(env);
    return json({ office_name: s.office_name, address: s.address, phone: s.phone, email: s.email, currency: s.currency });
  }

  if (path === '/api/auth/status' && method === 'GET') {
    const user = await currentUser(request, env);
    // التهيئة مطلوبة فقط إذا لم يكن هناك أي مدير مسجّل (نشطًا كان أو موقوفًا)
    const admins = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE lower(role) = 'admin'").first();
    return json({ needsSetup: (admins?.n || 0) === 0, user: user ? publicUser(user) : null });
  }


  /* ---- دعوة فتح الحساب: رمز عشوائي لمرة واحدة، بلا كلمة مرور ---- */
  if (path === '/api/auth/invite' && method === 'GET') {
    const token = normalizeInviteCode(new URL(request.url).searchParams.get('token') || '');
    if (!/^[A-Z2-9]{16,64}$/.test(token)) return err('رمز الدعوة غير صحيح', 400);
    const row = await env.DB.prepare(
      `SELECT u.*, i.id AS invite_id, i.expires_at AS invite_expires_at, i.used_at AS invite_used_at
         FROM login_invites i JOIN users u ON u.id = i.user_id
        WHERE i.token_hash = ?`
    )
      .bind(await sha256hex(token))
      .first();
    if (!row) return err('رمز الدعوة غير صحيح أو غير موجود', 404);
    if (row.invite_used_at) return err('استُخدمت هذه الدعوة مسبقًا — اطلب دعوة جديدة', 410);
    if (String(row.invite_expires_at) <= nowIso()) return err('انتهت صلاحية الدعوة — اطلب دعوة جديدة', 410);
    if (!Number(row.active)) return err('الحساب موقوف — تواصل مع مدير المكتب', 403);
    const officeSettings = await readOfficeSettings(env);
    return json({
      ok: true,
      username: row.username,
      name: row.name,
      role: row.role,
      office: officeSettings.office_name || env.LICENSE?.office || '',
      modules: inviteModulesFor(row),
      expires_at: row.invite_expires_at,
    });
  }

  if (path === '/api/auth/invite/accept' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const token = normalizeInviteCode(body.token || '');
    const password = String(body.password || '');
    if (!/^[A-Z2-9]{16,64}$/.test(token)) return err('رمز الدعوة غير صحيح', 400);
    if (password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');

    const row = await env.DB.prepare(
      `SELECT u.*, i.id AS invite_id, i.expires_at AS invite_expires_at, i.used_at AS invite_used_at
         FROM login_invites i JOIN users u ON u.id = i.user_id
        WHERE i.token_hash = ?`
    )
      .bind(await sha256hex(token))
      .first();
    if (!row) return err('رمز الدعوة غير صحيح أو غير موجود', 404);
    if (row.invite_used_at) return err('استُخدمت هذه الدعوة مسبقًا — اطلب دعوة جديدة', 410);
    if (String(row.invite_expires_at) <= nowIso()) return err('انتهت صلاحية الدعوة — اطلب دعوة جديدة', 410);
    if (!Number(row.active)) return err('الحساب موقوف — تواصل مع مدير المكتب', 403);

    const stamp = nowIso();
    const claimed = await env.DB.prepare(
      'UPDATE login_invites SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?'
    )
      .bind(stamp, row.invite_id, stamp)
      .run();
    if (!Number(claimed?.meta?.changes)) return err('استُخدمت هذه الدعوة مسبقًا — اطلب دعوة جديدة', 410);

    try {
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(password), row.id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.id),
        env.DB.prepare('DELETE FROM access_tokens WHERE user_id = ?').bind(row.id),
        env.DB.prepare('DELETE FROM login_invites WHERE user_id = ? AND id <> ?').bind(row.id, row.invite_id),
      ]);
    } catch (e) {
      await env.DB.prepare('UPDATE login_invites SET used_at = NULL WHERE id = ?').bind(row.invite_id).run().catch(() => {});
      throw e;
    }

    const device = body.device === true;
    const days = device ? 30 : SESSION_DAYS;
    const sessionToken = await createSession(request, env, row.id, days);
    await env.DB.prepare('INSERT INTO notifications (id, text, kind, at, unread) VALUES (?,?,?,?,1)')
      .bind(uuid(), `فُعّل حساب «${row.name || row.username}» بكلمة مرور اختارها صاحب الحساب`, 'أمان', stamp)
      .run()
      .catch(() => {});
    return json(
      { ok: true, user: publicUser(row), ...(device ? { token: sessionToken, device: true } : {}) },
      200,
      { 'Set-Cookie': cookieHeader(request, sessionToken, days * 86400) }
    );
  }

  /* ---- التهيئة الأولى (مرة واحدة فقط: لا مدير مسجّل مسبقًا) ---- */
  if (path === '/api/auth/setup' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const admins = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE lower(role) = 'admin'").first();
    if ((admins?.n || 0) > 0) {
      return err('يوجد مدير مسجّل مسبقًا — استخدم تسجيل الدخول بدل التهيئة', 409);
    }
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const name = String(body.full_name || body.name || 'مدير المكتب').trim();
    if (username.length < 3) return err('اسم الدخول قصير جدًا');
    if (password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
    const id = uuid();
    // إدراج ذرّي: يُعاد الفحص داخل الجملة نفسها لمنع سباق إنشاء مديرين متزامنين
    const inserted = await env.DB.prepare(
      `INSERT INTO users (id, name, username, role, password_hash, active, created_at)
       SELECT ?,?,?,'admin',?,1,?
        WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(role) = 'admin')`
    )
      .bind(id, name, username, await hashPassword(password), nowIso())
      .run();
    if (!Number(inserted?.meta?.changes)) {
      return err('يوجد مدير مسجّل مسبقًا — استخدم تسجيل الدخول بدل التهيئة', 409);
    }
    /* الصفة المهنية المختارة أثناء التهيئة تُحفظ فورًا لتكييف الأقسام والترويسة */
    const profession = ['lawyer', 'notary', 'arbitrator', 'mixed'].includes(String(body.profession))
      ? String(body.profession)
      : 'lawyer';
    try {
      const row = await env.DB.prepare(
        "SELECT setting_value FROM office_settings WHERE setting_key = 'minute_letterhead'"
      ).first();
      let letter = {};
      try {
        letter = JSON.parse(row?.setting_value || '{}') || {};
      } catch {
        letter = {};
      }
      letter.profession = profession;
      const officeName = String(body.office_name || body.officeName || '').trim();
      const managerName = String(body.manager_name || body.managerName || name).trim();
      const notaryRegister = String(body.notary_register || body.notaryRegister || '').trim();
      const notaryArea = String(body.notary_area || body.notaryArea || '').trim();
      if (officeName) letter.officeName = officeName;
      if (managerName) letter.managerName = managerName;
      if (notaryRegister) letter.notaryRegister = notaryRegister;
      if (notaryArea) letter.notaryArea = notaryArea;
      await env.DB.prepare(
        `INSERT INTO office_settings (setting_key, setting_value, updated_by, updated_at) VALUES ('minute_letterhead', ?, ?, ?)
         ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      )
        .bind(JSON.stringify(letter), id, nowIso())
        .run();
    } catch {
      /* لا تُفشل التهيئة إن تعذّر حفظ الصفة */
    }
    // تطبيق الجوال المستقل يستدعي هذا المسار عبر محرّك محلي داخل WebView،
    // وكوكي الاستجابة الاصطناعية لا يُحفظ؛ فيُصدر له رمز جهاز كالدخول تمامًا.
    const device = body.device === true;
    const days = device ? 30 : SESSION_DAYS;
    const token = await createSession(request, env, id, days);
    return json(
      {
        ok: true,
        user: publicUser({ id, name, username, role: 'admin', active: 1, permissions: null }),
        ...(device ? { token, device: true } : {}),
      },
      200,
      { 'Set-Cookie': cookieHeader(request, token, days * 86400) }
    );
  }

  /* ---- الدخول ---- */
  if (path === '/api/auth/login' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) return err('أدخل اسم الدخول وكلمة المرور');

    const ip = clientIp(request);
    try {
      const fails = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM login_failures WHERE username = ? AND at > datetime('now','-15 minutes')"
      )
        .bind(username)
        .first();
      if ((fails?.n || 0) >= 10) return err('محاولات دخول كثيرة — أعد المحاولة بعد 15 دقيقة', 429);
    } catch {
      /* الجدول غير متاح — نتجاهل الحد */
    }

    // اسم الدخول أولًا، ثم البريد — مع رفض البريد المكرر بدل اختيار أول حساب عشوائيًا
    let row = await env.DB.prepare('SELECT * FROM users WHERE username = ? AND active = 1')
      .bind(username)
      .first();
    if (!row) {
      const byEmail = await env.DB.prepare(
        'SELECT * FROM users WHERE lower(email) = lower(?) AND active = 1 LIMIT 2'
      )
        .bind(username)
        .all();
      const matches = byEmail.results || [];
      if (matches.length > 1) return err('هذا البريد مرتبط بأكثر من حساب — سجّل باسم الدخول', 409);
      row = matches[0] || null;
    }

    const ok = row ? await verifyPassword(password, row.password_hash) : false;
    if (!ok) {
      try {
        await env.DB.prepare(
          "INSERT INTO login_failures (username, ip, at) VALUES (?,?,datetime('now'))"
        )
          .bind(username.slice(0, 80), ip)
          .run();
      } catch {
        /* ignore */
      }
      return err('بيانات الدخول غير صحيحة', 401);
    }

    // إعادة تجزئة تلقائية للتجزئات القديمة عند أول دخول ناجح
    const storedIterations = Number(String(row.password_hash || '').split('$')[1]);
    if (!Number.isFinite(storedIterations) || storedIterations < PBKDF2_ITERATIONS) {
      try {
        await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
          .bind(await hashPassword(password), row.id)
          .run();
      } catch {
        /* لا نمنع الدخول إن فشلت إعادة التجزئة */
      }
    }

    // تطبيق الجوال يستخدم رمز جهاز طويل العمر بدل كوكي لا يعمل عبر المصادر
    const device = body.device === true;
    const days = device ? 30 : SESSION_DAYS;
    const token = await createSession(request, env, row.id, days);
    return json(
      { ok: true, user: publicUser(row), ...(device ? { token, device: true } : {}) },
      200,
      { 'Set-Cookie': cookieHeader(request, token, days * 86400) }
    );
  }

  /* ---- استعادة كلمة المرور برمز يصدره المدير (تعمل دون بريد) ---- */
  if (path === '/api/auth/reset-password' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const identifier = String(body.username || '').trim();
    const code = String(body.code || '').replace(/[\s-]/g, '').toUpperCase();
    const password = String(body.password || '');
    if (!identifier || !code) return err('أدخل اسم الدخول ورمز الاستعادة');
    if (code.length !== 10) return err('رمز الاستعادة غير صحيح');
    if (password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');

    const target = await env.DB.prepare(
      'SELECT id, username, name FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)'
    )
      .bind(identifier, identifier)
      .first();
    if (!target) return err('رمز الاستعادة غير صحيح أو منتهي الصلاحية');
    const record = await env.DB.prepare(
      'SELECT * FROM password_resets WHERE user_id = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1'
    )
      .bind(target.id)
      .first();
    if (!record) return err('لا يوجد رمز استعادة فعّال — اطلبه من مدير المكتب');
    if (Number(record.attempts) >= 5) return err('تجاوزت عدد المحاولات — اطلب رمزًا جديدًا من المدير', 429);
    if (String(record.expires_at) <= nowIso()) {
      await env.DB.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').bind(nowIso(), record.id).run();
      return err('انتهت صلاحية رمز الاستعادة — اطلب رمزًا جديدًا');
    }
    if ((await sha256hex(code)) !== record.code_hash) {
      await env.DB.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?').bind(record.id).run();
      return err('رمز الاستعادة غير صحيح');
    }

    const stampNow = nowIso();
    await env.DB.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').bind(stampNow, record.id).run();
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(password), target.id).run();
    // كل الجلسات ورموز الروابط القديمة تُبطل بعد تغيير كلمة المرور
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();
    await env.DB.prepare('DELETE FROM access_tokens WHERE user_id = ?').bind(target.id).run().catch(() => {});
    await env.DB.prepare('INSERT INTO notifications (id, text, kind, at, unread) VALUES (?,?,?,?,1)')
      .bind(uuid(), `تم تغيير كلمة مرور «${target.name || target.username}» برمز استعادة`, 'أمان', stampNow)
      .run()
      .catch(() => {});
    return json({ ok: true, username: target.username });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const token = readCookie(request, SESSION_COOKIE) || bearerToken(request);
    const user = await currentUser(request, env).catch(() => null);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256hex(token)).run();
    if (user) await env.DB.prepare('DELETE FROM access_tokens WHERE user_id = ?').bind(user.id).run().catch(() => {});
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(request, '', 0) });
  }

  /* ---- البوابة الميدانية للعدول والمهندس المساحي: دخول مستقل بلا حساب مكتب ---- */
  if (seg[1] === 'est' && seg[2] === 'field') {
    const fieldResponse = await handleEstFieldRoutes({ request, env, method, seg, sameOrigin });
    if (fieldResponse) {
      // رفع الحوافظ أو أرشفة المحاضر ميدانيًا يُربط فورًا بمجلد الأرشيف
      if (seg[3] === 'cases' && seg[4] && ['POST', 'PUT', 'PATCH'].includes(method) && fieldResponse.status < 300) {
        await ensureEstateArcFolder(env, { id: 'field', name: 'بوابة الميدان', username: 'field', role: 'clerk' }, seg[4]);
      }
      return fieldResponse;
    }
  }

  /* ---- كل ما يلي يتطلب جلسة ---- */
  const user = await currentUser(request, env);
  if (!user) return err('غير مصرح', 401);
  const perms = permsFor(user);

  if (path === '/api/auth/password' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const currentPassword = String(body.current_password || body.old_password || '');
    const password = String(body.password || '');
    if (!currentPassword) return err('أدخل كلمة المرور الحالية');
    if (password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
    const account = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first();
    if (!account || !(await verifyPassword(currentPassword, account.password_hash))) {
      return err('كلمة المرور الحالية غير صحيحة', 401);
    }
    if (password === currentPassword) return err('كلمة المرور الجديدة يجب أن تختلف عن الحالية');
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(password), user.id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
    await env.DB.prepare('DELETE FROM access_tokens WHERE user_id = ?').bind(user.id).run().catch(() => {});
    const token = await createSession(request, env, user.id);
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(request, token, SESSION_DAYS * 86400) });
  }

  if (path === '/api/auth/profile' && method === 'PATCH') {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || '').trim();
    const email = body.email === '' || body.email == null ? null : String(body.email).trim() || null;
    if (name.length < 3) return err('الاسم قصير جدًا');
    if (email && (await emailTaken(env, email, user.id))) return err('البريد مستخدم في حساب آخر', 409);
    await env.DB.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?').bind(name, email, user.id).run();
    return json({ ok: true });
  }

  if (path === '/api/bootstrap' && method === 'GET') {
    return json({ user: publicUser(user), perms, settings: await readOfficeSettings(env) });
  }

  /* ---- رموز وصول قصيرة العمر لروابط الملفات والطباعة ---- */
  if (path === '/api/access-token' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const path = normalizeAccessPath(body.path);
    const scope = path ? accessScopeForPath(path) : null;
    if (!path || !scope) return err('مسار الرمز غير مسموح', 400);
    const share = body.share === true;
    if (share && !/(?:^|\/)print(?:\/|$)/.test(path.split('?')[0])) {
      return err('المشاركة متاحة لروابط الطباعة فقط', 400);
    }
    const ttl = share ? SHARE_TOKEN_TTL_SECONDS : ACCESS_TOKEN_TTL_SECONDS;
    const token = b64(crypto.getRandomValues(new Uint8Array(32)), true);
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    try {
      // تنظيف الرموز المنتهية لا يوقف إصدار رمز جديد إن فشل.
      await env.DB.prepare('DELETE FROM access_tokens WHERE expires_at <= ?').bind(nowIso()).run();
      await env.DB.prepare(
        'INSERT INTO access_tokens (token_hash, user_id, scope, path, expires_at, created_at) VALUES (?,?,?,?,?,?)'
      )
        .bind(await sha256hex(token), user.id, scope, path, expiresAt, nowIso())
        .run();
    } catch (e) {
      console.error('access token issue failed', e && e.message ? e.message : e);
      return err('تعذّر إصدار رمز الوصول', 500);
    }
    return json({ token, scope, path, expires_at: expiresAt, ttl_seconds: ttl });
  }

  /* ---- إعدادات المكتب ---- */
  if (path === '/api/settings' && method === 'GET') return json(await readOfficeSettings(env));

  /* القالب المفضل للمحاضر: يُقرأ قبل فتح نافذة التوليد ويُحفظ بنقرة واحدة */
  if (path === '/api/settings/minute-default' && method === 'GET') {
    const row = await env.DB.prepare(
      "SELECT setting_value FROM office_settings WHERE setting_key = 'minute_default_letterhead'"
    ).first();
    return json({ letterhead: normalizeMinuteLetterhead(row?.setting_value) });
  }

  if (path === '/api/settings/minute-default' && method === 'PATCH') {
    if (!perms.canWrite('settings')) return err('لا تملك صلاحية تعديل الإعدادات', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const letterhead = normalizeMinuteLetterhead(body.letterhead);
    await env.DB.prepare(
      `INSERT INTO office_settings (setting_key, setting_value, updated_by, updated_at) VALUES ('minute_default_letterhead', ?, ?, ?)
       ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
      .bind(letterhead, user.id, nowIso())
      .run();
    return json({ ok: true, letterhead });
  }

  if (path === '/api/settings' && method === 'PATCH') {
    if (!perms.canWrite('settings')) return err('لا تملك صلاحية تعديل الإعدادات', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    if ('sms_url' in body && String(body.sms_url || '').trim() && !/^https?:\/\//i.test(String(body.sms_url).trim())) {
      return err('رابط بوابة SMS يجب أن يبدأ بـ http:// أو https://', 400);
    }
    const current = await env.DB.prepare("SELECT setting_value FROM office_settings WHERE setting_key = 'minute_letterhead'").first();
    let letter = {};
    try {
      letter = JSON.parse(current?.setting_value || '{}') || {};
    } catch {
      letter = {};
    }
    const map = {
      office_name: 'officeName',
      profession: 'profession',
      notary_register: 'notaryRegister',
      notary_area: 'notaryArea',
      name_en: 'officeNameEn',
      specialties: 'specialties',
      manager_name: 'managerName',
      manager_title: 'managerTitle',
      license_no: 'licenseNo',
      template: 'template',
      mark: 'mark',
      paper_mode: 'paperMode',
      paper_margin_mm: 'paperMarginMm',
      font: 'font',
      department: 'department',
      address: 'address',
      phone: 'phone',
      mobile: 'mobile',
      email: 'email',
      letterhead: 'footer',
      logo_key: 'logoKey',
    };
    if ('template' in body && !['royal', 'classic', 'modern'].includes(String(body.template))) {
      return err('قالب الأكليشة غير معروف', 400);
    }
    if ('profession' in body && !['lawyer', 'notary', 'arbitrator', 'mixed'].includes(String(body.profession))) {
      return err('الصفة المهنية غير معروفة', 400);
    }
    if ('mark' in body && !['both', 'logo', 'scales'].includes(String(body.mark))) {
      return err('خيار الشعار غير صالح', 400);
    }
    if ('paper_mode' in body && !['letterhead', 'preprinted'].includes(String(body.paper_mode))) {
      return err('وضع ورق الطباعة غير صالح', 400);
    }
    if ('paper_margin_mm' in body) {
      const margin = Number(body.paper_margin_mm ?? 40);
      if (!Number.isFinite(margin) || margin < 0 || margin > 80) {
        return err('المسافة العلوية يجب أن تكون بين 0 و80 ملم', 400);
      }
      letter.paperMarginMm = Math.round(margin);
    }
    for (const [key, target] of Object.entries(map)) {
      if (key in body) letter[target] = body[key] === '' ? '' : String(body[key]);
    }
    // روابط الموقع ومنصات التواصل: http(s) فقط، وواتساب رقم دولي بأرقام فقط.
    for (const field of OFFICE_LINK_FIELDS) {
      if (!(field.key in body)) continue;
      const raw = String(body[field.key] ?? '').trim();
      if (!raw) {
        letter[field.key] = '';
        continue;
      }
      if (field.kind === 'phone') {
        const digits = normalizeWhatsAppNumber(raw);
        if (!digits) return err(`رقم ${field.label} غير صالح — أدخل الرقم الدولي بأرقام فقط (7 إلى 15 رقمًا)`, 400);
        letter[field.key] = digits;
      } else {
        const link = normalizeOfficeUrl(raw);
        if (!link) return err(`رابط ${field.label} غير صالح — يجب أن يبدأ بـ http:// أو https://`, 400);
        letter[field.key] = link;
      }
    }
    await env.DB.prepare(
      `INSERT INTO office_settings (setting_key, setting_value, updated_by, updated_at) VALUES ('minute_letterhead', ?, ?, ?)
       ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
      .bind(JSON.stringify(letter), user.id, nowIso())
      .run();

    const reminderFields = ['reminder_days', 'reminder_template', 'sms_enabled', 'sms_url', 'sms_token', 'auto_client_reminder'];
    if (reminderFields.some((key) => key in body)) {
      const row = await env.DB.prepare('SELECT setting_value FROM office_settings WHERE setting_key = ?')
        .bind(REMINDER_SETTINGS_KEY)
        .first();
      let rem = {};
      try {
        rem = JSON.parse(row?.setting_value || '{}') || {};
      } catch {
        rem = {};
      }
      if ('reminder_days' in body) rem.days = reminderDays(body.reminder_days);
      if ('reminder_template' in body) rem.template = String(body.reminder_template || '').slice(0, 4000);
      if ('sms_enabled' in body) rem.sms_enabled = Boolean(body.sms_enabled);
      if ('sms_url' in body) rem.sms_url = String(body.sms_url || '').trim().slice(0, 500);
      if ('sms_token' in body && String(body.sms_token || '').trim()) {
        rem.sms_token = String(body.sms_token).trim().slice(0, 500);
      }
      if ('auto_client_reminder' in body) rem.auto_client_reminder = Boolean(body.auto_client_reminder);
      await env.DB.prepare(
        `INSERT INTO office_settings (setting_key, setting_value, updated_by, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      )
        .bind(REMINDER_SETTINGS_KEY, JSON.stringify(rem), user.id, nowIso())
        .run();
    }
    return json({ ok: true, settings: await readOfficeSettings(env) });
  }

  /* ---- شاشة موحّدة: محاضر جلسات التحكيم والتركات ---- */
  if (path === '/api/minutes' && method === 'GET') {
    const granted = Array.isArray(perms?.modules) ? perms.modules : [];
    const clerkScope = user.role === 'clerk';
    /* التركات الميدانية (بما فيها أمين السر) ترى ملفاتها المكلّف بها فقط */
    const estateDuty = Boolean(dutyForRole(user));
    const canArb = clerkScope || granted.includes('arbitration');
    const canEst = clerkScope || granted.includes('estates') || estateDuty;
    if (!canArb && !canEst) return err('لا تملك صلاحية محاضر الجلسات', 403);
    await ensureArbAssignmentSchema(env);
    let arbRows = [];
    if (canArb) {
      /* نفس نطاق وحدة التحكيم — يُبنى في arb-engine بلا نسخة ثانية هنا */
      const scope = arbSessionScope(user);
      const result = await env.DB.prepare(
        `SELECT s.id AS session_id, s.case_id, s.seq, s.minute_no, s.session_date, s.session_time, s.status,
                s.minutes_file_key, s.minutes_file_name, s.minutes_paper_only, s.archived_at,
                c.case_no, c.subject
           FROM arb_sessions s JOIN arb_cases c ON c.id = s.case_id
          WHERE ${scope.sql}
          ORDER BY s.session_date DESC, s.seq DESC LIMIT 500`
      )
        .bind(...scope.args)
        .all();
      arbRows = result.results || [];
    }
    let estRows = [];
    if (canEst) {
      const estScope = estateDuty
        ? 'WHERE EXISTS (SELECT 1 FROM est_case_assignments a WHERE a.case_id = c.id AND a.user_id = ?)'
        : '';
      const result = await env.DB.prepare(
        `SELECT s.id AS session_id, s.case_id, s.seq, s.minute_no, s.session_date, s.session_time, s.status,
                s.minutes_file_key, s.minutes_file_name, s.minutes_paper_only, s.archived_at,
                c.case_no, c.subject
           FROM est_sessions s JOIN est_cases c ON c.id = s.case_id
          ${estScope}
          ORDER BY s.session_date DESC, s.seq DESC LIMIT 500`
      )
        .bind(...(estateDuty ? [user.id] : []))
        .all();
      estRows = result.results || [];
    }
    const items = [
      ...arbRows.map((row) => ({ ...row, module: 'arb' })),
      ...estRows.map((row) => ({ ...row, module: 'est' })),
    ].sort((a, b) => String(b.session_date || '').localeCompare(String(a.session_date || '')));
    return json({
      items,
      counts: {
        total: items.length,
        draft: items.filter((row) => row.status !== 'archived_locked').length,
        archived: items.filter((row) => row.status === 'archived_locked').length,
      },
    });
  }

  /* ---- الفريق ---- */
  if (path === '/api/staff-list' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT id, name, role, active FROM users WHERE active = 1 ORDER BY name').all();
    return json({ items: rows.results || [] });
  }

  if (path === '/api/staff' && method === 'GET') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    const rows = await env.DB.prepare('SELECT id, name, username, email, role, active, permissions, created_at FROM users ORDER BY created_at').all();
    const items = (rows.results || []).map((u) => ({ ...u, can_delete: canDelete(u) ? 1 : 0, active: Number(u.active) }));
    return json({ items, module: 'staff' });
  }

  if (path === '/api/staff' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || '').trim();
    const username = String(body.username || '').trim();
    const role = String(body.role || 'lawyer');
    const password = String(body.password || '');
    const email = body.email ? String(body.email).trim() : null;
    if (name.length < 3) return err('الاسم قصير جدًا');
    if (username.length < 3) return err('اسم الدخول قصير جدًا');
    // حساب جديد بلا كلمة مرور: تبقى كلمة المرور غير معروفة حتى يضعها العضو من الدعوة.
    if (password && password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
    if (!Object.keys(ROLE_LABELS).includes(role)) return err('دور غير صالح');
    if (email && (await emailTaken(env, email))) return err('البريد مستخدم في حساب آخر', 409);
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (exists) return err('اسم الدخول مستخدم مسبقًا', 409);
    // حد الترخيص: يُحتسب المستخدمون النشطون فقط
    if (Number(body.active) !== 0 && env.LICENSE?.maxUsers) {
      const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').first();
      if ((active?.n || 0) >= env.LICENSE.maxUsers) {
        return err(`بلغت الحد الأقصى لعدد المستخدمين في الترخيص (${env.LICENSE.maxUsers})`, 403);
      }
    }
    const id = uuid();
    const modules = Array.isArray(body.modules)
      ? body.modules.filter((m) => typeof m === 'string' && (Object.keys(MODULES).includes(m) || m === 'tasks'))
      : null;
    await env.DB.prepare(
      'INSERT INTO users (id, name, username, role, password_hash, active, created_at, email, permissions) VALUES (?,?,?,?,?,?,?,?,?)'
    )
      .bind(
        id,
        name,
        username,
        role,
        await hashPassword(password || crypto.randomUUID() + crypto.randomUUID()),
        Number(body.active) === 0 ? 0 : 1,
        nowIso(),
        email,
        JSON.stringify({
          canDelete: Number(body.can_delete) === 1,
          ...(modules ? { modules } : {}),
        })
      )
      .run();
    if (body.estate_case_ids || body.case_ids) {
      await replaceStaffAssignments(env, user, id, role, body);
    }
    if (role === 'clerk' && Array.isArray(body.arb_session_ids)) {
      await replaceArbSessionAssignments(env, user.id, id, body.arb_session_ids);
    }
    return json({ ok: true, id, invite_required: !password }, 201);
  }

  /* ---- تكليفات عضو الفريق: ملفات التركة والقضايا العادية ---- */
  if (path === '/api/staff-assignments' && method === 'GET') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    const url = new URL(request.url);
    const userId = url.searchParams.get('user') || '';
    await ensureArbAssignmentSchema(env);
    if (!userId) {
      /* قائمة الجلسات المتاحة للتكليف — تُستخدم في شاشة إدارة الفريق */
      const options = await env.DB.prepare(
        `SELECT s.id, s.minute_no, s.seq, s.session_date, s.status,
                c.id AS case_id, c.case_no, c.subject
           FROM arb_sessions s JOIN arb_cases c ON c.id = s.case_id
          ORDER BY s.session_date DESC, s.seq DESC LIMIT 300`
      ).all();
      return json({ arb_sessions: options.results || [] });
    }
    const estate = await env.DB.prepare(
      'SELECT case_id, duty FROM est_case_assignments WHERE user_id = ? ORDER BY created_at DESC'
    )
      .bind(userId)
      .all();
    const cases = await env.DB.prepare('SELECT id, case_number, subject FROM cases WHERE assigned_lawyer_id = ? ORDER BY opened_at DESC')
      .bind(userId)
      .all();
    await ensureArbAssignmentSchema(env);
    const arbAssigned = await env.DB.prepare(
      'SELECT session_id FROM arb_session_assignments WHERE user_id = ?'
    )
      .bind(userId)
      .all();
    const arbSessions = await env.DB.prepare(
      `SELECT s.id, s.minute_no, s.seq, s.session_date, s.session_time, s.status,
              c.id AS case_id, c.case_no, c.subject
         FROM arb_sessions s JOIN arb_cases c ON c.id = s.case_id
        ORDER BY s.session_date DESC, s.seq DESC LIMIT 300`
    ).all();
    return json({
      estate_case_ids: (estate.results || []).map((r) => r.case_id),
      duties: estate.results || [],
      case_ids: (cases.results || []).map((r) => r.id),
      cases: cases.results || [],
      arb_session_ids: (arbAssigned.results || []).map((r) => r.session_id),
      arb_sessions: arbSessions.results || [],
    });
  }

  if (path === '/api/staff-assignments' && method === 'PUT') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const userId = String(body.user_id || '').trim();
    const target = await env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(userId).first();
    if (!target) return err('المستخدم غير موجود', 404);
    const saved = await replaceStaffAssignments(env, user, target.id, target.role, body);
    if (target.role === 'clerk' && Array.isArray(body.arb_session_ids)) {
      saved.arb_session_ids = await replaceArbSessionAssignments(env, user.id, target.id, body.arb_session_ids);
    }
    return json({ ok: true, ...saved });
  }

  /* ---- دعوة فتح الحساب: رمز عشوائي لمرة واحدة + بديل ويب، بلا كلمة مرور ---- */
  if (seg[0] === 'api' && seg[1] === 'staff' && seg[2] && seg[3] === 'invite' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const target = await env.DB.prepare(
      'SELECT id, name, username, role, active, permissions FROM users WHERE id = ?'
    )
      .bind(seg[2])
      .first();
    if (!target) return err('المستخدم غير موجود', 404);
    if (Number(target.active) === 0) return err('الحساب موقوف — نشّطه قبل إرسال الدعوة', 409);
    const body = await request.json().catch(() => ({}));
    const requested = new URL(request.url).origin;
    const server =
      normalizeInviteServer(body.tunnel) || normalizeInviteServer(body.server) || normalizeInviteServer(requested);
    if (!server) return err('تعذر تحديد عنوان خادم المكتب', 400);
    const office = String(body.office || env.LICENSE?.office || '').trim();
    const code = newInviteCode();
    const stamp = nowIso();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MINUTES * 60_000).toISOString();

    // الدعوات السابقة غير المستخدمة تُلغى: دعوة واحدة فعّالة لكل حساب.
    await env.DB.prepare('UPDATE login_invites SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
      .bind(stamp, target.id)
      .run();
    await env.DB.prepare(
      `INSERT INTO login_invites (id, user_id, token_hash, expires_at, created_at, created_by)
       VALUES (?,?,?,?,?,?)`
    )
      .bind(uuid(), target.id, await sha256hex(code), expiresAt, stamp, user.id)
      .run();

    return json({
      ok: true,
      username: target.username,
      role: target.role,
      expires_at: expiresAt,
      ttl_minutes: INVITE_TTL_MINUTES,
      deep_link: inviteDeepLink(server, code),
      web_link: inviteWebLink(server, code),
      message: inviteMessage({
        name: target.name,
        username: target.username,
        roleLabel: ROLE_LABELS[target.role] || target.role,
        office,
        server,
        code,
        ttlMinutes: INVITE_TTL_MINUTES,
      }),
    });
  }

  if (seg[0] === 'api' && seg[1] === 'staff' && seg[2] && (method === 'PATCH' || method === 'DELETE')) {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const id = seg[2];
    const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!target) return err('غير موجود', 404);

    if (method === 'DELETE') {
      if (target.id === user.id) return err('لا يمكنك حذف حسابك الحالي');
      if (target.role === 'admin' && Number(target.active) === 1 && !(await activeAdminCount(env, target.id))) {
        return err('لا يمكن حذف آخر مدير نشط في المكتب', 409);
      }
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM access_tokens WHERE user_id = ?').bind(id).run().catch(() => {});
      await env.DB.prepare('DELETE FROM est_case_assignments WHERE user_id = ?').bind(id).run();
      await ensureArbAssignmentSchema(env);
      await env.DB.prepare('DELETE FROM arb_session_assignments WHERE user_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    const body = await request.json().catch(() => ({}));
    const nextRole = 'role' in body && body.role ? String(body.role) : null;
    if (nextRole && !Object.keys(ROLE_LABELS).includes(nextRole)) return err('دور غير صالح');
    // إعادة تفعيل حساب موقوف تحتسب ضمن حد الترخيص أيضًا
    if ('active' in body && Number(body.active) !== 0 && Number(target.active) === 0 && env.LICENSE?.maxUsers) {
      const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').first();
      if ((active?.n || 0) >= env.LICENSE.maxUsers) {
        return err(`بلغت الحد الأقصى لعدد المستخدمين في الترخيص (${env.LICENSE.maxUsers})`, 403);
      }
    }
    // حماية آخر مدير نشط: لا تخفيض ولا تعطيل
    const losesAdmin =
      target.role === 'admin' &&
      ((nextRole && nextRole !== 'admin') || ('active' in body && Number(body.active) === 0));
    if (losesAdmin && Number(target.active) === 1 && !(await activeAdminCount(env, target.id))) {
      return err('لا يمكن تخفيض صلاحية أو تعطيل آخر مدير نشط في المكتب', 409);
    }
    const sets = [];
    const params = [];
    if ('name' in body) {
      if (String(body.name).trim().length < 3) return err('الاسم قصير جدًا');
      sets.push('name = ?');
      params.push(String(body.name).trim());
    }
    if ('email' in body) {
      const email = body.email ? String(body.email).trim() || null : null;
      if (email && (await emailTaken(env, email, id))) return err('البريد مستخدم في حساب آخر', 409);
      sets.push('email = ?');
      params.push(email);
    }
    if ('role' in body && body.role) {
      sets.push('role = ?');
      params.push(String(body.role));
    }
    if ('active' in body) {
      sets.push('active = ?');
      params.push(Number(body.active) === 0 ? 0 : 1);
    }
    if ('password' in body && body.password) {
      if (String(body.password).length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
      sets.push('password_hash = ?');
      params.push(await hashPassword(String(body.password)));
    }
    if ('can_delete' in body || 'modules' in body) {
      const current = parsePermissions(target.permissions);
      const merged = Array.isArray(current) ? current : { ...current };
      if (Array.isArray(merged)) {
        if ('can_delete' in body) {
          const wanted = Number(body.can_delete) === 1;
          const rest = merged.filter((x) => x !== 'delete');
          merged.length = 0;
          merged.push(...rest);
          if (wanted) merged.push('delete');
        }
      } else {
        if ('can_delete' in body) merged.canDelete = Number(body.can_delete) === 1;
        if ('modules' in body) {
          merged.modules = Array.isArray(body.modules)
            ? body.modules.filter((m) => typeof m === 'string' && (Object.keys(MODULES).includes(m) || m === 'tasks'))
            : [];
        }
      }
      sets.push('permissions = ?');
      params.push(JSON.stringify(merged));
    }
    if (!sets.length && !body.estate_case_ids && !body.case_ids && !body.arb_session_ids) {
      return err('لا يوجد ما يُحدَّث');
    }
    if (sets.length) {
      await env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...params, id).run();
    }
    /* تغيير الصفة يغيّر طبيعة التكليف في ملفات التركة */
    if (body.estate_case_ids || body.case_ids) {
      await replaceStaffAssignments(env, user, id, nextRole || target.role, body);
    } else if (nextRole && nextRole !== target.role) {
      await env.DB.prepare('DELETE FROM est_case_assignments WHERE user_id = ?').bind(id).run();
    }
    /* تكليف جلسات التحكيم لأمين السر — يُحدَّث مع الحساب */
    const effectiveRole = nextRole || target.role;
    if (Array.isArray(body.arb_session_ids) && effectiveRole === 'clerk') {
      await replaceArbSessionAssignments(env, user.id, id, body.arb_session_ids);
    } else if (nextRole && nextRole !== 'clerk') {
      await ensureArbAssignmentSchema(env);
      await env.DB.prepare('DELETE FROM arb_session_assignments WHERE user_id = ?').bind(id).run();
    }
    return json({ ok: true });
  }

  /* ---- إصدار رمز استعادة كلمة مرور لعضو (للمدير، يُعرض مرة واحدة) ---- */
  if (seg[1] === 'staff' && seg[2] && seg[3] === 'reset-code' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const target = await env.DB.prepare('SELECT id, name, username, active FROM users WHERE id = ?').bind(seg[2]).first();
    if (!target) return err('المستخدم غير موجود', 404);
    if (!Number(target.active)) return err('حساب موقوف — فعّله أولًا', 400);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => alphabet[b % alphabet.length]).join('');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await env.DB.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').bind(nowIso(), target.id).run();
    await env.DB.prepare(
      'INSERT INTO password_resets (id, user_id, code_hash, attempts, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?)'
    )
      .bind(uuid(), target.id, await sha256hex(raw), 0, user.id, nowIso(), expiresAt)
      .run();
    await env.DB.prepare('INSERT INTO notifications (id, text, kind, at, unread) VALUES (?,?,?,?,1)')
      .bind(uuid(), `أصدر المدير رمز استعادة لكلمة مرور «${target.name || target.username}»`, 'أمان', nowIso())
      .run()
      .catch(() => {});
    return json({ ok: true, code: raw, expires_at: expiresAt, user: { id: target.id, name: target.name, username: target.username } }, 201);
  }

  /* ---- تطبيق المحامين / الجوال — حسب الدور ---- */
  if (path === '/api/mobile' && method === 'GET') {
    const MOBILE_ROLES = ['admin', 'lawyer', 'trainee', 'accountant', 'clerk', 'divider', 'adel', 'surveyor', 'appraiser'];
    /* أمين السر ليس ميدانيًا فقط: يرى الجلسات ويفتح أي قضية، مع ملفات التركة المكلّف بها */
    const MOBILE_FIELD_ROLES = ['divider', 'adel', 'surveyor', 'appraiser'];
    if (!MOBILE_ROLES.includes(user.role)) {
      return err('تطبيق المحامين غير متاح لهذا الدور', 403);
    }
    const day = today();

    /* المحاسب: المالية فقط — بلا وقائع قضايا أو تركات أو جلسات */
    if (user.role === 'accountant') {
      const charges = await env.DB.prepare('SELECT COALESCE(SUM(amount),0) AS due, COUNT(*) AS items FROM finance_charges').first();
      const received = await env.DB.prepare(
        "SELECT COALESCE(SUM(amount),0) AS total FROM finance_transactions WHERE direction = 'قبض'"
      ).first();
      const paid = await env.DB.prepare(
        "SELECT COALESCE(SUM(amount),0) AS total FROM finance_transactions WHERE direction = 'صرف'"
      ).first();
      return json({
        role: user.role,
        today: day,
        hearings: [],
        upcoming: [],
        cases: [],
        clients: [],
        tasks: [],
        drafts: [],
        finance: {
          charges_due: charges?.due || 0,
          charges_count: charges?.items || 0,
          received: received?.total || 0,
          paid: paid?.total || 0,
        },
        stats: { hearings_today: 0, open_cases: 0, tasks: 0, drafts: 0 },
      });
    }

    /* الميدان (مساح/مثمّن/قسّام/أمين سر): ملفات التركة المكلّف بها فقط */
    if (MOBILE_FIELD_ROLES.includes(user.role)) {
      const cases = await env.DB.prepare(
        `SELECT c.id, c.case_no, c.subject, c.status, c.deceased_name, c.opened_at,
                (SELECT a.duty FROM est_case_assignments a
                  WHERE a.case_id = c.id AND a.user_id = ? ORDER BY a.created_at DESC LIMIT 1) AS duty,
                (SELECT r.status FROM est_field_reports r
                  WHERE r.case_id = c.id AND r.kind = 'survey' ORDER BY r.updated_at DESC LIMIT 1) AS survey_status,
                (SELECT r.status FROM est_field_reports r
                  WHERE r.case_id = c.id AND r.kind = 'valuation' ORDER BY r.updated_at DESC LIMIT 1) AS valuation_status
           FROM est_cases c
          WHERE EXISTS (SELECT 1 FROM est_case_assignments a WHERE a.case_id = c.id AND a.user_id = ?)
             OR EXISTS (SELECT 1 FROM est_experts e WHERE e.case_id = c.id
                         AND (lower(COALESCE(e.username,'')) = lower(?) OR e.name = ?))
          ORDER BY c.opened_at DESC LIMIT 50`
      )
        .bind(user.id, user.id, user.username || '', user.name || '')
        .all();
      const tasks = await env.DB.prepare(
        `SELECT id, title, due, priority, done, case_ref FROM tasks
          WHERE done = 0 AND (assignee = ? OR assignee IS NULL)
          ORDER BY (due IS NULL), due ASC LIMIT 40`
      )
        .bind(user.id)
        .all();
      /* أمين السر: جلسات التحكيم المكلّف بها فقط (تكليف صريح) */
      await ensureArbAssignmentSchema(env);
      const arbSessions = await env.DB.prepare(
        `SELECT s.id, s.minute_no, s.seq, s.session_date, s.session_time, s.place, s.status,
                c.id AS case_id, c.case_no, c.subject
           FROM arb_session_assignments a
           JOIN arb_sessions s ON s.id = a.session_id
           JOIN arb_cases c ON c.id = s.case_id
          WHERE a.user_id = ?
          ORDER BY s.session_date DESC, s.seq DESC LIMIT 100`
      )
        .bind(user.id)
        .all();
      return json({
        role: user.role,
        today: day,
        hearings: [],
        upcoming: [],
        cases: [],
        clients: [],
        tasks: tasks.results || [],
        drafts: [],
        estate_cases: cases.results || [],
        arb_sessions: user.role === 'clerk' ? arbSessions.results || [] : [],
        stats: {
          hearings_today: 0,
          open_cases: (cases.results || []).length,
          tasks: (tasks.results || []).length,
          drafts: 0,
        },
      });
    }
    // المدير وأمين السر يريان كل القضايا؛ المحامي والمتدرب محصوران بما أُسند إليهما
    const elevatedRole = user.role === 'admin' || user.role === 'clerk';
    const lawyerScope = elevatedRole ? '' : ' AND c.assigned_lawyer_id = ?';
    const lawyerParams = elevatedRole ? [] : [user.id];

    const bagSelect = `h.id, h.date, h.time, h.status, h.decision, h.next_date,
              h.attend_code, h.attendees, h.minutes_key, h.minutes_name, h.minutes_uploaded_at,
              h.minutes_uploader_role, mu.name AS minutes_uploader_name,
              h.office_commitments, h.opponent_commitments, h.manager_instructions,
              COALESCE(NULLIF(h.prev_decision, ''),
                (SELECT h2.decision FROM hearings h2
                  WHERE h2.case_id = h.case_id AND h2.date < h.date
                    AND h2.decision IS NOT NULL AND h2.decision <> ''
                  ORDER BY h2.date DESC, h2.created_at DESC LIMIT 1)) AS prev_decision_auto,
              c.id AS case_id, c.case_number, c.subject, c.court, c.assigned_lawyer_id, c.next_hearing,
              cl.name AS client_name, cl.phone AS client_phone, cl.whatsapp AS client_whatsapp,
              u.name AS lawyer_name`;
    const hearings = await env.DB.prepare(
      `SELECT ${bagSelect}
         FROM hearings h
         JOIN cases c ON c.id = h.case_id
         LEFT JOIN clients cl ON cl.id = c.client_id
         LEFT JOIN users u ON u.id = c.assigned_lawyer_id
         LEFT JOIN users mu ON mu.id = h.minutes_uploaded_by
        WHERE substr(h.date, 1, 10) = ?${lawyerScope}
        ORDER BY h.time ASC`
    )
      .bind(day, ...lawyerParams)
      .all();
    const todayHearings = hearings.results || [];
    const upcomingRows = await env.DB.prepare(
      `SELECT ${bagSelect}
         FROM hearings h
         JOIN cases c ON c.id = h.case_id
         LEFT JOIN clients cl ON cl.id = c.client_id
         LEFT JOIN users u ON u.id = c.assigned_lawyer_id
         LEFT JOIN users mu ON mu.id = h.minutes_uploaded_by
        WHERE substr(h.date, 1, 10) > ? AND substr(h.date, 1, 10) <= ?
          AND h.status NOT IN ('منعقدة','ملغاة')${lawyerScope}
        ORDER BY h.date ASC, h.time ASC LIMIT 30`
    )
      .bind(day, addDays(day, 14), ...lawyerParams)
      .all();
    for (const h of todayHearings) {
      if (!h.attend_code) {
        h.attend_code = `WHB-${rand(5)}`;
        await env.DB.prepare('UPDATE hearings SET attend_code = ? WHERE id = ?').bind(h.attend_code, h.id).run();
      }
    }

    // الأتعاب لا تُرسل لغير المدير/المحاسب، وبقية حقول الجهة والوكالة متاحة للنطاق المخوّل
    const mobileFinance = canViewFinance(user)
      ? ', c.fee_mode, c.fee_stage, c.fee_total, c.fee_paid, c.fee_currency, c.session_fee'
      : '';
    const cases = await env.DB.prepare(
      `SELECT c.id, c.case_number, c.subject, c.court, c.status, c.type, c.next_hearing,
              c.venue_type, c.venue_governorate, c.venue_entity, c.venue_branch,
              c.court_type, c.court_section, c.court_specialized, c.appeal_division, c.supreme_circuit,
              c.poa_number, c.poa_issued_at, c.prior_actions, cl.name AS client_name${mobileFinance}
         FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id
        WHERE 1=1${lawyerScope}
        ORDER BY c.opened_at DESC LIMIT 50`
    )
      .bind(...lawyerParams)
      .all();

    const taskWhere = elevatedRole ? '' : ' AND (assignee = ? OR assignee IS NULL)';
    const tasks = await env.DB.prepare(
      `SELECT id, title, due, priority, done, case_ref FROM tasks
        WHERE done = 0${taskWhere}
        ORDER BY (due IS NULL), due ASC LIMIT 40`
    )
      .bind(...(elevatedRole ? [] : [user.id]))
      .all();

    let drafts = [];
    if (user.role === 'admin' || user.role === 'lawyer') {
      const draftScope = user.role === 'lawyer' ? ' AND c.assigned_lawyer_id = ?' : '';
      const rows = await env.DB.prepare(
        `SELECT d.id, d.title, d.file_key, d.file_name, d.mime, d.created_at, d.review_status,
                u.name AS author, c.case_number, c.subject
           FROM case_documents d
           LEFT JOIN users u ON u.id = d.uploaded_by
           LEFT JOIN cases c ON c.id = d.case_id
          WHERE COALESCE(d.review_status, 'معتمد') = 'قيد المراجعة'${draftScope}
          ORDER BY d.created_at DESC LIMIT 40`
      )
        .bind(...(user.role === 'lawyer' ? [user.id] : []))
        .all();
      drafts = rows.results || [];
    }

    // الموكلون في نطاق الجوال: الرمز وعدد القضايا والوكالات المرتبطة
    const mobileClients = await env.DB.prepare(
      `SELECT cl.id, cl.code, cl.name, cl.phone, cl.status,
              (SELECT COUNT(*) FROM cases c WHERE c.client_id = cl.id) AS cases_count,
              (SELECT COUNT(*) FROM client_poas p WHERE p.client_id = cl.id) AS poas_count
         FROM clients cl
        ${elevatedRole ? '' : 'WHERE cl.id IN (SELECT client_id FROM cases WHERE assigned_lawyer_id = ?)'}
        ORDER BY cl.created_at DESC LIMIT 50`
    )
      .bind(...(elevatedRole ? [] : [user.id]))
      .all();

    /* أمين السر: ملفات التركة المكلّف بها وجلسات التحكيم المكلّف بها مع الجلسات العادية */
    let clerkEstate = [];
    let clerkArb = [];
    if (user.role === 'clerk') {
      const est = await env.DB.prepare(
        `SELECT c.id, c.case_no, c.subject, c.status, c.deceased_name, c.opened_at
           FROM est_cases c
          WHERE EXISTS (SELECT 1 FROM est_case_assignments a WHERE a.case_id = c.id AND a.user_id = ?)
             OR EXISTS (SELECT 1 FROM est_experts e WHERE e.case_id = c.id
                         AND (lower(COALESCE(e.username,'')) = lower(?) OR e.name = ?))
          ORDER BY c.opened_at DESC LIMIT 50`
      )
        .bind(user.id, user.username || '', user.name || '')
        .all();
      clerkEstate = est.results || [];
      await ensureArbAssignmentSchema(env);
      const arb = await env.DB.prepare(
        `SELECT s.id, s.minute_no, s.seq, s.session_date, s.session_time, s.place, s.status,
                c.id AS case_id, c.case_no, c.subject
           FROM arb_session_assignments a
           JOIN arb_sessions s ON s.id = a.session_id
           JOIN arb_cases c ON c.id = s.case_id
          WHERE a.user_id = ?
          ORDER BY s.session_date DESC, s.seq DESC LIMIT 100`
      )
        .bind(user.id)
        .all();
      clerkArb = arb.results || [];
    }
    const taskList = tasks.results || [];
    const bagFor = (h) => ({
      ...h,
      prev_decision: h.prev_decision_auto || '',
      tasks: taskList.filter(
        (t) =>
          t.assignee &&
          t.assignee === h.assigned_lawyer_id &&
          (!t.case_ref || t.case_ref === h.case_number || t.case_ref === h.case_id)
      ),
    });
    return json({
      role: user.role,
      today: day,
      hearings: todayHearings.map(bagFor),
      upcoming: (upcomingRows.results || []).map(bagFor),
      cases: cases.results || [],
      clients: mobileClients.results || [],
      tasks: tasks.results || [],
      drafts,
      estate_cases: clerkEstate,
      arb_sessions: clerkArb,
      stats: {
        hearings_today: todayHearings.length,
        open_cases: (cases.results || []).length,
        tasks: (tasks.results || []).length,
        drafts: drafts.length,
      },
    });
  }

  /* محضر جلسة مرفوع من الجوال (المحامي المسؤول/المدير) */
  if (seg[0] === 'api' && seg[1] === 'hearings' && seg[2] && seg[3] === 'minutes' && method === 'POST') {
    if (!perms.modules.includes('hearings') && !perms.modules.includes('cases')) return err('لا تملك صلاحية هذا القسم', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    const hearing = await env.DB.prepare(
      `SELECT h.id, h.case_id, h.date, c.assigned_lawyer_id, c.case_number, c.subject FROM hearings h
         JOIN cases c ON c.id = h.case_id WHERE h.id = ?`
    )
      .bind(seg[2])
      .first();
    if (!hearing) return err('الجلسة غير موجودة', 404);
    /* المحامي والمتدرب: جلسات قضاياهم. السكرتير/أمين السر: أي جلسة في المكتب. */
    const minuteAllowed =
      user.role === 'admin' || user.role === 'clerk' || hearing.assigned_lawyer_id === user.id;
    if (!minuteAllowed) {
      return err('هذه الجلسة ليست ضمن قضاياك — رفع المحاضر متاح للمحامي المكلف والمتدرب والسكرتير', 403);
    }
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') return err('لم يتم إرسال ملف المحضر');
    if (file.size > 25 * 1024 * 1024) return err('الحد الأقصى للملف 25 ميجابايت', 413);
    const beforeHearing = await env.DB.prepare('SELECT * FROM hearings WHERE id = ?').bind(hearing.id).first();
    const name = (file.name || 'محضر').replace(/[^\w.\-\u0600-\u06FF]+/g, '_').slice(-80);
    const key = `minutes/${new Date().getFullYear()}/${uuid()}-${name}`;
    await env.FILES.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || 'application/pdf' },
      customMetadata: { uploadedBy: user.id, hearingId: hearing.id },
    });
    await env.DB.prepare(
      `UPDATE hearings SET minutes_key = ?, minutes_name = ?, minutes_mime = ?, minutes_size = ?, minutes_uploaded_at = ?,
         minutes_uploaded_by = ?, minutes_uploader_role = ? WHERE id = ?`
    )
      .bind(
        key,
        file.name || name,
        file.type || 'application/pdf',
        file.size,
        nowIso(),
        user.id,
        user.role || '',
        hearing.id
      )
      .run();
    const summary = form.get('decision');
    if (summary && typeof summary === 'string') {
      await env.DB.prepare('UPDATE hearings SET decision = ? WHERE id = ?').bind(summary.slice(0, 2000), hearing.id).run();
    }
    const afterHearing = await env.DB.prepare('SELECT * FROM hearings WHERE id = ?').bind(hearing.id).first();
    await auditChange(env, user, {
      table: 'hearings',
      recordId: hearing.id,
      ip: clientIp(request),
      action: 'update',
      before: beforeHearing,
      after: afterHearing,
    });
    /* إشعار فوري للمدير والمحامي المسؤول عند رفع المحضر من السكرتير/أمين السر */
    if (user.role === 'clerk') {
      await notifyUpload(env, user, {
        title: `محضر جلسة جديد للقضية ${hearing.case_number}`,
        detail: `${hearing.subject || ''} — جلسة ${hearing.date || ''}`.trim(),
        caseId: hearing.case_id,
        lawyerId: hearing.assigned_lawyer_id,
      });
    }
    return json({ ok: true, key, hearing_id: hearing.id, case_number: hearing.case_number });
  }

  /* رمز حضور الجلسة (QR) */
  if (seg[0] === 'api' && seg[1] === 'hearings' && seg[2] && seg[3] === 'attendance' && method === 'GET') {
    if (!perms.modules.includes('hearings')) return err('لا تملك صلاحية هذا القسم', 403);
    const attendScope = isScopedStaff(user) ? ' AND c.assigned_lawyer_id = ?' : '';
    const hearing = await env.DB.prepare(
      `SELECT h.id, h.attend_code, h.attendees, c.case_number, c.subject FROM hearings h
         JOIN cases c ON c.id = h.case_id WHERE h.id = ?${attendScope}`
    )
      .bind(seg[2], ...(isScopedStaff(user) ? [user.id] : []))
      .first();
    if (!hearing) return err('الجلسة غير موجودة أو خارج نطاق صلاحيتك', 404);
    let code = hearing.attend_code;
    if (!code) {
      code = `WHB-${rand(5)}`;
      await env.DB.prepare('UPDATE hearings SET attend_code = ? WHERE id = ?').bind(code, hearing.id).run();
    }
    return json({ hearing_id: hearing.id, code, case_number: hearing.case_number, subject: hearing.subject, attendees: hearing.attendees || '' });
  }

  /* تسجيل الحضور برمز الجلسة */
  if (path === '/api/mobile/checkin' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const hearingId = String(body.hearing_id || '');
    const code = String(body.code || '').trim().toUpperCase();
    if (!hearingId || !code) return err('أدخل رمز الحضور');
    const checkinScope = isScopedStaff(user) ? ' AND c.assigned_lawyer_id = ?' : '';
    const hearing = await env.DB.prepare(
      `SELECT h.id, h.attend_code, h.attendees FROM hearings h JOIN cases c ON c.id = h.case_id
        WHERE h.id = ?${checkinScope}`
    )
      .bind(hearingId, ...(isScopedStaff(user) ? [user.id] : []))
      .first();
    if (!hearing) return err('الجلسة غير موجودة أو خارج نطاق صلاحيتك', 404);
    if (!hearing.attend_code || String(hearing.attend_code).toUpperCase() !== code) return err('رمز الحضور غير صحيح', 400);
    const current = String(hearing.attendees || '');
    if (!current.includes(user.name)) {
      const next = current ? `${current}، ${user.name}` : user.name;
      await env.DB.prepare('UPDATE hearings SET attendees = ? WHERE id = ?').bind(next.slice(0, 500), hearing.id).run();
    }
    return json({ ok: true, hearing_id: hearing.id, attendee: user.name });
  }

  /* ---- استيراد حزمة جلسة مشفّرة (.whbsync) — فُكّ تشفيرها في المتصفح ---- */
  if (path === '/api/sync/import' && method === 'POST') {
    // حد بسيط لكل مستخدم يمنع إغراق المخزن بحزم متكررة
    const nowMs = Date.now();
    const window = syncImportWindow.get(user.id);
    if (!window || nowMs > window.reset) {
      syncImportWindow.set(user.id, { count: 1, reset: nowMs + 10 * 60 * 1000 });
    } else if (++window.count > 30) {
      return err('محاولات استيراد كثيرة — أعد المحاولة بعد 10 دقائق', 429);
    }
    if (!perms.modules.includes('hearings') && !perms.modules.includes('cases') && !perms.modules.includes('documents')) {
      return err('لا تملك صلاحية هذا القسم', 403);
    }
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);

    const raw = await request.text();
    if (raw.length > 32 * 1024 * 1024) return err('حجم الحزمة يتجاوز الحد المسموح (32 ميجابايت)', 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return err('بيانات الحزمة غير صالحة');
    }
    const pkg = body && body.package;
    if (!pkg || pkg.kind !== 'whb-hearing-session' || !pkg.hearing) return err('حزمة الجلسة غير صالحة');

    const packageId = String(pkg.id || '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(packageId)) return err('معرّف الحزمة غير صالح');
    const caseNumber = String(pkg.hearing.case_number || '').trim().slice(0, 60);
    if (!caseNumber) return err('الحزمة لا تحدد رقم القضية');
    const decision = String(pkg.hearing.decision || '').trim().slice(0, 4000);
    if (!decision) return err('الحزمة لا تحوي إجراء/قرار الجلسة');
    // تواريخ منطقية فقط: صيغة ISO وسنة بين 2000 و2100، والقادم ليس قبل الجلسة
    const isoDate = (v) => {
      const s = String(v || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
      const year = Number(s.slice(0, 4));
      if (year < 2000 || year > 2100) return null;
      return Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) ? null : s;
    };
    const hearingDate = isoDate(pkg.hearing.date) || today();
    const nextDate = isoDate(pkg.hearing.next_date);
    if (pkg.hearing.date && !isoDate(pkg.hearing.date)) return err('تاريخ الجلسة في الحزمة غير صالح');
    if (pkg.hearing.next_date && !nextDate) return err('تاريخ الجلسة القادمة في الحزمة غير صالح');
    if (nextDate && nextDate < hearingDate) return err('تاريخ الجلسة القادمة يسبق تاريخ الجلسة');

    const images = Array.isArray(pkg.images) ? pkg.images.slice(0, 15) : [];
    const jpegs = [];
    let totalBytes = 0;
    for (const img of images) {
      if (!img || typeof img.data !== 'string' || !img.data) continue;
      if (String(img.mime || '').toLowerCase() !== 'image/jpeg') return err('صور الحزمة يجب أن تكون JPEG');
      let bytes;
      try {
        bytes = unb64(img.data);
      } catch {
        return err('إحدى صور الحزمة غير صالحة');
      }
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return err('إحدى صور الحزمة ليست JPEG صالحة');
      if (bytes.length > 6 * 1024 * 1024) return err('إحدى صور الحزمة أكبر من 6 ميجابايت');
      const dims = jpegSize(bytes);
      if (!dims) return err('أبعاد إحدى الصور غير صالحة');
      if (dims.width > 20000 || dims.height > 20000) return err('أبعاد إحدى الصور أكبر من الحد المسموح');
      totalBytes += bytes.length;
      jpegs.push(bytes);
    }
    if (totalBytes > 25 * 1024 * 1024) return err('مجموع صور الحزمة يتجاوز 25 ميجابايت', 413);

    const already = await env.DB.prepare(
      'SELECT package_id, hearing_id, imported_at FROM sync_imports WHERE package_id = ?'
    )
      .bind(packageId)
      .first();
    if (already) {
      return json(
        { error: 'سبق استيراد هذه الحزمة', imported_at: already.imported_at, hearing_id: already.hearing_id },
        409
      );
    }

    const caseRow = await env.DB.prepare(
      'SELECT id, client_id, case_number, subject, court, assigned_lawyer_id FROM cases WHERE case_number = ?'
    )
      .bind(caseNumber)
      .first();
    if (!caseRow) return err('القضية غير موجودة في هذا المكتب', 404);
    if (isScopedStaff(user) && caseRow.assigned_lawyer_id !== user.id) {
      return err('القضية خارج نطاق صلاحيتك', 403);
    }

    let hearing = null;
    if (pkg.hearing.id) {
      hearing = await env.DB.prepare('SELECT * FROM hearings WHERE id = ? AND case_id = ?')
        .bind(String(pkg.hearing.id).slice(0, 64), caseRow.id)
        .first();
    }
    if (!hearing) {
      hearing = await env.DB.prepare(
        'SELECT * FROM hearings WHERE case_id = ? AND substr(date, 1, 10) = ? ORDER BY created_at DESC LIMIT 1'
      )
        .bind(caseRow.id, hearingDate)
        .first();
    }
    let hearingCreated = false;
    if (!hearing) {
      if (!perms.modules.includes('hearings')) return err('لا تملك صلاحية إنشاء جلسة', 403);
      const newId = uuid();
      await env.DB.prepare(
        "INSERT INTO hearings (id, case_id, date, time, decision, status, created_at) VALUES (?,?,?,?,?,'منعقدة',?)"
      )
        .bind(
          newId,
          caseRow.id,
          hearingDate,
          String(pkg.hearing.time || '').slice(0, 20) || null,
          decision,
          nowIso()
        )
        .run();
      hearing = await env.DB.prepare('SELECT * FROM hearings WHERE id = ?').bind(newId).first();
      hearingCreated = true;
    }
    if (!hearing) return err('تعذر تحديد جلسة للحزمة', 500);

    /* دمج صور المحاضر في PDF واحد وحفظه في مخزن المكتب المشفّر */
    let pdfKey = null;
    let pdfName = null;
    let pdfSize = 0;
    let pdfHash = null;
    let pdf = null;
    if (jpegs.length) {
      pdf = buildPdfFromJpegs(jpegs, { title: `محضر جلسة ${caseRow.case_number}` });
      if (!pdf) return err('تعذر تجهيز صور المحضر في ملف PDF');
      if (pdf.length > 25 * 1024 * 1024) return err('المحضر الناتج يتجاوز 25 ميجابايت', 413);
    }

    /* حجز معرّف الحزمة قبل أي كتابة: نفس الحزمة لا تُستورد مرتين حتى مع تزامن الطلبات */
    const claimed = await env.DB.prepare(
      'INSERT OR IGNORE INTO sync_imports (package_id, hearing_id, case_id, imported_by, imported_at) VALUES (?,?,?,?,?)'
    )
      .bind(packageId, hearing.id, caseRow.id, user.id, nowIso())
      .run();
    if (!Number(claimed?.meta?.changes)) {
      const existing = await env.DB.prepare('SELECT imported_at FROM sync_imports WHERE package_id = ?')
        .bind(packageId)
        .first();
      return json({ error: 'سبق استيراد هذه الحزمة', imported_at: existing?.imported_at || null }, 409);
    }

    if (pdf) {
      pdfKey = `minutes/${new Date().getFullYear()}/${uuid()}-whbsync.pdf`;
      pdfName = `محضر-جلسة-${caseRow.case_number}-${hearingDate}.pdf`;
      pdfSize = pdf.length;
      const digest = await crypto.subtle.digest('SHA-256', pdf);
      pdfHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      await env.FILES.put(pdfKey, pdf, {
        httpMetadata: { contentType: 'application/pdf' },
        customMetadata: { uploadedBy: user.id, hearingId: hearing.id, source: 'whbsync', packageId },
      });
    }

    const beforeHearing = { ...hearing };
    const sets = ['decision = ?', "status = CASE WHEN status = 'مجدولة' THEN 'منعقدة' ELSE status END"];
    const params = [decision];
    if (nextDate) {
      sets.push('next_date = ?');
      params.push(nextDate);
    }
    if (pdfKey) {
      sets.push(
        'minutes_key = ?',
        'minutes_name = ?',
        'minutes_mime = ?',
        'minutes_size = ?',
        'minutes_hash = ?',
        'minutes_uploaded_at = ?'
      );
      params.push(pdfKey, pdfName, 'application/pdf', pdfSize, pdfHash, nowIso());
    }
    await env.DB.prepare(`UPDATE hearings SET ${sets.join(', ')} WHERE id = ?`).bind(...params, hearing.id).run();
    const afterHearing = await env.DB.prepare('SELECT * FROM hearings WHERE id = ?').bind(hearing.id).first();

    /* ربط المحضر بملف الموكل والقضية */
    let documentId = null;
    let documentTitle = '';
    if (pdfKey) {
      documentTitle = `محضر جلسة ${hearingDate} — ${caseRow.case_number}`.slice(0, 200);
      documentId = uuid();
      await env.DB.prepare(
        `INSERT INTO case_documents
           (id, case_id, client_id, category, title, description, file_key, file_name, mime, size, file_hash, uploaded_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(
          documentId,
          caseRow.id,
          caseRow.client_id,
          'محضر',
          documentTitle,
          `مستورد من حزمة جلسة مشفّرة (.whbsync) — معرّف الحزمة ${packageId}`.slice(0, 500),
          pdfKey,
          pdfName,
          'application/pdf',
          pdfSize,
          pdfHash,
          user.id,
          nowIso()
        )
        .run();
    }

    /* تحديث تاريخ الجلسة القادمة للقضية */
    await syncNextHearing(env, caseRow.id);
    if (nextDate && nextDate >= today()) {
      const current = await env.DB.prepare('SELECT next_hearing FROM cases WHERE id = ?').bind(caseRow.id).first();
      if (!current?.next_hearing || nextDate < String(current.next_hearing)) {
        await env.DB.prepare('UPDATE cases SET next_hearing = ? WHERE id = ?').bind(nextDate, caseRow.id).run();
      }
    }

    await env.DB.prepare('UPDATE sync_imports SET document_id = ?, pdf_key = ? WHERE package_id = ?')
      .bind(documentId, pdfKey, packageId)
      .run();
    if (documentId && caseRow.client_id) {
      await archiveClientEntry(env, user, {
        clientId: caseRow.client_id,
        kind: 'minute',
        refId: documentId,
        title: documentTitle,
        caseNumber: caseRow.case_number,
        happenedAt: hearingDate,
        fileKey: pdfKey,
        fileName: pdfName,
        fileMime: 'application/pdf',
        fileSize: pdfSize,
      }).catch(() => null);
    }

    await auditChange(env, user, {
      table: 'hearings',
      recordId: hearing.id,
      ip: clientIp(request),
      action: hearingCreated ? 'create' : 'update',
      before: hearingCreated ? null : beforeHearing,
      after: afterHearing,
    });
    if (documentId) {
      const docRow = await env.DB.prepare('SELECT * FROM case_documents WHERE id = ?').bind(documentId).first();
      await auditChange(env, user, {
        table: 'case_documents',
        recordId: documentId,
        ip: clientIp(request),
        action: 'create',
        before: null,
        after: docRow,
      });
    }
    await auditChange(env, user, {
      table: 'sync_imports',
      recordId: packageId,
      ip: clientIp(request),
      action: 'create',
      before: null,
      after: { package_id: packageId, hearing_id: hearing.id, case_id: caseRow.id, pdf_key: pdfKey },
    });

    return json({
      ok: true,
      package_id: packageId,
      hearing_id: hearing.id,
      hearing_created: hearingCreated,
      document_id: documentId,
      pdf_key: pdfKey,
      case_id: caseRow.id,
      case_number: caseRow.case_number,
      next_hearing: afterHearing?.next_date || nextDate || null,
      images: jpegs.length,
      imported_at: nowIso(),
    });
  }

  /* اعتماد/رفض مسودة المتدرب */
  if (seg[0] === 'api' && seg[1] === 'documents' && seg[2] && seg[3] === 'review' && method === 'POST') {
    if (user.role !== 'admin' && user.role !== 'lawyer') return err('الاعتماد للمحامي أو المدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const status = String(body.status || 'معتمد');
    if (!['معتمد', 'مرفوض', 'قيد المراجعة'].includes(status)) return err('حالة مراجعة غير صالحة');
    const reviewScope = isScopedStaff(user) ? ' AND c.assigned_lawyer_id = ?' : '';
    const doc = await env.DB.prepare(
      `SELECT d.* FROM case_documents d JOIN cases c ON c.id = d.case_id
        WHERE d.id = ?${reviewScope}`
    )
      .bind(seg[2], ...(isScopedStaff(user) ? [user.id] : []))
      .first();
    if (!doc) return err('المستند غير موجود أو خارج نطاق صلاحيتك', 404);
    await env.DB.prepare(
      'UPDATE case_documents SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
    )
      .bind(status, body.note ? String(body.note).slice(0, 500) : null, user.id, nowIso(), seg[2])
      .run();
    const reviewedDoc = await env.DB.prepare('SELECT * FROM case_documents WHERE id = ?').bind(seg[2]).first();
    await auditChange(env, user, {
      table: 'case_documents',
      recordId: seg[2],
      ip: clientIp(request),
      action: 'update',
      before: doc,
      after: reviewedDoc,
    });
    return json({ ok: true, status });
  }

  /* ---- فحص تعارض المصالح ---- */
  if (path === '/api/conflicts' && method === 'GET') {
    if (!perms.modules.includes('cases')) return err('لا تملك صلاحية هذا القسم', 403);
    if (!perms.canEdit) return err('فحص تعارض المصالح متاح للمحامي والمدير فقط', 403);
    const name = (url.searchParams.get('name') || '').trim();
    const clientId = url.searchParams.get('client_id') || '';
    let candidates = name ? [name] : [];
    if (clientId) {
      const c = await env.DB.prepare('SELECT name FROM clients WHERE id = ?').bind(clientId).first();
      if (c?.name) candidates.push(c.name);
    }
    candidates = Array.from(new Set(candidates.filter((n) => n.length >= 3)));
    const seen = new Set();
    const matches = [];
    for (const candidate of candidates) {
      for (const m of await findConflicts(env, candidate)) {
        const key = `${m.type}:${m.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        matches.push({ ...m, checked_name: candidate });
      }
    }
    return json({ checked: candidates.length > 0, names: candidates, matches, conflict: matches.length > 0 });
  }

  /* ---- المهل النظامية ومواعيد الطعون ---- */
  if (path === '/api/deadlines' && method === 'GET') {
    if (!perms.modules.includes('cases') && !perms.modules.includes('hearings')) return err('لا تملك صلاحية هذا القسم', 403);
    const deadlineScope = isScopedStaff(user) ? ' WHERE c.assigned_lawyer_id = ?' : '';
    const rows = await env.DB.prepare(
      `SELECT d.*, c.case_number, c.subject, c.court, c.assigned_lawyer_id
         FROM case_deadlines d LEFT JOIN cases c ON c.id = d.case_id${deadlineScope}
        ORDER BY d.due_date ASC LIMIT 300`
    )
      .bind(...(isScopedStaff(user) ? [user.id] : []))
      .all();
    const items = (rows.results || []).map((r) => {
      const left = daysBetween(today(), r.due_date);
      return {
        ...r,
        days_left: left,
        state: r.status === 'منتهية' ? 'منتهية' : left === null ? 'غير محدد' : left < 0 ? 'متأخرة' : left <= 7 ? 'قريبة' : 'سارية',
      };
    });
    return json({ items, today: today() });
  }

  if (path === '/api/deadlines' && method === 'POST') {
    if (!perms.modules.includes('cases')) return err('لا تملك صلاحية هذا القسم', 403);
    if (!perms.canEdit) return err('صلاحيتك للقراءة ورفع المسودات فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const caseId = String(body.case_id || '');
    const kind = String(body.kind || '').trim();
    const startDate = String(body.start_date || today()).slice(0, 10);
    const days = Math.max(1, Math.min(Number(body.days) || 15, 3650));
    if (!caseId) return err('اختر القضية');
    if (!kind) return err('اختر نوع الطعن أو المهلة');
    const own = isScopedStaff(user) ? ' AND assigned_lawyer_id = ?' : '';
    const c = await env.DB.prepare(`SELECT id FROM cases WHERE id = ?${own}`)
      .bind(caseId, ...(isScopedStaff(user) ? [user.id] : []))
      .first();
    if (!c) return err('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
    const id = uuid();
    const due = addDays(startDate, days);
    await env.DB.prepare(
      `INSERT INTO case_deadlines (id, case_id, hearing_id, kind, basis, start_date, days, due_date, status, notes, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        id,
        caseId,
        body.hearing_id ? String(body.hearing_id) : null,
        kind,
        body.basis ? String(body.basis) : null,
        startDate,
        days,
        due,
        'مفتوح',
        body.notes ? String(body.notes) : null,
        user.id,
        nowIso(),
        nowIso()
      )
      .run();
    return json({ ok: true, id, due_date: due }, 201);
  }

  if (path === '/api/deadlines/calculate' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const startDate = String(body.start_date || today()).slice(0, 10);
    const days = Math.max(1, Math.min(Number(body.days) || 15, 3650));
    const due = addDays(startDate, days);
    return json({ start_date: startDate, days, due_date: due, days_left: daysBetween(today(), due) });
  }

  if (seg[0] === 'api' && seg[1] === 'deadlines' && seg[2] && (method === 'PATCH' || method === 'DELETE')) {
    if (!perms.modules.includes('cases')) return err('لا تملك صلاحية هذا القسم', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const id = seg[2];
    if (method === 'PATCH' && !perms.canEdit) return err('صلاحيتك للقراءة ورفع المسودات فقط', 403);
    const row = await env.DB.prepare('SELECT * FROM case_deadlines WHERE id = ?').bind(id).first();
    if (!row) return err('غير موجود', 404);
    if (isScopedStaff(user)) {
      const ownCase = await env.DB.prepare('SELECT id FROM cases WHERE id = ? AND assigned_lawyer_id = ?')
        .bind(row.case_id, user.id)
        .first();
      if (!ownCase) return err('المهلة خارج نطاق صلاحيتك', 404);
    }
    if (method === 'DELETE') {
      if (!perms.canDelete) return err('لا تملك صلاحية الحذف', 403);
      await env.DB.prepare('DELETE FROM case_deadlines WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    const body = await request.json().catch(() => ({}));
    const sets = [];
    const params = [];
    if ('status' in body) {
      sets.push('status = ?');
      params.push(String(body.status));
    }
    if ('notes' in body) {
      sets.push('notes = ?');
      params.push(body.notes ? String(body.notes) : null);
    }
    if ('start_date' in body || 'days' in body) {
      const start = String(body.start_date || row.start_date).slice(0, 10);
      const days = Math.max(1, Math.min(Number(body.days ?? row.days) || 15, 3650));
      sets.push('start_date = ?', 'days = ?', 'due_date = ?');
      params.push(start, days, addDays(start, days));
    }
    if (!sets.length) return err('لا يوجد ما يُحدَّث');
    sets.push('updated_at = ?');
    params.push(nowIso(), id);
    await env.DB.prepare(`UPDATE case_deadlines SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run();
    return json({ ok: true });
  }

  /* ---- أسعار الصرف وحسابات الأمانات ---- */
  if (path === '/api/finance/rates' && method === 'GET') {
    if (!canViewFinance(user)) return err('البيانات المالية للمدير والمحاسب فقط', 403);
    return json({ rates: await readRates(env), default: true });
  }

  if (path === '/api/finance/rates' && method === 'PUT') {
    if (!canViewFinance(user) || !perms.modules.includes('finance')) return err('البيانات المالية للمدير والمحاسب فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const provided = body.rates && typeof body.rates === 'object' ? body.rates : body;
    for (const code of CURRENCY_CODES) {
      if (!(code in provided)) continue;
      const rate = Number(provided[code]);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 1e9) return err(`سعر صرف غير صالح للعملة ${code}`);
      const name = CURRENCY_NAMES[code] || code;
      await env.DB.prepare(
        `INSERT INTO currency_rates (code, name, rate_to_yer, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(code) DO UPDATE SET rate_to_yer = excluded.rate_to_yer, updated_at = excluded.updated_at`
      )
        .bind(code, name, code === 'YER' ? 1 : rate, nowIso())
        .run();
    }
    return json({ ok: true, rates: await readRates(env) });
  }

  if (path === '/api/finance/summary' && method === 'GET') {
    if (!canViewFinance(user) || !perms.modules.includes('finance')) {
      return err('البيانات المالية للمدير والمحاسب فقط', 403);
    }
    const rates = await readRates(env);
    // لا تحويل صامت 1:1: العملة غير المعروفة تُترك بلا مقابل باليمني
    const rateOf = (code) => (String(code) === 'YER' ? 1 : Number.isFinite(rates[code]?.rate) ? rates[code].rate : null);
    const monthStart = today().slice(0, 8) + '01';

    const officeRows = await env.DB.prepare(
      `SELECT direction, currency, SUM(amount) AS total
         FROM finance_transactions
        WHERE txn_date >= ?
        GROUP BY direction, currency`
    )
      .bind(monthStart)
      .all();
    const officeByCurrency = {};
    for (const r of officeRows.results || []) {
      const code = r.currency || 'YER';
      const bucket = (officeByCurrency[code] = officeByCurrency[code] || { currency: code, income: 0, expense: 0, net: 0, net_yer: 0 });
      const amount = Number(r.total) || 0;
      if (r.direction === 'قبض') bucket.income += amount;
      else bucket.expense += amount;
    }
    let officeIncomeYer = 0;
    let officeExpenseYer = 0;
    for (const b of Object.values(officeByCurrency)) {
      const rate = rateOf(b.currency);
      b.net = b.income - b.expense;
      b.rate = rate;
      b.net_yer = rate === null ? null : b.net * rate;
      b.unconverted = rate === null;
      if (rate !== null) {
        officeIncomeYer += b.income * rate;
        officeExpenseYer += b.expense * rate;
      }
    }

    const trustRows = await env.DB.prepare(
      `SELECT t.client_id, cl.name AS client_name, t.currency, t.direction, SUM(t.amount) AS total
         FROM client_trust_transactions t LEFT JOIN clients cl ON cl.id = t.client_id
        GROUP BY t.client_id, t.currency, t.direction`
    ).all();
    const perClient = {};
    const trustByCurrency = {};
    for (const r of trustRows.results || []) {
      const code = r.currency || 'YER';
      const amount = (Number(r.total) || 0) * (r.direction === 'صرف' ? -1 : 1);
      const key = `${r.client_id}:${code}`;
      const c = (perClient[key] = perClient[key] || {
        client_id: r.client_id,
        client_name: r.client_name || '—',
        currency: code,
        balance: 0,
      });
      c.balance += amount;
      const bucket = (trustByCurrency[code] = trustByCurrency[code] || { currency: code, balance: 0, balance_yer: 0 });
      bucket.balance += amount;
    }
    let trustTotalYer = 0;
    for (const b of Object.values(trustByCurrency)) {
      b.rate = rateOf(b.currency);
      b.balance_yer = b.rate === null ? null : b.balance * b.rate;
      b.unconverted = b.rate === null;
      if (b.rate !== null) trustTotalYer += b.balance_yer;
    }
    const clients = Object.values(perClient)
      .map((c) => {
        const rate = rateOf(c.currency);
        return { ...c, rate, balance_yer: rate === null ? null : c.balance * rate, unconverted: rate === null };
      })
      .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));

    return json({
      month_start: monthStart,
      today: today(),
      rates,
      office: {
        by_currency: Object.values(officeByCurrency),
        income_yer: officeIncomeYer,
        expense_yer: officeExpenseYer,
        net_yer: officeIncomeYer - officeExpenseYer,
      },
      trust: {
        by_currency: Object.values(trustByCurrency),
        total_yer: trustTotalYer,
        clients,
      },
    });
  }

  /* ---- لوحة التحكم ---- */
  if (path === '/api/dashboard' && method === 'GET') {
    const perms = permsFor(user);
    const modules = perms?.modules || [];
    const allow = (m) => modules.includes(m) || user.role === 'admin';
    const allowCases = allow('cases');
    const allowClients = allow('clients');
    const allowHearings = allow('hearings');
    const allowTasks = allow('tasks');
    const allowEstates = allow('estates');
    const allowFinance = allow('finance');
    const scoped = scopeFor('cases', user);
    const cases = allowCases
      ? await env.DB.prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN status IN ('منتهية','مؤرشفة') THEN 0 ELSE 1 END) AS active
             FROM cases WHERE 1=1${scoped.sql}`
        )
          .bind(...scoped.params)
          .first()
      : { total: 0, active: 0 };
    const clientScope = scopeFor('clients', user);
    const clients = allowClients
      ? await env.DB.prepare(`SELECT COUNT(*) AS total FROM clients WHERE 1=1${clientScope.sql}`)
          .bind(...clientScope.params)
          .first()
      : { total: 0 };
    const dashScope = isScopedStaff(user) ? ' AND c.assigned_lawyer_id = ?' : '';
    const hearings = allowHearings
      ? await env.DB.prepare(
          `SELECT h.id, h.date, h.time, h.status, h.decision,
                  c.subject AS case_subject, c.case_number, c.court
             FROM hearings h LEFT JOIN cases c ON c.id = h.case_id
            WHERE h.date >= date('now')${dashScope} ORDER BY h.date ASC LIMIT 8`
        )
          .bind(...(isScopedStaff(user) ? [user.id] : []))
          .all()
      : { results: [] };
    const showFinance = canViewFinance(user) && allowFinance;
    let finance = null;
    let financeMonthly = null;
    if (showFinance) {
    const rates = await readRates(env);
    const rateOf = (code) => (String(code) === 'YER' ? 1 : Number.isFinite(rates[code]?.rate) ? rates[code].rate : null);
    const financeRows = await env.DB.prepare(
      `SELECT direction, currency, COALESCE(SUM(amount), 0) AS total
         FROM finance_transactions WHERE txn_date >= date('now','start of month')
        GROUP BY direction, currency`
    ).all();
    const byCurrency = {};
    let incomeYer = 0;
    let expenseYer = 0;
    for (const r of financeRows.results || []) {
      const code = r.currency || 'YER';
      const rate = rateOf(code);
      const bucket = (byCurrency[code] = byCurrency[code] || {
        currency: code,
        rate,
        income: 0,
        expense: 0,
        unconverted: rate === null,
      });
      const total = Number(r.total) || 0;
      if (r.direction === 'قبض') {
        bucket.income += total;
        if (rate !== null) incomeYer += total * rate;
      } else {
        bucket.expense += total;
        if (rate !== null) expenseYer += total * rate;
      }
    }
    const trustTotals = await env.DB.prepare(
      `SELECT currency, direction, COALESCE(SUM(amount), 0) AS total FROM client_trust_transactions GROUP BY currency, direction`
    )
      .all()
      .catch(() => ({ results: [] }));
    let trustYer = 0;
    for (const r of trustTotals.results || []) {
      const amount = (Number(r.total) || 0) * (r.direction === 'صرف' ? -1 : 1);
      const rate = rateOf(r.currency);
      if (rate !== null) trustYer += amount * rate;
    }
    const monthlyRows = await env.DB.prepare(
      `SELECT substr(txn_date,1,7) AS month, direction, COALESCE(SUM(base_amount),0) AS total
         FROM finance_transactions
        WHERE txn_date >= date('now','-5 months','start of month')
        GROUP BY month, direction ORDER BY month ASC`
    )
      .all()
      .catch(() => ({ results: [] }));
    const monthKeys = [];
    for (let back = 5; back >= 0; back -= 1) {
      const d = new Date();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - back);
      monthKeys.push(d.toISOString().slice(0, 7));
    }
    financeMonthly = monthKeys.map((month) => {
      const rows = (monthlyRows.results || []).filter((r) => String(r.month) === month);
      const sum = (direction) =>
        rows.filter((r) => r.direction === direction).reduce((total, r) => total + Number(r.total || 0), 0);
      return { month, income: sum('قبض'), expense: sum('صرف') };
    });

    finance = {
      income: incomeYer,
      expense: expenseYer,
      income_yer: incomeYer,
      expense_yer: expenseYer,
      base_currency: 'YER',
      by_currency: Object.values(byCurrency),
      trust_yer: trustYer,
      rates: Object.values(rates),
    };
    }
    const dashTaskScope = isScopedStaff(user) ? ' AND (assignee = ? OR assignee IS NULL)' : '';
    const tasks = allowTasks
      ? await env.DB.prepare(
          `SELECT id, title, due, priority, done FROM tasks WHERE done = 0${dashTaskScope} ORDER BY (due IS NULL), due ASC LIMIT 8`
        )
          .bind(...(isScopedStaff(user) ? [user.id] : []))
          .all()
      : { results: [] };
    const estates = allowEstates
      ? await env.DB.prepare(`SELECT COUNT(*) AS total FROM estate_cases WHERE status != 'منتهي'`).first()
      : { total: 0 };

    // بيانات المخططات — بنفس عزل القضايا المطبّق في الإحصاءات
        const byType = allowCases
      ? await env.DB.prepare(
          `SELECT COALESCE(NULLIF(type,''),'غير محدد') AS label, COUNT(*) AS value
             FROM cases WHERE 1=1${scoped.sql}
            GROUP BY label ORDER BY value DESC LIMIT 8`
        )
          .bind(...scoped.params)
          .all()
      : { results: [] };
    const openedMonthly = allowCases
      ? await env.DB.prepare(
          `SELECT substr(opened_at,1,7) AS month, COUNT(*) AS value
             FROM cases

            WHERE opened_at IS NOT NULL AND opened_at >= date('now','-5 months','start of month')${scoped.sql}
            GROUP BY month ORDER BY month ASC`
        )
          .bind(...scoped.params)
          .all()
      : { results: [] };
    // نملأ الأشهر الفارغة حتى يكون للمخطط ستة أعمدة ثابتة
    const caseMonths = [];
    for (let back = 5; back >= 0; back -= 1) {
      const d = new Date();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - back);
      const month = d.toISOString().slice(0, 7);
      const row = (openedMonthly.results || []).find((r) => String(r.month) === month);
      caseMonths.push({ month, value: Number(row?.value || 0) });
    }
    const tasksStats = allowTasks
      ? await env.DB.prepare(
          `SELECT SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS done,
                  SUM(CASE WHEN done = 0 THEN 1 ELSE 0 END) AS open
             FROM tasks WHERE 1=1${dashTaskScope}`
        )
          .bind(...(isScopedStaff(user) ? [user.id] : []))
          .first()
      : { open: 0, done: 0 };

    return json({
      cases: { total: cases?.total || 0, active: cases?.active || 0 },
      clients: clients?.total || 0,
      hearings: hearings.results || [],
      ...(finance ? { finance } : {}),
      tasks: tasks.results || [],
      estates: estates?.total || 0,
      charts: {
        cases_by_type: (byType.results || []).map((r) => ({ label: r.label, value: Number(r.value) || 0 })),
        cases_monthly: caseMonths,
        finance_monthly: financeMonthly,
        tasks: { open: Number(tasksStats?.open) || 0, done: Number(tasksStats?.done) || 0 },
      },
    });
  }

  /* ---- الملفات (R2) ---- */
  if (path === '/api/files' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') return err('لم يتم إرسال ملف');
    if (file.size > 25 * 1024 * 1024) return err('الحد الأقصى للملف 25 ميجابايت', 413);
    const d = new Date();
    const name = uploadObjectName(file.name);
    const idempotencyKey = String(form.get('idempotency_key') || '').trim();
    if (idempotencyKey) {
      let deterministic = '';
      try {
        deterministic = await idempotentUploadKey(user.id, idempotencyKey, name, d);
      } catch (e) {
        return err(e?.message || 'مفتاح idempotency غير صالح', 400);
      }
      if (deterministic) {
        const existing = await env.FILES.head(deterministic);
        if (existing) {
          return json({
            key: deterministic,
            size: existing.size,
            mime: existing.httpMetadata?.contentType || file.type || 'application/octet-stream',
            deduped: true,
          });
        }
        await env.FILES.put(deterministic, await file.arrayBuffer(), {
          httpMetadata: { contentType: file.type || 'application/octet-stream' },
          customMetadata: { uploadedBy: user.id, originalName: file.name || '' },
        });
        return json({ key: deterministic, size: file.size, mime: file.type || 'application/octet-stream' });
      }
    }
    const key = `uploads/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${uuid()}-${name}`;
    await env.FILES.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || 'application/octet-stream' },
      customMetadata: { uploadedBy: user.id, originalName: file.name || '' },
    });
    return json({ key, size: file.size, mime: file.type || 'application/octet-stream' });
  }

  if (seg[0] === 'api' && seg[1] === 'files' && seg.length > 2 && (method === 'GET' || method === 'HEAD')) {
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    const key = decodeURIComponent(seg.slice(2).join('/'));
    const obj = await env.FILES.get(key);
    if (!obj) return err('الملف غير موجود', 404);
    // كل ملف مرتبط بقضية/موكل: التحقق من صلاحية الوصول لتلك القضية تحديدًا.
    // الملف غير المرتبط بعد يراه رافعه فقط (أو مدير المكتب).
    const uploader = obj.customMetadata?.uploadedBy || '';
    const link = await fileLink(env, key);
    if (link) {
      if (!(await canReadFile(env, user, key))) return err('لا تملك صلاحية عرض هذا الملف', 403);
    } else if (uploader !== user.id && user.role !== 'admin') {
      return err('لا تملك صلاحية عرض هذا الملف', 403);
    }
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('ETag', obj.httpEtag);
    headers.set('Cache-Control', 'private, max-age=300');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Disposition', 'inline');
    // HEAD يتحقق من الصلاحية والوجود ويعيد الرؤوس نفسها دون الجسم.
    return new Response(method === 'HEAD' ? null : obj.body, { headers });
  }

  /* ---- مرفقات القضية والموكل: أوليات، وكالات، هويات (R2 → D1) ---- */
  if (seg[0] === 'api' && (seg[1] === 'cases' || seg[1] === 'clients') && seg[2] && seg[3] === 'attachments') {
    const kind = seg[1];
    const ownerId = seg[2];
    const modulePerm = kind === 'cases' ? 'cases' : 'clients';
    if (!perms.modules.includes(modulePerm)) return err('لا تملك صلاحية هذا القسم', 403);

    const owner =
      kind === 'cases'
        ? await env.DB.prepare(
            `SELECT c.id, c.case_number, c.court, c.opponent_name, c.client_id, c.assigned_lawyer_id, cl.name AS client_name
               FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id
              WHERE c.id = ?${isScopedStaff(user) ? ' AND c.assigned_lawyer_id = ?' : ''}`
          )
            .bind(ownerId, ...(isScopedStaff(user) ? [user.id] : []))
            .first()
        : await env.DB.prepare(
            `SELECT id, name, code FROM clients WHERE id = ?${scopeFor('clients', user).sql}`
          )
            .bind(ownerId, ...scopeFor('clients', user).params)
            .first();
    if (!owner) return err(kind === 'cases' ? 'القضية غير موجودة أو خارج نطاق صلاحيتك' : 'الموكل غير موجود أو خارج نطاق صلاحيتك', 404);

    /* كشف محتويات مستندات القضية — ورقة مرقمة بصفة الطرف والترتيب */
    if (method === 'GET' && (seg[4] === 'print' || seg[4] === 'index') && kind === 'cases') {
      const html = await printCaseDocumentsIndex(env, ownerId, user, {
        party: String(new URL(request.url).searchParams.get('party') || '').toLowerCase(),
      });
      if (!html) return err('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
      return htmlResponse(html);
    }

    if (method === 'GET') {
      const table = kind === 'cases' ? 'case_documents' : 'client_documents';
      const col = kind === 'cases' ? 'case_id' : 'client_id';
      const rows =
        kind === 'cases'
          ? await env.DB.prepare(
              `SELECT d.id, d.title, d.description, d.category, d.file_key, d.file_name, d.mime, d.size, d.created_at,
                      d.party, d.doc_seq, d.session_date, d.ocr_status,
                      d.uploaded_by, u.name AS uploaded_by_name,
                      COALESCE(d.uploader_role, u.role) AS uploaded_by_role,
                      a.archive_no, a.barcode, a.case_file_order
                 FROM case_documents d
                 LEFT JOIN archive_documents a ON a.file_key = d.file_key
                 LEFT JOIN users u ON u.id = d.uploaded_by
                WHERE d.case_id = ?
                ORDER BY COALESCE(a.case_file_order, 999999) ASC, d.created_at ASC LIMIT 200`
            )
              .bind(ownerId)
              .all()
          : await env.DB.prepare(
              `SELECT d.id, d.title, d.category, d.file_key, d.file_name, d.mime, d.size, d.created_at,
                      d.uploaded_by, u.name AS uploaded_by_name,
                      COALESCE(d.uploader_role, u.role) AS uploaded_by_role
                 FROM client_documents d LEFT JOIN users u ON u.id = d.uploaded_by
                WHERE d.client_id = ? ORDER BY d.created_at DESC LIMIT 200`
            )
              .bind(ownerId)
              .all();
      return json({
        items: rows.results || [],
        owner: { id: owner.id, label: kind === 'cases' ? owner.case_number || '' : owner.name || '' },
      });
    }

    if (method === 'POST') {
      if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
      if (!perms.canWrite(modulePerm)) return err('لا تملك صلاحية الرفع في هذا القسم', 403);
      const body = await request.json().catch(() => ({}));
      const files = Array.isArray(body.files) ? body.files.slice(0, 40) : [];
      if (!files.length) return err('لم يتم إرسال ملفات');
      const createdAt = nowIso();
      const fallbackCategory = kind === 'cases' ? 'أوليات' : 'أخرى';
      const saved = [];
      const requestedParty = String(body.party || '').toLowerCase();
      const party = ['client', 'opponent', 'court'].includes(requestedParty) ? requestedParty : 'client';
      const sessionDate = String(body.session_date || '').slice(0, 10) || null;
      let docSeq = Number(
        (
          await env.DB.prepare('SELECT COALESCE(MAX(doc_seq), 0) AS n FROM case_documents WHERE case_id = ? AND party = ?')
            .bind(owner.id, party)
            .first()
        )?.n || 0
      );

      for (const f of files) {
        const key = typeof f?.key === 'string' ? f.key : '';
        // لا تُقبل إلا مفاتيح رفعها النظام نفسه إلى مخزن الملفات
        if (!key.startsWith('uploads/')) continue;
        // التحقق من وجود الملف ومن أنه رفعه المستخدم الحالي ومن عدم ربطه بسجل آخر
        const uploadProblem = await fileUploadProblem(env, user, key);
        if (uploadProblem) return err(uploadProblem, 403);
        const linkProblem = await fileLinkConflict(env, key, {
          caseId: kind === 'cases' ? owner.id : null,
          clientId: kind === 'cases' ? owner.client_id : owner.id,
        });
        if (linkProblem) return err(linkProblem, 409);
        const name = String(f.name || 'مستند').slice(0, 160);
        const mime = String(f.mime || 'application/octet-stream').slice(0, 120);
        const size = Number(f.size) || 0;
        const title = String(f.title || name.replace(/\.[^.]+$/, '')).slice(0, 160);
        const description = String(f.description || '').slice(0, 2000) || null;
        const category = String(f.category || fallbackCategory).slice(0, 40);
        const id = uuid();
        let archived = null;

        if (kind === 'cases') {
          docSeq += 1;
          await env.DB.prepare(
            `INSERT INTO case_documents
               (id, case_id, client_id, category, title, description, file_key, file_name, mime, size,
                uploaded_by, uploader_role, created_at, review_status, party, doc_seq, session_date)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              id,
              owner.id,
              owner.client_id,
              category,
              title,
              description,
              key,
              name,
              mime,
              size,
              user.id,
              user.role || '',
              createdAt,
              user.role === 'trainee' ? 'قيد المراجعة' : 'معتمد',
              party,
              docSeq,
              sessionDate
            )
            .run();
          // أرشفة تلقائية في الأرشيف وملف القضية برقم متسلسل وترتيب
          archived = await archiveCaseDocument(env, user, owner, {
            title,
            key,
            name,
            mime,
            size,
            type: 'أخرى',
          }).catch((e) => {
            console.error('archive index failed', e && e.message ? e.message : e);
            return null;
          });
          if (owner.client_id) {
            await archiveClientEntry(env, user, {
              clientId: owner.client_id,
              kind: 'document',
              refId: id,
              title,
              caseNumber: owner.case_number,
              happenedAt: createdAt,
              fileKey: key,
              fileName: name,
              fileMime: mime,
              fileSize: size,
            }).catch(() => null);
          }
        } else {
          await env.DB.prepare(
            `INSERT INTO client_documents (id, client_id, category, title, file_key, file_name, mime, size, uploaded_by, uploader_role, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(id, owner.id, category, title, key, name, mime, size, user.id, user.role || '', createdAt)
            .run();
          await archiveClientEntry(env, user, {
            clientId: owner.id,
            kind: 'document',
            refId: id,
            title,
            happenedAt: createdAt,
            fileKey: key,
            fileName: name,
            fileMime: mime,
            fileSize: size,
          }).catch(() => null);
        }

        if (kind === 'cases') {
          await auditChange(env, user, {
            table: 'case_documents',
            recordId: id,
            ip: clientIp(request),
            action: 'create',
            before: null,
            after: {
              id,
              case_id: owner.id,
              client_id: owner.client_id,
              category,
              title,
              file_key: key,
              file_name: name,
              mime,
              size,
              uploaded_by: user.id,
              review_status: user.role === 'trainee' ? 'قيد المراجعة' : 'معتمد',
              created_at: createdAt,
            },
          });
        }
        saved.push({
          id,
          title,
          description,
          category,
          file_key: key,
          file_name: name,
          mime,
          size,
          created_at: createdAt,
          archive_no: archived?.archive_no || null,
          barcode: archived?.barcode || null,
          case_file_order: archived?.case_file_order || null,
        });
      }

      if (!saved.length) return err('لا توجد ملفات صالحة — أعد رفع الملفات مرة أخرى');
      /* إشعار المدير والمحامي المسؤول عند رفع السكرتير مرفقات قضية */
      if (user.role === 'clerk' && kind === 'cases') {
        await notifyUpload(env, user, {
          title: `مرفقات جديدة للقضية ${owner.case_number || ''}`.trim(),
          detail: saved.map((s) => s.title).slice(0, 3).join('، '),
          caseId: owner.id,
          lawyerId: owner.assigned_lawyer_id,
        });
      }
      return json({ ok: true, added: saved.length, items: saved }, 201);
    }

    return err('طريقة غير مدعومة', 405);
  }

  /* ---- فحص المخطط (مدير، قراءة فقط) ---- */
  if (path === '/api/admin/schema' && method === 'GET') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
    const counts = {};
    for (const t of tables.results || []) {
      try {
        const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).first();
        counts[t.name] = c?.n ?? 0;
      } catch {
        counts[t.name] = null;
      }
    }
    return json({ tables: tables.results || [], counts });
  }

  /* ---- النسخ الاحتياطي الكامل (تدفّق NDJSON) واستعادة على أجزاء ---- */
  if (path === '/api/admin/backup' && method === 'GET') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    await auditChange(env, user, {
      table: 'backup',
      recordId: `backup-${today()}`,
      action: 'export',
      before: null,
      after: { format: BACKUP_NDJSON, file: `whb-backup-${today()}.ndjson` },
      ip: clientIp(request),
    });
    return new Response(streamFromLines(backupLines(env)), {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="whb-backup-${today()}.ndjson"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  /* تنزيل نسخة أمان محفوظة في R2 (بعد استعادة أو قبلها) */
  if (path === '/api/admin/backup/stored' && method === 'GET') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    const key = String(url.searchParams.get('key') || '');
    if (!key.startsWith(`${SAFETY_PREFIX}/`) || !/^backups\/safety\/[A-Za-z0-9._-]+$/.test(key)) {
      return err('مفتاح نسخة غير مسموح', 403);
    }
    const obj = await env.FILES.get(key);
    if (!obj) return err('النسخة غير موجودة', 404);
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="${key.split('/').pop()}"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  if (path === '/api/admin/restore/begin' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    if (restoreInProgress) return err('هناك عملية استعادة قيد التنفيذ', 409);
    const sessionId = uuid();
    await writeRestoreJournal(env, { state: 'uploading', session_id: sessionId, user_id: user.id });
    return json({ ok: true, session_id: sessionId, part_limit: RESTORE_PART_LIMIT }, 201);
  }

  if (path === '/api/admin/restore/part' && method === 'PUT') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    const sessionId = String(url.searchParams.get('session') || '');
    const index = Number(url.searchParams.get('index'));
    if (!validRestoreSession(sessionId)) return err('جلسة استعادة غير صالحة');
    if (!Number.isInteger(index) || index < 0 || index > 999) return err('رقم الجزء غير صالح');
    if (!request.body) return err('لا توجد بيانات في الجزء');
    const declared = Number(request.headers.get('Content-Length') || 0);
    if (declared > RESTORE_PART_LIMIT) return err('حجم الجزء يتجاوز الحد المسموح (12 ميجابايت)', 413);
    const key = restorePartKey(sessionId, index);
    await env.FILES.put(key, request.body, {
      httpMetadata: { contentType: 'application/x-ndjson' },
      customMetadata: { kind: 'restore-part', sessionId, uploadedBy: user.id },
    });
    const stored = await env.FILES.head(key).catch(() => null);
    if (!stored || Number(stored.size) > RESTORE_PART_LIMIT) {
      await env.FILES.delete(key).catch(() => {});
      return err('حجم الجزء يتجاوز الحد المسموح (12 ميجابايت)', 413);
    }
    return json({ ok: true, index });
  }

  if (path === '/api/admin/restore/cancel' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    const body = await request.json().catch(() => ({}));
    const sessionId = String(body.session_id || '');
    const parts = Number(body.parts);
    if (!validRestoreSession(sessionId)) return err('جلسة استعادة غير صالحة');
    const count = Number.isInteger(parts) && parts > 0 && parts <= 999 ? parts : 0;
    for (let i = 0; i < count; i++) await env.FILES.delete(restorePartKey(sessionId, i)).catch(() => {});
    await writeRestoreJournal(env, { state: 'cancelled', session_id: sessionId, user_id: user.id });
    return json({ ok: true });
  }

  if (path === '/api/admin/restore/commit' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    if (restoreInProgress) return err('هناك عملية استعادة قيد التنفيذ', 409);

    const body = await request.json().catch(() => ({}));
    const sessionId = String(body.session_id || '');
    const parts = Number(body.parts);
    if (!validRestoreSession(sessionId)) return err('جلسة استعادة غير صالحة');
    if (!Number.isInteger(parts) || parts < 1 || parts > 999) return err('عدد الأجزاء غير صالح');

    const keys = Array.from({ length: parts }, (_, i) => restorePartKey(sessionId, i));
    const cleanup = async () => {
      for (const key of keys) await env.FILES.delete(key).catch(() => {});
    };

    restoreInProgress = true;
    try {
      let total = 0;
      for (const key of keys) {
        const head = await env.FILES.head(key).catch(() => null);
        if (!head) {
          await cleanup();
          return err('جزء من النسخة مفقود — أعد رفع الملف من البداية');
        }
        total += Number(head.size) || 0;
        if (total > RESTORE_TOTAL_LIMIT) {
          await cleanup();
          return err('حجم النسخة يتجاوز الحد المسموح (250 ميجابايت)', 413);
        }
      }

      // 1) تحقق كامل قبل أي تعديل
      const checked = await validateBackupLines(env, readLinesFromParts(env, keys));
      if (!checked.ok) {
        await cleanup();
        return err(checked.error, checked.status || 400);
      }

      // 2) نسخة أمان إلزامية إلى R2 قبل المساس بأي صف (تدفّق بلا تجميع في الذاكرة)
      let safetyKey;
      try {
        safetyKey = await writeSafetyBackup(env);
        await pruneSafetyBackups(env, 2);
      } catch (e) {
        await cleanup();
        return err('تعذّر إنشاء نسخة الأمان قبل الاستعادة — أُلغيت العملية دون تغيير البيانات', 500);
      }

      await writeRestoreJournal(env, {
        state: 'applying',
        safety_key: safetyKey,
        user_id: user.id,
        rows: checked.rows,
        session_id: sessionId,
      });

      // 3) التطبيق بترتيب يحترم المفاتيح الأجنبية، مع تراجع تلقائي عند الفشل
      try {
        const applied = await applyBackupLines(env, readLinesFromParts(env, keys), user.id);
        await writeRestoreJournal(env, {
          state: 'done',
          safety_key: safetyKey,
          user_id: user.id,
          rows: checked.rows,
          tables: applied.tables,
        });
        await cleanup();
        if (applied.currentUserRestored) {
          const token = await createSession(request, env, user.id);
          return json(
            { ok: true, restored: true, rows: checked.rows, safety_key: safetyKey },
            200,
            { 'Set-Cookie': cookieHeader(request, token, SESSION_DAYS * 86400) }
          );
        }
        return json(
          { ok: true, restored: true, reauth_required: true, rows: checked.rows, safety_key: safetyKey },
          200,
          { 'Set-Cookie': cookieHeader(request, '', 0) }
        );
      } catch (applyError) {
        const detail = String(applyError?.message || applyError).slice(0, 300);
        try {
          const safety = await env.FILES.get(safetyKey);
          if (!safety) throw new Error('نسخة الأمان غير قابلة للقراءة');
          await applyBackupLines(env, readLines(safety.body), user.id);
          await writeRestoreJournal(env, {
            state: 'rolled_back',
            safety_key: safetyKey,
            user_id: user.id,
            error: detail,
          });
          await cleanup();
          const token = await createSession(request, env, user.id);
          return json(
            {
              error: 'فشلت الاستعادة وتم التراجع تلقائيًا إلى نسخة الأمان قبل الاستعادة',
              safety_key: safetyKey,
              details: detail,
            },
            500,
            { 'Set-Cookie': cookieHeader(request, token, SESSION_DAYS * 86400) }
          );
        } catch (rollbackError) {
          await writeRestoreJournal(env, {
            state: 'failed',
            safety_key: safetyKey,
            user_id: user.id,
            error: detail,
            rollback_error: String(rollbackError?.message || rollbackError).slice(0, 300),
          });
          await cleanup();
          return json(
            {
              error: 'فشلت الاستعادة وتعذّر التراجع التلقائي — استخدم نسخة الأمان للاستعادة اليدوية',
              safety_key: safetyKey,
              details: detail,
            },
            500,
            { 'Set-Cookie': cookieHeader(request, '', 0) }
          );
        }
      }
    } finally {
      restoreInProgress = false;
    }
  }

  /* ---- استعادة من نسخة أمان محفوظة في R2 (بلا رفع ملف) ---- */
  if (path === '/api/admin/backups/restore' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    if (restoreInProgress) return err('هناك عملية استعادة قيد التنفيذ', 409);
    const body = await request.json().catch(() => ({}));
    const key = String(body.key || '');
    if (!/^backups\/safety\/[A-Za-z0-9._-]+$/.test(key)) return err('مفتاح نسخة غير مسموح', 403);
    const head = await env.FILES.head(key).catch(() => null);
    if (!head) return err('النسخة غير موجودة', 404);
    if (Number(head.size) > RESTORE_TOTAL_LIMIT) return err('حجم النسخة يتجاوز الحد المسموح (250 ميجابايت)', 413);

    restoreInProgress = true;
    try {
      const source = await env.FILES.get(key);
      if (!source) return err('النسخة غير موجودة', 404);
      const checked = await validateBackupLines(env, readLines(source.body));
      if (!checked.ok) return err(checked.error, checked.status || 400);

      let safetyKey;
      try {
        safetyKey = await writeSafetyBackup(env);
        await pruneSafetyBackups(env, 2);
      } catch {
        return err('تعذّر إنشاء نسخة الأمان قبل الاستعادة — أُلغيت العملية دون تغيير البيانات', 500);
      }

      await writeRestoreJournal(env, {
        state: 'applying',
        safety_key: safetyKey,
        source_key: key,
        user_id: user.id,
        rows: checked.rows,
      });

      try {
        const again = await env.FILES.get(key);
        if (!again) throw new Error('النسخة اختفت من المخزن قبل التطبيق');
        const applied = await applyBackupLines(env, readLines(again.body), user.id);
        await writeRestoreJournal(env, {
          state: 'done',
          safety_key: safetyKey,
          source_key: key,
          user_id: user.id,
          rows: checked.rows,
          tables: applied.tables,
        });
        await env.DB.prepare('INSERT INTO notifications (id, text, kind, at, unread) VALUES (?,?,?,?,1)')
          .bind(uuid(), `اكتملت الاستعادة من نسخة محفوظة (${checked.rows} صفًا)`, 'نسخ احتياطي', nowIso())
          .run()
          .catch(() => {});
        if (applied.currentUserRestored) {
          const token = await createSession(request, env, user.id);
          return json(
            { ok: true, restored: true, rows: checked.rows, safety_key: safetyKey },
            200,
            { 'Set-Cookie': cookieHeader(request, token, SESSION_DAYS * 86400) }
          );
        }
        return json(
          { ok: true, restored: true, reauth_required: true, rows: checked.rows, safety_key: safetyKey },
          200,
          { 'Set-Cookie': cookieHeader(request, '', 0) }
        );
      } catch (applyError) {
        const detail = String(applyError?.message || applyError).slice(0, 300);
        try {
          const safety = await env.FILES.get(safetyKey);
          if (!safety) throw new Error('نسخة الأمان غير قابلة للقراءة');
          await applyBackupLines(env, readLines(safety.body), user.id);
          await writeRestoreJournal(env, {
            state: 'rolled_back',
            safety_key: safetyKey,
            source_key: key,
            user_id: user.id,
            error: detail,
          });
          return json({ error: 'فشلت الاستعادة وتم التراجع تلقائيًا إلى نسخة الأمان', safety_key: safetyKey, details: detail }, 500);
        } catch (rollbackError) {
          await writeRestoreJournal(env, {
            state: 'failed',
            safety_key: safetyKey,
            source_key: key,
            user_id: user.id,
            error: detail,
            rollback_error: String(rollbackError?.message || rollbackError).slice(0, 300),
          });
          return json({ error: 'فشلت الاستعادة وتعذّر التراجع التلقائي', safety_key: safetyKey, details: detail }, 500);
        }
      }
    } finally {
      restoreInProgress = false;
    }
  }

  /* ---- حقيبة الجلسة — عرض وتعديل الالتزامات والتعليمات ---- */
  if (path === '/api/hearing-bags' && method === 'GET') {
    if (!perms.modules.includes('hearings')) return err('لا تملك صلاحية هذا القسم', 403);
    const daysParam = Number(url.searchParams.get('days'));
    const days = Number.isFinite(daysParam) && daysParam > 0 ? Math.min(daysParam, 180) : 30;
    const items = await hearingBagItems(env, user, { days });
    return json({
      items,
      days,
      today: today(),
      is_admin: user.role === 'admin',
      can_remind: user.role === 'admin' || user.role === 'clerk',
    });
  }

  if (seg[1] === 'hearing-bags' && seg[2] && method === 'PATCH') {
    if (!perms.modules.includes('hearings')) return err('لا تملك صلاحية هذا القسم', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const hearingId = seg[2];
    const body = await request.json().catch(() => ({}));
    const existing = await env.DB.prepare(
      'SELECT h.*, c.assigned_lawyer_id FROM hearings h JOIN cases c ON c.id = h.case_id WHERE h.id = ?'
    )
      .bind(hearingId)
      .first();
    if (!existing) return err('الجلسة غير موجودة', 404);
    const isAdmin = user.role === 'admin';
    const isAssigned = existing.assigned_lawyer_id === user.id;
    if (!isAdmin && !isAssigned) return err('لا تملك صلاحية تعديل حقيبة هذه الجلسة', 403);
    const sets = [];
    const params = [];
    for (const key of BAG_FIELDS) {
      if (!(key in body)) continue;
      if (key === 'manager_instructions' && !isAdmin) {
        return err('تعليمات مدير المكتب يعدّلها المدير فقط', 403);
      }
      sets.push(`"${key}" = ?`);
      params.push(String(body[key] ?? '').slice(0, 4000));
    }
    if (!sets.length) return err('لا يوجد ما يُحدَّث');
    await env.DB.prepare(`UPDATE hearings SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...params, hearingId)
      .run();
    const after = await env.DB.prepare('SELECT * FROM hearings WHERE id = ?').bind(hearingId).first();
    await auditChange(env, user, {
      table: 'hearings',
      recordId: hearingId,
      ip: clientIp(request),
      action: 'update',
      before: existing,
      after,
    });
    return json({ ok: true, item: after });
  }

  /* ---- تذكير الموكل (واتساب/بوابة SMS) — للسكرتير والمدير ---- */
  if (seg[1] === 'hearings' && seg[2] && seg[3] === 'client-reminder' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const channel = body.channel === 'sms' ? 'sms' : 'whatsapp';
    const hearing = await env.DB.prepare(
      `SELECT h.id, h.case_id, h.date, h.time, h.decision, h.office_commitments, h.opponent_commitments,
              c.case_number, c.subject, c.court, c.assigned_lawyer_id,
              cl.name AS client_name, cl.phone AS client_phone, cl.whatsapp AS client_whatsapp
         FROM hearings h
         JOIN cases c ON c.id = h.case_id
         LEFT JOIN clients cl ON cl.id = c.client_id
        WHERE h.id = ?`
    )
      .bind(seg[2])
      .first();
    if (!hearing) return err('الجلسة غير موجودة', 404);
    const canRemind =
      user.role === 'admin' || user.role === 'clerk' || hearing.assigned_lawyer_id === user.id;
    if (!canRemind) {
      return err('تذكير الموكل متاح لمدير المكتب والسكرتير والمحامي المكلف فقط', 403);
    }
    const phone = String(hearing.client_whatsapp || hearing.client_phone || '').replace(/[^\d]/g, '');
    if (phone.length < 8) {
      return err('رقم هاتف الموكل غير صالح أو غير مسجّل — حدّث رقمه في ملف الموكل أولًا', 400);
    }
    const cfg = await readReminderConfig(env);
    const office = (await readOfficeSettings(env)).office_name;
    const message = renderReminderTemplate(cfg.template, {
      client: hearing.client_name || 'الموكل',
      case_number: hearing.case_number,
      court: hearing.court || '',
      date: String(hearing.date || '').slice(0, 10),
      time: hearing.time || '',
      office,
      commitments: hearing.office_commitments || '',
    });
    const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    let status = 'opened';
    let error = null;
    if (channel === 'sms') {
      if (!cfg.sms_url) {
        return err('بوابة SMS غير مضبوطة — أضف رابط Webhook في الإعدادات ← التنبيهات المسبقة', 409);
      }
      const sent = await postReminderWebhook(cfg, {
        to: phone,
        message,
        client: hearing.client_name || '',
        case_number: hearing.case_number,
        hearing_date: String(hearing.date || '').slice(0, 10),
        hearing_time: hearing.time || '',
      });
      status = sent.ok ? 'sent' : 'failed';
      error = sent.error;
      await insertReminder(env, {
        hearing_id: hearing.id,
        case_id: hearing.case_id,
        user_id: user.id,
        recipient: 'client',
        channel: 'sms',
        target: phone,
        title: 'تذكير الموكل عبر SMS',
        body: message,
        status,
        error,
        days_before: Math.max(0, daysBetween(today(), String(hearing.date).slice(0, 10)) ?? 0),
        sent_at: nowIso(),
      });
    } else {
      await insertReminder(env, {
        hearing_id: hearing.id,
        case_id: hearing.case_id,
        user_id: user.id,
        recipient: 'client',
        channel: 'whatsapp',
        target: phone,
        title: 'تذكير الموكل عبر واتساب',
        body: message,
        status,
        days_before: Math.max(0, daysBetween(today(), String(hearing.date).slice(0, 10)) ?? 0),
        sent_at: nowIso(),
      });
    }
    await auditChange(env, user, {
      table: 'cases',
      recordId: hearing.case_id,
      ip: clientIp(request),
      action: channel === 'sms' ? 'sms_reminder' : 'whatsapp_reminder',
      before: null,
      after: {
        hearing_id: hearing.id,
        channel,
        phone,
        status,
        message: message.slice(0, 1000),
      },
    });
    if (channel === 'sms' && status !== 'sent') {
      return err(`تعذّر إرسال الرسالة عبر بوابة SMS: ${error || 'خطأ غير معروف'}`, 502);
    }
    return json({
      ok: true,
      channel,
      phone,
      message,
      url: channel === 'whatsapp' ? waUrl : null,
      logged: true,
    });
  }

  /* ---- صندوق تنبيهات الجلسات ---- */
  if (path === '/api/hearing-reminders' && method === 'GET') {
    const isAdmin = user.role === 'admin';
    const rows = await env.DB.prepare(
      `SELECT r.id, r.hearing_id, r.case_id, r.recipient, r.channel, r.title, r.body, r.status, r.error,
              r.days_before, r.created_at, r.sent_at, r.read_at,
              h.date AS hearing_date, h.time AS hearing_time,
              c.case_number, c.subject, c.court
         FROM hearing_reminders r
         LEFT JOIN hearings h ON h.id = r.hearing_id
         LEFT JOIN cases c ON c.id = r.case_id
        WHERE r.channel = 'inapp' AND (r.user_id = ?${isAdmin ? " OR r.recipient = 'manager'" : ''})
        ORDER BY r.created_at DESC LIMIT 100`
    )
      .bind(user.id)
      .all();
    const items = rows.results || [];
    return json({ items, unread: items.filter((i) => !i.read_at).length });
  }

  if (path === '/api/hearing-reminders/run' && method === 'POST') {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const result = await runHearingReminders(env);
    return json({ ok: true, ...result });
  }

  if (seg[1] === 'hearing-reminders' && seg[2] && seg[3] === 'read' && method === 'POST') {
    const row = await env.DB.prepare('SELECT id, user_id, recipient FROM hearing_reminders WHERE id = ?')
      .bind(seg[2])
      .first();
    if (!row) return err('غير موجود', 404);
    if (user.role !== 'admin' && row.user_id !== user.id) return err('غير مصرح', 403);
    await env.DB.prepare('UPDATE hearing_reminders SET read_at = ? WHERE id = ? AND read_at IS NULL')
      .bind(nowIso(), seg[2])
      .run();
    return json({ ok: true });
  }

  /* ---- ملف التركة الكامل: ورثة/فروض/مواضع/جلسات/محاضر/تراكيز/تدقيق ---- */
  const estateResponse = await handleEstateRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (estateResponse) {
    await syncModuleArchive(estateResponse, seg, method, (id) => ensureLegacyEstateArcFolder(env, user, id), 2);
    return estateResponse;
  }

  /* ---- التوثيق والمحررات وعقود الزواج ---- */
  const notaryResponse = await handleNotaryRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (notaryResponse) return notaryResponse;

  /* ---- الأرشيف الذكي والبحث النصي الفائق والربط بالسوابق ---- */
  const arcEngineResponse = await handleArcRoutes({ request, env, method, seg, user, perms, sameOrigin });
  if (arcEngineResponse) return arcEngineResponse;

  /* ---- المكتبة القانونية الذكية وبوابة الخدمات القضائية ---- */
  const libraryResponse = await handleLibraryRoutes({ request, env, method, seg, user, perms, sameOrigin });
  if (libraryResponse) return libraryResponse;

  /* ---- الأخبار والتعميمات القضائية وإدارة مصادر المزامنة ---- */
  const newsResponse = await handleNewsRoutes({ request, env, method, seg, user, perms, sameOrigin });
  if (newsResponse) return newsResponse;

  /* ---- منظومة القسمة والتركات المستقلة: ملفات/هيئة/ورثة/أصول/مسح/جلسات/حوافظ/فروز ---- */
  const estEngineResponse = await handleEstRoutes({ request, env, method, seg, user, perms, sameOrigin });
  if (estEngineResponse) {
    await syncModuleArchive(estEngineResponse, seg, method, (caseId) => ensureEstateArcFolder(env, user, caseId));
    return estEngineResponse;
  }

  /* ---- منظومة التحكيم المستقلة: ملفات/أطراف/جلسات/حوافظ/أحكام/إيداع ---- */
  const arbEngineResponse = await handleArbRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (arbEngineResponse) {
    await syncModuleArchive(arbEngineResponse, seg, method, (caseId) => ensureArbArcFolder(env, user, caseId));
    return arbEngineResponse;
  }

  /* ---- ملف التحكيم الكامل (الواجهة القديمة): أطراف/هيئة/جلسات/مستندات/مذكرة/اتفاقية/حكم ---- */
  const arbitrationResponse = await handleArbitrationRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (arbitrationResponse) {
    await syncModuleArchive(arbitrationResponse, seg, method, (id) => ensureLegacyArbArcFolder(env, user, id), 2);
    return arbitrationResponse;
  }

  /* ---- ملف الموكل الموحّد ---- */
  const smartResponse = await handleSmartRoutes({
    request,
    env,
    url,
    method,
    seg,
    user,
    perms,
    sameOrigin,
  });
  if (smartResponse) return smartResponse;

  const clientAgencyResponse = await handleClientAgencyRoutes({
    request,
    env,
    method,
    seg,
    user,
    perms,
    sameOrigin,
  });
  if (clientAgencyResponse) return clientAgencyResponse;

  /* ---- التقارير الإدارية والمالية — المدير والمحاسب ---- */
  const reportsResponse = await handleReportsRoutes({ request, env, url, method, seg, user, perms });
  if (reportsResponse) return reportsResponse;

  /* ---- سجل التدقيق والرقابة — مدير المكتب فقط ---- */
  const auditResponse = await handleAuditRoutes({ request, env, url, method, seg, user, perms });
  if (auditResponse) return auditResponse;

  const clientResponse = await handleClientRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (clientResponse) return clientResponse;

  /* ---- المالية: توقيع الاتفاقيات وسندات القبض/الصرف والوكلاء ---- */
  const financeResponse = await handleFinanceRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (financeResponse) return financeResponse;

  /* ---- العرائض والمذكرات: تحرير وطباعة بترويسة المكتب ---- */
  const draftResponse = await handleDraftRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (draftResponse) return draftResponse;

  /* ---- ربط القضية بمراجع المكتبة القانونية + الاقتراح التلقائي ---- */
  const caseLibraryResponse = await handleCaseLibraryRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (caseLibraryResponse) return caseLibraryResponse;

  /* ---- القضايا: أرقام تسلسلية وأتعاب متشعبة ---- */
  const caseExtraResponse = await handleCaseExtraRoutes({ request, env, url, method, seg, user, perms, sameOrigin });
  if (caseExtraResponse) return caseExtraResponse;

  /* ---- النسخ المحفوظة والإشعارات (سحابي) ---- */
  const previewResponse = await handleBackupPreview({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (previewResponse) return previewResponse;
  const cloudResponse = await handleCloudRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin });
  if (cloudResponse) return cloudResponse;

  /* ---- معاينة رقم الأرشيف التالي (بلا حجز) ---- */
  /* ---- الدليل القضائي (محاكم ونيابات) — من قاعدة البيانات المحلية ---- */
  if (path === '/api/courts-directory' && method === 'GET') {
    if (!perms.modules.includes('cases') && !perms.modules.includes('hearings')) {
      return err('لا تملك صلاحية الدليل القضائي', 403);
    }
    const rows = await env.DB.prepare(
      'SELECT id, governorate, kind, name, parent FROM court_directory WHERE active = 1 ORDER BY kind, governorate, name'
    ).all();
    return json({
      items: rows.results || [],
      governorates: GOVERNORATES,
      venue_types: VENUE_TYPES,
      first_sections: FIRST_INSTANCE_SECTIONS,
      first_specialized: FIRST_SPECIALIZED_COURTS,
      appeal_divisions: APPEAL_DIVISIONS,
      supreme_circuits: SUPREME_CIRCUITS,
      supreme_panels: SUPREME_PANELS,
      police_units: POLICE_UNITS,
      prosecution_degrees: PROSECUTION_DEGREES,
    });
  }

  if (path === '/api/archive/number-preview' && method === 'GET') {
    if (!perms.canWrite('archive')) return err('لا تملك صلاحية الوصول إلى الأرشيف', 403);
    const year = new Date().getFullYear();
    const archiveNo = await nextSequential(env, 'archive_documents', 'archive_no', '', 4);
    return json({ year, archive_no: archiveNo, barcode: archiveNo });
  }

  /* ---- الموارد العامة (CRUD) ---- */
  const moduleKey = seg[1];
  if (moduleKey && MODULES[moduleKey] && moduleKey !== 'staff') {
    const def = MODULES[moduleKey];
    if (!perms.canWrite(def.perm)) return err('لا تملك صلاحية الوصول إلى هذا القسم', 403);

    // المتدرب: قراءة ورفع مسودات فقط — لا تعديل نهائي، والحذف يبقى بصلاحيته المستقلة
    if (method !== 'GET' && !perms.canEdit) {
      const draftUpload = moduleKey === 'documents' && method === 'POST';
      const taskDone = moduleKey === 'tasks' && method === 'PATCH';
      const grantedDelete = method === 'DELETE' && perms.canDelete;
      if (!draftUpload && !taskDone && !grantedDelete) {
        return err('صلاحيتك للقراءة ورفع المسودات فقط — لا تعديل نهائي ولا حذف', 403);
      }
    }

    const table = def.table;
    const cols = await tableColumns(env, table);
    if (!cols.length) return err('الجدول غير موجود', 500);
    const scoped = scopeFor(moduleKey, user);
    const id = seg[2] || null;

    if (method === 'GET' && !id) {
      const search = (url.searchParams.get('q') || '').trim();
      // صفحة/حد صارم: 1..100 — الافتراضي 50 عند غياب الحد أو قيمته غير الصالحة
      // (Number(null) = 0 كان يجعل الحد 1 عند عدم تمرير limit)
      const limitParam = url.searchParams.get('limit');
      const parsedLimit = Number(limitParam);
      const limit =
        limitParam === null || limitParam.trim() === '' || !Number.isFinite(parsedLimit)
          ? 50
          : Math.min(Math.max(Math.trunc(parsedLimit) || 1, 1), 100);
      const rawPage = Number(url.searchParams.get('page'));
      const page = Number.isFinite(rawPage) ? Math.max(Math.trunc(rawPage) || 1, 1) : 1;
      const offset = (page - 1) * limit;
      const searchCols = (def.search || []).filter((c) => cols.includes(c));

      const ftsIndex = SEARCH_FTS[moduleKey];
      const buildWhere = (useFts, ftsTable = null) => {
        const clauses = [];
        const params = [];
        if (search && searchCols.length) {
          if (useFts) {
            const match = arabicFtsQuery(search);
            clauses.push(`rowid IN (SELECT rowid FROM "${ftsTable}" WHERE "${ftsTable}" MATCH ?)`);
            params.push(match);
          } else {
            // يقبل الباحث الأرقام العربية أو اللاتينية لأرقام القضايا والتوكيلات
            const groups = searchVariants(search).map(() => '(' + searchCols.map((c) => `"${c}" LIKE ?`).join(' OR ') + ')');
            clauses.push('(' + groups.join(' OR ') + ')');
            for (const variant of searchVariants(search)) {
              for (const _ of searchCols) params.push(`%${variant}%`);
            }
          }
        }
        const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : ' WHERE 1=1';
        return { where: `${where}${scoped.sql}`, params: [...params, ...scoped.params] };
      };

      let filter = buildWhere(false);
      let libraryTotal = null;
      if (search && !/[0-9\u0660-\u0669\u06f0-\u06f9]/.test(search) && ftsIndex && ftsReady.has(moduleKey)) {
        // نجرب FTS5 أولًا؛ أي خطأ في استعلام البحث يعود إلى LIKE بدل تعطيل الوحدة
        const ftsFilter = buildWhere(true, ftsIndex.table);
        try {
          const probe = await env.DB.prepare(
            `SELECT COUNT(*) AS total FROM "${table}"${ftsFilter.where}`
          )
            .bind(...ftsFilter.params)
            .first();
          filter = ftsFilter;
          libraryTotal = Number(probe?.total) || 0;
        } catch {
          ftsReady.delete(moduleKey);
        }
      }

      const countRow = await env.DB.prepare(
        `SELECT COUNT(*) AS total FROM "${table}"${filter.where}`
      )
        .bind(...filter.params)
        .first();
      const total = libraryTotal ?? (Number(countRow?.total) || 0);

      const rows = await env.DB.prepare(
        `SELECT * FROM "${table}"${filter.where} ORDER BY ${def.order} LIMIT ? OFFSET ?`
      )
        .bind(...filter.params, limit, offset)
        .all();
      const items = rows.results || [];
      const visible = moduleKey === 'cases' && !canViewFinance(user) ? items.map(stripCaseFinance) : items;
      return json({
        items: visible,
        module: moduleKey,
        count: visible.length,
        total,
        page,
        limit,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    }

    if (method === 'GET' && id) {
      const row = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?${scoped.sql}`)
        .bind(id, ...scoped.params)
        .first();
      if (!row) return err('غير موجود', 404);
      return json({ item: moduleKey === 'cases' && !canViewFinance(user) ? stripCaseFinance(row) : row });
    }

    if (method === 'POST') {
      if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
      if (moduleKey === 'cases') {
        const gate = await trialGate(env);
        if (gate) return gate;
      }
      const body = await request.json().catch(() => ({}));
      const { values, error } = cleanBody(moduleKey, body, { partial: false });
      if (error) return err(error);

      // تحقق صريح من نوع القضية: غيابه كان يصطدم بقيد القاعدة فيُعيد 500
      if (moduleKey === 'cases') {
        const allowedTypes = (MODULES.cases.fields.type?.[2] || []).map((o) =>
          Array.isArray(o) ? o[0] : o
        );
        const rawType = body.type === undefined || body.type === null ? '' : String(body.type).trim();
        if (!rawType) {
          return err('الحقل «نوع القضية» مطلوب — اختر نوعًا من القائمة المعتمدة', 400);
        }
        if (!allowedTypes.includes(rawType)) {
          return err(
            `نوع القضية «${rawType}» غير معتمد — الأنواع المسموحة: ${allowedTypes.join('، ')}`,
            400
          );
        }
      }

      await autofill(env, moduleKey, values, user);

      // الأتعاب محجوبة عن غير المدير/المحاسب — لا تُقرأ ولا تُكتب
      if (moduleKey === 'cases' && !canViewFinance(user)) {
        for (const field of CASE_FINANCE_FIELDS) delete values[field];
      }

      if (
        moduleKey === 'cases' &&
        values.assigned_lawyer_id &&
        user.role === 'admin' &&
        !(await isAssignableStaff(env, values.assigned_lawyer_id))
      ) {
        return err('المحامي المسؤول غير موجود أو غير نشط');
      }

      if (moduleKey === 'cases' && isScopedStaff(user)) {
        // القضية التي يفتحها المحامي تُسند إليه دائمًا فلا تختفي عن نطاقه
        values.assigned_lawyer_id = user.id;
        if (values.client_id) {
          const clientScope = scopeFor('clients', user);
          const ownClient = await env.DB.prepare(`SELECT id FROM clients WHERE id = ?${clientScope.sql}`)
            .bind(values.client_id, ...clientScope.params)
            .first();
          if (!ownClient) return err('الموكل خارج نطاق صلاحيتك', 403);
        }
      }

      if (moduleKey === 'documents' || moduleKey === 'hearings') {
        const own = isScopedStaff(user) ? ' AND assigned_lawyer_id = ?' : '';
        const c = await env.DB.prepare(`SELECT id, client_id FROM cases WHERE id = ?${own}`)
          .bind(values.case_id, ...(isScopedStaff(user) ? [user.id] : []))
          .first();
        if (!c) return err('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
        if (moduleKey === 'documents') {
          values.client_id = c.client_id;
          values.uploaded_by = user.id;
          values.uploader_role = user.role || '';
        }
      }

      if (
        (moduleKey === 'documents' || moduleKey === 'archive' || moduleKey === 'library') &&
        typeof values.file_key === 'string' &&
        values.file_key.startsWith('uploads/')
      ) {
        const uploadProblem = await fileUploadProblem(env, user, values.file_key);
        if (uploadProblem) return err(uploadProblem, 403);
        const linkProblem = await fileLinkConflict(env, values.file_key, { caseId: values.case_id || null });
        if (linkProblem) return err(linkProblem, 409);
      }

      if (moduleKey === 'hearings') {
        const clash = await hearingClash(env, { caseId: values.case_id, date: values.date, time: values.time });
        if (clash) return err(clash.message, 409);
      }

      if (moduleKey === 'transactions' || moduleKey === 'trust') {
        const rates = await readRates(env);
        const code = values.currency || 'YER';
        if (!CURRENCY_CODES.includes(code)) return err('العملة غير معرفة — اختر عملة من القائمة المعتمدة');
        const rate = code === 'YER' ? 1 : rates[code]?.rate;
        if (!Number.isFinite(rate) || rate <= 0) return err(`سعر صرف العملة ${code} غير محدد — حدّده في المحاسبة أولًا`);
        if (moduleKey === 'transactions') {
          values.rate = rate;
          values.base_amount = Number(values.amount || 0) * rate;
        }
      }

      const leak = moduleKey === 'cases' && values.opponent_name ? await findConflicts(env, values.opponent_name) : [];

      const payload = existingOnly(cols, values);
      if (moduleKey === 'documents' && cols.includes('review_status')) {
        // مسودات المتدرب تحتاج اعتماد المحامي المسؤول، ومرفوعات المحامي معتمدة تلقائيًا
        payload.review_status = user.role === 'trainee' ? 'قيد المراجعة' : 'معتمد';
      }
      payload.id = uuid();
      if (cols.includes('created_at')) payload.created_at = nowIso();
      if (cols.includes('created_by') && !payload.created_by) payload.created_by = user.id;
      if (cols.includes('updated_at')) payload.updated_at = nowIso();

      const keys = Object.keys(payload);
      try {
        await env.DB.prepare(
          `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`
        )
          .bind(...Object.values(payload))
          .run();
      } catch (e) {
        const message = String(e?.message || e);
        // قيود التفرد (باركود الأرشيف، أرقام الملفات) ليست خطأ خادم
        if (/UNIQUE constraint failed/i.test(message)) {
          return err('قيمة مكررة — الرقم أو الباركود مستخدم في سجل آخر', 409);
        }
        if (/NOT NULL constraint failed/i.test(message)) {
          return err('حقل إلزامي ناقص في السجل', 400);
        }
        throw e;
      }

      const created = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?`).bind(payload.id).first();
      // أي مستند يُنشأ من وحدة المستندات لقضية يُؤرشف تلقائيًا في ملفها وبترتيب
      if (moduleKey === 'documents' && payload.case_id && payload.file_key) {
        try {
          const caseRow = await env.DB.prepare(
            `SELECT c.id, c.case_number, c.court, c.opponent_name, cl.name AS client_name
               FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id WHERE c.id = ?`
          )
            .bind(payload.case_id)
            .first();
          if (caseRow) {
            await archiveCaseDocument(env, user, caseRow, {
              title: payload.title || payload.file_name,
              key: payload.file_key,
              name: payload.file_name || 'مستند',
              mime: payload.mime || 'application/octet-stream',
              size: Number(payload.size) || 0,
              type: 'أخرى',
            });
          }
        } catch (e) {
          console.error('archive index failed', e && e.message ? e.message : e);
        }
      }
      if (AUDITED_MODULES.has(moduleKey)) {
        await auditChange(env, user, {
          table,
          recordId: payload.id,
          ip: clientIp(request),
          action: 'create',
          before: null,
          after: created,
        });
      }
      if (moduleKey === 'hearings') await syncNextHearing(env, payload.case_id);
      /* ملف الموكل الموحّد: المجلد الرئيسي والأحداث المرتبطة به */
      try {
        if (moduleKey === 'clients') {
          await ensureClientArcFolder(env, user, created);
        } else if (moduleKey === 'cases' && payload.client_id) {
          await archiveClientEntry(env, user, {
            clientId: payload.client_id,
            kind: 'case',
            refId: payload.id,
            title: `قضية ${payload.case_number || ''} — ${payload.subject || ''}`.trim(),
            caseNumber: payload.case_number,
            happenedAt: payload.opened_at || payload.created_at,
          });
        } else if (moduleKey === 'documents' && payload.client_id) {
          await archiveClientEntry(env, user, {
            clientId: payload.client_id,
            kind: 'document',
            refId: payload.id,
            title: payload.title || payload.file_name || 'مستند',
            caseNumber: payload.case_number,
            happenedAt: payload.created_at,
            fileKey: payload.file_key,
            fileName: payload.file_name,
            fileMime: payload.mime,
            fileSize: payload.size,
          });
        }
      } catch (e) {
        console.error('client archive failed', e && e.message ? e.message : e);
      }
      /* مجلد الأرشيف الذكي يُنشأ تلقائيًا مع أول حفظ للقضية أو أول مستند/محضر */
      if (moduleKey === 'cases') await ensureArcFolder(env, user, payload.id);
      else if (moduleKey === 'estates') await ensureLegacyEstateArcFolder(env, user, payload.id);
      else if (moduleKey === 'arbitration') await ensureLegacyArbArcFolder(env, user, payload.id);
      else if (payload.case_id) await ensureArcFolder(env, user, payload.case_id);
      const createdItem = moduleKey === 'cases' && !canViewFinance(user) ? stripCaseFinance(created) : created;
      return json({ ok: true, item: createdItem, warnings: leak }, 201);
    }

    if (method === 'PATCH' && id) {
      if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
      const body = await request.json().catch(() => ({}));
      const { values, error } = cleanBody(moduleKey, body, { partial: true });
      if (error) return err(error);
      // الأتعاب محجوبة عن غير المدير/المحاسب — لا تُقرأ ولا تُكتب
      if (moduleKey === 'cases' && !canViewFinance(user)) {
        for (const field of CASE_FINANCE_FIELDS) delete values[field];
      }
      // الإسناد حقل إداري: مدير المكتب فقط يغيّره (لا محامٍ ولا متدرب)
      if (moduleKey === 'cases' && 'assigned_lawyer_id' in body && user.role !== 'admin') {
        return err('تعديل إسناد القضية متاح لمدير المكتب فقط', 403);
      }
      if (
        (moduleKey === 'documents' || moduleKey === 'archive' || moduleKey === 'library') &&
        typeof values.file_key === 'string' &&
        values.file_key.startsWith('uploads/')
      ) {
        const uploadProblem = await fileUploadProblem(env, user, values.file_key);
        if (uploadProblem) return err(uploadProblem, 403);
      }
      if (!perms.canEdit && moduleKey === 'tasks' && Object.keys(body).some((k) => k !== 'done')) {
        return err('يمكنك إنجاز المهمة فقط', 403);
      }
      if ((moduleKey === 'documents' || moduleKey === 'hearings') && values.case_id && isScopedStaff(user)) {
        const ownCase = await env.DB.prepare('SELECT id FROM cases WHERE id = ? AND assigned_lawyer_id = ?')
          .bind(values.case_id, user.id)
          .first();
        if (!ownCase) return err('القضية خارج نطاق صلاحيتك', 403);
      }
      if (
        moduleKey === 'cases' &&
        values.assigned_lawyer_id &&
        user.role === 'admin' &&
        !(await isAssignableStaff(env, values.assigned_lawyer_id))
      ) {
        return err('المحامي المسؤول غير موجود أو غير نشط');
      }
      if (moduleKey === 'cases' && values.client_id && isScopedStaff(user)) {
        const clientScope = scopeFor('clients', user);
        const ownClient = await env.DB.prepare(`SELECT id FROM clients WHERE id = ?${clientScope.sql}`)
          .bind(values.client_id, ...clientScope.params)
          .first();
        if (!ownClient) return err('الموكل خارج نطاق صلاحيتك', 403);
      }
      if (moduleKey === 'documents') {
        delete values.review_status;
        delete values.reviewed_by;
      }

      if (moduleKey === 'hearings') {
        const current = await env.DB.prepare('SELECT case_id, date, time FROM hearings WHERE id = ?').bind(id).first();
        if (!current) return err('غير موجود', 404);
        const clash = await hearingClash(env, {
          caseId: values.case_id || current.case_id,
          date: values.date || current.date,
          time: values.time || current.time,
          excludeId: id,
        });
        if (clash) return err(clash.message, 409);
      }

      if (moduleKey === 'transactions' && ('amount' in values || 'currency' in values)) {
        const current = await env.DB.prepare('SELECT amount, currency FROM finance_transactions WHERE id = ?').bind(id).first();
        const rates = await readRates(env);
        const code = values.currency || current?.currency || 'YER';
        if (!CURRENCY_CODES.includes(code)) return err('العملة غير معرفة — اختر عملة من القائمة المعتمدة');
        const rate = code === 'YER' ? 1 : rates[code]?.rate;
        if (!Number.isFinite(rate) || rate <= 0) return err(`سعر صرف العملة ${code} غير محدد — حدّده في المحاسبة أولًا`);
        const amount = Number(values.amount ?? current?.amount ?? 0);
        values.rate = rate;
        values.base_amount = amount * rate;
      }
      const payload = existingOnly(cols, values);
      delete payload.id;
      if (!Object.keys(payload).length) return err('لا يوجد ما يُحدَّث');
      if (cols.includes('updated_at')) payload.updated_at = nowIso();

      // القيم القديمة مطلوبة للتدقيق — تُقرأ من نفس نطاق الصلاحية قبل التعديل
      const existing = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?${scoped.sql}`)
        .bind(id, ...scoped.params)
        .first();
      if (!existing) return err('غير موجود أو خارج نطاق صلاحيتك', 404);

      const keys = Object.keys(payload);
      await env.DB.prepare(`UPDATE "${table}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')} WHERE id = ?`)
        .bind(...Object.values(payload), id)
        .run();
      const row = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?`).bind(id).first();
      if (AUDITED_MODULES.has(moduleKey)) {
        await auditChange(env, user, {
          table,
          recordId: id,
          ip: clientIp(request),
          action: 'update',
          before: existing,
          after: row,
        });
      }
      if (moduleKey === 'hearings') {
        await syncNextHearing(env, row?.case_id);
        if (existing.case_id && existing.case_id !== row?.case_id) await syncNextHearing(env, existing.case_id);
      }
      // تعديل ملف قضية/تركة/تحكيم حدّث بياناته في مجلد الأرشيف المرتبط
      if (moduleKey === 'cases') await ensureArcFolder(env, user, id);
      else if (moduleKey === 'estates') await ensureLegacyEstateArcFolder(env, user, id);
      else if (moduleKey === 'arbitration') await ensureLegacyArbArcFolder(env, user, id);
      const updatedItem = moduleKey === 'cases' && !canViewFinance(user) ? stripCaseFinance(row) : row;
      return json({ ok: true, item: updatedItem });
    }

    if (method === 'DELETE' && id) {
      // صلاحية الحذف منفصلة عن صلاحية التعديل
      if (!perms.canDelete) return err('لا تملك صلاحية الحذف — تواصل مع مدير المكتب', 403);
      if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
      const existing = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?${scoped.sql}`)
        .bind(id, ...scoped.params)
        .first();
      if (!existing) return err('غير موجود أو خارج نطاق صلاحيتك', 404);
      await env.DB.prepare(`DELETE FROM "${table}" WHERE id = ?`).bind(id).run();
      if (AUDITED_MODULES.has(moduleKey)) {
        await auditChange(env, user, {
          table,
          recordId: id,
          ip: clientIp(request),
          action: 'delete',
          before: existing,
          after: null,
        });
      }
      if (moduleKey === 'hearings') await syncNextHearing(env, existing.case_id);
      return json({ ok: true });
    }
  }

  return err('المسار غير موجود', 404);
}

/* ------------------------------------------------------------------ */
/* الأرشفة التلقائية لملفات القسمة والتركات والتحكيم                    */
/* ------------------------------------------------------------------ */
/**
 * بعد أي تعديل ناجح على ملف قسمة أو تحكيم، يُحدَّث مجلد الأرشيف المرتبط به
 * ويُربط ما أُضيف من حوافظ ومحاضر ومستندات. يقرأ معرّف الملف من المسار أو من
 * جسم الاستجابة عند الإنشاء، ولا يؤثر في الاستجابة الأصلية إن تعذّر.
 */
async function syncModuleArchive(response, seg, method, ensureFolder, idIndex = null) {
  if (!response || response.status >= 300 || !['POST', 'PUT', 'PATCH'].includes(method)) return;
  if (idIndex == null && seg?.[2] !== 'cases') return;
  let caseId = seg?.[idIndex ?? 3] || '';
  if (!caseId) {
    try {
      const data = await response.clone().json();
      caseId = data?.case?.id || data?.file?.id || data?.id || '';
    } catch {
      return;
    }
  }
  if (!caseId) return;
  await ensureFolder(caseId);
}

/* ------------------------------------------------------------------ */
/* نقطة الدخول                                                         */
/* ------------------------------------------------------------------ */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (request.method === 'OPTIONS') return withCors(request, new Response(null, { status: 204 }));
        const res = await handleApi(request, env, url);
        if (!['GET', 'HEAD'].includes(request.method) && url.pathname !== '/api/auth/login' && url.pathname !== '/api/auth/status') {
          const user = await currentUser(request, env).catch(() => null);
          if (user) await logOperation(env, user, request, res.status);
        }
        const isFileView = (request.method === 'GET' || request.method === 'HEAD') && url.pathname.startsWith('/api/files/');
        return withCors(request, secured(res, { allowFrame: isFileView }));
      }
      let res = await env.ASSETS.fetch(request);
      if (res.status === 404 && !/\.[a-zA-Z0-9]+$/.test(url.pathname)) {
        res = await env.ASSETS.fetch(new Request(new URL('/', url).toString(), { method: 'GET', headers: request.headers }));
      }
      return secured(res);
    } catch (e) {
      console.error('worker error', e && e.stack ? e.stack : e);
      return secured(json({ error: 'حدث خطأ في الخادم' }, 500));
    }
  },
};

