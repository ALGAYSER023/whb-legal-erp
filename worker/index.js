/**
 * خادم API — مبني على مخطط D1 الحقيقي للمكتب (مطابقة 2026-11-23).
 * المصادقة: PBKDF2-SHA256 (100000 دورة) بالتنسيق المخزَّن فعليًا في جدول users:
 *   pbkdf2$100000$<salt base64url>$<hash base64>
 * الجلسات: جدول sessions (token_hash = SHA-256 hex للنص السري، user_id، expires_at).
 * كل عمليات المخطط إضافية فقط (CREATE ... IF NOT EXISTS / ADD COLUMN عند النقص).
 */
import { MODULES, ROLE_PERMS } from '../shared/modules.js';
import { SCHEMA_SQL, ADDITIVE_COLUMNS, ADDITIVE_INDEXES } from './schema.js';

/** عملات المكتب الافتراضية (سعر الصرف قابل للتعديل من قسم المحاسبة) */
const DEFAULT_CURRENCY_RATES = [
  ['YER', 'ريال يمني', 1],
  ['USD', 'دولار أمريكي', 1600],
  ['SAR', 'ريال سعودي', 425],
  ['LYD', 'دينار ليبي', 330],
];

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
const PBKDF2_ITERATIONS = 100000;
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

async function ensureSchema(env) {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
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
  })().catch((e) => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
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
  const host = new URL(request.url).hostname;
  const secure = host === 'localhost' || host === '127.0.0.1' ? '' : ' Secure;';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${maxAge}`;
}

async function currentUser(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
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

async function createSession(request, env, userId) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32)), true);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare(
    'INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)'
  )
    .bind(await sha256hex(token), userId, expires, nowIso())
    .run();
  return token;
}

function parsePermissions(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function canDelete(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const p = parsePermissions(user.permissions);
  if (Array.isArray(p)) return p.includes('delete') || p.includes('*');
  return Boolean(p.canDelete ?? p.can_delete ?? p.delete);
}

function permsFor(user) {
  const modules = ROLE_PERMS[user.role] || [];
  return {
    modules,
    canDelete: canDelete(user),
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
  };
}

function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* تسجيل العمليات                                                      */
/* ------------------------------------------------------------------ */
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
        request.headers.get('CF-Connecting-IP') || '',
        (request.headers.get('User-Agent') || '').slice(0, 200),
        nowIso()
      )
      .run();
  } catch {
    /* لا نُفشل الطلب بسبب سجل العمليات */
  }
}

/* ------------------------------------------------------------------ */
/* الحقول والعزل                                                       */
/* ------------------------------------------------------------------ */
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
        if (Number.isNaN(n)) return { error: `قيمة غير صالحة للحقل «${spec[1]}»` };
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

function scopeFor(module, staff) {
  const elevated = staff.role === 'admin' || staff.role === 'accountant';
  if (elevated) return { sql: '', params: [] };
  if (staff.role !== 'lawyer' && staff.role !== 'trainee') return { sql: '', params: [] };

  if (module === 'cases') {
    return { sql: ' AND (assigned_lawyer_id IS NULL OR assigned_lawyer_id = ?)', params: [staff.id] };
  }
  if (module === 'hearings' || module === 'documents') {
    return {
      sql: ' AND case_id IN (SELECT id FROM cases WHERE assigned_lawyer_id IS NULL OR assigned_lawyer_id = ?)',
      params: [staff.id],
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
function autofill(module, values, staff) {
  const year = new Date().getFullYear();
  switch (module) {
    case 'clients':
      if (!values.code) values.code = `CL-${year}-${rand(4)}`;
      break;
    case 'cases':
      if (!values.case_number) values.case_number = `WHB-${year}-${rand(5)}`;
      if (!values.opened_at) values.opened_at = today();
      if (!values.assigned_lawyer_id && (staff.role === 'lawyer' || staff.role === 'trainee'))
        values.assigned_lawyer_id = staff.id;
      break;
    case 'documents':
      if (!values.file_name) values.file_name = 'ملف';
      if (!values.mime) values.mime = 'application/octet-stream';
      break;
    case 'archive':
      if (!values.barcode) values.barcode = `WHB-ARC-${year}-${rand(6)}`;
      if (!values.year) values.year = year;
      values.added_at = nowIso();
      break;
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
    for (const r of rows.results || []) map[r.code] = { code: r.code, name: r.name, rate: Number(r.rate_to_yer) || 1, updated_at: r.updated_at };
  } catch {
    /* الجدول غير مهيأ بعد */
  }
  if (!map.YER) map.YER = { code: 'YER', name: 'ريال يمني', rate: 1, updated_at: null };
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
  return {
    office_name: letter.officeName || 'مكتب المحامي وهيب عبده علي الجمالي',
    department: letter.department || '',
    address: letter.address || '',
    phone: letter.phone || '',
    email: letter.email || '',
    letterhead: letter.footer || '',
    currency: 'YER',
  };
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
  if (path === '/api/health') return json({ ok: true, at: nowIso() });

  if (path === '/api/settings/public' && method === 'GET') {
    const s = await readOfficeSettings(env);
    return json({ office_name: s.office_name, address: s.address, phone: s.phone, email: s.email, currency: s.currency });
  }

  if (path === '/api/auth/status' && method === 'GET') {
    const user = await currentUser(request, env);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    return json({ needsSetup: (count?.n || 0) === 0, user: user ? publicUser(user) : null });
  }


  /* ---- التهيئة الأولى ---- */
  if (path === '/api/auth/setup' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    if ((count?.n || 0) > 0) return err('النظام مُهيأ مسبقًا', 409);
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const name = String(body.full_name || body.name || 'مدير المكتب').trim();
    if (username.length < 3) return err('اسم الدخول قصير جدًا');
    if (password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
    const id = uuid();
    await env.DB.prepare(
      'INSERT INTO users (id, name, username, role, password_hash, active, created_at) VALUES (?,?,?,?,?,1,?)'
    )
      .bind(id, name, username, 'admin', await hashPassword(password), nowIso())
      .run();
    const token = await createSession(request, env, id);
    return json(
      { ok: true, user: publicUser({ id, name, username, role: 'admin', active: 1, permissions: null }) },
      200,
      { 'Set-Cookie': cookieHeader(request, token, SESSION_DAYS * 86400) }
    );
  }

  /* ---- الدخول ---- */
  if (path === '/api/auth/login' && method === 'POST') {
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) return err('أدخل اسم الدخول وكلمة المرور');

    const ip = request.headers.get('CF-Connecting-IP') || '';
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

    const row = await env.DB.prepare('SELECT * FROM users WHERE (username = ? OR email = ?) AND active = 1')
      .bind(username, username)
      .first();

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

    const token = await createSession(request, env, row.id);
    return json({ ok: true, user: publicUser(row) }, 200, {
      'Set-Cookie': cookieHeader(request, token, SESSION_DAYS * 86400),
    });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const token = readCookie(request, SESSION_COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256hex(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(request, '', 0) });
  }

  /* ---- كل ما يلي يتطلب جلسة ---- */
  const user = await currentUser(request, env);
  if (!user) return err('غير مصرح', 401);
  const perms = permsFor(user);

  if (path === '/api/auth/password' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const password = String(body.password || '');
    if (password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(password), user.id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
    const token = await createSession(request, env, user.id);
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(request, token, SESSION_DAYS * 86400) });
  }

  if (path === '/api/auth/profile' && method === 'PATCH') {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || '').trim();
    const email = body.email === '' ? null : body.email ? String(body.email) : null;
    if (name.length < 3) return err('الاسم قصير جدًا');
    await env.DB.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?').bind(name, email, user.id).run();
    return json({ ok: true });
  }

  if (path === '/api/bootstrap' && method === 'GET') {
    return json({ user: publicUser(user), perms, settings: await readOfficeSettings(env) });
  }

  /* ---- إعدادات المكتب ---- */
  if (path === '/api/settings' && method === 'GET') return json(await readOfficeSettings(env));

  if (path === '/api/settings' && method === 'PATCH') {
    if (!perms.canWrite('settings')) return err('لا تملك صلاحية تعديل الإعدادات', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const current = await env.DB.prepare("SELECT setting_value FROM office_settings WHERE setting_key = 'minute_letterhead'").first();
    let letter = {};
    try {
      letter = JSON.parse(current?.setting_value || '{}') || {};
    } catch {
      letter = {};
    }
    const map = { office_name: 'officeName', department: 'department', address: 'address', phone: 'phone', email: 'email', letterhead: 'footer' };
    for (const [key, target] of Object.entries(map)) {
      if (key in body) letter[target] = body[key] === '' ? '' : String(body[key]);
    }
    await env.DB.prepare(
      `INSERT INTO office_settings (setting_key, setting_value, updated_by, updated_at) VALUES ('minute_letterhead', ?, ?, ?)
       ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    )
      .bind(JSON.stringify(letter), user.id, nowIso())
      .run();
    return json({ ok: true, settings: await readOfficeSettings(env) });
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
    if (name.length < 3) return err('الاسم قصير جدًا');
    if (username.length < 3) return err('اسم الدخول قصير جدًا');
    if (password.length < 8) return err('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (exists) return err('اسم الدخول مستخدم مسبقًا', 409);
    const id = uuid();
    await env.DB.prepare(
      'INSERT INTO users (id, name, username, role, password_hash, active, created_at, email, permissions) VALUES (?,?,?,?,?,?,?,?,?)'
    )
      .bind(
        id,
        name,
        username,
        role,
        await hashPassword(password),
        Number(body.active) === 0 ? 0 : 1,
        nowIso(),
        body.email ? String(body.email) : null,
        JSON.stringify({ canDelete: Number(body.can_delete) === 1 })
      )
      .run();
    return json({ ok: true, id }, 201);
  }

  if (seg[0] === 'api' && seg[1] === 'staff' && seg[2] && (method === 'PATCH' || method === 'DELETE')) {
    if (user.role !== 'admin') return err('للمدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const id = seg[2];
    const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!target) return err('غير موجود', 404);

    if (method === 'DELETE') {
      if (target.id === user.id) return err('لا يمكنك حذف حسابك الحالي');
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    const body = await request.json().catch(() => ({}));
    const sets = [];
    const params = [];
    if ('name' in body) {
      if (String(body.name).trim().length < 3) return err('الاسم قصير جدًا');
      sets.push('name = ?');
      params.push(String(body.name).trim());
    }
    if ('email' in body) {
      sets.push('email = ?');
      params.push(body.email ? String(body.email) : null);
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
    if ('can_delete' in body) {
      const current = parsePermissions(target.permissions);
      const merged = Array.isArray(current) ? current : { ...current };
      if (Array.isArray(merged)) {
        const wanted = Number(body.can_delete) === 1;
        const rest = merged.filter((x) => x !== 'delete');
        merged.length = 0;
        merged.push(...rest);
        if (wanted) merged.push('delete');
      } else {
        merged.canDelete = Number(body.can_delete) === 1;
      }
      sets.push('permissions = ?');
      params.push(JSON.stringify(merged));
    }
    if (!sets.length) return err('لا يوجد ما يُحدَّث');
    await env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...params, id).run();
    return json({ ok: true });
  }

  /* ---- تطبيق المحامين / الجوال — حسب الدور ---- */
  if (path === '/api/mobile' && method === 'GET') {
    const day = today();
    const elevatedRole = user.role === 'admin' || user.role === 'accountant';
    const lawyerScope = elevatedRole ? '' : ' AND (c.assigned_lawyer_id IS NULL OR c.assigned_lawyer_id = ?)';
    const lawyerParams = elevatedRole ? [] : [user.id];

    const hearings = await env.DB.prepare(
      `SELECT h.id, h.date, h.time, h.status, h.decision, h.attend_code, h.attendees,
              h.minutes_key, h.minutes_name, h.minutes_uploaded_at,
              c.id AS case_id, c.case_number, c.subject, c.court
         FROM hearings h JOIN cases c ON c.id = h.case_id
        WHERE substr(h.date, 1, 10) = ?${lawyerScope}
        ORDER BY h.time ASC`
    )
      .bind(day, ...lawyerParams)
      .all();
    const todayHearings = hearings.results || [];
    for (const h of todayHearings) {
      if (!h.attend_code) {
        h.attend_code = `WHB-${rand(5)}`;
        await env.DB.prepare('UPDATE hearings SET attend_code = ? WHERE id = ?').bind(h.attend_code, h.id).run();
      }
    }

    const cases = await env.DB.prepare(
      `SELECT c.id, c.case_number, c.subject, c.court, c.status, c.type, c.next_hearing, cl.name AS client_name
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
      const rows = await env.DB.prepare(
        `SELECT d.id, d.title, d.file_key, d.file_name, d.mime, d.created_at, d.review_status,
                u.name AS author, c.case_number, c.subject
           FROM case_documents d
           LEFT JOIN users u ON u.id = d.uploaded_by
           LEFT JOIN cases c ON c.id = d.case_id
          WHERE COALESCE(d.review_status, 'معتمد') = 'قيد المراجعة'
          ORDER BY d.created_at DESC LIMIT 40`
      ).all();
      drafts = rows.results || [];
    }

    return json({
      role: user.role,
      today: day,
      hearings: todayHearings,
      cases: cases.results || [],
      tasks: tasks.results || [],
      drafts,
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
      `SELECT h.id, h.case_id, c.assigned_lawyer_id, c.case_number FROM hearings h
         JOIN cases c ON c.id = h.case_id WHERE h.id = ?`
    )
      .bind(seg[2])
      .first();
    if (!hearing) return err('الجلسة غير موجودة', 404);
    if (user.role !== 'admin' && hearing.assigned_lawyer_id && hearing.assigned_lawyer_id !== user.id) {
      return err('هذه الجلسة ليست ضمن قضاياك', 403);
    }
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') return err('لم يتم إرسال ملف المحضر');
    if (file.size > 25 * 1024 * 1024) return err('الحد الأقصى للملف 25 ميجابايت', 413);
    const name = (file.name || 'محضر').replace(/[^\w.\-\u0600-\u06FF]+/g, '_').slice(-80);
    const key = `minutes/${new Date().getFullYear()}/${uuid()}-${name}`;
    await env.FILES.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || 'application/pdf' },
      customMetadata: { uploadedBy: user.id, hearingId: hearing.id },
    });
    await env.DB.prepare(
      `UPDATE hearings SET minutes_key = ?, minutes_name = ?, minutes_mime = ?, minutes_size = ?, minutes_uploaded_at = ? WHERE id = ?`
    )
      .bind(key, file.name || name, file.type || 'application/pdf', file.size, nowIso(), hearing.id)
      .run();
    const summary = form.get('decision');
    if (summary && typeof summary === 'string') {
      await env.DB.prepare('UPDATE hearings SET decision = ? WHERE id = ?').bind(summary.slice(0, 2000), hearing.id).run();
    }
    return json({ ok: true, key, hearing_id: hearing.id, case_number: hearing.case_number });
  }

  /* رمز حضور الجلسة (QR) */
  if (seg[0] === 'api' && seg[1] === 'hearings' && seg[2] && seg[3] === 'attendance' && method === 'GET') {
    if (!perms.modules.includes('hearings')) return err('لا تملك صلاحية هذا القسم', 403);
    const hearing = await env.DB.prepare(
      `SELECT h.id, h.attend_code, h.attendees, c.case_number, c.subject FROM hearings h
         JOIN cases c ON c.id = h.case_id WHERE h.id = ?`
    )
      .bind(seg[2])
      .first();
    if (!hearing) return err('الجلسة غير موجودة', 404);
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
    const hearing = await env.DB.prepare('SELECT id, attend_code, attendees FROM hearings WHERE id = ?').bind(hearingId).first();
    if (!hearing) return err('الجلسة غير موجودة', 404);
    if (!hearing.attend_code || String(hearing.attend_code).toUpperCase() !== code) return err('رمز الحضور غير صحيح', 400);
    const current = String(hearing.attendees || '');
    if (!current.includes(user.name)) {
      const next = current ? `${current}، ${user.name}` : user.name;
      await env.DB.prepare('UPDATE hearings SET attendees = ? WHERE id = ?').bind(next.slice(0, 500), hearing.id).run();
    }
    return json({ ok: true, hearing_id: hearing.id, attendee: user.name });
  }

  /* اعتماد/رفض مسودة المتدرب */
  if (seg[0] === 'api' && seg[1] === 'documents' && seg[2] && seg[3] === 'review' && method === 'POST') {
    if (user.role !== 'admin' && user.role !== 'lawyer') return err('الاعتماد للمحامي أو المدير فقط', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const status = String(body.status || 'معتمد');
    if (!['معتمد', 'مرفوض', 'قيد المراجعة'].includes(status)) return err('حالة مراجعة غير صالحة');
    const doc = await env.DB.prepare('SELECT id FROM case_documents WHERE id = ?').bind(seg[2]).first();
    if (!doc) return err('المستند غير موجود', 404);
    await env.DB.prepare(
      'UPDATE case_documents SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
    )
      .bind(status, body.note ? String(body.note).slice(0, 500) : null, user.id, nowIso(), seg[2])
      .run();
    return json({ ok: true, status });
  }

  /* ---- فحص تعارض المصالح ---- */
  if (path === '/api/conflicts' && method === 'GET') {
    if (!perms.modules.includes('cases')) return err('لا تملك صلاحية هذا القسم', 403);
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
    const rows = await env.DB.prepare(
      `SELECT d.*, c.case_number, c.subject, c.court, c.assigned_lawyer_id
         FROM case_deadlines d LEFT JOIN cases c ON c.id = d.case_id
        ORDER BY d.due_date ASC LIMIT 300`
    ).all();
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
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const caseId = String(body.case_id || '');
    const kind = String(body.kind || '').trim();
    const startDate = String(body.start_date || today()).slice(0, 10);
    const days = Math.max(1, Math.min(Number(body.days) || 15, 3650));
    if (!caseId) return err('اختر القضية');
    if (!kind) return err('اختر نوع الطعن أو المهلة');
    const c = await env.DB.prepare('SELECT id FROM cases WHERE id = ?').bind(caseId).first();
    if (!c) return err('القضية غير موجودة', 404);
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
    const row = await env.DB.prepare('SELECT * FROM case_deadlines WHERE id = ?').bind(id).first();
    if (!row) return err('غير موجود', 404);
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
    return json({ rates: await readRates(env), default: true });
  }

  if (path === '/api/finance/rates' && method === 'PUT') {
    if (!perms.modules.includes('finance')) return err('لا تملك صلاحية المحاسبة', 403);
    if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const provided = body.rates && typeof body.rates === 'object' ? body.rates : body;
    const known = ['YER', 'USD', 'SAR', 'LYD'];
    for (const code of known) {
      if (!(code in provided)) continue;
      const rate = Number(provided[code]);
      if (!Number.isFinite(rate) || rate <= 0) return err(`سعر صرف غير صالح للعملة ${code}`);
      const name = (DEFAULT_CURRENCY_RATES.find((r) => r[0] === code) || [code, code])[1];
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
    if (!perms.modules.includes('finance')) return err('لا تملك صلاحية المحاسبة', 403);
    const rates = await readRates(env);
    const rateOf = (code) => (rates[code]?.rate || (String(code) === 'YER' ? 1 : 1));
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
      b.net_yer = b.net * rate;
      b.rate = rate;
      officeIncomeYer += b.income * rate;
      officeExpenseYer += b.expense * rate;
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
      b.balance_yer = b.balance * b.rate;
      trustTotalYer += b.balance_yer;
    }
    const clients = Object.values(perClient)
      .map((c) => ({ ...c, rate: rateOf(c.currency), balance_yer: c.balance * rateOf(c.currency) }))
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
    const scoped = scopeFor('cases', user);
    const cases = await env.DB.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status IN ('منتهية','مؤرشفة') THEN 0 ELSE 1 END) AS active
         FROM cases WHERE 1=1${scoped.sql}`
    )
      .bind(...scoped.params)
      .first();
    const clients = await env.DB.prepare('SELECT COUNT(*) AS total FROM clients').first();
    const hearings = await env.DB.prepare(
      `SELECT h.id, h.date, h.time, h.status, h.decision,
              c.subject AS case_subject, c.case_number, c.court
         FROM hearings h LEFT JOIN cases c ON c.id = h.case_id
        WHERE h.date >= date('now') ORDER BY h.date ASC LIMIT 8`
    ).all();
    const rates = await readRates(env);
    const rateOf = (code) => (String(code) === 'YER' ? 1 : rates[code]?.rate || 1);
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
      const bucket = (byCurrency[code] = byCurrency[code] || { currency: code, rate, income: 0, expense: 0 });
      const total = Number(r.total) || 0;
      if (r.direction === 'قبض') {
        bucket.income += total;
        incomeYer += total * rate;
      } else {
        bucket.expense += total;
        expenseYer += total * rate;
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
      trustYer += amount * rateOf(r.currency);
    }
    const tasks = await env.DB.prepare(
      `SELECT id, title, due, priority, done FROM tasks WHERE done = 0 ORDER BY (due IS NULL), due ASC LIMIT 8`
    ).all();
    const estates = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM estate_cases WHERE status != 'منتهي'`
    ).first();

    return json({
      cases: { total: cases?.total || 0, active: cases?.active || 0 },
      clients: clients?.total || 0,
      hearings: hearings.results || [],
      finance: {
        income: incomeYer,
        expense: expenseYer,
        income_yer: incomeYer,
        expense_yer: expenseYer,
        base_currency: 'YER',
        by_currency: Object.values(byCurrency),
        trust_yer: trustYer,
        rates: Object.values(rates),
      },
      tasks: tasks.results || [],
      estates: estates?.total || 0,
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
    const name = (file.name || 'file').replace(/[^\w.\-\u0600-\u06FF]+/g, '_').slice(-80);
    const key = `uploads/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${uuid()}-${name}`;
    await env.FILES.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: file.type || 'application/octet-stream' },
      customMetadata: { uploadedBy: user.id, originalName: file.name || '' },
    });
    return json({ key, size: file.size, mime: file.type || 'application/octet-stream' });
  }

  if (seg[0] === 'api' && seg[1] === 'files' && seg.length > 2 && method === 'GET') {
    if (!env.FILES) return err('مخزن الملفات غير مربوط (FILES)', 500);
    const key = decodeURIComponent(seg.slice(2).join('/'));
    const obj = await env.FILES.get(key);
    if (!obj) return err('الملف غير موجود', 404);
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('ETag', obj.httpEtag);
    headers.set('Cache-Control', 'private, max-age=300');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Disposition', 'inline');
    return new Response(obj.body, { headers });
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
            `SELECT c.id, c.case_number, c.court, c.opponent_name, c.client_id, cl.name AS client_name
               FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id WHERE c.id = ?`
          )
            .bind(ownerId)
            .first()
        : await env.DB.prepare('SELECT id, name, code FROM clients WHERE id = ?').bind(ownerId).first();
    if (!owner) return err(kind === 'cases' ? 'القضية غير موجودة' : 'الموكل غير موجود', 404);

    if (method === 'GET') {
      const table = kind === 'cases' ? 'case_documents' : 'client_documents';
      const col = kind === 'cases' ? 'case_id' : 'client_id';
      const rows = await env.DB.prepare(
        `SELECT id, title, category, file_key, file_name, mime, size, created_at
           FROM "${table}" WHERE "${col}" = ? ORDER BY created_at DESC LIMIT 200`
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

      for (const f of files) {
        const key = typeof f?.key === 'string' ? f.key : '';
        // لا تُقبل إلا مفاتيح رفعها النظام نفسه إلى مخزن الملفات
        if (!key.startsWith('uploads/')) continue;
        const name = String(f.name || 'مستند').slice(0, 160);
        const mime = String(f.mime || 'application/octet-stream').slice(0, 120);
        const size = Number(f.size) || 0;
        const title = String(f.title || name.replace(/\.[^.]+$/, '')).slice(0, 160);
        const category = String(f.category || fallbackCategory).slice(0, 40);
        const id = uuid();

        if (kind === 'cases') {
          await env.DB.prepare(
            `INSERT INTO case_documents
               (id, case_id, client_id, category, title, file_key, file_name, mime, size, uploaded_by, created_at, review_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              id,
              owner.id,
              owner.client_id,
              category,
              title,
              key,
              name,
              mime,
              size,
              user.id,
              createdAt,
              user.role === 'trainee' ? 'قيد المراجعة' : 'معتمد'
            )
            .run();
          // فهرسة المستند في أرشيف المكتب — فشلها لا يمنع حفظ المستند في ملف القضية
          try {
            await env.DB.prepare(
              `INSERT INTO archive_documents
                 (id, title, year, type, archive_kind, barcode, archive_no, court_case_no, court, client, opponent,
                  status, file_key, file_name, file_mime, file_size, file_uploaded_at, created_by,
                  added_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
              .bind(
                uuid(),
                title,
                Number(createdAt.slice(0, 4)),
                'أخرى',
                'أرشيف قضايا',
                `WHB-AR-${rand(6)}`,
                owner.case_number || null,
                owner.case_number || null,
                owner.court || null,
                owner.client_name || null,
                owner.opponent_name || null,
                'مقيد',
                key,
                name,
                mime,
                size,
                createdAt,
                user.id,
                createdAt,
                createdAt,
                createdAt
              )
              .run();
          } catch (e) {
            console.error('archive index failed', e && e.message ? e.message : e);
          }
        } else {
          await env.DB.prepare(
            `INSERT INTO client_documents (id, client_id, category, title, file_key, file_name, mime, size, uploaded_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(id, owner.id, category, title, key, name, mime, size, user.id, createdAt)
            .run();
        }

        saved.push({ id, title, category, file_key: key, file_name: name, mime, size, created_at: createdAt });
      }

      if (!saved.length) return err('لا توجد ملفات صالحة — أعد رفع الملفات مرة أخرى');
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

  /* ---- الموارد العامة (CRUD) ---- */
  const moduleKey = seg[1];
  if (moduleKey && MODULES[moduleKey] && moduleKey !== 'staff') {
    const def = MODULES[moduleKey];
    if (!perms.canWrite(def.perm)) return err('لا تملك صلاحية الوصول إلى هذا القسم', 403);

    const table = def.table;
    const cols = await tableColumns(env, table);
    if (!cols.length) return err('الجدول غير موجود', 500);
    const scoped = scopeFor(moduleKey, user);
    const id = seg[2] || null;

    if (method === 'GET' && !id) {
      const search = (url.searchParams.get('q') || '').trim();
      const limit = Math.min(Number(url.searchParams.get('limit') || 500), 500);
      const searchCols = (def.search || []).filter((c) => cols.includes(c));
      const clauses = [];
      const params = [];
      if (search && searchCols.length) {
        clauses.push('(' + searchCols.map((c) => `"${c}" LIKE ?`).join(' OR ') + ')');
        for (const _ of searchCols) params.push(`%${search}%`);
      }
      const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : ' WHERE 1=1';
      params.push(...scoped.params, limit);
      const rows = await env.DB.prepare(
        `SELECT * FROM "${table}"${where}${scoped.sql} ORDER BY ${def.order} LIMIT ?`
      )
        .bind(...params)
        .all();
      return json({ items: rows.results || [], module: moduleKey, count: (rows.results || []).length, limit });
    }

    if (method === 'GET' && id) {
      const row = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?${scoped.sql}`)
        .bind(id, ...scoped.params)
        .first();
      if (!row) return err('غير موجود', 404);
      return json({ item: row });
    }

    if (method === 'POST') {
      if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
      const body = await request.json().catch(() => ({}));
      const { values, error } = cleanBody(moduleKey, body, { partial: false });
      if (error) return err(error);
      autofill(moduleKey, values, user);

      if (moduleKey === 'documents') {
        const c = await env.DB.prepare('SELECT client_id FROM cases WHERE id = ?').bind(values.case_id).first();
        if (!c) return err('القضية غير موجودة', 404);
        values.client_id = c.client_id;
        values.uploaded_by = user.id;
      }

      if (moduleKey === 'hearings') {
        const clash = await hearingClash(env, { caseId: values.case_id, date: values.date, time: values.time });
        if (clash) return err(clash.message, 409);
      }

      if (moduleKey === 'transactions') {
        const rates = await readRates(env);
        const code = values.currency || 'YER';
        values.rate = rates[code]?.rate || 1;
        values.base_amount = Number(values.amount || 0) * values.rate;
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
      await env.DB.prepare(
        `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`
      )
        .bind(...Object.values(payload))
        .run();

      const created = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?`).bind(payload.id).first();
      return json({ ok: true, item: created, warnings: leak }, 201);
    }

    if (method === 'PATCH' && id) {
      if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
      const body = await request.json().catch(() => ({}));
      const { values, error } = cleanBody(moduleKey, body, { partial: true });
      if (error) return err(error);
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
        const amount = Number(values.amount ?? current?.amount ?? 0);
        values.rate = rates[code]?.rate || 1;
        values.base_amount = amount * values.rate;
      }
      const payload = existingOnly(cols, values);
      delete payload.id;
      if (!Object.keys(payload).length) return err('لا يوجد ما يُحدَّث');
      if (cols.includes('updated_at')) payload.updated_at = nowIso();

      const existing = await env.DB.prepare(`SELECT id FROM "${table}" WHERE id = ?${scoped.sql}`)
        .bind(id, ...scoped.params)
        .first();
      if (!existing) return err('غير موجود أو خارج نطاق صلاحيتك', 404);

      const keys = Object.keys(payload);
      await env.DB.prepare(`UPDATE "${table}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')} WHERE id = ?`)
        .bind(...Object.values(payload), id)
        .run();
      const row = await env.DB.prepare(`SELECT * FROM "${table}" WHERE id = ?`).bind(id).first();
      return json({ ok: true, item: row });
    }

    if (method === 'DELETE' && id) {
      // صلاحية الحذف منفصلة عن صلاحية التعديل
      if (!perms.canDelete) return err('لا تملك صلاحية الحذف — تواصل مع مدير المكتب', 403);
      if (!sameOrigin(request)) return err('طلب غير مسموح', 403);
      const existing = await env.DB.prepare(`SELECT id FROM "${table}" WHERE id = ?${scoped.sql}`)
        .bind(id, ...scoped.params)
        .first();
      if (!existing) return err('غير موجود أو خارج نطاق صلاحيتك', 404);
      await env.DB.prepare(`DELETE FROM "${table}" WHERE id = ?`).bind(id).run();
      return json({ ok: true });
    }
  }

  return err('المسار غير موجود', 404);
}

/* ------------------------------------------------------------------ */
/* نقطة الدخول                                                         */
/* ------------------------------------------------------------------ */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        const res = await handleApi(request, env, url);
        if (request.method !== 'GET' && url.pathname !== '/api/auth/login' && url.pathname !== '/api/auth/status') {
          const user = await currentUser(request, env).catch(() => null);
          if (user) await logOperation(env, user, request, res.status);
        }
        const isFileView = request.method === 'GET' && url.pathname.startsWith('/api/files/');
        return secured(res, { allowFrame: isFileView });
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

