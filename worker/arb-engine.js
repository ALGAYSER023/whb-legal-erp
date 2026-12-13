/**
 * منظومة قضايا التحكيم المستقلة — قلب الخادم.
 *
 * عزل تام عن قضايا المكتب العادية: ست جداول مستقلة
 * (arb_cases, arb_parties, arb_sessions, arb_exhibits, arb_awards, arb_post_award)
 * وملفاتها تشفَّر وتُقرأ عبر نفس مخزن FILES المشفّر، ولا تُفتح إلا لمن يملك
 * وحدة «التحكيم».
 *
 * كل المطبوعات تُبنى من ترويسة المكتب الديناميكية (office_settings + license)
 * ولا يوجد أي اسم مكتب ثابت في هذا الملف.
 */

import { readOffice, sheetStyles, letterheadHeader, letterheadFooter, esc, htmlResponse } from './letterhead.js';
import { minutesPrintHtml, minuteDateText } from '../shared/minutes-print.js';
import { signatureManifest } from '../shared/minute-integrity.js';
import { normalizeMinutePages } from '../shared/minute-pages.js';
import {
  minuteLetterheadOffice,
  normalizeMinuteLetterhead,
  isOfficialMinuteLetterhead,
} from '../shared/minute-letterheads.js';
import { runInsertBatch } from './batch.js';
import { deleteOrphanUploads } from './uploads.js';
import { archiveSignedMinute } from './minute-archive.js';
import { notifyUpload } from './upload-notify.js';
import { fileStoredProblem } from './upload-files.js';
import { BRAND } from '../shared/brand.js';
import { trialGate } from './trial.js';

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const today = () => stamp().slice(0, 10);
const text = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const parseJson = (value, fallback) => {
  if (!value) return fallback;
  try {
    return JSON.parse(value) ?? fallback;
  } catch {
    return fallback;
  }
};

export const ARB_STATUS = ['قيد التداول', 'محجوز للحكم', 'حكم قطعي صادر', 'مودع بالمحكمة'];
export const TRIBUNAL_TYPES = ['محكم فرد', 'محكمين اثنين', 'هيئة ثلاثية'];
export const APPLICABLE_LAWS = ['القانون اليمني', 'قواعد مركز تحكيم'];
export const EXHIBIT_TYPES = ['مذكرة', 'سند رسمي', 'تقرير فني', 'أخرى'];
/** مهلة رفع دعوى البطلان بعد تسليم صورة الحكم (قانون التحكيم اليمني) */
export const ANNULMENT_DAYS = 30;

/* ------------------------------------------------------------------ */
/* حساب التواريخ والأرقام التسلسلية — دوال نقية قابلة للاختبار       */
/* ------------------------------------------------------------------ */
export function addDays(isoDate, days) {
  const base = String(isoDate || today()).slice(0, 10);
  const d = new Date(`${base}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return base;
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

export function addMonths(isoDate, months) {
  const base = String(isoDate || today()).slice(0, 10);
  const d = new Date(`${base}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return base;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + Number(months || 0));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

export function daysLeftBetween(fromDate, toDate) {
  const a = new Date(`${String(fromDate || today()).slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${String(toDate || '').slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 864e5);
}

/** ARB-2026-001 */
export function formatCaseNo(year, seq) {
  return `ARB-${year}-${String(seq).padStart(3, '0')}`;
}

/** ARB-2026-001-MIN-1 */
export function formatMinuteNo(caseNo, seq) {
  return `${caseNo}-MIN-${Number(seq) || 1}`;
}

/** ARB-2026-001-MIN1-CL-01 */
export function formatExhibitCode(caseNo, sessionSeq, side, seq) {
  const upper = String(side).toUpperCase();
  const s = upper === 'RE' ? 'RE' : upper === 'CO' ? 'CO' : 'CL';
  return `${caseNo}-MIN${Number(sessionSeq) || 1}-${s}-${String(seq).padStart(2, '0')}`;
}

/** رقم الحافظة: 1 للمدعي/الطرف الأول، 2 للمدعى عليه/الطرف الثاني، 3 للمحكمة */
export const EXHIBIT_FOLDER = { CL: 1, RE: 2, CO: 3 };
export const FOLDER_LABELS = { 1: 'المدعي / الطرف الأول', 2: 'المدعى عليه / الطرف الثاني', 3: 'المحكمة' };

export function annulmentDeadline(deliveredAt) {
  return deliveredAt ? addDays(deliveredAt, ANNULMENT_DAYS) : null;
}

const SIDE_LABEL = { CL: 'الطرف الأول (المحتكم)', RE: 'الطرف الثاني (المحتكم ضده)' };
export const SIDE_LABELS = SIDE_LABEL;

/* ------------------------------------------------------------------ */
/* المخطط — يُنشأ مرة واحدة وبتكرار آمن                                */
/* ------------------------------------------------------------------ */
const ARB_TABLES = [
  `CREATE TABLE IF NOT EXISTS arb_cases (
    id TEXT PRIMARY KEY,
    case_no TEXT NOT NULL UNIQUE,
    opened_at TEXT NOT NULL,
    request_date TEXT,
    subject TEXT NOT NULL,
    applicable_law TEXT NOT NULL DEFAULT 'القانون اليمني',
    status TEXT NOT NULL DEFAULT 'قيد التداول',
    agreement_type TEXT,
    agreement_date TEXT,
    agreement_author TEXT,
    agreement_file_key TEXT,
    agreement_file_name TEXT,
    tribunal_type TEXT NOT NULL DEFAULT 'محكم فرد',
    arbitrators_json TEXT NOT NULL DEFAULT '[]',
    secretary TEXT,
    deadline_months INTEGER NOT NULL DEFAULT 6,
    deadline_start TEXT NOT NULL,
    deadline_due TEXT NOT NULL,
    award_locked INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS arb_parties (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'CL',
    sort_order INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    id_number TEXT,
    address TEXT,
    representative TEXT,
    phone TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS arb_sessions (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    minute_no TEXT NOT NULL,
    session_date TEXT,
    session_time TEXT,
    place TEXT,
    attendees TEXT,
    decisions TEXT,
    tags TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    minutes_file_key TEXT,
    minutes_file_name TEXT,
    archived_at TEXT,
    archived_by TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS arb_exhibits (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    session_seq INTEGER NOT NULL DEFAULT 1,
    ref_code TEXT NOT NULL UNIQUE,
    side TEXT NOT NULL DEFAULT 'CL',
    /* حافظة المستند: 1 = مدعي/طرف أول، 2 = مدعى عليه/طرف ثانٍ، 3 = المحكمة */
    folder_no INTEGER,
    /* رقم المستند المتسلسل داخل الحافظة على مستوى القضية كلها */
    folder_seq INTEGER,
    doc_seq INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    description TEXT,
    doc_type TEXT,
    minute_page TEXT,
    file_key TEXT,
    file_name TEXT,
    mime TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    locked INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS arb_awards (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL UNIQUE,
    award_no TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    snapshot_json TEXT,
    reasons TEXT,
    operative TEXT,
    issued_at TEXT,
    signed_file_key TEXT,
    signed_file_name TEXT,
    signed_at TEXT,
    locked INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS arb_post_award (
    case_id TEXT PRIMARY KEY,
    delivered_at TEXT,
    delivery_receipt_key TEXT,
    delivery_receipt_name TEXT,
    delivery_notes TEXT,
    annulment_deadline TEXT,
    filed_at TEXT,
    filing_no TEXT,
    deposit_court TEXT,
    deposit_receipt_key TEXT,
    deposit_receipt_name TEXT,
    final_status TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
];

const ARB_INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_arb_parties_case ON arb_parties(case_id)',
  'CREATE INDEX IF NOT EXISTS idx_arb_sessions_case ON arb_sessions(case_id, seq)',
  /* تكليف أمين السر بجلسات تحكيم محددة (عزل صريح مثل ملفات التركة) */
  `CREATE TABLE IF NOT EXISTS arb_session_assignments (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    assigned_by TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(session_id, user_id)
  )`,
  'CREATE INDEX IF NOT EXISTS idx_arb_assign_user ON arb_session_assignments(user_id, case_id)',
  'CREATE INDEX IF NOT EXISTS idx_arb_assign_session ON arb_session_assignments(session_id)',
  'CREATE INDEX IF NOT EXISTS idx_arb_exhibits_case ON arb_exhibits(case_id, session_seq)',
  'CREATE INDEX IF NOT EXISTS idx_arb_exhibits_session ON arb_exhibits(session_id)',
  'CREATE INDEX IF NOT EXISTS idx_arb_exhibits_folder ON arb_exhibits(case_id, folder_no, folder_seq)',
  'CREATE INDEX IF NOT EXISTS idx_arb_awards_case ON arb_awards(case_id)',
];

/** يضمن وجود جدول التكليف حتى في قواعد بيانات أُنشئت قبل إضافته */
export async function ensureArbAssignmentSchema(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS arb_session_assignments (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      assigned_by TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(session_id, user_id)
    )`
  ).run();
  for (const sql of [
    'CREATE INDEX IF NOT EXISTS idx_arb_assign_user ON arb_session_assignments(user_id, case_id)',
    'CREATE INDEX IF NOT EXISTS idx_arb_assign_session ON arb_session_assignments(session_id)',
  ]) {
    try {
      await env.DB.prepare(sql).run();
    } catch {
      /* موجود */
    }
  }
}

/** مجموعة معرّفات جلسات التحكيم المكلّف بها المستخدم */
export async function assignedArbSessionIds(env, userId) {
  try {
    const rows = await env.DB.prepare('SELECT session_id FROM arb_session_assignments WHERE user_id = ?')
      .bind(userId)
      .all();
    return new Set((rows.results || []).map((r) => r.session_id));
  } catch {
    return new Set();
  }
}

/** استبدال تكليف أمين السر بجلسات تحكيم — يُستدعى من إدارة المستخدمين */
export async function replaceArbSessionAssignments(env, actorId, userId, sessionIds) {
  await ensureArbAssignmentSchema(env);
  const ids = Array.isArray(sessionIds)
    ? [...new Set(sessionIds.filter((id) => typeof id === 'string' && id))]
    : null;
  if (!ids) return null;
  await env.DB.prepare('DELETE FROM arb_session_assignments WHERE user_id = ?').bind(userId).run();
  const now = stamp();
  for (const sessionId of ids) {
    const session = await env.DB.prepare('SELECT id, case_id FROM arb_sessions WHERE id = ?').bind(sessionId).first();
    if (!session) continue;
    await env.DB.prepare(
      `INSERT OR IGNORE INTO arb_session_assignments (id, case_id, session_id, user_id, assigned_by, created_at)
       VALUES (?,?,?,?,?,?)`
    )
      .bind(uid(), session.case_id, session.id, userId, actorId || null, now)
      .run();
  }
  return ids;
}

export async function ensureArbSchema(env) {
  for (const sql of ARB_TABLES) await env.DB.prepare(sql).run();
  for (const sql of ARB_INDEXES) {
    try {
      await env.DB.prepare(sql).run();
    } catch {
      /* فهرس موجود — لا يوقف العمل */
    }
  }
  // أعمدة إضافية مستقبلية تُضاف بأمان دون إسقاط الجداول
  const additions = [
    ['arb_cases', 'request_date', 'TEXT'],
    ['arb_cases', 'archived_at', 'TEXT'],
    ['arb_sessions', 'tags', 'TEXT'],
    /* 1 = النسخة الموقّعة ورقة ممسوحة بلا بصمة QR — يظهر وسمها في ملف الجلسة */
    ['arb_sessions', 'minutes_paper_only', 'INTEGER NOT NULL DEFAULT 0'],
    /* ترويسة المحضر المختارة تُحفظ مع الجلسة فتُعاد نفسها عند إعادة الطباعة */
    ['arb_sessions', 'minute_letterhead', 'TEXT'],
    /* بيانات القالب الرسمي (المحكمة/القاضي/الأعضاء) تُحفظ مع الجلسة فتُعاد كما هي */
    ['arb_sessions', 'minute_court', 'TEXT'],
    ['arb_sessions', 'minute_judge', 'TEXT'],
    ['arb_sessions', 'minute_members', 'TEXT'],
    ['arb_cases', 'arbitrators_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['arb_exhibits', 'folder_no', 'INTEGER'],
    ['arb_exhibits', 'folder_seq', 'INTEGER'],
  ];
  for (const [table, column, def] of additions) {
    try {
      const info = await env.DB.prepare(`PRAGMA table_info("${table}")`).all();
      const cols = (info.results || []).map((c) => c.name);
      if (cols.length && !cols.includes(column)) {
        await env.DB.prepare(`ALTER TABLE "${table}" ADD COLUMN ${column} ${def}`).run();
      }
    } catch {
      /* ignore */
    }
  }
  /* ترحيل الحوافظ القديمة: رقم الحافظة من جهة التقديم، ثم ترقيم المستندات
     داخل كل حافظة حسب ترتيب الإنشاء. آمن للتكرار. */
  try {
    await env.DB.prepare(
      "UPDATE arb_exhibits SET folder_no = CASE side WHEN 'RE' THEN 2 WHEN 'CO' THEN 3 ELSE 1 END WHERE folder_no IS NULL"
    ).run();
    await env.DB.prepare(
      `UPDATE arb_exhibits SET folder_seq = (
         SELECT COUNT(*) FROM arb_exhibits x
          WHERE x.case_id = arb_exhibits.case_id AND x.folder_no = arb_exhibits.folder_no
            AND (x.created_at < arb_exhibits.created_at OR (x.created_at = arb_exhibits.created_at AND x.id <= arb_exhibits.id))
       ) WHERE folder_seq IS NULL`
    ).run();
  } catch {
    /* قاعدة قديمة بلا أعمدة — تُضاف في الدورة التالية */
  }
}

/* ------------------------------------------------------------------ */
/* أدوات التحقق                                                        */
/* ------------------------------------------------------------------ */
/* فحص مسار الملف ووجوده في المخزن: worker/upload-files.js (مشترك مع التركات) */

const isAdmin = (user) => user?.role === 'admin';
const canEditArb = (perms) => Boolean(perms?.canEdit);

const MAX_MONTHS = 120;

function cleanParties(input) {
  const rows = Array.isArray(input) ? input.slice(0, 40) : [];
  const clean = [];
  rows.forEach((p, index) => {
    const side = String(p.side || '').toUpperCase() === 'RE' ? 'RE' : 'CL';
    const name = text(p.name, 200);
    if (!name) return;
    clean.push({
      side,
      sort_order: index,
      name,
      id_number: text(p.id_number, 80),
      address: text(p.address, 400),
      representative: text(p.representative, 200),
      phone: text(p.phone, 40),
    });
  });
  return clean;
}

function cleanArbitrators(input) {
  const rows = Array.isArray(input) ? input.slice(0, 20) : [];
  return rows
    .map((a, index) => ({
      name: text(a.name, 200),
      role: text(a.role, 120) || 'محكم',
      side: text(a.side, 80),
      sort_order: index,
    }))
    .filter((a) => a.name);
}

function statusPill(status) {
  if (status === 'مودع بالمحكمة') return 'ok';
  if (status === 'حكم قطعي صادر') return 'ok';
  if (status === 'محجوز للحكم') return 'warn';
  return '';
}

/* ------------------------------------------------------------------ */
/* قراءة المكتب — ترويسة ديناميكية (إعدادات المكتب ثم الترخيص)        */
/* ------------------------------------------------------------------ */
async function arbOffice(env) {
  const office = await readOffice(env);
  const licenseOffice = env?.LICENSE?.office;
  const licenseName = typeof licenseOffice === 'string' ? licenseOffice : licenseOffice?.name;
  if (licenseName && (!office.name || office.name === BRAND.full)) {
    office.name = String(licenseName).trim().slice(0, 200);
  }
  // لا يظهر اسم المنتج في مطبوعات التحكيم: التذييل دائمًا بيانات المكتب
  office.footer = [office.name, office.specialties || office.department].filter(Boolean).join(' — ');
  return office;
}

/* ------------------------------------------------------------------ */
/* معاينة الطباعة المشتركة                                             */
/* ------------------------------------------------------------------ */
function arbSheet({ office, kind, title, ref, date, bodyHtml, extraCss = '' }) {
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ${esc(office.name)}</title>
  <style>${sheetStyles({ page: 'A4 portrait', office })}
  .arb-band { display:flex; justify-content:space-between; gap:10px; font-size:11.5px; color:var(--muted); margin-top:10px; }
  .arb-section { margin: 14px 0; }
  .arb-section h3 { font-size: 13.5px; color: var(--navy); margin: 0 0 6px; border-bottom: 1px solid #e3e8f2; padding-bottom: 4px; }
  .arb-section p { margin: 0 0 8px; font-size: 12.5px; line-height: 1.95; text-align: justify; }
  .ruled { margin-top: 10px; }
  .ruled .line { border-bottom: 1px dotted #9aa8c2; height: 30px; }
  .kv { width:100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
  .kv th, .kv td { border: 1px solid #dbe2ef; padding: 6px 8px; text-align: right; }
  .kv th { background:#f3f6fc; color: var(--navy); width: 30%; font-weight: 600; }
  .sig-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px 26px; margin-top: 36px; }
  .sig-grid div { border-top: 1px dashed #a9b6cf; padding-top: 8px; text-align: center; font-size: 12px; color: var(--muted); min-height: 54px; }
  .stamp { margin-top: 30px; text-align: left; font-size: 11px; color: var(--muted); }
  ${extraCss}
</style></head>
<body>
  <div class="sheet">
    ${letterheadHeader(office)}
    <div class="arb-band"><span>المرجع: ${esc(ref)}</span><span>التاريخ: ${esc(date || today())}</span></div>
    <div class="doc-kind">${esc(kind)}</div>
    <h1 class="doc-title">${esc(title)}</h1>
    ${bodyHtml}
    ${letterheadFooter(office)}
  </div>
  <div class="actions">
    <button onclick="window.print()">طباعة / حفظ PDF</button>
    <div class="hint">تُطبع الصفحة بترويسة المكتب المسجّلة في الإعدادات تلقائيًا.</div>
  </div>
</body></html>`;
}

const paragraphs = (value, empty = '— لم يُحرَّر بعد —') => {
  const blocks = String(value || '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (!blocks.length) return `<p class="muted">${esc(empty)}</p>`;
  return blocks.map((b) => `<p>${esc(b).replace(/\n/g, '<br>')}</p>`).join('');
};

const ruledLines = (n = 8) =>
  `<div class="ruled">${Array.from({ length: n }, () => '<div class="line"></div>').join('')}</div>`;

/* ------------------------------------------------------------------ */
/* تحميل حزمة القضية                                                   */
/* ------------------------------------------------------------------ */
async function loadCase(env, caseId) {
  const row = await env.DB.prepare('SELECT * FROM arb_cases WHERE id = ?').bind(caseId).first();
  if (!row) return null;
  const [parties, sessions, exhibits, award, post] = await Promise.all([
    env.DB.prepare('SELECT * FROM arb_parties WHERE case_id = ? ORDER BY side ASC, sort_order ASC')
      .bind(caseId)
      .all()
      .then((r) => r.results || []),
    env.DB.prepare('SELECT * FROM arb_sessions WHERE case_id = ? ORDER BY seq ASC').bind(caseId).all().then((r) => r.results || []),
    env.DB.prepare('SELECT * FROM arb_exhibits WHERE case_id = ? ORDER BY folder_no ASC, folder_seq ASC, session_seq ASC, doc_seq ASC')
      .bind(caseId)
      .all()
      .then((r) => r.results || []),
    env.DB.prepare('SELECT * FROM arb_awards WHERE case_id = ?').bind(caseId).first(),
    env.DB.prepare('SELECT * FROM arb_post_award WHERE case_id = ?').bind(caseId).first(),
  ]);
  const deadline = {
    start: row.deadline_start,
    months: Number(row.deadline_months) || 0,
    due: row.deadline_due || addMonths(row.deadline_start, row.deadline_months),
  };
  deadline.days_left = daysLeftBetween(today(), deadline.due);
  deadline.passed = deadline.days_left !== null && deadline.days_left < 0;
  const postAward = post
    ? { ...post, annulment_days_left: post.annulment_deadline ? daysLeftBetween(today(), post.annulment_deadline) : null }
    : null;
  return {
    case: row,
    parties,
    sessions,
    exhibits,
    award: award ? { ...award, snapshot: parseJson(award.snapshot_json, null) } : null,
    postAward,
    deadline,
    tribunal: {
      type: row.tribunal_type,
      secretary: row.secretary || '',
      arbitrators: parseJson(row.arbitrators_json, []),
    },
    agreement: {
      type: row.agreement_type,
      date: row.agreement_date,
      author: row.agreement_author,
      file_key: row.agreement_file_key,
      file_name: row.agreement_file_name,
      uploaded: Boolean(row.agreement_file_key),
    },
    rules: {
      can_schedule: Boolean(row.agreement_file_key),
      next_session_seq: (sessions.reduce((m, s) => Math.max(m, Number(s.seq) || 0), 0) || 0) + 1,
      last_session_archived: sessions.length === 0 || sessions[sessions.length - 1]?.status === 'archived_locked',
    },
    statusTone: statusPill(row.status),
  };
}

async function auditArb(env, user, caseId, action, summary) {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_trail (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(uid(), 'arb_cases', caseId, action, user.id, user.name || user.username, user.role, null, JSON.stringify({ summary }).slice(0, 4000), stamp())
      .run();
  } catch {
    /* سجل التدقيق مساعد — لا يُفشل الطلب */
  }
}

/**
 * نطاق أمين السر بصيغة SQL — مصدر واحد: يُستخدم في القائمة وفي فتح الملف
 * وفي شاشة المحاضر. يملك الملف من كُلّف بجلسة منه أو كُتب اسمه في «أمين سر الجلسات».
 * الترتيب: user.id ثم user.name ثم user.username.
 */
const CLERK_CASE_SCOPE = `(EXISTS (SELECT 1 FROM arb_session_assignments a WHERE a.case_id = c.id AND a.user_id = ?)
  OR (TRIM(COALESCE(c.secretary, '')) <> ''
      AND LOWER(TRIM(c.secretary)) IN (LOWER(TRIM(?)), LOWER(TRIM(?)))))`;

/** قيم `CLERK_CASE_SCOPE` بالترتيب: user.id ثم user.name ثم user.username */
const clerkScopeArgs = (user) => [user.id, user.name || '', user.username || ''];

/**
 * نطاق جلسات التحكيم المرئية — مصدر واحد للقائمة وشاشة المحاضر:
 * أمين السر يرى جلسات ملفه أو تكليفه فقط، وغيره يرى الكل.
 * { sql } يُلصق بعد WHERE، و { args } قيم ربطه بالترتيب.
 */
export function arbSessionScope(user) {
  return user?.role === 'clerk'
    ? { sql: `EXISTS (SELECT 1 FROM arb_cases c WHERE c.id = s.case_id AND ${CLERK_CASE_SCOPE})`, args: clerkScopeArgs(user) }
    : { sql: '1 = 1', args: [] };
}

/** هل يفتح أمين السر هذا الملف؟ (نفس شرط القائمة، بلا تكرار في جافاسكربت) */
async function clerkOwnsCase(env, user, caseId) {
  const row = await env.DB.prepare(`SELECT 1 AS ok FROM arb_cases c WHERE c.id = ? AND ${CLERK_CASE_SCOPE}`)
    .bind(caseId, ...clerkScopeArgs(user))
    .first();
  return Boolean(row);
}

/** يمنع التعديل بعد الإقفال النهائي (الحكم الموقّع) إلا لمدير المكتب */
function lockedFor(row, user) {
  return Boolean(row?.award_locked) && !isAdmin(user);
}

export async function nextCaseNo(env) {
  const year = new Date().getFullYear();
  const prefix = `ARB-${year}-`;
  const row = await env.DB.prepare(
    `SELECT MAX(CAST(substr(case_no, ${prefix.length + 1}) AS INTEGER)) AS n FROM arb_cases WHERE case_no LIKE ?`
  )
    .bind(`${prefix}%`)
    .first();
  return formatCaseNo(year, Number(row?.n || 0) + 1);
}

/* ------------------------------------------------------------------ */
/* طباعة المستندات                                                     */
/* ------------------------------------------------------------------ */
async function printCaseCover(env, data) {
  const office = await arbOffice(env);
  const c = data.case;
  const body = `
    <table class="kv">
      <tr><th>رقم ملف التحكيم</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>تاريخ تسجيل الطلب</th><td>${esc(c.request_date || c.opened_at || '')}</td></tr>
      <tr><th>موضوع النزاع</th><td>${esc(c.subject)}</td></tr>
      <tr><th>القانون الواجب التطبيق</th><td>${esc(c.applicable_law || '')}</td></tr>
      <tr><th>اتفاق التحكيم</th><td>${esc(c.agreement_type || '—')}${c.agreement_date ? ` — ${esc(c.agreement_date)}` : ''}</td></tr>
      <tr><th>تشكيل هيئة التحكيم</th><td>${esc(c.tribunal_type || '')}</td></tr>
      <tr><th>أمين السر</th><td>${esc(c.secretary || '—')}</td></tr>
      <tr><th>مدة التحكيم</th><td>${esc(String(c.deadline_months || ''))} شهرًا من ${esc(c.deadline_start || '')} حتى ${esc(data.deadline.due || '')}</td></tr>
    </table>
    <div class="arb-section"><h3>الأطراف</h3>${partyTable(data.parties)}</div>
    <div class="arb-section"><h3>هيئة التحكيم</h3>${tribunalTable(data.tribunal.arbitrators, c.secretary)}</div>`;
  return arbSheet({
    office,
    kind: 'ملف تحكيم',
    title: 'بيانات ملف التحكيم',
    ref: c.case_no,
    date: today(),
    bodyHtml: body,
  });
}

/**
 * كشف محتويات حافظة المستندات — ورقة رسمية مرقمة تُقدَّم للمحكمة.
 * يجمع المستندات في حافظة القضية (مدعي/مدعى عليه/محكمة) بترقيم متسلسل.
 */
async function printExhibitsIndex(env, data, { side = '' } = {}) {
  const office = await arbOffice(env);
  const c = data.case;
  const all = data.exhibits || [];
  const chosen = ['CL', 'RE', 'CO'].filter((s) => !side || s === side);
  const sections = chosen
    .map((s) => {
      const folder = EXHIBIT_FOLDER[s];
      const rows = all.filter((x) => Number(x.folder_no || EXHIBIT_FOLDER[x.side] || 1) === folder);
      const table = rows.length
        ? `<table class="kv ex-table"><thead><tr>
             <th>م</th><th>رقم المستند</th><th>عنوان المستند</th><th>النوع</th>
             <th>المحضر / الورقة</th><th>تاريخ التقديم</th><th>ملاحظات</th>
           </tr></thead><tbody>${rows
             .map(
               (x, i) => `<tr>
                 <td>${i + 1}</td>
                 <td>${esc(x.folder_seq || x.doc_seq || i + 1)}</td>
                 <td>${esc(x.title || '')}</td>
                 <td>${esc(x.doc_type || '—')}</td>
                 <td>${esc([`جلسة ${x.session_seq || 1}`, x.minute_page ? `ورقة ${x.minute_page}` : ''].filter(Boolean).join(' — '))}</td>
                 <td>${esc(x.submitted_at || '')}</td>
                 <td>${esc(x.description || '')}</td>
               </tr>`
             )
             .join('')}</tbody></table>`
        : '<p class="muted">— لا مستندات في هذه الحافظة —</p>';
      return `<div class="arb-section">
        <h3>حافظة رقم ${folder} — ${esc(FOLDER_LABELS[folder])} <span style="font-weight:400">(${rows.length} مستند)</span></h3>
        ${table}
      </div>`;
    })
    .join('');

  const body = `
    <p>بيان بمحتويات حوافظ المستندات المقدَّمة في ملف التحكيم رقم <b>${esc(c.case_no)}</b> بشأن: ${esc(c.subject)}.</p>
    <table class="kv">
      <tr><th>رقم ملف التحكيم</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>الأطراف</th><td>${esc((data.parties || []).map((p) => `${p.name}${p.representative ? ` (${p.representative})` : ''}`).join(' — ') || '—')}</td></tr>
      <tr><th>إجمالي المستندات</th><td>${esc(String(side ? all.filter((x) => (x.folder_no || EXHIBIT_FOLDER[x.side] || 1) === EXHIBIT_FOLDER[side]).length : all.length))}</td></tr>
    </table>
    ${sections}
    <div class="sig-grid">
      <div>أمين السر / معدّ الكشف</div>
      <div>توقيع وختم المكتب</div>
    </div>`;

  return arbSheet({
    office,
    kind: 'كشف محتويات حافظة المستندات',
    title: 'كشف محتويات حافظة المستندات',
    ref: side ? `${c.case_no} — حافظة ${EXHIBIT_FOLDER[side]}` : c.case_no,
    date: today(),
    bodyHtml: body,
    extraCss: '.ex-table th { width: auto !important; white-space: nowrap; } .ex-table td { font-size: 11.5px; } .ex-table tr { break-inside: avoid; }',
  });
}

function partyTable(parties) {
  if (!parties?.length) return '<p class="muted">— لم تُسجَّل أطراف —</p>';
  return `<table class="kv"><thead><tr><th>الطرف</th><th>الاسم</th><th>الهوية/السجل</th><th>العنوان</th><th>المحامي/الوكيل</th></tr></thead><tbody>
    ${parties
      .map(
        (p) =>
          `<tr><td>${esc(SIDE_LABEL[p.side] || p.side)}</td><td>${esc(p.name)}</td><td>${esc(p.id_number || '—')}</td><td>${esc(
            p.address || '—'
          )}</td><td>${esc(p.representative || '—')}</td></tr>`
      )
      .join('')}
  </tbody></table>`;
}

function tribunalTable(arbitrators, secretary) {
  const rows = (arbitrators || []).filter((a) => a?.name);
  const list = rows.length
    ? `<table class="kv"><thead><tr><th>الصفة</th><th>الاسم</th></tr></thead><tbody>${rows
        .map((a) => `<tr><td>${esc(a.role || 'محكم')}</td><td>${esc(a.name)}</td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="muted">— لم تُسجَّل أسماء الهيئة —</p>';
  return `${list}${secretary ? `<p style="font-size:12px">أمين سر الجلسات: ${esc(secretary)}</p>` : ''}`;
}

/** أسماء خانات التوقيع المتوقعة — مصدر واحد للطباعة والتحقق عند الأرشفة */
export function arbMinuteSignatureGroups(data) {
  const parties = (data?.parties || []).filter((p) => p?.name);
  const tribunal = (data?.tribunal?.arbitrators || []).filter((a) => a?.name);
  const secretary = String(data?.case?.secretary || '').trim();
  const partyNames = parties.map((p) => `${p.name}${p.representative ? ` (${p.representative})` : ''}`);
  return [
    { label: 'توقيعات الأطراف المحتكمة', names: partyNames.length ? partyNames : ['الطرف الأول', 'الطرف الثاني'] },
    { label: 'توقيعات هيئة التحكيم', names: tribunal.length ? tribunal.map((a) => `${a.name}${a.role ? ` — ${a.role}` : ''}`) : ['—'] },
    { label: 'توقيع أمين السر', names: [secretary || '—'] },
  ];
}

async function printMinutesTemplate(env, data, session, { pages = 3, letterhead = 'office' } = {}) {
  const c = data.case;
  const parties = data.parties || [];
  const tribunal = (data.tribunal.arbitrators || []).filter((a) => a?.name);
  const secretary = String(c.secretary || '').trim();
  const partySections = [
    {
      title: 'أطراف التحكيم',
      columns: ['الصفة', 'الاسم', 'الوكيل/المحامي', 'الهوية/السجل'],
      rows: parties
        .filter((p) => p?.name)
        .map((p) => [
          SIDE_LABEL[p.side] || p.side || '',
          p.name,
          p.representative || '—',
          p.id_number || '—',
        ]),
      emptyText: '— لم تُسجَّل أطراف —',
    },
    {
      title: 'هيئة التحكيم وأمين السر',
      columns: ['الصفة', 'الاسم'],
      rows: tribunal.map((a) => [a.role || 'محكم', a.name]),
      emptyText: '— لم تُسجَّل أسماء الهيئة —',
      note: secretary
        ? `أمين سر الجلسات: ${secretary}`
        : 'لم يُعيَّن أمين سر للجلسة بعد.',
    },
  ];

  const signatureGroups = arbMinuteSignatureGroups(data);

  const sessionDate = session.session_date || today();
  const president = tribunal.find((a) => /رئيس/.test(String(a.role || ''))) || tribunal[0];
  const others = tribunal.filter((a) => a !== president);
  /* الترويسة المختارة: المكتب أو المحامي أو المحكم أو أمين السر أو وزارة العدل */
  const office = minuteLetterheadOffice(await arbOffice(env), letterhead, {
    arbitrator: president?.name,
    secretary,
  });
  const partyLine = (p) => esc([p?.name, p?.representative].filter(Boolean).join(' — ') || '—');
  const claimant = parties.find((p) => p?.side === 'CL') || parties[0];
  const respondent = parties.find((p) => p !== claimant);
  /* القالب الرسمي: بيانات المحكمة تُقرأ من الجلسة، وتُرجع للهيئة عند غيابها */
  const official = isOfficialMinuteLetterhead(letterhead);
  const court = String(session.minute_court || '').trim();
  const decisionHtml = official
    ? String(session.decisions || '')
        .split(/\r?\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => `<p>${esc(line)}</p>`)
        .join('')
    : '';
  const judge = String(session.minute_judge || '').trim() || president?.name || '';
  const members = String(session.minute_members || '').trim() || others.map((a) => a.name).join('، ');
  const clerk = secretary;
  /* صدر المحضر بنص نموذج المحكمة: يوم الجلسة والموافق، ثم الرئاسة والعضوية وأمين السر */
  const leadHtml = official
    ? [
        `محضر جلسة يوم ${esc(minuteDateText(sessionDate))} الموافق ${esc(sessionDate)}`,
        judge ? `برئاسة القاضي ${esc(judge)}` : '',
        members ? `وعضوية ${esc(members)}` : '',
        clerk ? `وأمين السر ${esc(clerk)}` : '',
        session.place ? `المنعقدة في ${esc(session.place)}` : '',
      ]
        .filter(Boolean)
        .map((line) => `<div>${line}</div>`)
        .join('')
    : [
        `بالجلسة المنعقدة علناً لدى المحكم في يوم ${esc(minuteDateText(sessionDate))}${
          session.session_time ? ` الساعة ${esc(session.session_time)}` : ''
        }`,
        president ? `برئاسة المحكم ${esc([president.name, president.role].filter(Boolean).join(' — '))}` : '',
        ...others.map((a) => `وحضور ${esc(a.role || 'المحكم')} ${esc(a.name)}`),
        secretary ? `وحضور أمين سر الجلسة ${esc(secretary)}` : '',
      ]
        .filter(Boolean)
        .map((line) => `<div>${line}</div>`)
        .join('');
  /* ترتيب نموذج التحكيم: رقم القضية، ثم المرفوعة من، ثم «ضد» وسطًا، ثم «بشأن» */
  const caseHtml = `<div>قضية التحكيم رقم <b dir="ltr">${esc(c.case_no)}</b></div>` +
    `<div>المرفوعة من <b>${partyLine(claimant)}</b></div>` +
    `<div class="min-against">ضد</div>` +
    `<div>بشأن: <b>${esc(c.subject || '—')}</b></div>`;

  return minutesPrintHtml({
    office,
    official,
    judicial: { court },
    kind: 'محضر جلسة تحكيم',
    title: `محضر جلسة رقم ${session.seq}`,
    ref: session.minute_no,
    dateText: minuteDateText(sessionDate),
    leadHtml,
    caseHtml,
    presented: true,
    decisionHtml,
    infoRows: [
      ['مكان انعقاد الجلسة', session.place || ''],
      ['رقم المحضر المتسلسل', session.minute_no],
    ],
    partySections,
    signatureGroups,
    note: `حُرِّر هذا المحضر في ${minuteDateText(sessionDate)} — يُوقَّع حيًّا ثم يُرفع الموقّع إلى ملف التحكيم ليُقفل للقراءة فقط.`,
    pages,
  });
}

async function printAwardDraft(env, data) {
  const office = await arbOffice(env);
  const c = data.case;
  const snap = data.award?.snapshot || buildSnapshot(data);
  const timeline = (snap.sessions || [])
    .map(
      (s) => `<div class="arb-section"><h3>جلسة ${s.seq} — ${esc(s.minute_no)} (${esc(s.session_date || '')})</h3>
        <p><b>المكان:</b> ${esc(s.place || '—')}${s.attendees ? ` — <b>الحاضرون:</b> ${esc(s.attendees)}` : ''}</p>
        <p>${paragraphs(s.decisions, 'لم تُسجَّل قرارات.')}</p>
        ${
          (s.exhibits || []).length
            ? `<p><b>المستندات المقدَّمة:</b> ${(s.exhibits || [])
                .map((x) => `${esc(x.ref_code)} — ${esc(x.title)}`)
                .join('؛ ')}</p>`
            : ''
        }
      </div>`
    )
    .join('');
  const body = `
    <table class="kv">
      <tr><th>رقم الحكم</th><td>${esc(snap.award_no || `${c.case_no}-AWD`)}</td></tr>
      <tr><th>رقم ملف التحكيم</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>موضوع النزاع</th><td>${esc(c.subject)}</td></tr>
      <tr><th>القانون الواجب التطبيق</th><td>${esc(c.applicable_law || '')}</td></tr>
      <tr><th>تاريخ حجز القضية للحكم</th><td>${esc(c.opened_at || '')}</td></tr>
    </table>
    <div class="arb-section"><h3>الديباجة</h3>
      <p>باسم ${esc(office.name)}، وبعد استيفاء إجراءات التحكيم المتفق عليها، انعقدت هيئة التحكيم في القضية رقم ${esc(
        c.case_no
      )} بشأن: ${esc(c.subject)}، وذلك وفقًا لـ${esc(c.agreement_type || 'اتفاق التحكيم')} المؤرخ ${esc(
        c.agreement_date || '—'
      )} وطبقًا لـ${esc(c.applicable_law || 'القانون الواجب التطبيق')}.</p>
    </div>
    <div class="arb-section"><h3>أطراف التحكيم ووكلاؤهم</h3>${partyTable(data.parties)}</div>
    <div class="arb-section"><h3>تشكيل هيئة التحكيم</h3>${tribunalTable(data.tribunal.arbitrators, c.secretary)}</div>
    <div class="arb-section"><h3>السرد الزمني للجلسات والمستندات</h3>${timeline || '<p class="muted">لا جلسات مؤرشفة.</p>'}</div>
    <div class="arb-section"><h3>أولاً: الأسباب والحيثيات</h3>${ruledLines(12)}</div>
    <div class="arb-section"><h3>ثانياً: منطوق الحكم</h3>${ruledLines(8)}</div>
    <div class="sig-grid"><div>رئيس هيئة التحكيم</div><div>عضو هيئة التحكيم</div><div>عضو هيئة التحكيم</div><div>أمين السر</div></div>`;
  return arbSheet({
    office,
    kind: 'مسودة حكم تحكيم',
    title: 'مسودة الحكم ومحصّل النزاع',
    ref: `${c.case_no}-AWD`,
    date: today(),
    bodyHtml: body,
  });
}

function buildSnapshot(data) {
  const c = data.case;
  return {
    generated_at: stamp(),
    award_no: `${c.case_no}-AWD`,
    case: {
      case_no: c.case_no,
      subject: c.subject,
      applicable_law: c.applicable_law,
      agreement_type: c.agreement_type,
      agreement_date: c.agreement_date,
      tribunal_type: c.tribunal_type,
      secretary: c.secretary,
      deadline_start: c.deadline_start,
      deadline_months: c.deadline_months,
      deadline_due: c.deadline_due,
    },
    parties: data.parties,
    arbitrators: data.tribunal.arbitrators,
    sessions: data.sessions
      .filter((s) => s.status === 'archived_locked')
      .map((s) => ({
        seq: s.seq,
        minute_no: s.minute_no,
        session_date: s.session_date,
        place: s.place,
        attendees: s.attendees,
        decisions: s.decisions,
        exhibits: data.exhibits
          .filter((x) => x.session_id === s.id)
          .map((x) => ({ ref_code: x.ref_code, side: x.side, title: x.title, doc_type: x.doc_type })),
      })),
    counts: {
      parties: data.parties.length,
      sessions: data.sessions.length,
      archived_sessions: data.sessions.filter((s) => s.status === 'archived_locked').length,
      exhibits: data.exhibits.length,
    },
  };
}

async function printAwardFinal(env, data) {
  const office = await arbOffice(env);
  const c = data.case;
  const award = data.award;
  const snap = award?.snapshot || buildSnapshot(data);
  const body = `
    <table class="kv">
      <tr><th>رقم الحكم</th><td>${esc(award?.award_no || `${c.case_no}-AWD`)}</td></tr>
      <tr><th>رقم ملف التحكيم</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>موضوع النزاع</th><td>${esc(c.subject)}</td></tr>
      <tr><th>تاريخ إصدار الحكم</th><td>${esc(award?.issued_at || today())}</td></tr>
    </table>
    <div class="arb-section"><h3>الديباجة</h3>
      <p>باسم ${esc(office.name)} — أصدرت هيئة التحكيم حكمها في القضية رقم ${esc(c.case_no)} بشأن: ${esc(
        c.subject
      )}، وفقًا لـ${esc(c.applicable_law || 'القانون الواجب التطبيق')}.</p>
    </div>
    <div class="arb-section"><h3>أطراف التحكيم</h3>${partyTable(data.parties)}</div>
    <div class="arb-section"><h3>هيئة التحكيم</h3>${tribunalTable(data.tribunal.arbitrators, c.secretary)}</div>
    <div class="arb-section"><h3>أولاً: الأسباب والحيثيات</h3>${paragraphs(award?.reasons)}</div>
    <div class="arb-section"><h3>ثانياً: منطوق الحكم</h3>${paragraphs(award?.operative)}</div>
    <p class="arb-section"><b>عدد الجلسات:</b> ${esc(String((snap.sessions || []).length))} — <b>عدد المستندات:</b> ${esc(
      String(snap.counts?.exhibits || 0)
    )}</p>
    <div class="sig-grid"><div>رئيس هيئة التحكيم</div><div>عضو هيئة التحكيم</div><div>عضو هيئة التحكيم</div><div>أمين السر</div></div>
    <div class="stamp">حكم تحكيم نهائي قطعي — يُسلَّم للأطراف ويُودَع لدى محكمة الاستئناف المختصة.</div>`;
  return arbSheet({
    office,
    kind: 'حكم تحكيم نهائي',
    title: 'حكم التحكيم النهائي',
    ref: award?.award_no || `${c.case_no}-AWD`,
    date: award?.issued_at || today(),
    bodyHtml: body,
  });
}

async function printDelivery(env, data) {
  const office = await arbOffice(env);
  const c = data.case;
  const post = data.postAward || {};
  const body = `
    <p>أقرّ أنا الموقّع أدناه باستلام صورة من حكم التحكيم الصادر في القضية رقم ${esc(c.case_no)} بشأن: ${esc(
      c.subject
    )}، وقد تسلّمت نسخة كاملة من الحكم تشمل الأسباب والحيثيات ومنطوق الحكم.</p>
    <table class="kv">
      <tr><th>رقم الحكم</th><td>${esc(data.award?.award_no || `${c.case_no}-AWD`)}</td></tr>
      <tr><th>تاريخ التسليم الفعلي</th><td>${esc(post.delivered_at || '')}</td></tr>
      <tr><th>ملاحظات</th><td>${esc(post.delivery_notes || '—')}</td></tr>
    </table>
    <div class="arb-section"><h3>الأطراف المستلمة</h3>${partyTable(data.parties)}</div>
    <div class="sig-grid">
      <div>توقيع الطرف الأول</div>
      <div>توقيع الطرف الثاني</div>
      <div>وكلاء الأطراف</div>
      <div>أمين السر / ${esc(office.name)}</div>
    </div>`;
  return arbSheet({
    office,
    kind: 'محضر تسليم',
    title: 'محضر تسليم صورة الحكم للأطراف',
    ref: c.case_no,
    date: post.delivered_at || today(),
    bodyHtml: body,
  });
}

async function printDeposit(env, data) {
  const office = await arbOffice(env);
  const c = data.case;
  const post = data.postAward || {};
  const body = `
    <p>إلى محكمة الاستئناف المختصة — ${esc(post.deposit_court || '')}</p>
    <p>نرفع إليكم أصل حكم التحكيم الصادر في القضية رقم ${esc(c.case_no)} بشأن: ${esc(c.subject)}، وذلك لإيداعه لدى المحكمة وفقًا لأحكام قانون التحكيم.</p>
    <table class="kv">
      <tr><th>رقم الحكم</th><td>${esc(data.award?.award_no || `${c.case_no}-AWD`)}</td></tr>
      <tr><th>تاريخ إصدار الحكم</th><td>${esc(data.award?.issued_at || '')}</td></tr>
      <tr><th>تاريخ تسليم الحكم للأطراف</th><td>${esc(post.delivered_at || '')}</td></tr>
      <tr><th>تاريخ الإيداع بالمحكمة</th><td>${esc(post.filed_at || '')}</td></tr>
      <tr><th>رقم قيد الإيداع</th><td>${esc(post.filing_no || '')}</td></tr>
      <tr><th>حالة الحكم النهائية</th><td>${esc(post.final_status || '')}</td></tr>
    </table>
    <div class="arb-section"><h3>الأطراف</h3>${partyTable(data.parties)}</div>
    <div class="sig-grid"><div>ختم المكتب وتوقيع المحامي</div><div>أمين السر</div></div>`;
  return arbSheet({
    office,
    kind: 'مذكرة إيداع',
    title: 'مذكرة إيداع أصل حكم التحكيم لدى محكمة الاستئناف',
    ref: c.case_no,
    date: post.filed_at || today(),
    bodyHtml: body,
  });
}

/* ------------------------------------------------------------------ */
/* تنبيهات مهل التحكيم — تُحسب عند الطلب                          */
/* ------------------------------------------------------------------ */
/** نافذة التنبيه قبل انتهاء المهلة (أيام) */
export const DEADLINE_ALERT_WINDOW_DAYS = 30;

const dayWord = (n) => (n === 1 ? 'يوم' : n === 2 ? 'يومان' : n <= 10 ? 'أيام' : 'يومًا');

/**
 * مهل التحكيم المستحقة أو القريبة: مهلة إصدار الحكم، ومهلة الطعن بالبطلان
 * بعد تسليم الحكم (قبل الإيداع). تُستخدم في لوحة التحكم ومركز الإشعارات.
 */
export async function arbDeadlineAlerts(env, { withinDays = DEADLINE_ALERT_WINDOW_DAYS } = {}) {
  const rows = await env.DB.prepare(
    `SELECT c.id, c.case_no, c.subject, c.status, c.deadline_start, c.deadline_months, c.deadline_due,
            a.status AS award_status,
            p.delivered_at, p.annulment_deadline, p.filed_at
       FROM arb_cases c
       LEFT JOIN arb_awards a ON a.case_id = c.id
       LEFT JOIN arb_post_award p ON p.case_id = c.id`
  )
    .all()
    .catch(() => ({ results: [] }));

  const alerts = [];
  for (const c of rows.results || []) {
    /* مهلة إصدار الحكم — ما دام الحكم لم يوقّع ولم يُسلّم */
    const awardDue = c.deadline_due || addMonths(c.deadline_start, c.deadline_months);
    if (awardDue && c.award_status !== 'signed' && !c.delivered_at) {
      const left = daysLeftBetween(today(), awardDue);
      if (left !== null && left <= withinDays) {
        const label = 'مهلة إصدار الحكم';
        alerts.push({
          id: `arb-award-${c.id}`,
          kind: 'award',
          label,
          case_id: c.id,
          case_no: c.case_no,
          subject: c.subject,
          due: awardDue,
          days_left: left,
          passed: left < 0,
          text:
            left === 0
              ? `${label} في القضية ${c.case_no} تنتهي اليوم (${awardDue})`
              : left > 0
                ? `${label} في القضية ${c.case_no} تنتهي في ${awardDue} — متبقٍ ${left} ${dayWord(left)}`
                : `تجاوزت ${label} في القضية ${c.case_no} بـ ${Math.abs(left)} ${dayWord(Math.abs(left))} (كانت تنتهي في ${awardDue})`,
        });
      }
    }

    /* مهلة الطعن بالبطلان — بعد التسليم وقبل إيداع الحكم */
    if (c.annulment_deadline && !c.filed_at) {
      const left = daysLeftBetween(today(), c.annulment_deadline);
      if (left !== null && left <= withinDays) {
        const label = 'مهلة الطعن بالبطلان';
        alerts.push({
          id: `arb-annulment-${c.id}`,
          kind: 'annulment',
          label,
          case_id: c.id,
          case_no: c.case_no,
          subject: c.subject,
          due: c.annulment_deadline,
          days_left: left,
          passed: left < 0,
          text:
            left === 0
              ? `${label} في القضية ${c.case_no} تنتهي اليوم (${c.annulment_deadline})`
              : left > 0
                ? `${label} في القضية ${c.case_no} تنتهي في ${c.annulment_deadline} — متبقٍ ${left} ${dayWord(left)}`
                : `تجاوزت ${label} في القضية ${c.case_no} بـ ${Math.abs(left)} ${dayWord(Math.abs(left))} (كانت تنتهي في ${c.annulment_deadline})`,
        });
      }
    }
  }

  alerts.sort((a, b) => a.days_left - b.days_left);
  return { alerts, total: alerts.length, today: today(), window_days: withinDays };
}

/* ------------------------------------------------------------------ */
/* المسارات                                                            */
/* ------------------------------------------------------------------ */
export async function handleArbRoutes(ctx) {
  const { request, env, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'arb') return null;
  /* أمين السر يصل إلى جلسات تكليفه فقط دون منحه وحدة التحكيم الكاملة */
  const clerkScoped = user?.role === 'clerk';
  if (!clerkScoped && !perms?.modules?.includes('arbitration')) {
    return fail('لا تملك صلاحية الوصول إلى وحدة التحكيم', 403);
  }
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);
  if (clerkScoped) await ensureArbAssignmentSchema(env);

  /* ---------------- تنبيهات المهل (لوحة التحكم والإشعارات) ---------------- */
  if (seg[2] === 'deadlines' && !seg[3] && method === 'GET') {
    if (clerkScoped) return fail('تنبيهات المهل لمكتب التحكيم', 403);
    return ok(await arbDeadlineAlerts(env));
  }

  // /api/arb/cases...
  if (seg[2] !== 'cases') return fail('مسار التحكيم غير معروف', 404);

  /* ---------------- قائمة الشجرة ---------------- */
  if (!seg[3] && method === 'GET') {
    const rows = await env.DB.prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM arb_sessions s WHERE s.case_id = c.id) AS sessions_count,
              (SELECT COUNT(*) FROM arb_sessions s WHERE s.case_id = c.id AND s.status = 'archived_locked') AS archived_sessions,
              (SELECT COUNT(*) FROM arb_exhibits x WHERE x.case_id = c.id) AS exhibits_count,
              (SELECT COUNT(*) FROM arb_parties p WHERE p.case_id = c.id) AS parties_count
         FROM arb_cases c
         ${clerkScoped ? `WHERE ${CLERK_CASE_SCOPE}` : ''}
         ORDER BY c.created_at DESC`
    )
      .bind(...(clerkScoped ? clerkScopeArgs(user) : []))
      .all();
    const cases = (rows.results || []).map((c) => {
      const due = c.deadline_due || addMonths(c.deadline_start, c.deadline_months);
      const left = daysLeftBetween(today(), due);
      return {
        ...c,
        deadline_due: due,
        days_left: left,
        deadline_passed: left !== null && left < 0,
        has_agreement: Boolean(c.agreement_file_key),
        tone: statusPill(c.status),
      };
    });
    return ok({ cases, total: cases.length, today: today() });
  }

  /* ---------------- إنشاء ملف تحكيم ---------------- */
  if (!seg[3] && method === 'POST') {
    if (clerkScoped) return fail('إنشاء ملفات التحكيم من عمل المكتب', 403);
    if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط — لا إنشاء', 403);
    const gate = await trialGate(env);
    if (gate) return gate;
    const body = await request.json().catch(() => ({}));
    const subject = text(body.subject, 1000);
    if (!subject) return fail('موضوع النزاع مطلوب', 400);

    const parties = cleanParties(body.parties);
    if (!parties.some((p) => p.side === 'CL')) return fail('يجب تسجيل المحتكم (الطرف الأول) على الأقل', 400);

    const agreement = body.agreement && typeof body.agreement === 'object' ? body.agreement : {};
    const agreementKey = text(agreement.file_key || body.agreement_file_key, 500);
    const keyProblem = await fileStoredProblem(env, agreementKey, true);
    if (keyProblem) return fail(`وثيقة اتفاق التحكيم إلزامية — ${keyProblem}`, 400);

    const agreementType = text(agreement.type || body.agreement_type, 200) || 'شرط تحكيم مدرج بعقد';
    const tribunalType = TRIBUNAL_TYPES.includes(String(body.tribunal_type)) ? String(body.tribunal_type) : 'محكم فرد';
    const tribunal = body.tribunal && typeof body.tribunal === 'object' ? body.tribunal : {};
    const arbitrators = cleanArbitrators(tribunal.arbitrators || body.arbitrators);
    const secretary = text(tribunal.secretary ?? body.secretary, 200);
    const months = Math.round(num(body.deadline_months ?? body.deadline?.months, 6));
    if (months < 1 || months > MAX_MONTHS) return fail(`مدة التحكيم يجب أن تكون بين 1 و${MAX_MONTHS} شهرًا`, 400);
    const start = text(body.deadline_start || body.deadline?.start, 20) || today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return fail('تاريخ بدء سريان المدة غير صالح', 400);

    const id = uid();
    const caseNo = await nextCaseNo(env);
    const now = stamp();
    await env.DB.prepare(
      `INSERT INTO arb_cases
        (id, case_no, opened_at, request_date, subject, applicable_law, status, agreement_type, agreement_date,
         agreement_author, agreement_file_key, agreement_file_name, tribunal_type, secretary, deadline_months,
         deadline_start, deadline_due, award_locked, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        id,
        caseNo,
        text(body.request_date, 20) || today(),
        text(body.request_date, 20) || today(),
        subject,
        text(body.applicable_law, 200) || 'القانون اليمني',
        'قيد التداول',
        agreementType,
        text(agreement.date || body.agreement_date, 20),
        text(agreement.author || body.agreement_author, 200),
        agreementKey,
        text(agreement.file_name || body.agreement_file_name, 300),
        tribunalType,
        secretary,
        months,
        start,
        addMonths(start, months),
        0,
        user.id,
        now,
        now
      )
      .run();

    const insertParty = env.DB.prepare(
      `INSERT INTO arb_parties (id, case_id, side, sort_order, name, id_number, address, representative, phone, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    );
    for (const p of parties) {
      await insertParty
        .bind(uid(), id, p.side, p.sort_order, p.name, p.id_number, p.address, p.representative, p.phone, now)
        .run();
    }
    if (arbitrators.length) {
      await env.DB.prepare('UPDATE arb_cases SET arbitrators_json = ? WHERE id = ?')
        .bind(JSON.stringify(arbitrators), id)
        .run();
    }
    await auditArb(env, user, id, 'إنشاء ملف تحكيم', `${caseNo} — ${subject}`);
    const data = await loadCase(env, id);
    return ok(data, 201);
  }

  const caseId = seg[3];
  const row = await env.DB.prepare('SELECT * FROM arb_cases WHERE id = ?').bind(caseId).first();
  if (!row) return fail('ملف التحكيم غير موجود', 404);
  const resource = seg[4] || '';
  if (clerkScoped && resource && !['sessions', 'exhibits', 'print'].includes(resource)) {
    return fail('هذا الجزء من ملف التحكيم لمكتب التحكيم', 403);
  }
  const assignedIds = clerkScoped ? await assignedArbSessionIds(env, user.id) : null;
  if (clerkScoped && !resource && !(await clerkOwnsCase(env, user, caseId))) {
    return fail('هذا ملف التحكيم غير مكلّف به لحسابك', 403);
  }

  /* ---------------- الطباعة ---------------- */
  if (resource === 'print' && method === 'GET') {
    const kind = seg[5];
    const data = await loadCase(env, caseId);
    if (kind === 'case') return htmlResponse(await printCaseCover(env, data));
    if (kind === 'minutes') {
      const params = new URL(request.url).searchParams;
      const sessionId = params.get('session');
      const session = data.sessions.find((s) => s.id === sessionId) || data.sessions[data.sessions.length - 1];
      if (!session) return fail('أنشئ الجلسة أولًا ثم اطبع نموذج المحضر', 400);
      if (clerkScoped && !assignedIds?.has(session.id)) return fail('هذه الجلسة غير مكلّف بها', 403);
      const pages = normalizeMinutePages(params.get('pages'));
      /* بلا خيار في الرابط تُستخدم الترويسة المحفوظة مع الجلسة نفسها */
      const letterhead = normalizeMinuteLetterhead(params.get('letterhead') || session.minute_letterhead);
      return htmlResponse(await printMinutesTemplate(env, data, session, { pages, letterhead }));
    }
    if (kind === 'award-draft') return htmlResponse(await printAwardDraft(env, data));
    if (kind === 'award-final') return htmlResponse(await printAwardFinal(env, data));
    if (kind === 'delivery') return htmlResponse(await printDelivery(env, data));
    if (kind === 'deposit') return htmlResponse(await printDeposit(env, data));
    if (kind === 'exhibits') {
      const requested = String(new URL(request.url).searchParams.get('side') || '').toUpperCase();
      const side = requested === 'CL' || requested === 'RE' || requested === 'CO' ? requested : '';
      return htmlResponse(await printExhibitsIndex(env, data, { side }));
    }
    return fail('نوع الطباعة غير معروف', 404);
  }

  /* ---------------- حزمة القضية ---------------- */
  if (!resource && method === 'GET') {
    const data = await loadCase(env, caseId);
    if (clerkScoped) {
      /* أمين السر يرى جلسات تكليفه فقط داخل الملف */
      data.sessions = data.sessions.filter((s) => assignedIds.has(s.id));
      const allowed = new Set(data.sessions.map((s) => s.id));
      data.exhibits = data.exhibits.filter((x) => !x.session_id || allowed.has(x.session_id));
    }
    return ok(data);
  }

  /* ---------------- تعديل/حذف الملف ---------------- */
  if (!resource && (method === 'PATCH' || method === 'PUT')) {
    if (clerkScoped) return fail('تعديل ملف التحكيم لمكتب التحكيم', 403);
    if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (lockedFor(row, user)) return fail('الملف مقفل بعد إصدار الحكم الموقّع — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    const patch = [];
    const params = [];
    const set = (col, value) => {
      patch.push(`${col} = ?`);
      params.push(value);
    };
    if ('subject' in body) {
      const subject = text(body.subject, 1000);
      if (!subject) return fail('موضوع النزاع لا يكون فارغًا', 400);
      set('subject', subject);
    }
    if ('applicable_law' in body) set('applicable_law', text(body.applicable_law, 200) || 'القانون اليمني');
    if ('tribunal_type' in body) {
      set('tribunal_type', TRIBUNAL_TYPES.includes(String(body.tribunal_type)) ? String(body.tribunal_type) : row.tribunal_type);
    }
    if ('secretary' in body) set('secretary', text(body.secretary, 200));
    if ('agreement_type' in body) set('agreement_type', text(body.agreement_type, 200));
    if ('agreement_date' in body) set('agreement_date', text(body.agreement_date, 20));
    if ('agreement_author' in body) set('agreement_author', text(body.agreement_author, 200));
    if (body.agreement_file_key) {
      const problem = await fileStoredProblem(env, body.agreement_file_key, true);
      if (problem) return fail(problem, 400);
      set('agreement_file_key', text(body.agreement_file_key, 500));
      set('agreement_file_name', text(body.agreement_file_name, 300));
    }
    if ('deadline_months' in body) {
      const months = Math.round(num(body.deadline_months, row.deadline_months));
      if (months < 1 || months > MAX_MONTHS) return fail(`مدة التحكيم بين 1 و${MAX_MONTHS} شهرًا`, 400);
      set('deadline_months', months);
    }
    if ('deadline_start' in body) {
      const start = text(body.deadline_start, 20);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return fail('تاريخ بدء المدة غير صالح', 400);
      set('deadline_start', start);
    }
    if ('status' in body) {
      const status = String(body.status);
      if (!ARB_STATUS.includes(status)) return fail('حالة غير معروفة', 400);
      set('status', status);
    }
    // إعادة حساب تاريخ الانتهاء من القيم الجديدة
    const months = 'deadline_months' in body ? Math.round(num(body.deadline_months, row.deadline_months)) : Number(row.deadline_months);
    const start = 'deadline_start' in body ? text(body.deadline_start, 20) : row.deadline_start;
    set('deadline_due', addMonths(start, months));
    if ('arbitrators' in body) {
      const arbitrators = cleanArbitrators(body.arbitrators);
      set('arbitrators_json', JSON.stringify(arbitrators));
    }
    if (!patch.length) return fail('لا تغييرات في الطلب', 400);
    set('updated_at', stamp());
    params.push(caseId);
    await env.DB.prepare(`UPDATE arb_cases SET ${patch.join(', ')} WHERE id = ?`).bind(...params).run();
    await auditArb(env, user, caseId, 'تعديل ملف تحكيم', 'تحديث بيانات الملف');
    return ok(await loadCase(env, caseId));
  }

  if (!resource && method === 'DELETE') {
    if (clerkScoped) return fail('حذف ملفات التحكيم من عمل المكتب', 403);
    if (!perms.canDelete) return fail('لا تملك صلاحية الحذف', 403);
    await env.DB.prepare('DELETE FROM arb_exhibits WHERE case_id = ?').bind(caseId).run();
    await env.DB.prepare('DELETE FROM arb_sessions WHERE case_id = ?').bind(caseId).run();
    await env.DB.prepare('DELETE FROM arb_parties WHERE case_id = ?').bind(caseId).run();
    await env.DB.prepare('DELETE FROM arb_awards WHERE case_id = ?').bind(caseId).run();
    await env.DB.prepare('DELETE FROM arb_post_award WHERE case_id = ?').bind(caseId).run();
    await env.DB.prepare('DELETE FROM arb_cases WHERE id = ?').bind(caseId).run();
    await auditArb(env, user, caseId, 'حذف ملف تحكيم', row.case_no);
    return ok({ deleted: true });
  }

  if (resource === 'parties' && (method === 'PUT' || method === 'POST')) {
    if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (lockedFor(row, user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    const parties = cleanParties(body.items ?? body.parties);
    if (!parties.length) return fail('أضف طرفًا واحدًا على الأقل', 400);
    await env.DB.prepare('DELETE FROM arb_parties WHERE case_id = ?').bind(caseId).run();
    const now = stamp();
    for (const p of parties) {
      await env.DB.prepare(
        `INSERT INTO arb_parties (id, case_id, side, sort_order, name, id_number, address, representative, phone, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(uid(), caseId, p.side, p.sort_order, p.name, p.id_number, p.address, p.representative, p.phone, now)
        .run();
    }
    await auditArb(env, user, caseId, 'تعديل أطراف التحكيم', `${parties.length} طرف`);
    return ok(await loadCase(env, caseId));
  }

  if (resource === 'tribunal' && (method === 'PUT' || method === 'POST')) {
    if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (lockedFor(row, user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    const arbitrators = cleanArbitrators(body.arbitrators ?? body.items);
    const tribunalType = TRIBUNAL_TYPES.includes(String(body.tribunal_type)) ? String(body.tribunal_type) : row.tribunal_type;
    await env.DB.prepare('UPDATE arb_cases SET tribunal_type = ?, secretary = ?, arbitrators_json = ?, updated_at = ? WHERE id = ?')
      .bind(tribunalType, text(body.secretary ?? row.secretary, 200), JSON.stringify(arbitrators), stamp(), caseId)
      .run();
    await auditArb(env, user, caseId, 'تعديل هيئة التحكيم', `${arbitrators.length} عضو`);
    return ok(await loadCase(env, caseId));
  }

  /* ---------------- الجلسات ---------------- */
  if (resource === 'sessions') {
    const sessionId = seg[5] || '';

    if (method === 'GET') {
      const sessions = (await loadCase(env, caseId)).sessions;
      return ok({ sessions: clerkScoped ? sessions.filter((s) => assignedIds.has(s.id)) : sessions });
    }

    if (!sessionId && method === 'POST') {
      /* أمين السر ينشئ محضر جلسته كما في جلسات الفرز — التكليف يُثبت فور الإنشاء */
      if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(row, user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
      if (!row.agreement_file_key) {
        return fail('لا يمكن إنشاء جلسة قبل رفع وثيقة اتفاق التحكيم الموقّعة', 409);
      }
      const sessions = (
        await env.DB.prepare('SELECT * FROM arb_sessions WHERE case_id = ? ORDER BY seq ASC').bind(caseId).all()
      ).results || [];
      const last = sessions[sessions.length - 1];
      if (last && last.status !== 'archived_locked') {
        return fail(
          `يجب أرشفة ورفع نسخة المحضر الموقّع للجلسة ${last.seq} (${last.minute_no}) قبل إنشاء جلسة جديدة`,
          409
        );
      }
      const body = await request.json().catch(() => ({}));
      const seq = (sessions.reduce((m, s) => Math.max(m, Number(s.seq) || 0), 0) || 0) + 1;
      const id = uid();
      const now = stamp();
      const minuteNo = formatMinuteNo(row.case_no, seq);
      await env.DB.prepare(
        `INSERT INTO arb_sessions
          (id, case_id, seq, minute_no, session_date, session_time, place, attendees, decisions, tags, status,
           minute_letterhead, minute_court, minute_judge, minute_members,
           created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(
          id,
          caseId,
          seq,
          minuteNo,
          text(body.session_date || body.date, 20) || today(),
          text(body.session_time || body.time, 10),
          text(body.place, 300),
          text(body.attendees, 2000),
          text(body.decisions, 20000),
          text(body.tags, 1000),
          'draft',
          normalizeMinuteLetterhead(body.minute_letterhead ?? body.letterhead),
          text(body.minute_court, 200),
          text(body.minute_judge, 200),
          text(body.minute_members, 500),
          user.id,
          now,
          now
        )
        .run();
      if (row.status === 'قيد التداول') {
        await env.DB.prepare("UPDATE arb_cases SET status = 'قيد التداول', updated_at = ? WHERE id = ?").bind(now, caseId).run();
      }
      /* الجلسة الجديدة تُكلَّف لمن أنشأها من أمناء السر، وإلا مُنع من طباعتها وأرشفتها */
      if (clerkScoped) {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO arb_session_assignments (id, case_id, session_id, user_id, assigned_by, created_at)
           VALUES (?,?,?,?,?,?)`
        )
          .bind(uid(), caseId, id, user.id, user.id, now)
          .run();
      }
      await auditArb(env, user, caseId, 'إنشاء جلسة تحكيم', `${minuteNo}`);
      return ok(await loadCase(env, caseId), 201);
    }

    if (sessionId) {
      const session = await env.DB.prepare('SELECT * FROM arb_sessions WHERE id = ? AND case_id = ?')
        .bind(sessionId, caseId)
        .first();
      if (!session) return fail('الجلسة غير موجودة', 404);
      if (clerkScoped && !assignedIds.has(session.id)) return fail('هذه الجلسة غير مكلّف بها', 403);

      /* أرشفة المحضر الموقّع — القفل التسلسلي */
      if (seg[6] === 'archive' && method === 'POST') {
        if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
        if (lockedFor(row, user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
        if (session.status === 'archived_locked' && !isAdmin(user)) {
          return fail('هذا المحضر مؤرشف ومقفل — لا يمكن استبداله إلا بصلاحية مدير المكتب', 423);
        }
        const body = await request.json().catch(() => ({}));
        const expectedSeal = await signatureManifest(arbMinuteSignatureGroups(await loadCase(env, caseId)));
        /* الفحص والقفل والوسم في وحدة مشتركة مع التركات */
        const sealed = await archiveSignedMinute(env, {
          table: 'arb_sessions',
          exhibitsTable: 'arb_exhibits',
          sessionId,
          minuteNo: session.minute_no,
          body,
          user,
          expected: expectedSeal,
          now: stamp(),
          extraSet: "tags = COALESCE(NULLIF(?, ''), tags)",
          extraValues: [text(body.tags, 1000)],
        });
        if (!sealed.ok) return fail(sealed.error, sealed.status);
        await auditArb(env, user, caseId, 'أرشفة محضر جلسة', `${session.minute_no} — مقفل للقراءة فقط${sealed.note}`);
        if (user.role === 'clerk') {
          await notifyUpload(env, user, {
            title: `محضر تحكيم مؤرشف: ${session.minute_no}`,
            detail: `ملف ${row.case_no || ''} — جلسة ${session.session_date || ''}`,
            extraUserIds: [row.created_by],
          });
        }
        return ok(await loadCase(env, caseId));
      }

      if (method === 'PATCH' || method === 'PUT') {
        if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
        if (lockedFor(row, user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
        if (session.status === 'archived_locked') return fail('المحضر مؤرشف ومقفل — لا تعديل', 423);
        const body = await request.json().catch(() => ({}));
        const patch = [];
        const params = [];
        for (const [col, key, max] of [
          ['session_date', 'session_date', 20],
          ['session_time', 'session_time', 10],
          ['place', 'place', 300],
          ['attendees', 'attendees', 2000],
          ['decisions', 'decisions', 20000],
          ['tags', 'tags', 1000],
        ]) {
          if (key in body) {
            patch.push(`${col} = ?`);
            params.push(text(body[key], max));
          }
        }
        /* ترويسة المحضر تُعدّل للمسودة فقط؛ المحضر المؤرشف مقفول قبل هذا السطر */
        if ('minute_letterhead' in body || 'letterhead' in body) {
          patch.push('minute_letterhead = ?');
          params.push(normalizeMinuteLetterhead(body.minute_letterhead ?? body.letterhead));
        }
        /* بيانات القالب الرسمي تُعدّل مع المسودة فقط */
        for (const [key, column, max] of [
          ['minute_court', 'minute_court', 200],
          ['minute_judge', 'minute_judge', 200],
          ['minute_members', 'minute_members', 500],
        ]) {
          if (key in body) {
            patch.push(`${column} = ?`);
            params.push(text(body[key], max));
          }
        }
        if (!patch.length) return fail('لا تغييرات في الطلب', 400);
        patch.push('updated_at = ?');
        params.push(stamp(), sessionId);
        await env.DB.prepare(`UPDATE arb_sessions SET ${patch.join(', ')} WHERE id = ?`).bind(...params).run();
        await auditArb(env, user, caseId, 'تعديل جلسة تحكيم', session.minute_no);
        return ok(await loadCase(env, caseId));
      }

      if (method === 'DELETE') {
        if (clerkScoped) return fail('حذف جلسات التحكيم من عمل المكتب', 403);
        /* المحامي يملك التحرير وليس بالضرورة صلاحية الحذف العامة — إلغاء المسودة مسموح له */
        if (!canEditArb(perms) && !perms.canDelete) return fail('صلاحيتك للقراءة فقط — لا حذف', 403);
        if (lockedFor(row, user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
        if (session.status === 'archived_locked') {
          return fail('المحضر مؤرشف ومقفل — لا يُعدّل ولا يُحذف', 423);
        }
        const docs = await env.DB.prepare('SELECT COUNT(*) AS n FROM arb_exhibits WHERE session_id = ?')
          .bind(sessionId)
          .first();
        await env.DB.prepare('DELETE FROM arb_exhibits WHERE session_id = ?').bind(sessionId).run();
        await env.DB.prepare('DELETE FROM arb_sessions WHERE id = ?').bind(sessionId).run();
        await auditArb(
          env,
          user,
          caseId,
          'حذف مسودة جلسة تحكيم',
          `${session.minute_no} — ${session.session_date || 'بلا تاريخ'}${Number(docs?.n) ? ` — حُذف ${Number(docs.n)} مستندًا` : ''} — مسودة غير مؤرشفة`
        );
        return ok(await loadCase(env, caseId));
      }
    }
    return fail('مسار الجلسات غير معروف', 404);
  }

  /* ---------------- الحوافظ والمستندات ---------------- */
  if (resource === 'exhibits') {
    if (method === 'GET') {
      const exhibits = (await loadCase(env, caseId)).exhibits;
      return ok({ exhibits: clerkScoped ? exhibits.filter((x) => assignedIds.has(x.session_id)) : exhibits });
    }
    if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);

    if (method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const sessionId = text(body.session_id, 80);
      const session = await env.DB.prepare('SELECT * FROM arb_sessions WHERE id = ? AND case_id = ?')
        .bind(sessionId, caseId)
        .first();
      if (!session) return fail('اختر جلسة صحيحة — تُرقَّم المستندات داخل جلسة', 400);
      if (clerkScoped && !assignedIds.has(session.id)) return fail('هذه الجلسة غير مكلّف بها', 403);
      if (session.status === 'archived_locked' && !isAdmin(user)) {
        return fail('جلسة هذا المستند مؤرشفة ومقفلة — الإضافة لمدير المكتب فقط', 423);
      }
      const rawSide = String(body.side || '').toUpperCase();
      const side = rawSide === 'RE' ? 'RE' : rawSide === 'CO' ? 'CO' : 'CL';
      const folderNo = EXHIBIT_FOLDER[side];
      const docType = EXHIBIT_TYPES.includes(String(body.doc_type)) ? String(body.doc_type) : 'مذكرة';
      /* رفع جماعي: ملفات متعددة في طلب واحد، تُرقَّم بالتسلسل داخل الجلسة والطرف */
      const source = Array.isArray(body.items) && body.items.length ? body.items.slice(0, 30) : [body];
      const count = await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM arb_exhibits WHERE session_id = ? AND side = ?'
      )
        .bind(sessionId, side)
        .first();
      let docSeq = Number(count?.n || 0);
      /* رقم متسلسل داخل حافظة القضية كلها، لا داخل الجلسة وحدها */
      const folderCount = await env.DB.prepare(
        'SELECT COALESCE(MAX(folder_seq), 0) AS n FROM arb_exhibits WHERE case_id = ? AND folder_no = ?'
      )
        .bind(caseId, folderNo)
        .first();
      let folderSeq = Number(folderCount?.n || 0);
      /* إعادة الطلب بعد انقطاع: لا نُدرج ملفًا مرتبطًا بالجلسة والطرف مسبقًا */
      const incomingKeys = [...new Set(source.map((item) => text(item?.file_key, 500)).filter(Boolean))];
      const priorCodes = new Map();
      if (incomingKeys.length) {
        const marks = incomingKeys.map(() => '?').join(',');
        const prior = await env.DB.prepare(
          `SELECT file_key, ref_code FROM arb_exhibits WHERE session_id = ? AND side = ? AND file_key IN (${marks})`
        )
          .bind(sessionId, side, ...incomingKeys)
          .all();
        for (const r of prior.results || []) priorCodes.set(r.file_key, r.ref_code);
      }
      const fresh = source.filter((item) => !priorCodes.has(text(item?.file_key, 500)));
      if (fresh.length === 0) {
        const codes = [...priorCodes.values()];
        return ok(
          { ...(await loadCase(env, caseId)), created: codes.length === 1 ? codes[0] : codes, created_codes: codes, deduped: true },
          200
        );
      }
      /* التحقق من كل عناصر الدفعة أولًا — لا إدراج قبل اكتمال الصحة */
      const now = stamp();
      const rowsToInsert = [];
      for (const item of fresh) {
        const title = text(item?.title, 300);
        if (!title) return fail('عنوان كل مستند مطلوب', 400);
        const problem = await fileStoredProblem(env, item?.file_key, true);
        if (problem) return fail(`${title}: ${problem}`, 400);
        docSeq += 1;
        folderSeq += 1;
        rowsToInsert.push({
          id: uid(),
          title,
          refCode: formatExhibitCode(row.case_no, session.seq, side, docSeq),
          docSeq,
          folderNo,
          folderSeq,
          description: text(item?.description ?? body.description, 3000),
          docType: EXHIBIT_TYPES.includes(String(item?.doc_type)) ? String(item.doc_type) : docType,
          minutePage: text(item?.minute_page ?? body.minute_page, 40),
          fileKey: text(item?.file_key, 500),
          fileName: text(item?.file_name, 300),
          mime: text(item?.mime, 120) || 'application/pdf',
          size: Math.min(num(item?.size, 0), 25 * 1024 * 1024),
          submittedAt: text(item?.submitted_at ?? body.submitted_at, 20) || session.session_date || today(),
        });
      }
      /* الإدراج في معاملة واحدة: إما تُحفظ الدفعة كاملة أو تتراجع كلها */
      const statements = rowsToInsert.map((r) =>
        env.DB.prepare(
          `INSERT INTO arb_exhibits
            (id, case_id, session_id, session_seq, ref_code, side, folder_no, folder_seq, doc_seq, title, description, doc_type,
             minute_page, file_key, file_name, mime, size, locked, submitted_at, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).bind(
          r.id,
          caseId,
          sessionId,
          session.seq,
          r.refCode,
          side,
          r.folderNo,
          r.folderSeq,
          r.docSeq,
          r.title,
          r.description,
          r.docType,
          r.minutePage,
          r.fileKey,
          r.fileName,
          r.mime,
          r.size,
          session.status === 'archived_locked' ? 1 : 0,
          r.submittedAt,
          user.id,
          now
        )
      );
      try {
        await runInsertBatch(env, statements, { table: 'arb_exhibits', ids: rowsToInsert.map((r) => r.id) });
      } catch (e) {
        await deleteOrphanUploads(env, rowsToInsert.map((r) => r.fileKey));
        return fail(`تعذّر إدراج الدفعة كاملة — لم يُحفظ أي مستند: ${e?.message || e}`, 500);
      }
      const created = rowsToInsert.map((r) => r.refCode);
      for (const r of rowsToInsert) {
        await auditArb(env, user, caseId, 'إضافة مستند جلسة', `${r.refCode} — ${r.title}`);
      }
      const data = await loadCase(env, caseId);
      const allCodes = [...priorCodes.values(), ...created];
      return ok(
        {
          ...data,
          created: allCodes.length === 1 ? allCodes[0] : allCodes,
          created_codes: allCodes,
          ...(priorCodes.size ? { deduped: true } : {}),
        },
        201
      );
    }

    const exhibitId = seg[5];
    if (exhibitId && method === 'DELETE') {
      const exhibit = await env.DB.prepare('SELECT * FROM arb_exhibits WHERE id = ? AND case_id = ?')
        .bind(exhibitId, caseId)
        .first();
      if (!exhibit) return fail('المستند غير موجود', 404);
      if (exhibit.locked && !isAdmin(user)) return fail('المستند مؤرشف ومقفل — الحذف لمدير المكتب فقط', 423);
      if (!perms.canDelete && !isAdmin(user)) return fail('لا تملك صلاحية الحذف', 403);
      await env.DB.prepare('DELETE FROM arb_exhibits WHERE id = ?').bind(exhibitId).run();
      await auditArb(env, user, caseId, 'حذف مستند جلسة', exhibit.ref_code);
      return ok(await loadCase(env, caseId));
    }
    return fail('مسار المستندات غير معروف', 404);
  }

  /* ---------------- محرك الحكم ---------------- */
  if (resource === 'award') {
    const action = seg[5] || '';
    const data = await loadCase(env, caseId);

    if (method === 'GET') {
      const snapshot = data.award?.snapshot || null;
      const draft = buildSnapshot(data);
      return ok({ award: data.award, snapshot, draft, rules: data.rules });
    }

    if (action === 'generate' && method === 'POST') {
      if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(row, user)) return fail('الحكم مقفل — التعديل لمدير المكتب فقط', 423);
      if (!row.agreement_file_key) return fail('وثيقة اتفاق التحكيم غير مرفوعة', 409);
      const blocked = data.sessions.filter((s) => s.status !== 'archived_locked');
      if (blocked.length) {
        return fail(`أرشف المحاضر الموقّعة أولًا — الجلسة ${blocked[0].seq} (${blocked[0].minute_no}) غير مؤرشفة`, 409);
      }
      if (!data.sessions.length) return fail('لا يمكن توليد الحكم قبل انعقاد وأرشفة جلسة واحدة على الأقل', 409);
      const snapshot = buildSnapshot(data);
      const now = stamp();
      const existing = data.award;
      if (existing) {
        await env.DB.prepare(
          'UPDATE arb_awards SET snapshot_json = ?, award_no = ?, updated_at = ? WHERE case_id = ?'
        )
          .bind(JSON.stringify(snapshot), snapshot.award_no, now, caseId)
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO arb_awards (id, case_id, award_no, status, snapshot_json, reasons, operative, locked, created_by, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`
        )
          .bind(uid(), caseId, snapshot.award_no, 'draft', JSON.stringify(snapshot), '', '', 0, user.id, now, now)
          .run();
      }
      await env.DB.prepare("UPDATE arb_cases SET status = 'محجوز للحكم', updated_at = ? WHERE id = ?").bind(now, caseId).run();
      await auditArb(env, user, caseId, 'توليد مسودة الحكم', snapshot.award_no);
      return ok(await loadCase(env, caseId));
    }

    if (action === 'issue' && method === 'POST') {
      if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(row, user)) return fail('الحكم مقفل — التعديل لمدير المكتب فقط', 423);
      const award = data.award;
      if (!award) return fail('ولّد مسودة الحكم أولًا', 409);
      if (!String(award.reasons || '').trim() || !String(award.operative || '').trim()) {
        return fail('أدخل «الأسباب والحيثيات» و«منطوق الحكم» قبل الإصدار النهائي', 400);
      }
      const now = stamp();
      await env.DB.prepare("UPDATE arb_awards SET status = 'issued', issued_at = ?, updated_at = ? WHERE case_id = ?")
        .bind(today(), now, caseId)
        .run();
      await env.DB.prepare("UPDATE arb_cases SET status = 'حكم قطعي صادر', updated_at = ? WHERE id = ?").bind(now, caseId).run();
      await auditArb(env, user, caseId, 'إصدار حكم التحكيم', award.award_no || `${row.case_no}-AWD`);
      return ok(await loadCase(env, caseId));
    }

    if (action === 'sign' && method === 'POST') {
      if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(row, user)) return fail('الحكم مقفل — التعديل لمدير المكتب فقط', 423);
      const body = await request.json().catch(() => ({}));
      const problem = await fileStoredProblem(env, body.file_key, true);
      if (problem) return fail(`نسخة الحكم الموقّعة إلزامية — ${problem}`, 400);
      const award = data.award;
      if (!award) return fail('لا يوجد حكم لإقفاله', 409);
      if (award.status !== 'issued' && !isAdmin(user)) return fail('أصدر الحكم النهائي قبل رفع النسخة الموقّعة', 409);
      const now = stamp();
      await env.DB.prepare(
        `UPDATE arb_awards SET status = 'signed', signed_file_key = ?, signed_file_name = ?, signed_at = ?,
           locked = 1, updated_at = ? WHERE case_id = ?`
      )
        .bind(text(body.file_key, 500), text(body.file_name, 300), now, now, caseId)
        .run();
      await env.DB.prepare("UPDATE arb_cases SET status = 'حكم قطعي صادر', award_locked = 1, updated_at = ? WHERE id = ?")
        .bind(now, caseId)
        .run();
      await auditArb(env, user, caseId, 'إقفال القضية بالحكم الموقّع', award.award_no);
      return ok(await loadCase(env, caseId));
    }

    if (method === 'PUT' || method === 'POST') {
      if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(row, user)) return fail('الحكم مقفل — التعديل لمدير المكتب فقط', 423);
      const body = await request.json().catch(() => ({}));
      const award = data.award;
      if (!award) return fail('ولّد مسودة الحكم أولًا', 409);
      const reasons = 'reasons' in body ? text(body.reasons, 60000) : award.reasons || '';
      const operative = 'operative' in body ? text(body.operative, 60000) : award.operative || '';
      await env.DB.prepare('UPDATE arb_awards SET reasons = ?, operative = ?, updated_at = ? WHERE case_id = ?')
        .bind(reasons, operative, stamp(), caseId)
        .run();
      await auditArb(env, user, caseId, 'حفظ مسودة الحكم', 'تحديث الحيثيات/المنطوق');
      return ok(await loadCase(env, caseId));
    }
    return fail('مسار الحكم غير معروف', 404);
  }

  /* ---------------- سجل التسليم والإيداع ---------------- */
  if (resource === 'post-award') {
    const action = seg[5] || '';
    if (method === 'GET') {
      const data = await loadCase(env, caseId);
      return ok({ postAward: data.postAward, award: data.award });
    }
    if (!canEditArb(perms)) return fail('صلاحيتك للقراءة فقط', 403);

    if (action === 'delivery' && method === 'POST') {
      const award = await env.DB.prepare('SELECT status, locked FROM arb_awards WHERE case_id = ?').bind(caseId).first();
      if (!award || award.status !== 'signed') return fail('ارفع نسخة الحكم الموقّعة وأقفل القضية أولًا', 409);
      const body = await request.json().catch(() => ({}));
      const deliveredAt = text(body.delivered_at, 20);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveredAt)) return fail('تاريخ التسليم الفعلي مطلوب بصيغة صحيحة', 400);
      const problem = await fileStoredProblem(env, body.receipt_key, true);
      if (problem) return fail(`سند الاستلام الموقّع إلزامي — ${problem}`, 400);
      const deadline = annulmentDeadline(deliveredAt);
      const now = stamp();
      const existing = await env.DB.prepare('SELECT case_id FROM arb_post_award WHERE case_id = ?').bind(caseId).first();
      if (existing) {
        await env.DB.prepare(
          `UPDATE arb_post_award SET delivered_at = ?, delivery_receipt_key = ?, delivery_receipt_name = ?,
             delivery_notes = ?, annulment_deadline = ?, updated_at = ? WHERE case_id = ?`
        )
          .bind(deliveredAt, text(body.receipt_key, 500), text(body.receipt_name, 300), text(body.notes, 3000), deadline, now, caseId)
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO arb_post_award (case_id, delivered_at, delivery_receipt_key, delivery_receipt_name, delivery_notes,
             annulment_deadline, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`
        )
          .bind(caseId, deliveredAt, text(body.receipt_key, 500), text(body.receipt_name, 300), text(body.notes, 3000), deadline, now, now)
          .run();
      }
      await auditArb(env, user, caseId, 'تسليم الحكم للأطراف', `تاريخ التسليم ${deliveredAt} — مهلة البطلان حتى ${deadline}`);
      return ok(await loadCase(env, caseId));
    }

    if (action === 'deposit' && method === 'POST') {
      const award = await env.DB.prepare('SELECT status FROM arb_awards WHERE case_id = ?').bind(caseId).first();
      if (!award || award.status !== 'signed') return fail('لا يُودَع الحكم قبل رفع النسخة الموقّعة', 409);
      const post = await env.DB.prepare('SELECT * FROM arb_post_award WHERE case_id = ?').bind(caseId).first();
      if (!post?.delivered_at) return fail('سجّل تسليم الحكم للأطراف أولًا', 409);
      const body = await request.json().catch(() => ({}));
      const filedAt = text(body.filed_at, 20);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(filedAt)) return fail('تاريخ الإيداع مطلوب', 400);
      const filingNo = text(body.filing_no, 120);
      if (!filingNo) return fail('رقم قيد الإيداع مطلوب', 400);
      const problem = await fileStoredProblem(env, body.receipt_key, true);
      if (problem) return fail(`سند استلام المحكمة إلزامي — ${problem}`, 400);
      const finalStatus = body.final_status === 'طُعن فيه بالبطلان' ? 'طُعن فيه بالبطلان' : 'محصّن';
      const now = stamp();
      await env.DB.prepare(
        `UPDATE arb_post_award SET filed_at = ?, filing_no = ?, deposit_court = ?, deposit_receipt_key = ?,
           deposit_receipt_name = ?, final_status = ?, updated_at = ? WHERE case_id = ?`
      )
        .bind(
          filedAt,
          filingNo,
          text(body.court, 300),
          text(body.receipt_key, 500),
          text(body.receipt_name, 300),
          finalStatus,
          now,
          caseId
        )
        .run();
      await env.DB.prepare("UPDATE arb_cases SET status = 'مودع بالمحكمة', updated_at = ? WHERE id = ?").bind(now, caseId).run();
      await auditArb(env, user, caseId, 'إيداع الحكم بمحكمة الاستئناف', `قيد ${filingNo} — ${finalStatus}`);
      return ok(await loadCase(env, caseId));
    }
    return fail('مسار سجل ما بعد الحكم غير معروف', 404);
  }

  return fail('مسار التحكيم غير معروف', 404);
}
