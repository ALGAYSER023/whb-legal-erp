/**
 * منظومة قضايا القسمة والتركات المستقلة — قلب الخادم.
 *
 * عزل تام عن قضايا المكتب العادية: تسعة جداول مستقلة
 * (est_cases, est_experts, est_heirs, est_assets, est_liabilities,
 *  est_survey_data, est_sessions, est_exhibits, est_distributions)
 * وملفاتها تمر عبر نفس مخزن FILES المشفّر، ولا تُفتح إلا لمن يملك وحدة
 * «المواريث»، مع بوابة ميدانية مستقلة للعدول والمهندس المساحي.
 *
 * كل المطبوعات تُبنى من ترويسة المكتب الديناميكية (office_settings + license)
 * ولا يوجد أي اسم مكتب ثابت في هذا الملف.
 */

import { computeFarz } from './farz.js';
import { buildEstatePdf } from './pdf-estate.js';
import { buildFieldReportPdf } from './pdf-field-report.js';
import { SIGNER_CAPACITIES, capacityGap, caseCapacityText, capacityBlockMessage } from '../shared/signer-capacity.js';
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
import { addDays, addMonths, daysLeftBetween } from './arb-engine.js';
import { LAND_UNITS, toSquareMeters } from '../shared/land-units.js';
import { toArabicDigits, toLatinDigits } from './arabic-number.js';

/** رقم سند استلام عربي: ق-EST-٢٠٢٦-٠٠١/١ */
function receiptNoFor(caseNo, id) {
  const base = toArabicDigits(toLatinDigits(caseNo || ''));
  const tail = id ? `/${toArabicDigits(toLatinDigits(String(id).replace(/\D/g, '').slice(0, 4) || '1'))}` : '';
  return `ق-${base}${tail}`;
}

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const today = () => stamp().slice(0, 10);
const text = (v, max = 500) => String(v ?? '').trim().slice(0, max);
/* R2ObjectBody وبديله المحلي: بعض المخازن تعيد body فقط بلا arrayBuffer */
const objectBytes = async (object) =>
  new Uint8Array(
    object.arrayBuffer ? await object.arrayBuffer() : await new Response(object.body).arrayBuffer()
  );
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

export const EST_STATUS = ['قيد الحصر', 'قيد النظر', 'قيد القسمة', 'منتهي'];
export const COMMISSION_TYPES = ['قضائي', 'رضائي'];
export const EXPERT_ROLES = ['قسّام', 'عدل', 'مهندس مساح', 'أمين سر', 'مسؤول مالي'];
export const ASSET_KINDS = ['عقار', 'منقول', 'رصيد بنكي', 'أسهم'];
export const LIABILITY_KINDS = ['دين للورثة', 'دين للغير', 'مصاريف تجهيز', 'وصية نافذة', 'أتعاب قسامين', 'أتعاب عدول', 'أتعاب مهندس'];
export const PROOF_TYPES = ['انحصار وراثة رسمي', 'قرار إحالة من المحكمة', 'اتفاق تحكيم وقسمة رضائي'];
export const EXHIBIT_TYPES = ['بصيرة', 'صك', 'هوية', 'وكالة', 'تقرير مسح', 'كروكي', 'أخرى'];
export const DISTRIBUTION_KINDS = ['tarkeaz', 'farz', 'delivery'];
export const DISTRIBUTION_LABELS = { tarkeaz: 'تراكيز القسمة', farz: 'فروز القسمة', delivery: 'استمارة تسليم الفروز' };

/** وحدات القياس اليمنية المرجعية — مصدرها المشترك مع الجوال */
export const SURVEY_UNITS = {
  ...Object.fromEntries(LAND_UNITS.map((item) => [item.unit, item.factor])),
  // «الحبل» في محاضر القسمة اليمنية = القصبة الهادوي
  'حبل': 29.16,
  // الجزاف: ثمن إجمالي بلا مساحة مقاسة (أعراض ومساقي وملحقات)
  'جزاف': 0,
};

export const LUMP_UNIT = 'جزاف';

/** مهلة الاعتراض على تقرير الخبير المساحي (يومًا من تاريخ التقرير) */
export const SURVEY_OBJECTION_DAYS = 14;
/** سن الرشد لتنبيه بلوغ القصر */
export const MINOR_MAJORITY_AGE = 18;
/** نافذة تنبيهات المهل (يومًا) */
export const DEADLINE_ALERT_WINDOW_DAYS = 60;

/* ------------------------------------------------------------------ */
/* دوال نقية قابلة للاختبار                                            */
/* ------------------------------------------------------------------ */

/** EST-2026-001 */
export function formatCaseNo(year, seq) {
  return `EST-${year}-${String(seq).padStart(3, '0')}`;
}

/** EST-2026-001-MIN-1 */
export function formatMinuteNo(caseNo, seq) {
  return `${caseNo}-MIN-${Number(seq) || 1}`;
}

/** EST-2026-001-MIN-1-H1-01 */
export function formatExhibitCode(minuteNo, heirSeq, seq) {
  return `${minuteNo}-H${Number(heirSeq) || 1}-${String(seq).padStart(2, '0')}`;
}

/** تحويل المساحة إلى متر مربع حسب الوحدة اليمنية */
export function areaToSqm(area, unit) {
  if (unit === LUMP_UNIT) return 0;
  const factor = SURVEY_UNITS[unit] || 1;
  return Number((num(area) * factor).toFixed(4));
}

/** تحويل متر مربع إلى وحدة يمنية */
export function areaFromSqm(sqm, unit) {
  if (unit === LUMP_UNIT) return 0;
  const factor = SURVEY_UNITS[unit] || 1;
  return Number((num(sqm) / factor).toFixed(4));
}

export function addYears(isoDate, years) {
  const base = String(isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return null;
  const d = new Date(`${base}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCFullYear(d.getUTCFullYear() + Number(years || 0));
  return d.toISOString().slice(0, 10);
}

/** مهلة الاعتراض على تقرير المسح */
export function surveyObjectionDue(surveyDate) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(surveyDate || '')) ? addDays(surveyDate, SURVEY_OBJECTION_DAYS) : null;
}

/** تاريخ بلوغ القاصر سن الرشد */
export function majorityDate(birthDate) {
  return addYears(birthDate, MINOR_MAJORITY_AGE);
}

const RELATION_GROUPS = {
  maternalBrother: 'maternal',
  maternalSister: 'maternal',
  nephew: 'uncle',
};

const relationKey = (relation) => RELATION_GROUPS[relation] || relation;

const gcdInt = (a, b) => (b ? gcdInt(b, a % b) : Math.abs(a || 0));
const lcmInt = (a, b) => (a && b ? (a * b) / (gcdInt(a, b) || 1) : a || b || 0);
const reduceFrac = ({ n, d }) => {
  const g = gcdInt(n, d) || 1;
  return { n: n / g, d: d / g };
};

/** كسر دقيق {بسط، مقام} من نصه «بسط/مقام» — لا من النسبة المقربة */
const fracFromText = (fractionText) => {
  const raw = String(fractionText || '');
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(raw);
  if (m && Number(m[2]) && Number(m[1])) return reduceFrac({ n: Number(m[1]), d: Number(m[2]) });
  /* نصوص الكسر الصحيح تأتي «1» لا «1/1» (وارث وحيد في مسألة فرعية) */
  if (/^\s*\d+\s*$/.test(raw) && Number(raw) > 0) return { n: Number(raw), d: 1 };
  return null;
};

const mulFrac = (a, b) => (a && b ? reduceFrac({ n: a.n * b.n, d: a.d * b.d }) : null);
const fracValue = (f) => (f ? f.n / f.d : 0);

const hasSubHeirs = (h) => Array.isArray(h?.sub_heirs) && h.sub_heirs.some((s) => text(s?.name));

/**
 * التوزيع الشرعي الكامل: فروض/عصبات/حجب + المناسخات المتكررة + الأنصبة
 * المالية والمساحية لكل وارث. كل الحساب بكسر دقيق داخل computeFarz.
 *
 * @returns {{farz:any, rows:any[], totals:any, valid:boolean, notes:string[], warnings:string[]}}
 */
export function computeEstateShares({ heirs = [], school = 'shafii', assets = [], liabilities = [], grossValue = 0, depth = 0 } = {}) {
  const prepared = (heirs || [])
    .filter((h) => text(h?.name))
    .map((h) =>
      h.status === 'متوفى' && hasSubHeirs(h) ? { ...h, status: 'حي', original_status: 'متوفى' } : h
    );

  const farz = computeFarz(prepared, { school });
  const rowByKey = new Map((farz.rows || []).map((r) => [r.key, r]));

  const grossAssets = (assets || []).reduce((sum, a) => sum + num(a.value), 0);
  const gross = grossAssets > 0 ? grossAssets : num(grossValue);
  const debts = (liabilities || []).reduce((sum, l) => sum + num(l.amount), 0);
  const net = Math.max(0, Number((gross - debts).toFixed(2)));

  const totalArea = (assets || []).reduce(
    (sum, a) => sum + (a.area_sqm != null ? num(a.area_sqm) : areaToSqm(a.area, a.unit)),
    0
  );

  const notes = [...(farz.notes || [])];
  const warnings = [...(farz.warnings || [])];
  const rows = [];
  /* وفيات قبل القسمة: كل متوفى وورثته، لبيان تصحيح المسألة الجامع */
  const manasikh = [];

  for (const h of prepared) {
    const row = rowByKey.get(relationKey(h.relation));
    if (!row) {
      rows.push({
        heir_id: h.id || null,
        heir_seq: h.heir_seq || null,
        name: h.name,
        relation: h.relation,
        percent: 0,
        fraction: '0',
        amount: 0,
        area_sqm: 0,
        basis: 'محجوب أو لا نصيب له',
        members: 1,
        via: '',
      });
      continue;
    }
    const members = Math.max(1, Number(row.count) || 1);
    /* كسر السهم الدقيق من نص الكسر (لا النسبة المقربة) — أساس تصحيح المسألة والمناسخات */
    const groupFrac = fracFromText(row.fractionText);
    const frac = groupFrac ? reduceFrac({ n: groupFrac.n, d: groupFrac.d * members }) : null;
    /* النسبة والمبلغ والمساحة من الكسر إن توفّر، وإلا من النسبة المحفوظة */
    const percent = frac ? fracValue(frac) * 100 : row.percent / members;
    rows.push({
      heir_id: h.id || null,
      _frac: frac,
      heir_seq: h.heir_seq || null,
      name: h.name,
      relation: h.relation,
      percent: Number(percent.toFixed(6)),
      fraction: row.fractionText && members === 1 ? row.fractionText : `${row.fractionText}/${members}`,
      amount: Number(((net * percent) / 100).toFixed(2)),
      area_sqm: Number(((totalArea * percent) / 100).toFixed(4)),
      basis: row.basis,
      members,
      via: '',
    });
  }

  /* المناسخات: نصيب الوارث المتوفى ينتقل إلى ورثته هو، تكرارًا */
  if (depth < 4) {
    const next = [];
    for (const row of rows) {
      const source = prepared.find((h) => h.id && h.id === row.heir_id) || prepared.find((h) => h.name === row.name);
      if (source && source.original_status === 'متوفى' && hasSubHeirs(source) && row.percent > 0) {
        const sub = computeEstateShares({
          heirs: source.sub_heirs,
          school,
          assets: [],
          liabilities: [],
          grossValue: row.amount,
          depth: depth + 1,
        });
        const inherit = sub.rows.filter((sr) => sr.percent > 0);
        manasikh.push({
          name: source.name,
          base_share: Number(
            ((row._frac ? fracValue(row._frac) : row.percent / 100) * (Number(farz.base) || 0)).toFixed(2)
          ),
          heirs: inherit.map((sr) => sr.name),
        });
        for (const sr of inherit) {
          /* الكسر الدقيق لوارث المناسخة = كسر الميت × كسر وارثه، ومنه تُحسب
             النسبة والمبلغ والمساحة — بدل ضرب نسبتين مقربتين */
          /* وارث المناسخة الوحيد يأخذ الكل: كسره 1/1 إن لم يورّث كسراً صريحاً */
          const subFrac = sr._frac || (Math.abs(sr.percent - 100) < 1e-6 ? { n: 1, d: 1 } : null);
          const frac = mulFrac(row._frac, subFrac);
          const fraction = frac
            ? Number(fracValue(frac).toFixed(12))
            : Number(((row.percent / 100) * (sr.percent / 100)).toFixed(12));
          next.push({
            ...sr,
            heir_id: null,
            _frac: frac,
            name: sr.name,
            percent: Number((fraction * 100).toFixed(6)),
            amount: Number((net * fraction).toFixed(2)),
            area_sqm: Number((totalArea * fraction).toFixed(4)),
            via: `مناسخة ${source.name}`,
          });
        }
        notes.push(`مناسخة: نصيب «${source.name}» (${row.percent.toFixed(2)}%) انتقل إلى ${inherit.length} من ورثته.`);
      } else {
        next.push(row);
      }
    }
    rows.length = 0;
    rows.push(...next);
  }

  const totalPercent = Number(rows.reduce((sum, r) => sum + r.percent, 0).toFixed(4));
  const valid = rows.some((r) => r.percent > 0) && Math.abs(totalPercent - 100) < 0.05;
  if (rows.some((r) => r.percent > 0) && !valid) {
    warnings.push(`مجموع الأنصبة ${totalPercent}% — يجب أن يكتمل التوزيع 100% قبل الحفظ أو الطباعة.`);
  }

  /* تصحيح المسألة الجامع: أصل المسألة هو مقام مشترك للفروض الأصلية فقط،
     فإذا انضم نصيب متوفى قسمة على ورثته احتُج إلى مقام يجمعهما (الجامع).
     في المثال الشائع: أصل ٢٤، لابن مات ٢٠ سهماً بين ٢ (زوجة وابن) ⇒ الجامع ٤٨. */
  const originalBase = Number(farz.base) || 0;
  const denominators = rows.filter((r) => r._frac && r.percent > 0).map((r) => r._frac.d);
  let sharesTotal = denominators.length ? denominators.reduce((total, d) => lcmInt(total, d), 1) : originalBase;
  /* حماية من مقامات شاذة تفرخ أسهماً بلا حد */
  if (!(sharesTotal > 0) || sharesTotal > 1000000) sharesTotal = originalBase;
  let sharesComplete = sharesTotal > 0 && Math.abs(totalPercent - 100) < 0.05;
  for (const row of rows) {
    if (!(row.percent > 0) || !sharesTotal) {
      row.share = null;
      continue;
    }
    /* الأسهم من الكسر الدقيق (بسط/مقام) — لا من النسبة المقربة،
       وإلا صار نصف السهم في المناسخات سهماً كاملاً (مثلًا 17.5 ← 18). */
    const exact = row._frac
      ? (row._frac.n * sharesTotal) / row._frac.d
      : (row.percent * sharesTotal) / 100;
    const rounded = Math.round(exact);
    /* الكسر الدقيق يُقبل بفرق عائم ضئيل، والمسار الاحتياطي (بلا كسر) بنسبة محفوظة بمقام ٦ */
    row.share = Math.abs(exact - rounded) < (row._frac ? 1e-6 : 1e-3) ? rounded : null;
    if (row.share === null) sharesComplete = false;
  }
  if (depth === 0) for (const row of rows) delete row._frac;

  return {
    school: farz.school,
    school_label: farz.school_label,
    base: farz.base,
    rows,
    totals: {
      gross: Number(gross.toFixed(2)),
      debts: Number(debts.toFixed(2)),
      net,
      shares_total: sharesTotal || null,
      shares_original: originalBase || null,
      shares_corrected: Boolean(sharesTotal && originalBase && sharesTotal !== originalBase),
      shares_complete: sharesComplete,
      share_value: sharesTotal ? Number((net / sharesTotal).toFixed(2)) : null,
      manasikh,
      area_sqm: Number(totalArea.toFixed(4)),
      area_by_unit: Object.fromEntries(
        Object.keys(SURVEY_UNITS).map((unit) => [unit, areaFromSqm(totalArea, unit)])
      ),
    },
    totalPercent,
    valid,
    notes,
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* المخطط — إنشاء آمن وتوسعة أعمدة                                      */
/* ------------------------------------------------------------------ */
const EST_TABLES = [
  `CREATE TABLE IF NOT EXISTS est_cases (
    id TEXT PRIMARY KEY,
    case_no TEXT NOT NULL UNIQUE,
    opened_at TEXT NOT NULL,
    request_date TEXT,
    subject TEXT NOT NULL,
    legal_ref TEXT,
    cluster_json TEXT NOT NULL DEFAULT '[]',
    commission_type TEXT NOT NULL DEFAULT 'رضائي',
    commission_file_key TEXT,
    commission_file_name TEXT,
    deceased_name TEXT NOT NULL,
    deceased_death_date TEXT,
    deceased_cert_no TEXT,
    deceased_national_id TEXT,
    proof_type TEXT,
    proof_date TEXT,
    proof_source TEXT,
    proof_file_key TEXT,
    proof_file_name TEXT,
    secretary TEXT,
    finance_officer TEXT,
    objection_filed_at TEXT,
    draft_preamble TEXT,
    draft_facts TEXT,
    draft_concentration TEXT,
    draft_distribution TEXT,
    school TEXT NOT NULL DEFAULT 'shafii',
    status TEXT NOT NULL DEFAULT 'قيد الحصر',
    final_locked INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_experts (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    role TEXT NOT NULL,
    name TEXT NOT NULL,
    selection_party TEXT,
    id_number TEXT,
    phone TEXT,
    username TEXT,
    password_hash TEXT,
    mobile_access INTEGER NOT NULL DEFAULT 0,
    field_token_hash TEXT,
    field_token_expires TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_heirs (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    heir_seq INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    gender TEXT NOT NULL DEFAULT 'ذكر',
    relation TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'حي',
    birth_date TEXT,
    death_date TEXT,
    guardian TEXT,
    guardian_relation TEXT,
    guardian_phone TEXT,
    guardian_document_id TEXT,
    sub_heirs_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_assets (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'عقار',
    origin TEXT NOT NULL DEFAULT 'إرث',
    title TEXT NOT NULL,
    location TEXT,
    boundary_north TEXT,
    boundary_south TEXT,
    boundary_east TEXT,
    boundary_west TEXT,
    deed_no TEXT,
    area REAL NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'متر مربع',
    area_sqm REAL NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL DEFAULT 0,
    plot_no TEXT,
    value REAL NOT NULL DEFAULT 0,
    photos_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_liabilities (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    beneficiary TEXT,
    due_date TEXT,
    payment_method TEXT NOT NULL DEFAULT 'على الورثة كلٌّ بقدر نصيبه',
    receipt_no TEXT,
    receipt_file_key TEXT,
    receipt_file_name TEXT,
    notes TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_survey_data (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    asset_id TEXT NOT NULL UNIQUE,
    method TEXT NOT NULL DEFAULT 'رقمي',
    area REAL NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'متر مربع',
    area_sqm REAL NOT NULL DEFAULT 0,
    value REAL NOT NULL DEFAULT 0,
    surveyor TEXT,
    survey_date TEXT,
    report_file_key TEXT,
    report_file_name TEXT,
    map_file_key TEXT,
    map_file_name TEXT,
    objection_status TEXT NOT NULL DEFAULT 'none',
    notes TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_sessions (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 1,
    minute_no TEXT NOT NULL,
    session_date TEXT,
    session_time TEXT,
    place TEXT,
    attendees TEXT,
    decisions TEXT,
    next_date TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    minutes_file_key TEXT,
    minutes_file_name TEXT,
    archived_at TEXT,
    archived_by TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_exhibits (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    session_seq INTEGER NOT NULL DEFAULT 1,
    heir_id TEXT,
    heir_seq INTEGER,
    ref_code TEXT NOT NULL UNIQUE,
    doc_type TEXT NOT NULL DEFAULT 'بصيرة',
    minute_page TEXT,
    title TEXT NOT NULL,
    description TEXT,
    file_key TEXT,
    file_name TEXT,
    mime TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    locked INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS est_distributions (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'draft',
    signed_file_key TEXT,
    signed_file_name TEXT,
    signed_at TEXT,
    signed_by TEXT,
    court_name TEXT,
    court_reg_no TEXT,
    locked INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(case_id, kind)
  )`,
];

const EST_INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_est_experts_case ON est_experts(case_id)',
  'CREATE INDEX IF NOT EXISTS idx_est_heirs_case ON est_heirs(case_id, heir_seq)',
  'CREATE INDEX IF NOT EXISTS idx_est_assets_case ON est_assets(case_id, sort_order)',
  'CREATE INDEX IF NOT EXISTS idx_est_liabilities_case ON est_liabilities(case_id)',
  'CREATE INDEX IF NOT EXISTS idx_est_sessions_case ON est_sessions(case_id, seq)',
  'CREATE INDEX IF NOT EXISTS idx_est_exhibits_case ON est_exhibits(case_id, session_seq)',
  'CREATE INDEX IF NOT EXISTS idx_est_distributions_case ON est_distributions(case_id, kind)',
  `CREATE TABLE IF NOT EXISTS est_case_assignments (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    duty TEXT NOT NULL,
    assigned_by TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(case_id, user_id, duty)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_est_assign_user ON est_case_assignments(user_id, case_id)`,
  `CREATE INDEX IF NOT EXISTS idx_est_assign_case ON est_case_assignments(case_id)`,
  /* تقرير المسح الميداني والتثمين: مسودة لكل (ملف، مستخدم، نوع) */
  `CREATE TABLE IF NOT EXISTS est_field_reports (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'مسودة',
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(case_id, user_id, kind)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_est_reports_case ON est_field_reports(case_id, kind)`,
];

const isAdmin = (user) => user?.role === 'admin';

export async function ensureEstSchema(env) {
  for (const sql of EST_TABLES) await env.DB.prepare(sql).run();
  for (const sql of EST_INDEXES) {
    try {
      await env.DB.prepare(sql).run();
    } catch {
      /* فهرس موجود — لا يوقف العمل */
    }
  }
  const additions = [
    ['est_cases', 'objection_filed_at', 'TEXT'],
    ['est_cases', 'draft_preamble', 'TEXT'],
    ['est_cases', 'draft_facts', 'TEXT'],
    ['est_cases', 'draft_concentration', 'TEXT'],
    ['est_cases', 'draft_distribution', 'TEXT'],
    ['est_assets', 'unit_price', 'REAL NOT NULL DEFAULT 0'],
    ['est_assets', 'plot_no', 'TEXT'],
    /* ربط نسخة PDF المولّدة بسجل الأكليشة، وبصمة النسخة الموقّعة */
    ['est_distributions', 'pdf_key', 'TEXT'],
    ['est_distributions', 'pdf_sha256', 'TEXT'],
    ['est_distributions', 'pdf_size', 'INTEGER'],
    ['est_distributions', 'pdf_version', 'INTEGER'],
    ['est_distributions', 'pdf_source_sha256', 'TEXT'],
    ['est_distributions', 'pdf_heir', 'TEXT'],
    ['est_distributions', 'pdf_generated_at', 'TEXT'],
    ['est_distributions', 'pdf_by', 'TEXT'],
    ['est_distributions', 'signed_sha256', 'TEXT'],
    ['est_distributions', 'signed_pdf_sha256', 'TEXT'],
    /* صفة الموقّع وسند تمثيله — شرط لقفل الأكليشة في القسمة الرضائية */
    ['est_heirs', 'signer_capacity', 'TEXT'],
    ['est_heirs', 'capacity_basis', 'TEXT'],
    /* صفة مقدِّم المستند في الجلسة: الطرف الأول / الثاني / أحد الورثة */
    ['est_exhibits', 'presented_by', 'TEXT'],
    /* رقم المستند المتسلسل داخل حافظة الوارث على مستوى القضية */
    ['est_exhibits', 'folder_seq', 'INTEGER'],
    /* 1 = النسخة الموقّعة ورقة ممسوحة بلا بصمة QR — يظهر وسمها في ملف الجلسة */
    ['est_sessions', 'minutes_paper_only', 'INTEGER NOT NULL DEFAULT 0'],
    /* ترويسة المحضر المختارة تُحفظ مع الجلسة فتُعاد نفسها عند إعادة الطباعة */
    ['est_sessions', 'minute_letterhead', 'TEXT'],
    /* بيانات القالب الرسمي (المحكمة/القاضي/الأعضاء) تُحفظ مع الجلسة فتُعاد كما هي */
    ['est_sessions', 'minute_court', 'TEXT'],
    ['est_sessions', 'minute_judge', 'TEXT'],
    ['est_sessions', 'minute_members', 'TEXT'],
    /* نسخة PDF المولّدة تلقائيًا لتقرير التثمين وربطها بمستندات الملف */
    ['est_field_reports', 'pdf_key', 'TEXT'],
    ['est_field_reports', 'pdf_sha256', 'TEXT'],
    ['est_field_reports', 'pdf_size', 'INTEGER'],
    ['est_field_reports', 'pdf_version', 'INTEGER'],
    ['est_field_reports', 'pdf_generated_at', 'TEXT'],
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
  /* ترحيل ترقيم حوافظ الورثة القديمة: تسلسل مستقل لكل وارث داخل القضية */
  try {
    await env.DB.prepare(
      `UPDATE est_exhibits SET folder_seq = (
         SELECT COUNT(*) FROM est_exhibits x
          WHERE x.case_id = est_exhibits.case_id
            AND COALESCE(x.heir_id, '') = COALESCE(est_exhibits.heir_id, '')
            AND (x.created_at < est_exhibits.created_at OR (x.created_at = est_exhibits.created_at AND x.id <= est_exhibits.id))
       ) WHERE folder_seq IS NULL`
    ).run();
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* كلمات المرور والجلسات الميدانية                                      */
/* ------------------------------------------------------------------ */
const b64 = (bytes) => btoa(String.fromCharCode.apply(null, bytes));

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt);
  return `pbkdf2$100000$${b64(salt)}$${b64(new Uint8Array(bits))}`;
}

async function pbkdf2(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const salt = Uint8Array.from(atob(parts[2]), (c) => c.charCodeAt(0));
  const actual = b64(new Uint8Array(await pbkdf2(password, salt)));
  const expected = parts[3];
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(value) {
  const input = value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const FIELD_TOKEN_DAYS = 30;

/* ------------------------------------------------------------------ */
/* أدوات التحقق                                                        */
/* ------------------------------------------------------------------ */
/* فحص مسار الملف ووجوده في المخزن: worker/upload-files.js (مشترك مع التحكيم) */

const canEditEst = (perms) => Boolean(perms?.canEdit);

/**
 * الأدوار الميدانية وصفة التكليف المقابلة لها. لا يرى أي منها إلا ملفات
 * التركة المكلّف بها صراحة (est_case_assignments) أو الواردة في فريق الملف
 * القديم (est_experts) للتوافق مع الملفات السابقة.
 */
export const ESTATE_DUTIES_BY_ROLE = {
  surveyor: 'survey',
  appraiser: 'valuation',
  divider: 'divider',
  adel: 'divider',
  clerk: 'clerk',
};

export const dutyForRole = (user) => ESTATE_DUTIES_BY_ROLE[String(user?.role || '')] || '';
export const isEstateFieldUser = (user) => Boolean(dutyForRole(user));

/** شرط SQL يحدّ قائمة الملفات بالتكليف الصريح أو فريق الملف القديم */
const estateFieldScope = `EXISTS (
  SELECT 1 FROM est_case_assignments a WHERE a.case_id = c.id AND a.user_id = ?
) OR EXISTS (
  SELECT 1 FROM est_experts e
   WHERE e.case_id = c.id
     AND (lower(COALESCE(e.username, '')) = lower(?) OR e.name = ?)
)`;

/** صفة التكليف الفعلية للمستخدم في الملف — '' إن لم يكن مكلّفًا */
async function assignedDuty(env, user, caseId) {
  const direct = await env.DB.prepare(
    'SELECT duty FROM est_case_assignments WHERE case_id = ? AND user_id = ? LIMIT 1'
  )
    .bind(caseId, user.id)
    .first();
  if (direct?.duty) return String(direct.duty);
  const expert = await env.DB.prepare(
    "SELECT role FROM est_experts WHERE case_id = ? AND (lower(COALESCE(username, '')) = lower(?) OR name = ?) LIMIT 1"
  )
    .bind(caseId, user.username || '', user.name || '')
    .first();
  const role = String(expert?.role || '');
  if (role === 'مهندس مساح') return 'survey';
  if (role === 'عدل' || role === 'قسّام') return 'divider';
  if (role === 'أمين سر') return 'clerk';
  return '';
}

async function canOpenEstCase(env, user, caseId) {
  if (!isEstateFieldUser(user)) return true;
  return Boolean(await assignedDuty(env, user, caseId));
}

/** هل يملك هذا الدور حق التعديل في هذا النوع من بيانات الملف؟ */
const canDuty = (user, duties) => isAdmin(user) || duties.includes(dutyForRole(user));

/** حارس الكتابة الميداني: الأدوار المكتبية تُترك لصلاحيات canEdit كما كانت */
function fieldWriteDenied(user, duties) {
  if (!isEstateFieldUser(user)) return '';
  if (canDuty(user, duties)) return '';
  return 'هذا الإجراء ليس ضمن تكليفك في الملف';
}

/* ------------------------------------------------------------------ */
/* قراءة المكتب — ترويسة ديناميكية                                      */
/* ------------------------------------------------------------------ */
async function estOffice(env) {
  const office = await readOffice(env);
  const licenseOffice = env?.LICENSE?.office;
  const licenseName = typeof licenseOffice === 'string' ? licenseOffice : licenseOffice?.name;
  if (licenseName && (!office.name || office.name === BRAND.full)) {
    office.name = String(licenseName).trim().slice(0, 200);
  }
  office.footer = [office.name, office.specialties || office.department].filter(Boolean).join(' — ');
  return office;
}

/* ------------------------------------------------------------------ */
/* ورقة الطباعة المشتركة                                               */
/* ------------------------------------------------------------------ */
function estSheet({ office, kind, title, ref, date, bodyHtml, extraCss = '' }) {
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ${esc(office.name)}</title>
  <style>${sheetStyles({ page: 'A4 portrait', office })}
  .est-band { display:flex; justify-content:space-between; gap:10px; font-size:11.5px; color:var(--muted); margin-top:10px; }
  .est-section { margin: 14px 0; }
  .est-section h3 { font-size: 13px; color: var(--navy); margin: 0 0 6px; border-bottom: 1px solid #e3e8f2; padding-bottom: 4px; }
  .est-section p { margin: 0 0 8px; font-size: 12.5px; line-height: 1.95; text-align: justify; }
  .kv { width:100%; border-collapse: collapse; font-size: 11.5px; margin-top: 8px; }
  .kv th, .kv td { border: 1px solid #dbe2ef; padding: 5px 7px; text-align: right; }
  .kv th { background:#f3f6fc; color: var(--navy); font-weight: 600; }
  .kv thead th { background:#e8eefb; }
  .ruled .line { border-bottom: 1px dotted #9aa8c2; height: 28px; }
  .sig-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 18px 24px; margin-top: 30px; }
  .sig-grid div { border-top: 1px dashed #a9b6cf; padding-top: 6px; text-align: center; font-size: 11.5px; color: var(--muted); min-height: 48px; }
  .map-note { border:1px dashed #a9b6cf; height:34mm; display:flex; align-items:center; justify-content:center; font-size:11px; color:var(--muted); margin:8px 0; }
  .total-row { background:#f7f9fe; font-weight:700; }
  .heir-block { page-break-inside: avoid; }
  .page-break { page-break-before: always; }
  .muted { color:#6b7890; }
  .small { font-size:10.5px; }
  ${extraCss}
</style></head>
<body>
  <div class="sheet">
    ${letterheadHeader(office)}
    <div class="est-band"><span>المرجع: ${esc(ref)}</span><span>التاريخ: ${esc(gregDate(date || today()))}م${hijriDate(date || today()) ? ` — الموافق ${esc(hijriDate(date || today()))}` : ''}</span></div>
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

/** رقم بصيغة مجموعة الآلاف بالفاصلة — كما في المحاضر */
const numText = (value) => num(value).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** تاريخ ميلادي مختصر د/ش/س من YYYY-MM-DD */
function gregDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').slice(0, 10));
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : String(iso || '');
}

/** التاريخ الهجري المقارن في المطبوعات (أم القرى) */
function hijriDate(iso) {
  const base = String(iso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return '';
  try {
    return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${base}T12:00:00Z`));
  } catch {
    return '';
  }
}

const ruledLines = (n = 8) =>
  `<div class="ruled">${Array.from({ length: n }, () => '<div class="line"></div>').join('')}</div>`;

const paragraphs = (value, empty = '— لم يُحرَّر بعد —') => {
  const blocks = String(value || '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (!blocks.length) return `<p class="muted">${esc(empty)}</p>`;
  return blocks.map((b) => `<p>${esc(b).replace(/\n/g, '<br>')}</p>`).join('');
};

/* ------------------------------------------------------------------ */
/* تحميل ملف التركة                                                    */
/* ------------------------------------------------------------------ */
const loadAll = (env, sql, ...params) =>
  env.DB.prepare(sql)
    .bind(...params)
    .all()
    .then((r) => r.results || []);

export async function loadEstCase(env, caseId, schoolOverride) {
  const row = await env.DB.prepare('SELECT * FROM est_cases WHERE id = ?').bind(caseId).first();
  if (!row) return null;
  const [experts, heirs, assets, liabilities, survey, sessions, exhibits, distributions, fieldReports, archivedDocs] = await Promise.all([
    loadAll(env, 'SELECT * FROM est_experts WHERE case_id = ? ORDER BY sort_order ASC', caseId),
    loadAll(env, 'SELECT * FROM est_heirs WHERE case_id = ? ORDER BY heir_seq ASC, sort_order ASC', caseId),
    loadAll(env, 'SELECT * FROM est_assets WHERE case_id = ? ORDER BY sort_order ASC', caseId),
    loadAll(env, 'SELECT * FROM est_liabilities WHERE case_id = ? ORDER BY created_at ASC', caseId),
    loadAll(env, 'SELECT * FROM est_survey_data WHERE case_id = ?', caseId),
    loadAll(env, 'SELECT * FROM est_sessions WHERE case_id = ? ORDER BY seq ASC', caseId),
    loadAll(env, 'SELECT * FROM est_exhibits WHERE case_id = ? ORDER BY session_seq ASC, heir_seq ASC, ref_code ASC', caseId),
    loadAll(env, 'SELECT * FROM est_distributions WHERE case_id = ?', caseId),
    loadAll(
      env,
      `SELECT id, kind, status, pdf_key, pdf_sha256, pdf_size, pdf_version, pdf_generated_at, updated_at
         FROM est_field_reports WHERE case_id = ?`,
      caseId
    ),
    /* وثيقة كل تقرير في الأرشيف — لفتح النسخة المؤرشفة من تبويب المستندات */
    env.DB.prepare(
      `SELECT id, file_key FROM arc_documents
        WHERE file_key IN (SELECT pdf_key FROM est_field_reports WHERE case_id = ? AND pdf_key IS NOT NULL)`
    )
      .bind(caseId)
      .all()
      .catch(() => ({ results: [] })),
  ]);
  const archiveDocByKey = new Map((archivedDocs.results || []).map((d) => [d.file_key, d.id]));

  const heirRows = heirs.map((h) => ({
    ...h,
    sub_heirs: parseJson(h.sub_heirs_json, []),
  }));
  const school = schoolOverride || row.school || 'shafii';
  const inheritance = computeEstateShares({ heirs: heirRows, school, assets, liabilities });
  const surveyByAsset = new Map(survey.map((s) => [s.asset_id, s]));

  const assetsWithSurvey = assets.map((a) => ({
    ...a,
    photos: parseJson(a.photos_json, []),
    survey: surveyByAsset.get(a.id) || null,
  }));

  const deadlines = [];
  for (const s of survey) {
    if (!s.survey_date || s.objection_status === 'filed') continue;
    const due = surveyObjectionDue(s.survey_date);
    const left = due ? daysLeftBetween(today(), due) : null;
    if (left !== null && left <= DEADLINE_ALERT_WINDOW_DAYS) {
      deadlines.push({
        id: `est-survey-${s.id}`,
        kind: 'survey_objection',
        label: 'مهلة الاعتراض على تقرير المسح',
        case_id: caseId,
        case_no: row.case_no,
        due,
        days_left: left,
        passed: left < 0,
        subject: row.subject,
      });
    }
  }
  for (const h of heirRows) {
    if (h.status !== 'قاصر' && !(h.birth_date && num(h.birth_date.slice(0, 4)) > new Date().getFullYear() - 18)) continue;
    const due = majorityDate(h.birth_date);
    if (!due) continue;
    const left = daysLeftBetween(today(), due);
    if (left !== null && left <= DEADLINE_ALERT_WINDOW_DAYS * 12) {
      deadlines.push({
        id: `est-minor-${h.id}`,
        kind: 'minor_majority',
        label: `بلوغ ${h.name} سن الرشد`,
        case_id: caseId,
        case_no: row.case_no,
        due,
        days_left: left,
        passed: left < 0,
        subject: row.subject,
      });
    }
  }
  deadlines.sort((a, b) => a.days_left - b.days_left);

  const archived = sessions.filter((s) => s.status === 'archived_locked');
  const byKind = Object.fromEntries(distributions.map((d) => [d.kind, { ...d, payload: parseJson(d.payload_json, {}) }]));
  const proofReady = Boolean(row.proof_file_key);
  const payload = {
    case: row,
    experts: experts.map((e) => ({ ...e, password_hash: undefined, field_token_hash: undefined })),
    heirs: heirRows,
    assets: assetsWithSurvey,
    liabilities,
    survey,
    sessions,
    exhibits,
    distributions: byKind,
    field_reports: Object.fromEntries(
      fieldReports.map((r) => [r.kind, { ...r, archive_doc_id: archiveDocByKey.get(r.pdf_key) || null }])
    ),
    distribution_locks: {
      tarkeaz: Boolean(byKind.tarkeaz?.locked),
      farz: Boolean(byKind.farz?.locked),
      delivery: Boolean(byKind.delivery?.locked),
    },
    inheritance,
    draft: {
      preamble: row.draft_preamble || '',
      facts: row.draft_facts || '',
      concentration: row.draft_concentration || '',
      distribution: row.draft_distribution || '',
    },
    deadlines,
    rules: {
      can_schedule: proofReady,
      next_session_seq: (sessions.reduce((m, s) => Math.max(m, Number(s.seq) || 0), 0) || 0) + 1,
      last_session_archived: sessions.length === 0 || sessions[sessions.length - 1]?.status === 'archived_locked',
      archived_sessions: archived.length,
      survey_objection_days: SURVEY_OBJECTION_DAYS,
      minor_majority_age: MINOR_MAJORITY_AGE,
    },
  };
  /* فجوة صفة الموقّع تُحسب في مكان واحد وتُرسل للواجهة بدل تكرار القواعد */
  payload.capacity_gap = capacityGap(payload);
  return payload;
}

async function auditEst(env, user, caseId, action, summary, entity = 'est_cases', entityId = null) {
  if (!user) return;
  try {
    await env.DB.prepare(
      `INSERT INTO audit_trail (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        uid(),
        entity,
        entityId || caseId,
        action,
        user.id,
        user.name || user.username || 'مستخدم',
        user.role,
        null,
        JSON.stringify({ summary }).slice(0, 4000),
        stamp()
      )
      .run();
  } catch {
    /* سجل التدقيق مساعد — لا يُفشل الطلب */
  }
}

export async function nextEstCaseNo(env) {
  const year = new Date().getFullYear();
  const prefix = `EST-${year}-`;
  const row = await env.DB.prepare(
    `SELECT MAX(CAST(substr(case_no, ${prefix.length + 1}) AS INTEGER)) AS n FROM est_cases WHERE case_no LIKE ?`
  )
    .bind(`${prefix}%`)
    .first();
  return formatCaseNo(year, Number(row?.n || 0) + 1);
}

/* ------------------------------------------------------------------ */
/* الطباعة                                                             */
/* ------------------------------------------------------------------ */
function heirsTable(rows) {
  if (!rows?.length) return '<p class="muted">— لم يُسجَّل ورثة —</p>';
  return `<table class="kv"><thead><tr><th>#</th><th>الوارث</th><th>الصلة</th><th>الحالة</th><th>النصيب</th><th>المبلغ</th><th>المساحة (م²)</th></tr></thead><tbody>
    ${rows
      .map(
        (h, i) =>
          `<tr><td>${i + 1}</td><td>${esc(h.name)}</td><td>${esc(h.relation)}</td><td>${esc(h.status || 'حي')}</td><td>${esc(
            String(h.percent)
          )}%</td><td>${esc(String(h.amount))}</td><td>${esc(String(h.area_sqm))}</td></tr>`
      )
      .join('')}
  </tbody></table>`;
}

function assetsTable(assets) {
  if (!assets?.length) return '<p class="muted">— لم تُحصر أصول —</p>';
  return `<table class="kv"><thead><tr><th>#</th><th>الأصل</th><th>النوع</th><th>الموضع</th><th>المساحة</th><th>الوحدة</th><th>م²</th><th>القيمة</th></tr></thead><tbody>
    ${assets
      .map(
        (a, i) =>
          `<tr><td>${i + 1}</td><td>${esc(a.title)}</td><td>${esc(a.kind)}</td><td>${esc(a.location || '—')}</td><td>${esc(
            String(a.area || 0)
          )}</td><td>${esc(a.unit || '')}</td><td>${esc(String(a.area_sqm || 0))}</td><td>${esc(String(a.value || 0))}</td></tr>`
      )
      .join('')}
  </tbody></table>`;
}

function committeeTable(experts) {
  if (!experts?.length) return '<p class="muted">— لم تُشكَّل الهيئة —</p>';
  return `<table class="kv"><thead><tr><th>الصفة</th><th>الاسم</th><th>جهة الاختيار</th><th>الهوية/الهاتف</th><th>دخول الجوال</th></tr></thead><tbody>
    ${experts
      .map(
        (e) =>
          `<tr><td>${esc(e.role)}</td><td>${esc(e.name)}</td><td>${esc(e.selection_party || '—')}</td><td>${esc(
            [e.id_number, e.phone].filter(Boolean).join(' / ') || '—'
          )}</td><td>${e.mobile_access ? 'مسموح' : 'غير مسموح'}</td></tr>`
      )
      .join('')}
  </tbody></table>`;
}

async function printCaseCover(env, data) {
  const office = await estOffice(env);
  const c = data.case;
  const body = `
    <table class="kv">
      <tr><th>رقم ملف التركة</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>تاريخ تسجيل الطلب</th><td>${esc(c.request_date || c.opened_at || '')}</td></tr>
      <tr><th>موضوع القسمة</th><td>${esc(c.subject)}</td></tr>
      <tr><th>المرجع الشرعي والقانوني</th><td>${esc(c.legal_ref || 'قانون الأحوال الشخصية اليمني — أحكام الشريعة الإسلامية')}</td></tr>
      <tr><th>نوع التكليف</th><td>${esc(c.commission_type)}</td></tr>
      <tr><th>المورث</th><td>${esc(c.deceased_name)} — وفاة ${esc(c.deceased_death_date || '—')}</td></tr>
      <tr><th>أمين السر / المسؤول المالي</th><td>${esc(c.secretary || '—')} / ${esc(c.finance_officer || '—')}</td></tr>
    </table>
    <div class="est-section"><h3>هيئة القسمة والخبراء</h3>${committeeTable(data.experts)}</div>
    <div class="est-section"><h3>الورثة والأنصبة</h3>${heirsTable(data.inheritance.rows)}</div>
    <div class="est-section"><h3>الأصول المحصورة</h3>${assetsTable(data.assets)}</div>
    <p><b>صافي التركة:</b> ${esc(String(data.inheritance.totals.net))} — <b>إجمالي المساحة:</b> ${esc(
      String(data.inheritance.totals.area_sqm)
    )} م²</p>`;
  return estSheet({
    office,
    kind: 'ملف تركة وقسمة',
    title: 'بيانات ملف التركة',
    ref: c.case_no,
    date: today(),
    bodyHtml: body,
  });
}

/** حدود الأصل بالجهات الأربع — تُستعمل في البيان والفرز */
function boundsText(a) {
  return [
    ['شمالًا', a.boundary_north],
    ['جنوبًا', a.boundary_south],
    ['شرقًا', a.boundary_east],
    ['غربًا', a.boundary_west],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `${k} ${v}`)
    .join('، ');
}

/** نصيب الوارث من مساحة الأصل بوحدته، و«جزاف» لما لا مساحة له */
function heirAreaText(a, pct) {
  return a.unit === LUMP_UNIT ? 'جزاف' : `${numText(areaFromSqm(a.area_sqm * pct, a.unit))} ${a.unit}`;
}

/** «٩ أسهم» أو النسبة لمن لم تصحّ له أسهم صحيحة */
/** «٩ أسهم» / «٥ سهماً» — مطابقة العدد في المطبوعات الشرعية */
const sharesTextOf = (count) => {
  const value = num(count);
  const word = value === 1 ? 'سهم' : value === 2 ? 'سهمان' : value >= 3 && value <= 10 ? 'أسهم' : 'سهماً';
  return `${numText(value)} ${word}`;
};

const heirSharesText = (heir) => (heir.share ? sharesTextOf(heir.share) : `${numText(heir.percent)}%`);

/** نصيب الوارث من الديون ونفقات القسمة */
const heirDebts = (data, heir) => (num(data.inheritance.totals.debts) * heir.percent) / 100;

/** وصف سطر الأصل: العنوان والموضع ورقم القطعة في المخطط والحدود */
function assetDescription(a) {
  const parts = [a.title];
  if (a.location) parts.push(a.location);
  if (a.plot_no) parts.push(`قطعة رقم ${a.plot_no} في المخطط الهندسي`);
  const bounds = boundsText(a);
  if (bounds) parts.push(`الحدود: ${bounds}`);
  const deed = String(a.deed_no || '').replace(/^\s*بصيرة\s*/, '').trim();
  if (deed) parts.push(`بصيرة ${deed}`);
  return parts.join(' — ');
}

/** سعر الوحدة كما يظهر في بيان المسح والأثمان */
function assetUnitPriceText(a) {
  if (a.unit === LUMP_UNIT) return 'جزاف';
  /* سعر الوحدة يُدخل يدويًا من بيان المسح، وإلا يُستخرج من (الثمن ÷ المساحة) */
  const price = num(a.unit_price) > 0 ? num(a.unit_price) : num(a.area) > 0 ? num(a.value) / num(a.area) : 0;
  if (!(price > 0)) return '—';
  return numText(price);
}

/**
 * كشف محتويات حوافظ مستندات الورثة — ورقة مرقمة تُقدَّم للمحكمة.
 * كل حافظة لوارث برقمه التسلسلي، والمستندات مرقمة داخل الحافظة.
 */
async function printExhibitsIndex(env, data, { heirId = '' } = {}) {
  const office = await estOffice(env);
  const c = data.case;
  const all = data.exhibits || [];
  const sessions = new Map((data.sessions || []).map((s) => [s.id, s.minute_no]));
  const heirs = (data.heirs || []).filter((h) => !heirId || h.id === heirId).sort((a, b) => (a.heir_seq || 0) - (b.heir_seq || 0));
  const groups = heirs.map((h) => ({
    key: h.id,
    no: h.heir_seq || 1,
    label: `حافظة الوارث: ${h.name}`,
    rows: all.filter((x) => x.heir_id === h.id),
  }));
  const orphan = all.filter((x) => !x.heir_id);
  if (orphan.length && !heirId) {
    groups.push({ key: '', no: groups.length + 1, label: 'مستندات بدون وارث محدد', rows: orphan });
  }
  const sections = groups
    .map((g) => {
      const table = g.rows.length
        ? `<table class="kv ex-table"><thead><tr><th>م</th><th>رقم المستند</th><th>العنوان</th><th>النوع</th><th>المحضر</th><th>تاريخ التقديم</th><th>مقدِّم المستند</th></tr></thead><tbody>${g.rows
            .map(
              (x, i) => `<tr><td>${i + 1}</td><td>${esc(x.folder_seq || x.doc_seq || i + 1)}</td><td>${esc(x.title || '')}</td><td>${esc(
                x.doc_type || '—'
              )}</td><td>${esc(sessions.get(x.session_id) || `جلسة ${x.session_seq || 1}`)}</td><td>${esc(
                x.submitted_at || ''
              )}</td><td>${esc(x.presented_by || '—')}</td></tr>`
            )
            .join('')}</tbody></table>`
        : '<p class="muted">— لا مستندات —</p>';
      return `<div class="est-section"><h3>${esc(g.label)} <span style="font-weight:400">(حافظة ${g.no} — ${g.rows.length} مستند)</span></h3>${table}</div>`;
    })
    .join('');
  const body = `
    <p>بيان بمحتويات حوافظ مستندات الورثة في ملف التركة رقم <b>${esc(c.case_no)}</b> — مورث/ة: ${esc(c.deceased_name)}.</p>
    <table class="kv">
      <tr><th>رقم ملف التركة</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>المورث/ة</th><td>${esc(c.deceased_name)}</td></tr>
      <tr><th>عدد الحوافظ</th><td>${esc(String(groups.length))}</td></tr>
      <tr><th>إجمالي المستندات</th><td>${esc(String(groups.reduce((n, g) => n + g.rows.length, 0)))}</td></tr>
    </table>
    ${sections}
    <div class="sig-grid"><div>أمين السر / معدّ الكشف</div><div>توقيع وختم المكتب</div></div>`;
  return estSheet({
    office,
    kind: 'كشف محتويات حوافظ المستندات',
    title: 'كشف محتويات حوافظ مستندات الورثة',
    ref: c.case_no,
    date: today(),
    bodyHtml: body,
    extraCss: '.ex-table th { width: auto !important; white-space: nowrap; } .ex-table td { font-size: 11.5px; }',
  });
}

async function printInventory(env, data) {
  const office = await estOffice(env);
  const c = data.case;
  const t = data.inheritance.totals;
  const rowsHtml = data.assets
    .map(
      (a, i) =>
        `<tr><td>${i + 1}</td><td>${esc(assetDescription(a))}</td><td>${esc(
          a.unit === LUMP_UNIT ? 'جزاف' : `${numText(a.area)} ${a.unit}`
        )}</td><td>${esc(assetUnitPriceText(a))}</td><td>${numText(a.value)}</td></tr>`
    )
    .join('');
  const body = `
    <p>أُعدّ هذا البيان لحصر متروك المورث/ة ${esc(c.deceased_name)} وبيان مساحاته وأثمانه بعد المسح والتقييم الميداني، تمهيدًا لتركيز الأسهم بين ورثته الشرعيين ثم فرز القسمة.</p>
    <table class="kv">
      <tr><th>رقم ملف التركة</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>المورث/ة</th><td>${esc(c.deceased_name)}</td></tr>
      <tr><th>تاريخ الوفاة</th><td>${esc(gregDate(c.deceased_death_date || ''))}</td></tr>
      <tr><th>رقم شهادة الوفاة</th><td>${esc(c.deceased_cert_no || '—')}</td></tr>
    </table>
    <div class="est-section"><h3>بيان المسح والأثمان</h3>
      ${
        data.assets.length
          ? `<table class="kv"><thead><tr><th>#</th><th>البيان</th><th>المساحة</th><th>سعر الوحدة</th><th>إجمالي الثمن</th></tr></thead><tbody>
        ${rowsHtml}
        <tr class="total-row"><td colspan="4">الإجمالي</td><td>${numText(t.gross)}</td></tr>
      </tbody></table>`
          : '<p class="muted">— لم تُحصر أصول —</p>'
      }
      ${t.area_sqm ? `<p class="muted small">مجموع المساحات المقاسة: ${numText(t.area_sqm)} م² (بحسب وحدات كل أصل).</p>` : ''}
    </div>
    <div class="est-section"><h3>الخصوم والديون ونفقات القسمة</h3>
      ${
        data.liabilities.length
          ? `<table class="kv"><thead><tr><th>النوع</th><th>البيان</th><th>المبلغ</th><th>المستفيد</th><th>طريقة السداد</th></tr></thead><tbody>${data.liabilities
              .map(
                (l) =>
                  `<tr><td>${esc(l.kind)}</td><td>${esc(l.title)}</td><td>${numText(l.amount)}</td><td>${esc(
                    l.beneficiary || '—'
                  )}</td><td>${esc(l.payment_method || '')}</td></tr>`
              )
              .join('')}</tbody></table>`
          : '<p class="muted">— لا ديون مسجلة —</p>'
      }
    </div>
    <p><b>إجمالي قيمة الأصول:</b> ${numText(t.gross)} — <b>مجموع الخصوم:</b> ${numText(t.debts)} — <b>الصافي:</b> ${numText(t.net)}</p>
    <div class="sig-grid"><div>القسّامون</div><div>عدول القسمة</div><div>المتقاسمون</div><div>ختم المكتب</div></div>`;
  return estSheet({
    office,
    kind: 'بيان المسح والأثمان',
    title: 'بيان المسح والأثمان لمتروك المورث/ة',
    ref: `ب-${toArabicDigits(String(c.case_no || ''))}`,
    date: today(),
    bodyHtml: body,
  });
}

/** أسماء خانات التوقيع المتوقعة — مصدر واحد للطباعة والتحقق عند الأرشفة */
export function estMinuteSignatureGroups(data) {
  const experts = (data?.experts || []).filter((e) => e?.name);
  const heirs = (data?.heirs || []).filter((h) => h?.name);
  const secretary = experts.find((e) => /أمين سر/.test(String(e.role || '')))?.name || '';
  return [
    { label: 'توقيعات الأطراف المقاسمة', names: heirs.length ? heirs.map((h) => `${h.name}${h.relation ? ` — ${h.relation}` : ''}`) : ['—'] },
    { label: 'توقيعات هيئة القسمة', names: experts.length ? experts.map((e) => `${e.name}${e.role ? ` — ${e.role}` : ''}`) : ['—'] },
    { label: 'توقيع أمين السر', names: [secretary || '—'] },
  ];
}

async function printMinutes(env, data, session, { pages = 3, letterhead = 'office' } = {}) {
  const c = data.case;
  const experts = (data.experts || []).filter((e) => e?.name);
  const heirs = (data.heirs || []).filter((h) => h?.name);
  const secretary = experts.find((e) => /أمين سر/.test(String(e.role || '')))?.name || '';

  const partySections = [
    {
      title: 'الأطراف (الورثة)',
      columns: ['#', 'الوارث', 'صلة القرابة', 'الصفة في الجلسة'],
      rows: heirs.map((h) => [h.heir_seq ?? '', h.name, h.relation || '—', h.status || 'حاضر']),
      emptyText: '— لم يُحصر الورثة —',
    },
    {
      title: 'عدول القسمة والخبراء وأمين السر',
      columns: ['الصفة', 'الاسم', 'جهة الاختيار'],
      rows: experts.map((e) => [e.role || '—', e.name, e.selection_party || '—']),
      emptyText: '— لم تُشكَّل الهيئة —',
      note: secretary
        ? `أمين سر الجلسة: ${secretary}`
        : 'لم يُعيَّن أمين سر للجلسة بعد.',
    },
  ];

  const signatureGroups = estMinuteSignatureGroups(data);
  const sessionDate = session.session_date || today();
  const president =
    experts.find((e) => /رئيس/.test(String(e.role || ''))) ||
    experts.find((e) => !/أمين سر/.test(String(e.role || '')));
  const others = experts.filter((e) => e !== president);
  /* الترويسة المختارة: المكتب أو المحامي أو المحكم أو أمين السر أو وزارة العدل */
  const office = minuteLetterheadOffice(await estOffice(env), letterhead, {
    arbitrator: president?.name,
    secretary,
  });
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
  const members = String(session.minute_members || '').trim() || others.map((e) => e.name).join('، ');
  const leadHtml = official
    ? [
        `محضر جلسة يوم ${esc(minuteDateText(sessionDate))} الموافق ${esc(sessionDate)}`,
        judge ? `برئاسة القاضي ${esc(judge)}` : '',
        members ? `وعضوية ${esc(members)}` : '',
        secretary ? `وأمين السر ${esc(secretary)}` : '',
        session.place ? `المنعقدة في ${esc(session.place)}` : '',
      ]
        .filter(Boolean)
        .map((line) => `<div>${line}</div>`)
        .join('')
    : [
        `بالجلسة المنعقدة علناً لدى القسام في يوم ${esc(minuteDateText(sessionDate))}${
          session.session_time ? ` الساعة ${esc(session.session_time)}` : ''
        }`,
        president ? `برئاسة القسام ${esc(president.name)}` : '',
        ...others.map((e) => `وحضور ${esc(e.name)}${e.role ? ` — ${esc(e.role)}` : ''}`),
        secretary ? `وحضور أمين سر الجلسة ${esc(secretary)}` : '',
      ]
        .filter(Boolean)
        .map((line) => `<div>${line}</div>`)
        .join('');
  const caseHtml = `<div>قسمة تركة المورث/ة <b>${esc(c.deceased_name || '—')}</b> رقم <b dir="ltr">${esc(
    c.case_no
  )}</b></div><div>تبين حضور كلا من:</div>`;

  return minutesPrintHtml({
    office,
    official,
    judicial: { court },
    kind: 'محضر جلسة فرز وقسمة',
    title: `محضر جلسة رقم ${session.seq}`,
    ref: session.minute_no,
    hideSignatureNames: true,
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
    note: 'يُوقَّع المحضر حيًّا ثم يُرفع عبر السكانر أو كاميرا الجوال ليُشفَّر ويُقفل للقراءة فقط.',
    pages,
  });
}

async function printProject(env, data) {
  const office = await estOffice(env);
  const c = data.case;
  const rows = data.inheritance.rows.filter((r) => r.percent > 0);
  const body = `
    <table class="kv">
      <tr><th>رقم ملف التركة</th><td>${esc(c.case_no)}</td></tr>
      <tr><th>المورث</th><td>${esc(c.deceased_name)} — وفاة ${esc(c.deceased_death_date || '')}</td></tr>
      <tr><th>موضوع القسمة</th><td>${esc(c.subject)}</td></tr>
      <tr><th>المذهب المعتمد</th><td>${esc(data.inheritance.school_label || '')}</td></tr>
      <tr><th>إجمالي الأصول</th><td>${esc(String(data.inheritance.totals.gross))}</td></tr>
      <tr><th>الخصوم ونفقات القسمة</th><td>${esc(String(data.inheritance.totals.debts))}</td></tr>
      <tr><th>صافي التركة</th><td>${esc(String(data.inheritance.totals.net))}</td></tr>
      <tr><th>إجمالي المساحة</th><td>${esc(String(data.inheritance.totals.area_sqm))} م²</td></tr>
    </table>
    <div class="est-section"><h3>المقدمة</h3>${paragraphs(c.draft_preamble, 'تُحرَّر الديباجة من محرر الصياغة.')}</div>
    <div class="est-section"><h3>الوقائع والأصول</h3>${paragraphs(c.draft_facts, '')}${assetsTable(data.assets)}</div>
    <div class="est-section"><h3>مشروع التوزيع</h3>
      <table class="kv"><thead><tr><th>الوارث</th><th>السهم</th><th>النسبة</th><th>النصيب المالي الصافي</th><th>النصيب المساحي (م²)</th></tr></thead><tbody>
      ${rows
        .map(
          (r) =>
            `<tr><td>${esc(r.name)}</td><td>${esc(r.fraction)}</td><td>${esc(String(r.percent))}%</td><td>${esc(
              String(r.amount)
            )}</td><td>${esc(String(r.area_sqm))}</td></tr>`
        )
        .join('')}
      <tr class="total-row"><td>المجموع</td><td></td><td>${esc(String(data.inheritance.totalPercent))}%</td><td>${esc(
        String(data.inheritance.totals.net)
      )}</td><td>${esc(String(data.inheritance.totals.area_sqm))}</td></tr>
      </tbody></table>
    </div>
    ${data.inheritance.warnings.length ? `<div class="est-section"><h3>ملاحظات ومراجعة</h3><p>${esc(data.inheritance.warnings.join(' — '))}</p></div>` : ''}
    <div class="sig-grid"><div>القسّام</div><div>العدول</div><div>أمين السر</div><div>ختم المكتب</div></div>`;
  return estSheet({
    office,
    kind: 'تقرير مشروع قسمة',
    title: 'تقرير مشروع قسمة التركة',
    ref: `PRJ-${c.case_no}`,
    date: today(),
    bodyHtml: body,
  });
}

/** أسماء الهيئة بحسب الصفة كما تُذكر في صدر المحضر */
function committeeNames(data, role) {
  return (data.experts || [])
    .filter((e) => e.role === role && text(e.name))
    .map((e) => e.name)
    .join('، ');
}

/** مقطع تصحيح المسألة الجامع — يُطبع حين لا ينقسم نصيب متوفى على أصل المسألة */
function correctionBlock(data) {
  const t = data.inheritance.totals;
  const deceased = t.manasikh || [];
  if (!t.shares_corrected || !deceased.length) return '';
  const factor = Number.isInteger(t.shares_total / t.shares_original) ? t.shares_total / t.shares_original : null;
  return `<div class="est-section"><h3>تصحيح المسألة الجامع</h3>
    <p>لأن نصيب ${esc(
      deceased.map((d) => d.name).join(' و')
    )} لم ينقسم على أصل المسألة (${numText(
      t.shares_original
    )})، صُحّحت المسألة بالجامع إلى ${numText(t.shares_total)}${
      factor ? ` (أي ${numText(t.shares_original)} × ${factor})` : ''
    }، وقيمة السهم ${numText(t.share_value)} ريال.</p>
    <table class="kv"><thead><tr><th>المتوفى قبل القسمة</th><th>نصيبه من أصل المسألة</th><th>ورثته</th><th>عددهم</th></tr></thead><tbody>
      ${deceased
        .map(
          (d) =>
            `<tr><td>${esc(d.name)}</td><td>${numText(d.base_share)} من ${numText(
              t.shares_original
            )}</td><td>${esc(d.heirs.join('، '))}</td><td>${d.heirs.length}</td></tr>`
        )
        .join('')}
    </tbody></table>
    <p class="small muted">وأنصبة الورثة في الجدول التالي محسوبة على الجامع، ومجموعها ${sharesTextOf(
      (data.inheritance.rows || []).reduce((sum, r) => sum + (r.share || 0), 0)
    )}.</p>
  </div>`;
}

/** صدر وثيقة التركيز/الفرز: الورثة وتصحيح المسألة وقيم الأنصبة */
function estatePreamble(data, kind) {
  const c = data.case;
  const t = data.inheritance.totals;
  const rows = data.inheritance.rows.filter((r) => r.percent > 0);
  const heirsList = rows
    .map((r) => `${r.name} (${r.share ? sharesTextOf(r.share) : `${r.percent}%`} — ${numText(r.amount)} ريال)`)
    .join('، ');
  const appraisers = committeeNames(data, 'عدل');
  const engineers = committeeNames(data, 'مهندس مساح');
  const correction = correctionBlock(data);
  return `<div class="est-section"><h3>${kind === 'farz' ? 'صدر الفرز' : 'صدر التركيز'}</h3>
    <p>بخصوص تركة المرحوم/ة ${esc(c.deceased_name)} — ملف التركة رقم ${esc(c.case_no)} — بعد حصر المتروك ومسحه وتقييمه${
      appraisers ? ` على يد العدول ${esc(appraisers)}` : ''
    }${engineers ? ` والمهندسين ${esc(engineers)}` : ''}، وبلغ إجمالي أثمان التركة ${numText(
      t.gross
    )} ريال، وبعد خصم الديون ونفقات القسمة ${numText(t.debts)} ريال يكون الصافي ${numText(t.net)} ريال.</p>
    <p>${esc(
      `وقد صحت المسألة الميراثية من ${sharesTextOf(t.shares_total)}${
        t.shares_corrected ? ` بالتصحيح الجامع (أصلها ${sharesTextOf(t.shares_original)})` : ''
      }، قيمة السهم ${numText(t.share_value)} ريال`
    )}، وكان نصيب كل وارث كما يلي: ${esc(heirsList)}.</p>
  </div>${correction}`;
}

/** صفحة «المتعين لفلان»: أنصبة الوارث من كل أصل */
function heirAllocationBlock(data, heir) {
  const pct = heir.percent / 100;
  const rows = data.assets
    .map(
      (a) =>
        `<tr><td>${esc(assetDescription(a))}</td><td>${esc(heirAreaText(a, pct))}</td><td>${numText(
          a.value * pct
        )}</td></tr>`
    )
    .join('');
  const debtsShare = heirDebts(data, heir);
  return `<div class="est-section heir-block">
    <h3>المتعين لـ${esc(heir.name)} — ${esc(heirSharesText(heir))} (${numText(heir.amount)} ريال)</h3>
    ${caseCapacityText(data, heir.name) ? `<p class="small">${esc(caseCapacityText(data, heir.name))}</p>` : ''}
    ${
      data.assets.length
        ? `<table class="kv"><thead><tr><th>البيان</th><th>المساحة</th><th>الثمن</th></tr></thead><tbody>
      ${rows}
      ${debtsShare > 0 ? `<tr><td colspan="2">نصيبه من الديون ونفقات القسمة</td><td>-${numText(debtsShare)}</td></tr>` : ''}
      <tr class="total-row"><td colspan="2">إجمالي المتعين</td><td>${numText(heir.amount)}</td></tr>
    </tbody></table>`
        : '<p class="muted">— لم تُحصر أصول —</p>'
    }
    <p class="small muted">ويبقى ما لم يُفرز مشاعًا بين الورثة، شاملًا المنافع والحقوق المرتبطة بالأعيان المذكورة.</p>
  </div>`;
}

/** سند فرز وارث واحد بصيغة سردية كما في محاضر القسمة */
function heirFarzNarrative(data, heir) {
  const pct = heir.percent / 100;
  const items = data.assets.map((a) => {
    const plot = a.plot_no ? `، المبينة في المخطط الهندسي برقم (${a.plot_no})` : '';
    const bounds = boundsText(a);
    return `إليه من ${a.title}${a.location ? ` (${a.location})` : ''}${plot}${
      bounds ? ` — ${bounds}` : ''
    } بقدر ${heirAreaText(a, pct)} بثمن ${numText(a.value * pct)} ريال`;
  });
  const debtsShare = heirDebts(data, heir);
  return `<div class="est-section heir-block">
    ${caseCapacityText(data, heir.name) ? `<p class="small">${esc(caseCapacityText(data, heir.name))}</p>` : ''}
    <p>فالذي تعيّن لـ(${esc(heir.name)}) من تركة مورثه، والنصيب الشرعي ${esc(heirSharesText(heir))} من أصل ${
      data.inheritance.totals.shares_total ? numText(data.inheritance.totals.shares_total) : '—'
    }، بما قيمته ${numText(heir.amount)} ريال، هو ما يلي: ${
      items.length ? items.join('، ') : 'لا أصول محصورة في الملف بعد'
    }.</p>
    ${
      debtsShare > 0
        ? `<p>وبعد خصم نصيبه من الديون ونفقات القسمة (${numText(
            debtsShare
          )} ريال) يكون صافي المتعين له ${numText(heir.amount)} ريال.</p>`
        : ''
    }
    <p>وما لم يُفرز يبقى على الشيوع بين جميع الورثة من الحقوق والمنافع والمنقولات، وأجاز كل وارث ما تعيّن له وما تعيّن لغيره، والله ولي التوفيق.</p>
    <div class="sig-grid"><div>القسّامون</div><div>عدول القسمة</div><div>المتقاسمون</div><div>ختم المكتب</div></div>
  </div>`;
}

/** استمارة تسليم الفروز — جدول توقيعات الاستلام */
function deliveryBody(data) {
  const saved = data.distributions.delivery?.payload?.allocations;
  const rows = data.inheritance.rows.filter((r) => r.percent > 0);
  const source = saved && saved.length ? saved : rows;
  const sharesTotal = data.inheritance.totals.shares_total;
  return `
    <p>أقرّ الوارث الموقّع أدناه باستلام نصيبه المفرَّز في ملف التركة رقم ${esc(data.case.case_no)}${
      sharesTotal ? ` — المصحّحة من ${sharesTextOf(sharesTotal)}` : ''
    }، وخلوّ ذمة المكتب من أي التزام لاحق بشأنه.</p>
    <table class="kv"><thead><tr><th>الوارث</th><th>النصيب</th><th>الأعيان المتعينة</th><th>المساحة (م²)</th><th>الصافي (ريال)</th><th>تاريخ الاستلام</th><th>التوقيع</th></tr></thead><tbody>
      ${source
        .map((r) => {
          const shares =
            r.share != null ? `${sharesTextOf(r.share)} (${numText(r.percent)}%)` : `${numText(r.percent)}%`;
          const capacity = caseCapacityText(data, r.name, { capacity: r.capacity, capacity_basis: r.capacity_basis });
          return `<tr><td>${esc(r.name)}${capacity ? `<div class="small muted">${esc(capacity)}</div>` : ''}</td><td>${esc(
            shares
          )}</td><td>${esc(r.allocation || data.assets.map((a) => a.title).join(' / '))}</td><td>${numText(r.area_sqm)}</td><td>${numText(r.amount)}</td><td>${esc(
            gregDate(r.delivered_at || '')
          )}</td><td style="height:34px"></td></tr>`;
        })
        .join('')}
    </tbody></table>
    <div class="sig-grid"><div>أمين السر</div><div>ختم المكتب</div></div>`;
}

/** صفحات متتالية، كل واحدة بعد الأولى تبدأ صفحة طباعة جديدة */
const printPages = (rows, render) =>
  rows.map((row, i) => `${i ? '<div class="page-break"></div>' : ''}${render(row)}`).join('');

async function printDistribution(env, data, kind, heirName = '') {
  const office = await estOffice(env);
  const c = data.case;
  const rows = data.inheritance.rows.filter((r) => r.percent > 0);
  const title =
    kind === 'tarkeaz' ? 'تركيز الأسهم بين الورثة' : kind === 'farz' ? 'فروز القسمة' : 'استمارة تسليم الفروز';
  let body;
  if (kind === 'delivery') {
    body = deliveryBody(data);
  } else if (kind === 'tarkeaz') {
    body = estatePreamble(data, kind) + printPages(rows, (r) => heirAllocationBlock(data, r));
  } else {
    /* اسم غير مطابق (رابط محرّر يدويًا) يعود إلى طباعة فروز الجميع */
    const chosen = heirName ? rows.filter((r) => r.name === heirName) : [];
    body =
      estatePreamble(data, kind) +
      printPages(chosen.length ? chosen : rows, (r) => heirFarzNarrative(data, r));
  }
  return estSheet({
    office,
    kind: DISTRIBUTION_LABELS[kind],
    title: `${title}${kind === 'farz' && heirName ? ` — ${heirName}` : ''}`,
    ref: `${c.case_no}-${kind.toUpperCase()}`,
    date: today(),
    bodyHtml: body,
  });
}

async function printReceipt(env, data, liability) {
  const office = await estOffice(env);
  const c = data.case;
  const body = `
    <p>أقرّ أنا الموقّع أدناه باستلام المبلغ المذكور أدناه من مكتب ${esc(office.name)} في ملف التركة رقم ${esc(
      c.case_no
    )}، وذلك مقابل: ${esc(liability.title)}.</p>
    <table class="kv">
      <tr><th>رقم السند</th><td>${esc(liability.receipt_no || receiptNoFor(c.case_no, liability.id))}</td></tr>
      <tr><th>نوع المستحق</th><td>${esc(liability.kind)}</td></tr>
      <tr><th>المبلغ</th><td>${esc(String(liability.amount))}</td></tr>
      <tr><th>المستفيد</th><td>${esc(liability.beneficiary || '—')}</td></tr>
      <tr><th>طريقة السداد</th><td>${esc(liability.payment_method || '')}</td></tr>
      <tr><th>التاريخ</th><td>${esc(today())}</td></tr>
    </table>
    <div class="sig-grid"><div>المستلم</div><div>المسؤول المالي</div><div>أمين السر</div><div>ختم المكتب</div></div>`;
  return estSheet({
    office,
    kind: 'سند استلام مالي',
    title: 'سند استلام مالي — نفقات القسمة',
    ref: liability.receipt_no || receiptNoFor(c.case_no, liability.id),
    date: today(),
    bodyHtml: body,
  });
}

/* ------------------------------------------------------------------ */
/* تنبيهات مهل التركات                                                  */
/* ------------------------------------------------------------------ */
const dayWord = (n) => (n === 1 ? 'يوم' : n === 2 ? 'يومان' : n <= 10 ? 'أيام' : 'يومًا');

export async function estDeadlineAlerts(env, { withinDays = DEADLINE_ALERT_WINDOW_DAYS } = {}) {
  const cases = await env.DB.prepare('SELECT id, case_no, subject, objection_filed_at FROM est_cases')
    .all()
    .catch(() => ({ results: [] }));
  const surveys = await env.DB.prepare('SELECT * FROM est_survey_data WHERE survey_date IS NOT NULL')
    .all()
    .catch(() => ({ results: [] }));
  const minors = await env.DB.prepare("SELECT * FROM est_heirs WHERE status = 'قاصر' AND birth_date IS NOT NULL")
    .all()
    .catch(() => ({ results: [] }));
  const byId = new Map((cases.results || []).map((c) => [c.id, c]));
  const alerts = [];

  for (const s of surveys.results || []) {
    const c = byId.get(s.case_id);
    if (!c || c.objection_filed_at || s.objection_status === 'filed') continue;
    const due = surveyObjectionDue(s.survey_date);
    const left = due ? daysLeftBetween(today(), due) : null;
    if (left === null || left > withinDays) continue;
    const label = 'مهلة الاعتراض على تقرير الخبير المساحي';
    alerts.push({
      id: `est-survey-${s.id}`,
      kind: 'survey_objection',
      label,
      case_id: c.id,
      case_no: c.case_no,
      subject: c.subject,
      due,
      days_left: left,
      passed: left < 0,
      text:
        left === 0
          ? `${label} في الملف ${c.case_no} تنتهي اليوم (${due})`
          : left > 0
            ? `${label} في الملف ${c.case_no} تنتهي في ${due} — متبقٍ ${left} ${dayWord(left)}`
            : `تجاوزت ${label} في الملف ${c.case_no} بـ ${Math.abs(left)} ${dayWord(Math.abs(left))} (كانت تنتهي في ${due})`,
    });
  }

  for (const h of minors.results || []) {
    const c = byId.get(h.case_id);
    const due = majorityDate(h.birth_date);
    if (!c || !due) continue;
    const left = daysLeftBetween(today(), due);
    if (left === null || left > withinDays) continue;
    alerts.push({
      id: `est-minor-${h.id}`,
      kind: 'minor_majority',
      label: `بلوغ ${h.name} سن الرشد`,
      case_id: c.id,
      case_no: c.case_no,
      subject: c.subject,
      due,
      days_left: left,
      passed: left < 0,
      text:
        left === 0
          ? `الوارث القاصر ${h.name} يبلغ سن الرشد اليوم (${due}) — الملف ${c.case_no}`
          : left > 0
            ? `الوارث القاصر ${h.name} يبلغ سن الرشد في ${due} — متبقٍ ${left} ${dayWord(left)}`
            : `بلغ الوارث ${h.name} سن الرشد في ${due} — راجع صفة التوقيع في الملف ${c.case_no}`,
    });
  }

  alerts.sort((a, b) => a.days_left - b.days_left);
  return { alerts, total: alerts.length, today: today(), window_days: withinDays };
}

/* ------------------------------------------------------------------ */
/* تنظيف المدخلات                                                      */
/* ------------------------------------------------------------------ */
function cleanHeirs(input, caseId) {
  const rows = Array.isArray(input) ? input.slice(0, 200) : [];
  return rows
    .map((h, index) => ({
      id: text(h.id, 80),
      name: text(h.name, 200),
      gender: h.gender === 'أنثى' ? 'أنثى' : 'ذكر',
      relation: text(h.relation, 60),
      status: ['حي', 'متوفى', 'قاصر', 'مفقود'].includes(h.status) ? h.status : 'حي',
      birth_date: text(h.birth_date, 10),
      death_date: text(h.death_date, 10),
      guardian: text(h.guardian, 200),
      guardian_relation: text(h.guardian_relation, 120),
      guardian_phone: text(h.guardian_phone, 40),
      guardian_document_id: text(h.guardian_document_id, 120),
      sub_heirs: Array.isArray(h.sub_heirs) ? h.sub_heirs.slice(0, 50) : [],
      signer_capacity: SIGNER_CAPACITIES.includes(h.signer_capacity) ? h.signer_capacity : '',
      capacity_basis: text(h.capacity_basis, 300),
      notes: text(h.notes, 1000),
      sort_order: index,
      heir_seq: index + 1,
      case_id: caseId,
    }))
    .filter((h) => h.name && h.relation);
}

function cleanAssets(input) {
  const rows = Array.isArray(input) ? input.slice(0, 200) : [];
  return rows
    .map((a, index) => {
      const unit = SURVEY_UNITS[a.unit] ? a.unit : 'متر مربع';
      const area = Math.max(0, num(a.area));
      return {
        id: text(a.id, 80),
        kind: ASSET_KINDS.includes(a.kind) ? a.kind : 'عقار',
        origin: a.origin === 'شراء خاص بالمورث' ? 'شراء خاص بالمورث' : 'إرث',
        title: text(a.title, 300),
        location: text(a.location, 300),
        boundary_north: text(a.boundary_north, 300),
        boundary_south: text(a.boundary_south, 300),
        boundary_east: text(a.boundary_east, 300),
        boundary_west: text(a.boundary_west, 300),
        deed_no: text(a.deed_no, 120),
        plot_no: text(a.plot_no, 60),
        area,
        unit,
        area_sqm: areaToSqm(area, unit),
        unit_price: Math.max(0, num(a.unit_price)),
        value: Math.max(0, num(a.value)),
        photos: (Array.isArray(a.photos) ? a.photos : []).map((p) => text(p, 500)).filter(Boolean).slice(0, 20),
        notes: text(a.notes, 2000),
        sort_order: index,
      };
    })
    .filter((a) => a.title);
}

function cleanLiabilities(input) {
  const rows = Array.isArray(input) ? input.slice(0, 200) : [];
  return rows
    .map((l) => ({
      id: text(l.id, 80),
      kind: LIABILITY_KINDS.includes(l.kind) ? l.kind : 'دين للغير',
      title: text(l.title, 300),
      amount: Math.max(0, num(l.amount)),
      beneficiary: text(l.beneficiary, 200),
      due_date: text(l.due_date, 10),
      payment_method:
        l.payment_method === 'منزوع قسمة من رأس التركة' ? 'منزوع قسمة من رأس التركة' : 'على الورثة كلٌّ بقدر نصيبه',
      notes: text(l.notes, 2000),
    }))
    .filter((l) => l.title && l.amount > 0);
}

function cleanExperts(input) {
  const rows = Array.isArray(input) ? input.slice(0, 50) : [];
  const usernames = new Set();
  return rows
    .map((e, index) => {
      let username = text(e.username, 40).toLowerCase().replace(/[^a-z0-9._-]/g, '');
      if (username && usernames.has(username)) username = '';
      if (username) usernames.add(username);
      return {
        id: text(e.id, 80),
        role: EXPERT_ROLES.includes(e.role) ? e.role : 'قسّام',
        name: text(e.name, 200),
        selection_party: text(e.selection_party, 200),
        id_number: text(e.id_number, 80),
        phone: text(e.phone, 40),
        username,
        password: text(e.password, 100),
        mobile_access: e.mobile_access ? 1 : 0,
        sort_order: index,
      };
    })
    .filter((e) => e.name);
}

/* ------------------------------------------------------------------ */
/* إدخال/استبدال الأبناء                                               */
/* ------------------------------------------------------------------ */
async function replaceExperts(env, caseId, experts) {
  const existing = await loadAll(env, 'SELECT * FROM est_experts WHERE case_id = ?', caseId);
  const keep = new Set();
  const now = stamp();
  for (const e of experts) {
    const current = e.id ? existing.find((x) => x.id === e.id) : null;
    /* كلمة المرور الحالية تبقى ما لم يُدخل بديلًا — إعادة الحفظ لا تُفقد دخول الميدان */
    let passwordHash = current?.password_hash || null;
    if (e.mobile_access && e.username && e.password) passwordHash = await hashPassword(e.password);
    if (e.mobile_access && e.username && !passwordHash) passwordHash = await hashPassword(uid().slice(0, 12));
    const username = e.mobile_access && e.username ? e.username : null;
    if (current) {
      keep.add(current.id);
      await env.DB.prepare(
        `UPDATE est_experts SET role=?, name=?, selection_party=?, id_number=?, phone=?, username=?,
           password_hash=?, mobile_access=?, active=1, sort_order=? WHERE id=?`
      )
        .bind(e.role, e.name, e.selection_party, e.id_number, e.phone, username, passwordHash, e.mobile_access ? 1 : 0, e.sort_order, current.id)
        .run();
    } else {
      const id = uid();
      keep.add(id);
      await env.DB.prepare(
        `INSERT INTO est_experts
          (id, case_id, role, name, selection_party, id_number, phone, username, password_hash,
           mobile_access, active, sort_order, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(id, caseId, e.role, e.name, e.selection_party, e.id_number, e.phone, username, passwordHash, e.mobile_access ? 1 : 0, 1, e.sort_order, now)
        .run();
    }
  }
  for (const x of existing) {
    if (!keep.has(x.id)) await env.DB.prepare('DELETE FROM est_experts WHERE id = ?').bind(x.id).run();
  }
}

async function replaceHeirs(env, caseId, heirs) {
  const existing = await loadAll(env, 'SELECT * FROM est_heirs WHERE case_id = ?', caseId);
  const keep = new Set();
  const now = stamp();
  for (const h of heirs) {
    const current = h.id ? existing.find((x) => x.id === h.id) : null;
    const values = [
      h.heir_seq,
      h.name,
      h.gender,
      h.relation,
      h.status,
      h.birth_date || null,
      h.death_date || null,
      h.guardian,
      h.guardian_relation,
      h.guardian_phone,
      h.guardian_document_id,
      JSON.stringify(h.sub_heirs || []),
      h.signer_capacity || null,
      h.capacity_basis || null,
      h.notes,
      h.sort_order,
    ];
    if (current) {
      keep.add(current.id);
      await env.DB.prepare(
        `UPDATE est_heirs SET heir_seq=?, name=?, gender=?, relation=?, status=?, birth_date=?, death_date=?,
           guardian=?, guardian_relation=?, guardian_phone=?, guardian_document_id=?, sub_heirs_json=?,
           signer_capacity=?, capacity_basis=?, notes=?, sort_order=? WHERE id=?`
      )
        .bind(...values, current.id)
        .run();
    } else {
      const id = uid();
      keep.add(id);
      await env.DB.prepare(
        `INSERT INTO est_heirs
          (id, case_id, heir_seq, name, gender, relation, status, birth_date, death_date, guardian,
           guardian_relation, guardian_phone, guardian_document_id, sub_heirs_json, signer_capacity, capacity_basis,
           notes, sort_order, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(id, caseId, ...values, now)
        .run();
    }
  }
  for (const x of existing) {
    if (keep.has(x.id)) continue;
    /* حذف الوارث يحذف مستندات حافظته — قرار صريح يُدقَّق */
    await env.DB.prepare('DELETE FROM est_exhibits WHERE heir_id = ?').bind(x.id).run();
    await env.DB.prepare('DELETE FROM est_heirs WHERE id = ?').bind(x.id).run();
  }
}

async function replaceAssets(env, caseId, assets) {
  const existing = await loadAll(env, 'SELECT * FROM est_assets WHERE case_id = ?', caseId);
  const keep = new Set();
  const now = stamp();
  for (const a of assets) {
    const current = a.id ? existing.find((x) => x.id === a.id) : null;
    const values = [
      a.kind,
      a.origin,
      a.title,
      a.location,
      a.boundary_north,
      a.boundary_south,
      a.boundary_east,
      a.boundary_west,
      a.deed_no,
      a.plot_no,
      a.area,
      a.unit,
      a.area_sqm,
      a.unit_price,
      a.value,
      JSON.stringify(a.photos || []),
      a.notes,
      a.sort_order,
    ];
    if (current) {
      keep.add(current.id);
      await env.DB.prepare(
        `UPDATE est_assets SET kind=?, origin=?, title=?, location=?, boundary_north=?, boundary_south=?,
           boundary_east=?, boundary_west=?, deed_no=?, plot_no=?, area=?, unit=?, area_sqm=?, unit_price=?, value=?,
           photos_json=?, notes=?, sort_order=? WHERE id=?`
      )
        .bind(...values, current.id)
        .run();
    } else {
      const id = uid();
      keep.add(id);
      await env.DB.prepare(
        `INSERT INTO est_assets
          (id, case_id, kind, origin, title, location, boundary_north, boundary_south, boundary_east, boundary_west,
           deed_no, plot_no, area, unit, area_sqm, unit_price, value, photos_json, notes, sort_order, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(id, caseId, ...values, now)
        .run();
    }
  }
  for (const x of existing) {
    if (keep.has(x.id)) continue;
    await env.DB.prepare('DELETE FROM est_survey_data WHERE asset_id = ?').bind(x.id).run();
    await env.DB.prepare('DELETE FROM est_assets WHERE id = ?').bind(x.id).run();
  }
}

async function replaceLiabilities(env, caseId, liabilities) {
  const existing = await loadAll(env, 'SELECT * FROM est_liabilities WHERE case_id = ?', caseId);
  const keep = new Set();
  const now = stamp();
  for (const l of liabilities) {
    const current = l.id ? existing.find((x) => x.id === l.id) : null;
    if (current) {
      keep.add(current.id);
      await env.DB.prepare(
        `UPDATE est_liabilities SET kind=?, title=?, amount=?, beneficiary=?, due_date=?, payment_method=?, notes=?
          WHERE id=?`
      )
        .bind(l.kind, l.title, l.amount, l.beneficiary, l.due_date || null, l.payment_method, l.notes, current.id)
        .run();
    } else {
      const id = uid();
      keep.add(id);
      await env.DB.prepare(
        `INSERT INTO est_liabilities
          (id, case_id, kind, title, amount, beneficiary, due_date, payment_method, notes, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(id, caseId, l.kind, l.title, l.amount, l.beneficiary, l.due_date || null, l.payment_method, l.notes, now)
        .run();
    }
  }
  for (const x of existing) {
    if (!keep.has(x.id)) await env.DB.prepare('DELETE FROM est_liabilities WHERE id = ?').bind(x.id).run();
  }
}

function caseFieldsFrom(body) {
  const deceased = body.deceased && typeof body.deceased === 'object' ? body.deceased : {};
  const commission = body.commission && typeof body.commission === 'object' ? body.commission : {};
  const proof = body.proof && typeof body.proof === 'object' ? body.proof : {};
  return {
    request_date: text(body.request_date, 10) || today(),
    subject: text(body.subject, 1000),
    legal_ref: text(body.legal_ref, 500) || 'قانون الأحوال الشخصية اليمني — أحكام الشريعة الإسلامية',
    cluster: (Array.isArray(body.cluster) ? body.cluster : []).map((c) => text(c, 200)).filter(Boolean).slice(0, 20),
    commission_type: COMMISSION_TYPES.includes(body.commission_type) ? body.commission_type : 'رضائي',
    commission_file_key: text(commission.file_key || body.commission_file_key, 500),
    commission_file_name: text(commission.file_name || body.commission_file_name, 300),
    deceased_name: text(body.deceased_name || deceased.name, 200),
    deceased_death_date: text(body.deceased_death_date || deceased.death_date, 10),
    deceased_cert_no: text(body.deceased_cert_no || deceased.cert_no, 120),
    deceased_national_id: text(body.deceased_national_id || deceased.national_id, 80),
    proof_type: PROOF_TYPES.includes(proof.type || body.proof_type) ? proof.type || body.proof_type : '',
    proof_date: text(proof.date || body.proof_date, 10),
    proof_source: text(proof.source || body.proof_source, 300),
    proof_file_key: text(proof.file_key || body.proof_file_key, 500),
    proof_file_name: text(proof.file_name || body.proof_file_name, 300),
    secretary: text(body.secretary, 200),
    finance_officer: text(body.finance_officer, 200),
    school: ['shafii', 'maliki', 'hanbali', 'hanafi'].includes(body.school) ? body.school : 'shafii',
    status: EST_STATUS.includes(body.status) ? body.status : 'قيد الحصر',
    notes: text(body.notes, 4000),
  };
}

/* ------------------------------------------------------------------ */
/* تقريرا المسح والتثمين الميدانيين                                     */
/* ------------------------------------------------------------------ */
export const FIELD_REPORT_KINDS = {
  'field-survey': { kind: 'survey', duties: ['survey', 'divider'], label: 'تقرير المسح الميداني والحصر المساحي' },
  valuation: { kind: 'valuation', duties: ['valuation'], label: 'تقرير التثمين العقاري' },
};

const fieldReportSpec = (kind) => FIELD_REPORT_KINDS[kind === 'survey' ? 'field-survey' : 'valuation'];

async function loadFieldReport(env, caseId, kind) {
  const row = await env.DB.prepare(
    'SELECT * FROM est_field_reports WHERE case_id = ? AND kind = ? ORDER BY updated_at DESC LIMIT 1'
  )
    .bind(caseId, kind)
    .first();
  if (!row) return null;
  const by = row.user_id
    ? await env.DB.prepare('SELECT name, role FROM users WHERE id = ?').bind(row.user_id).first()
    : null;
  return {
    ...row,
    data: parseJson(row.data, {}),
    author: by?.name || '',
    author_role: by?.role || '',
  };
}

/**
 * يولّد PDF تقرير المسح أو التثمين ويحفظه في مخزن الملفات ثم يربطه بسجل
 * التقرير (ليظهر تلقائيًا في مستندات ملف التركة بعد مزامنة الأرشيف).
 * يعيد نتيجة الربط أو { error } دون إفشال حفظ بيانات التقرير.
 */
async function attachFieldReportPdf(env, user, caseId, kind) {
  const report = await loadFieldReport(env, caseId, kind);
  if (!report) return { error: 'لا يوجد تقرير محفوظ' };
  const caseRow = await env.DB.prepare('SELECT * FROM est_cases WHERE id = ?').bind(caseId).first();
  if (!caseRow) return { error: 'ملف التركة غير موجود' };
  const office = await estOffice(env).catch(() => ({
    name: (typeof env?.LICENSE?.office === 'string' ? env.LICENSE.office : env?.LICENSE?.office?.name) || 'مكتب المحاماة',
  }));
  const version = Number(report.pdf_version || 0) + 1;
  const contentHash = await sha256Hex(JSON.stringify({ kind, data: report.data }));
  const day = today();
  const bytes = await buildFieldReportPdf({
    kind,
    report,
    caseRow,
    office,
    stamp: {
      version,
      ref: `${caseRow.case_no}-${kind.toUpperCase()}`,
      dateGreg: gregDate(day),
      dateHijri: hijriDate(day),
      contentHash,
    },
  });
  const sha256 = await sha256Hex(bytes);
  const fileKey = `prints/est/${caseId}/${kind}-v${version}-${sha256.slice(0, 8)}.pdf`;
  if (env?.FILES?.put) {
    try {
      await env.FILES.put(fileKey, bytes, { httpMetadata: { contentType: 'application/pdf' } });
    } catch {
      /* مخزن غير مربوط — يبقى الملف قابلًا للتوليد من الرابط */
    }
  }
  const now = stamp();
  await env.DB.prepare(
    `UPDATE est_field_reports SET pdf_key = ?, pdf_sha256 = ?, pdf_size = ?, pdf_version = ?,
       pdf_generated_at = ?, updated_at = ? WHERE id = ?`
  )
    .bind(fileKey, sha256, bytes.length, version, now, now, report.id)
    .run();
  await auditEst(
    env,
    user,
    caseId,
    kind === 'valuation' ? 'توليد PDF تقرير التثمين' : 'توليد PDF تقرير المسح',
    `النسخة ${version} — ${sha256.slice(0, 12)}`,
    'est_field_reports',
    report.id
  );
  /* نفس الصف بعد التحديث — بلا استعلام تحميل إضافي */
  return {
    report: { ...report, pdf_key: fileKey, pdf_sha256: sha256, pdf_size: bytes.length, pdf_version: version, pdf_generated_at: now, updated_at: now },
    file_key: fileKey,
    sha256,
    size: bytes.length,
  };
}

async function saveFieldReport(env, user, caseId, kind, body) {
  const raw = body?.report ?? body ?? {};
  const data = raw && typeof raw === 'object' ? raw : {};
  const checked = JSON.stringify(data);
  if (checked.length > 400000) return { error: 'حجم التقرير كبير جدًا — اختصر الحقول أو ارفع الملفات كمرفقات' };
  const now = stamp();
  const existing = await loadFieldReport(env, caseId, kind);
  if (existing && existing.user_id === user.id) {
    await env.DB.prepare('UPDATE est_field_reports SET data = ?, status = ?, updated_at = ? WHERE id = ?')
      .bind(checked, text(body?.status, 40) || existing.status || 'مسودة', now, existing.id)
      .run();
  } else if (existing) {
    await env.DB.prepare('UPDATE est_field_reports SET data = ?, status = ?, user_id = ?, updated_at = ? WHERE id = ?')
      .bind(checked, text(body?.status, 40) || 'مسودة', user.id, now, existing.id)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO est_field_reports (id, case_id, user_id, kind, status, data, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?)`
    )
      .bind(uid(), caseId, user.id, kind, text(body?.status, 40) || 'مسودة', checked, now, now)
      .run();
  }
  await auditEst(env, user, caseId, `حفظ ${fieldReportSpec(kind).label}`, checked.slice(0, 160));
  /* التقريران (المسح والتثمين) يُولّدان PDF ويُربطان بالمستندات عند كل حفظ — بلا تدخل من المستخدم */
  const pdf = await attachFieldReportPdf(env, user, caseId, kind).catch((e) => ({ error: e?.message || String(e) }));
  if (pdf?.report) return { report: pdf.report };
  return { report: await loadFieldReport(env, caseId, kind), pdf_error: pdf?.error || 'تعذر توليد PDF' };
}

const money = (v) => (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** طباعة التقرير بمقاس A4 وبترويسة المكتب — يُحفظ PDF من المتصفح */
async function printFieldReport(env, data, kind) {
  const office = await estOffice(env);
  const report = await loadFieldReport(env, data.case.id, kind);
  if (!report) return htmlResponse(estSheet({ office, kind: 'تقرير', title: 'لا يوجد تقرير محفوظ بعد', ref: data.case.case_no, bodyHtml: '<p>لم يُحفظ التقرير بعد.</p>' }));
  const d = report.data || {};
  const rows = (items, columns) =>
    `<table class="kv"><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
      (items || []).length
        ? items.map((r) => `<tr>${columns.map((c) => `<td>${esc(r[c] ?? '—')}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${columns.length}">— لا بيانات —</td></tr>`
    }</tbody></table>`;
  let body = '';
  if (kind === 'survey') {
    body = `
      <div class="est-section"><h3>الحصر المساحي ومطابقة البصائر</h3>
        <p>حالة المطابقة: ${esc(d.match?.status || '—')}${d.match?.notes ? ` — ${esc(d.match.notes)}` : ''}</p>
        <p>المساحة: ${esc(String(d.area?.quantity ?? '—'))} ${esc(d.area?.unit || '')} = ${money(d.area?.sqm)} م²</p>
      </div>
      <div class="est-section"><h3>تصنيف جودة الأرض</h3><p>${esc(d.quality || '—')}</p></div>
      <div class="est-section"><h3>قابلية القسمة وبدائل التجنيب</h3>
        <p>${esc(d.divisibility?.verdict || '—')}</p>
        ${rows(d.divisibility?.alternatives, ['text', 'share', 'amount'])}
      </div>
      <div class="est-section"><h3>الارتفاقات والمنافع المشتركة</h3>
        <p>الممرات (المساقط): ${esc(d.easements?.passages || '—')}</p>
        <p>مجاري السيول (المنازل): ${esc(d.easements?.floods || '—')}</p>
        <p>حصص المياه (الشِرب): ${esc(d.easements?.water || '—')}</p>
        <p>المسافات القانونية للنوافذ (المطلات): ${esc(d.easements?.windows || '—')}</p>
      </div>
      <div class="est-section"><h3>المواجهة والتسليم وغرس المعالم</h3>
        <p>${esc(d.handover?.notes || 'لم تُرفع محاضر المواجهة والتسليم بعد.')}</p>
      </div>`;
  } else {
    body = `
      <div class="est-section"><h3>الفحص المستندي والقانوني</h3>
        <p>الصك: ${esc(d.legal?.deed_no || '—')} · الترخيص: ${esc(d.legal?.license_no || '—')} · المخططات: ${esc(d.legal?.plans || '—')}</p>
        <p>المخالفات/القيود: ${esc(d.legal?.violations || '—')}</p>
      </div>
      <div class="est-section"><h3>المعاينة الميدانية</h3>
        <p>مساحة الأرض: ${money(d.field?.land_area)} م² · مساحة البناء: ${money(d.field?.building_area)} م²</p>
        <p>حالة الهيكل والأساسات: ${esc(d.field?.structure || '—')}</p>
        <p>التشطيبات والخدمات: ${esc(d.field?.finishes || '—')}</p>
        <p>العمر الافتراضي: ${esc(String(d.field?.age ?? '—'))} سنة · الإهلاك: ${money(d.field?.depreciation_pct)}%</p>
      </div>
      <div class="est-section"><h3>أساليب التقييم</h3>
        <p>التكلفة: إعادة البناء ${money(d.methods?.cost?.rebuild_cost)} − إهلاك ${money(d.methods?.cost?.depreciation)} + الأرض ${money(d.methods?.cost?.land_value)} = ${money(d.methods?.cost?.total)}</p>
        <p>المقارنة: ${money(d.methods?.comparison?.adjusted)} · الدخل: ${money(d.methods?.income?.total)}</p>
      </div>
      <div class="est-section"><h3>القيمة السوقية النهائية</h3><p style="font-size:16px;font-weight:700">${money(d.final_value)} ${esc(d.currency || 'ريال يمني')}</p></div>`;
  }
  const title = kind === 'survey' ? 'تقرير المسح الميداني والحصر المساحي' : 'تقرير التثمين العقاري';
  return htmlResponse(
    await estSheet({
      office,
      kind: 'تقرير فني',
      title,
      ref: data.case.case_no,
      bodyHtml: `<p class="muted small">الملف: ${esc(data.case.subject)} · التقرير: ${esc(report.status || 'مسودة')} · أعدّه: ${esc(report.author || '—')}</p>${body}`,
    })
  );
}

/* ------------------------------------------------------------------ */
/* المسارات                                                            */
/* ------------------------------------------------------------------ */
export async function handleEstRoutes(ctx) {
  const { request, env, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'est') return null;
  if (!perms?.modules?.includes('estates')) return fail('لا تملك صلاحية الوصول إلى وحدة المواريث', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  if (seg[2] === 'deadlines' && !seg[3] && method === 'GET') {
    if (isEstateFieldUser(user)) return ok({ alerts: [] });
    return ok(await estDeadlineAlerts(env));
  }

  /* ---------------- فحص سلامة تقارير الميدان (قراءة فقط) ---------------- */
  if (seg[2] === 'reports' && seg[3] === 'integrity' && !seg[4] && method === 'GET') {
    const rows = await loadAll(
      env,
      `SELECT r.id, r.case_id, r.kind, r.status, r.pdf_key, r.pdf_sha256, r.pdf_size,
              r.pdf_version, r.pdf_generated_at, r.updated_at,
              c.case_no, c.deceased_name, c.subject
         FROM est_field_reports r
         JOIN est_cases c ON c.id = r.case_id
         ${isEstateFieldUser(user) ? `WHERE ${estateFieldScope}` : ''}
         ORDER BY c.case_no, r.kind`,
      ...(isEstateFieldUser(user) ? [user.id, user.username || '', user.name || ''] : [])
    );

    const items = [];
    const counts = {
      cases: 0,
      reports: rows.length,
      with_pdf: 0,
      ok: 0,
      missing: 0,
      replaced: 0,
      not_generated: 0,
      record_incomplete: 0,
      archive_mismatch: 0,
    };
    const seenCases = new Set();

    for (const row of rows) {
      seenCases.add(row.case_id);
      const recordedSha = String(row.pdf_sha256 || '');
      const recordedSize = Number(row.pdf_size || 0);
      /* قراءة فقط: لا استدعاء لتوليد PDF ولا كتابة في المخزن أو قاعدة البيانات. */
      let bytes = null;
      if (row.pdf_key && env?.FILES?.get) {
        const object = await env.FILES.get(row.pdf_key).catch(() => null);
        if (object) bytes = await objectBytes(object);
      }
      const actualSha = bytes ? await sha256Hex(bytes) : '';
      const actualSize = bytes ? bytes.length : 0;
      const archived = row.pdf_key
        ? await env.DB.prepare('SELECT id, arc_id, sha256 FROM arc_documents WHERE file_key = ?')
            .bind(row.pdf_key)
            .first()
            .catch(() => null)
        : null;
      const archiveMatch = archived ? archived.sha256 === recordedSha : null;

      let integrityStatus = 'ok';
      let reason = '';
      if (!row.pdf_key) {
        integrityStatus = 'not_generated';
        reason = 'لا توجد نسخة PDF مرتبطة بالتقرير';
      } else {
        counts.with_pdf += 1;
        if (!bytes) {
          integrityStatus = 'missing';
          reason = 'ملف PDF غير موجود في المخزن';
        } else if (!recordedSha) {
          integrityStatus = 'record_incomplete';
          reason = 'سجل التقرير لا يحمل بصمة للملف';
        } else if (actualSha !== recordedSha || (recordedSize > 0 && actualSize !== recordedSize)) {
          integrityStatus = 'replaced';
          reason = 'بصمة الملف أو حجمه لا يطابق سجل التقرير';
        } else if (archived && !archiveMatch) {
          integrityStatus = 'archive_mismatch';
          reason = 'بصمة وثيقة الأرشيف لا تطابق سجل التقرير';
        }
      }
      counts[integrityStatus] += 1;

      items.push({
        report_id: row.id,
        case_id: row.case_id,
        case_no: row.case_no,
        deceased_name: row.deceased_name,
        subject: row.subject,
        kind: row.kind,
        title: fieldReportSpec(row.kind).label,
        report_status: row.status || '',
        pdf_key: row.pdf_key || '',
        pdf_version: Number(row.pdf_version || 0),
        pdf_generated_at: row.pdf_generated_at || '',
        recorded_sha256: recordedSha,
        recorded_size: recordedSize,
        actual_sha256: actualSha,
        actual_size: actualSize,
        archive: archived
          ? { id: archived.id, arc_id: archived.arc_id, sha256: archived.sha256 || '', match: archiveMatch }
          : null,
        status: integrityStatus,
        ok: integrityStatus === 'ok',
        reason,
      });
    }

    counts.cases = seenCases.size;
    const issues = items.filter((item) => item.status !== 'ok' && item.status !== 'not_generated');
    return ok({
      ok: issues.length === 0,
      read_only: true,
      checked_at: stamp(),
      totals: counts,
      items,
      issues,
      missing: issues.filter((item) => item.status === 'missing'),
      replaced: issues.filter((item) => item.status === 'replaced'),
    });
  }

  /* معاينة فورية لحاسبة المواريث داخل شاشة الفتح (محاكي القسمة) */
  if (seg[2] === 'preview' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const heirs = cleanHeirs(body.heirs, '');
    const assets = cleanAssets(body.assets);
    const liabilities = cleanLiabilities(body.liabilities);
    return ok(
      computeEstateShares({
        heirs,
        assets,
        liabilities,
        school: ['shafii', 'maliki', 'hanbali', 'hanafi'].includes(body.school) ? body.school : 'shafii',
      })
    );
  }

  if (seg[2] !== 'cases') return fail('مسار المواريث غير معروف', 404);

  /* ---------------- القائمة ---------------- */
  if (!seg[3] && method === 'GET') {
    const rows = await loadAll(
      env,
      `SELECT c.*,
              (SELECT COUNT(*) FROM est_heirs h WHERE h.case_id = c.id) AS heirs_count,
              (SELECT COUNT(*) FROM est_experts e WHERE e.case_id = c.id) AS experts_count,
              (SELECT COUNT(*) FROM est_assets a WHERE a.case_id = c.id) AS assets_count,
              (SELECT COUNT(*) FROM est_sessions s WHERE s.case_id = c.id) AS sessions_count,
              (SELECT COUNT(*) FROM est_exhibits x WHERE x.case_id = c.id) AS exhibits_count
         FROM est_cases c
         ${isEstateFieldUser(user) ? `WHERE ${estateFieldScope}` : ''}
         ORDER BY c.created_at DESC`,
      ...(isEstateFieldUser(user) ? [user.id, user.username || '', user.name || ''] : [])
    );
    return ok({ cases: rows, total: rows.length, today: today() });
  }

  /* ---------------- إنشاء ملف تركة ---------------- */
  if (!seg[3] && method === 'POST') {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط — لا إنشاء', 403);
    const gate = await trialGate(env);
    if (gate) return gate;
    const body = await request.json().catch(() => ({}));
    const fields = caseFieldsFrom(body);
    if (!fields.subject) return fail('موضوع القسمة مطلوب', 400);
    if (!fields.deceased_name) return fail('اسم المورث مطلوب', 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.deceased_death_date)) return fail('تاريخ وفاة المورث مطلوب', 400);

    if (fields.proof_file_key) {
      const problem = await fileStoredProblem(env, fields.proof_file_key, true);
      if (problem) return fail(`وثيقة حصر الورثة — ${problem}`, 400);
    }
    if (fields.commission_file_key) {
      const problem = await fileStoredProblem(env, fields.commission_file_key, true);
      if (problem) return fail(`صورة التكليف — ${problem}`, 400);
    }

    const heirs = cleanHeirs(body.heirs, '');
    if (!heirs.length) return fail('أضف ورثة المورث أولًا', 400);
    const assets = cleanAssets(body.assets);
    const liabilities = cleanLiabilities(body.liabilities);
    const inheritance = computeEstateShares({ heirs, assets, liabilities, school: fields.school });
    if (!inheritance.valid) {
      return fail(`التوزيع غير مكتمل (${inheritance.totalPercent}%) — يجب أن يكتمل التوزيع 100% قبل الحفظ`, 400);
    }

    const id = uid();
    const caseNo = await nextEstCaseNo(env);
    const now = stamp();
    await env.DB.prepare(
      `INSERT INTO est_cases
        (id, case_no, opened_at, request_date, subject, legal_ref, cluster_json, commission_type,
         commission_file_key, commission_file_name, deceased_name, deceased_death_date, deceased_cert_no,
         deceased_national_id, proof_type, proof_date, proof_source, proof_file_key, proof_file_name,
         secretary, finance_officer, school, status, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        id,
        caseNo,
        fields.request_date,
        fields.request_date,
        fields.subject,
        fields.legal_ref,
        JSON.stringify(fields.cluster),
        fields.commission_type,
        fields.commission_file_key,
        fields.commission_file_name,
        fields.deceased_name,
        fields.deceased_death_date,
        fields.deceased_cert_no,
        fields.deceased_national_id,
        fields.proof_type,
        fields.proof_date,
        fields.proof_source,
        fields.proof_file_key,
        fields.proof_file_name,
        fields.secretary,
        fields.finance_officer,
        fields.school,
        fields.status,
        user.id,
        now,
        now
      )
      .run();

    await replaceExperts(env, id, cleanExperts(body.experts || body.committee));
    await replaceHeirs(env, id, heirs.map((h) => ({ ...h, case_id: id })));
    const storedAssets = assets.map((a, i) => ({ ...a, sort_order: i }));
    await replaceAssets(env, id, storedAssets);
    await replaceLiabilities(env, id, liabilities);

    /* بيانات المسح المرسلة مع الأصل تُحفظ في جدول المسح المستقل */
    const surveys = Array.isArray(body.survey) ? body.survey.slice(0, 200) : [];
    const insertedAssets = await loadAll(env, 'SELECT id, title FROM est_assets WHERE case_id = ? ORDER BY sort_order ASC', id);
    for (const s of surveys) {
      const asset = insertedAssets.find((a) => a.id === s.asset_id) || insertedAssets[num(s.asset_index) || 0];
      if (!asset) continue;
      const unit = SURVEY_UNITS[s.unit] ? s.unit : 'متر مربع';
      const area = Math.max(0, num(s.area));
      await env.DB.prepare(
        `INSERT INTO est_survey_data
          (id, case_id, asset_id, method, area, unit, area_sqm, value, surveyor, survey_date,
           report_file_key, report_file_name, map_file_key, map_file_name, notes, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(
          uid(),
          id,
          asset.id,
          s.method === 'مستندي' ? 'مستندي' : 'رقمي',
          area,
          unit,
          areaToSqm(area, unit),
          Math.max(0, num(s.value)),
          text(s.surveyor, 200),
          text(s.survey_date, 10) || null,
          text(s.report_file_key, 500),
          text(s.report_file_name, 300),
          text(s.map_file_key, 500),
          text(s.map_file_name, 300),
          text(s.notes, 2000),
          now
        )
        .run();
    }

    await auditEst(env, user, id, 'إنشاء ملف تركة', `${caseNo} — ${fields.deceased_name}`);
    return ok(await loadEstCase(env, id), 201);
  }

  const caseId = seg[3];
  const row = await env.DB.prepare('SELECT * FROM est_cases WHERE id = ?').bind(caseId).first();
  if (!row) return fail('ملف التركة غير موجود', 404);
  if (!(await canOpenEstCase(env, user, caseId))) {
    return fail('هذا الملف غير مكلّف به لحسابك', 403);
  }
  const resource = seg[4] || '';
  const lockedFor = (u) => Boolean(row.final_locked) && !isAdmin(u);

  /* ---------------- الطباعة ---------------- */
  if (resource === 'print' && method === 'GET') {
    const kind = seg[5];
    const data = await loadEstCase(env, caseId);
    if (kind === 'case') return htmlResponse(await printCaseCover(env, data));
    if (kind === 'inventory') return htmlResponse(await printInventory(env, data));
    if (kind === 'project') return htmlResponse(await printProject(env, data));
    if (kind === 'exhibits') {
      const heirId = String(new URL(request.url).searchParams.get('heir') || '');
      return htmlResponse(await printExhibitsIndex(env, data, { heirId }));
    }
    if (kind === 'minutes') {
      const params = new URL(request.url).searchParams;
      const sessionId = params.get('session');
      const session = data.sessions.find((s) => s.id === sessionId) || data.sessions[data.sessions.length - 1];
      if (!session) return fail('أنشئ الجلسة أولًا ثم اطبع نموذج المحضر', 400);
      const pages = normalizeMinutePages(params.get('pages'));
      /* بلا خيار في الرابط تُستخدم الترويسة المحفوظة مع الجلسة نفسها */
      const letterhead = normalizeMinuteLetterhead(params.get('letterhead') || session.minute_letterhead);
      return htmlResponse(await printMinutes(env, data, session, { pages, letterhead }));
    }
    if (kind === 'survey' || kind === 'valuation') return printFieldReport(env, data, kind);
    if (kind === 'tarkeaz' || kind === 'farz' || kind === 'delivery') {
      const heirName = new URL(request.url).searchParams.get('heir') || '';
      return htmlResponse(await printDistribution(env, data, kind, heirName));
    }
    if (kind === 'receipt') {
      const receiptId = new URL(request.url).searchParams.get('id');
      const liability = data.liabilities.find((l) => l.id === receiptId);
      if (!liability) return fail('سند الاستلام غير موجود', 404);
      return htmlResponse(await printReceipt(env, data, liability));
    }
    return fail('نوع الطباعة غير معروف', 404);
  }

  /* ---------------- PDF مؤرشف مؤرشف مرتبط بسجل الأكليشة ---------------- */
  if (resource === 'pdf' && method === 'GET') {
    const kind = seg[5];
    if (!DISTRIBUTION_KINDS.includes(kind)) return fail('نوع الأكليشة غير معروف', 404);
    const data = await loadEstCase(env, caseId);
    const distribution = data.distributions[kind];
    if (!distribution) return fail('ولّد الأكليشة أولًا ثم اطلب نسخة PDF مرتبطة بسجلها', 409);
    /* الأكليشة الموقّعة لا يُعاد توليد ملفها إلا لمدير المكتب (وتبقى المقارنة ظاهرة في التحقق) */
    if (distribution.locked && !isAdmin(user)) {
      return fail('الأكليشة مقفلة — نسخة PDF المؤرشفة لا تُعاد توليدها إلا لمدير المكتب', 423);
    }
    const heirName = kind === 'farz' ? new URL(request.url).searchParams.get('heir') || '' : '';
    const version = Number(distribution.pdf_version || 0) + 1;
    /* بصمة المحتوى = البيانات التي وُلّد منها الملف، لا بايتات الملف نفسه،
       حتى يمكن إعادتها في المطبوع ومقارنتها مع السجل. */
    const contentHash = await sha256Hex(
      JSON.stringify({ case: data.case, inheritance: data.inheritance, assets: data.assets, kind, heir: heirName })
    );
    const office = await estOffice(env);
    const day = today();
    const bytes = await buildEstatePdf({
      data,
      kind,
      heir: heirName,
      office,
      stamp: {
        version,
        ref: `${data.case.case_no}-${kind.toUpperCase()}`,
        dateGreg: gregDate(day),
        dateHijri: hijriDate(day),
        contentHash,
      },
    });
    const sha256 = await sha256Hex(bytes);
    const fileKey = `prints/est/${caseId}/${kind}-v${version}-${sha256.slice(0, 8)}.pdf`;
    if (env?.FILES?.put) {
      try {
        await env.FILES.put(fileKey, bytes, { httpMetadata: { contentType: 'application/pdf' } });
      } catch {
        /* مخزن غير مربوط — يبقى الملف قابلاً للتنزيل والربط بالسجل */
      }
    }
    const now = stamp();
    await env.DB.prepare(
      `UPDATE est_distributions SET pdf_key = ?, pdf_sha256 = ?, pdf_size = ?, pdf_version = ?, pdf_source_sha256 = ?,
         pdf_heir = ?, pdf_generated_at = ?, pdf_by = ?, updated_at = ? WHERE id = ?`
    )
      .bind(fileKey, sha256, bytes.length, version, contentHash, heirName, now, user.name || user.username, now, distribution.id)
      .run();
    await auditEst(
      env,
      user,
      caseId,
      `توليد PDF ${DISTRIBUTION_LABELS[kind]}`,
      `النسخة ${version} — ${sha256.slice(0, 12)}`,
      'est_distributions',
      distribution.id
    );
    const fileName = `WHB-${data.case.case_no}-${kind}-v${version}-${sha256.slice(0, 7)}.pdf`;
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="${fileName}"`,
        'x-document-sha256': sha256,
        'x-document-version': String(version),
        'cache-control': 'private, no-store',
      },
    });
  }

  /* ---------------- التحقق من النسخة والنسخة الموقّعة ---------------- */
  if (resource === 'prints' && method === 'GET') {
    const kind = seg[5];
    if (!DISTRIBUTION_KINDS.includes(kind)) return fail('نوع الأكليشة غير معروف', 404);
    const data = await loadEstCase(env, caseId);
    const d = data.distributions[kind];
    if (!d) return fail('لا يوجد سجل أكليشة لهذا النوع', 404);
    return ok({
      kind,
      label: DISTRIBUTION_LABELS[kind],
      status: d.status,
      locked: Boolean(d.locked),
      pdf: d.pdf_sha256
        ? {
            version: d.pdf_version,
            sha256: d.pdf_sha256,
            size: d.pdf_size,
            key: d.pdf_key,
            heir: d.pdf_heir || '',
            source_sha256: d.pdf_source_sha256 || null,
            generated_at: d.pdf_generated_at,
            generated_by: d.pdf_by,
            url: `/api/est/cases/${caseId}/pdf/${kind}${
              d.pdf_heir ? `?heir=${encodeURIComponent(d.pdf_heir)}` : ''
            }`,
          }
        : null,
      signed: d.signed_file_key
        ? {
            key: d.signed_file_key,
            name: d.signed_file_name,
            at: d.signed_at,
            by: d.signed_by,
            sha256: d.signed_sha256 || null,
            pdf_sha256_at_signing: d.signed_pdf_sha256 || null,
            /* أُوقّعت نسخة PDF هذه ولم تُعدَّ ولّد بعدها */
            unchanged_since_signing: Boolean(d.signed_pdf_sha256 && d.pdf_sha256 && d.signed_pdf_sha256 === d.pdf_sha256),
          }
        : null,
    });
  }

  if (!resource && method === 'GET') {
    const url = new URL(request.url);
    return ok(await loadEstCase(env, caseId, url.searchParams.get('school') || undefined));
  }

  /* ---------------- تعديل/حذف الملف ---------------- */
  if (!resource && (method === 'PATCH' || method === 'PUT')) {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (lockedFor(user)) return fail('الملف مقفل نهائيًا بعد التسليم — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    const fields = caseFieldsFrom({
      ...row,
      ...body,
      cluster: body.cluster ?? parseJson(row.cluster_json, []),
      deceased: {
        name: row.deceased_name,
        death_date: row.deceased_death_date,
        cert_no: row.deceased_cert_no,
        national_id: row.deceased_national_id,
        ...(body.deceased || {}),
      },
      proof: {
        type: row.proof_type,
        date: row.proof_date,
        source: row.proof_source,
        file_key: row.proof_file_key,
        file_name: row.proof_file_name,
        ...(body.proof || {}),
      },
    });
    const sets = [
      'request_date = ?',
      'subject = ?',
      'legal_ref = ?',
      'cluster_json = ?',
      'commission_type = ?',
      'commission_file_key = ?',
      'commission_file_name = ?',
      'deceased_name = ?',
      'deceased_death_date = ?',
      'deceased_cert_no = ?',
      'deceased_national_id = ?',
      'proof_type = ?',
      'proof_date = ?',
      'proof_source = ?',
      'proof_file_key = ?',
      'proof_file_name = ?',
      'secretary = ?',
      'finance_officer = ?',
      'school = ?',
      'status = ?',
      'updated_at = ?',
    ];
    if (!fields.subject) return fail('موضوع القسمة لا يكون فارغًا', 400);
    await env.DB.prepare(`UPDATE est_cases SET ${sets.join(', ')} WHERE id = ?`)
      .bind(
        fields.request_date,
        fields.subject,
        fields.legal_ref,
        JSON.stringify(fields.cluster),
        fields.commission_type,
        fields.commission_file_key,
        fields.commission_file_name,
        fields.deceased_name,
        fields.deceased_death_date,
        fields.deceased_cert_no,
        fields.deceased_national_id,
        fields.proof_type,
        fields.proof_date,
        fields.proof_source,
        fields.proof_file_key,
        fields.proof_file_name,
        fields.secretary,
        fields.finance_officer,
        fields.school,
        fields.status,
        stamp(),
        caseId
      )
      .run();
    await auditEst(env, user, caseId, 'تعديل ملف تركة', 'تحديث البيانات الأساسية');
    return ok(await loadEstCase(env, caseId));
  }

  if (!resource && method === 'DELETE') {
    if (!perms.canDelete) return fail('لا تملك صلاحية الحذف', 403);
    for (const table of [
      'est_exhibits',
      'est_sessions',
      'est_distributions',
      'est_survey_data',
      'est_liabilities',
      'est_assets',
      'est_heirs',
      'est_experts',
    ]) {
      await env.DB.prepare(`DELETE FROM ${table} WHERE case_id = ?`).bind(caseId).run();
    }
    await env.DB.prepare('DELETE FROM est_cases WHERE id = ?').bind(caseId).run();
    await auditEst(env, user, caseId, 'حذف ملف تركة', row.case_no);
    return ok({ deleted: true });
  }

  /* ---------------- الكتل الإلزامية للصياغة ---------------- */
  /* ---------------- تحقق ظاهر: بصمة PDF ونسخته وربطه بسجل التقرير ---------------- */
  if ((resource === 'valuation' || resource === 'survey') && seg[5] === 'verify') {
    if (method !== 'GET') return fail('طريقة غير مدعومة', 405);
    const kind = resource;
    const report = await loadFieldReport(env, caseId, kind);
    if (!report) return fail('لا يوجد تقرير محفوظ للتحقق منه', 404);
    const recorded = {
      pdf_key: report.pdf_key || '',
      pdf_sha256: report.pdf_sha256 || '',
      pdf_size: Number(report.pdf_size || 0),
      pdf_version: Number(report.pdf_version || 0),
      pdf_generated_at: report.pdf_generated_at || '',
    };
    /* التحقق للقراءة فقط: لا يعيد التوليد، وإلا لخفى استبدال الملف */
    let bytes = null;
    if (recorded.pdf_key && env?.FILES?.get) {
      const object = await env.FILES.get(recorded.pdf_key).catch(() => null);
      if (object) bytes = await objectBytes(object);
    }
    const actual_sha256 = bytes ? await sha256Hex(bytes) : '';
    const match = Boolean(
      bytes && recorded.pdf_sha256 && actual_sha256 === recorded.pdf_sha256 && bytes.length === recorded.pdf_size
    );
    const archived = await env.DB.prepare('SELECT id, arc_id, sha256 FROM arc_documents WHERE file_key = ?')
      .bind(recorded.pdf_key)
      .first()
      .catch(() => null);
    return ok({
      ok: match,
      kind,
      report_id: report.id,
      title: kind === 'valuation' ? 'تقرير التثمين العقاري' : 'تقرير المسح الميداني والحصر المساحي',
      status: report.status || '',
      ...recorded,
      stored: Boolean(bytes),
      actual_sha256,
      actual_size: bytes ? bytes.length : 0,
      match,
      archive: archived
        ? { id: archived.id, arc_id: archived.arc_id, sha256: archived.sha256, match: archived.sha256 === recorded.pdf_sha256 }
        : null,
      checked_at: stamp(),
      reason: !bytes
        ? 'ملف PDF غير موجود في المخزن'
        : match
          ? ''
          : 'بصمة الملف أو حجمه لا يطابق سجل التقرير',
    });
  }

  /* ---------------- نسخة PDF المرتبطة بتقرير التثمين/المسح ---------------- */
  if ((resource === 'valuation' || resource === 'survey') && seg[5] === 'pdf') {
    const kind = resource;
    if (method === 'POST') {
      const denied = fieldWriteDenied(user, fieldReportSpec(kind).duties);
      if (denied) return fail('توليد نسخة PDF من عمل صاحب التقرير', 403);
      const pdf = await attachFieldReportPdf(env, user, caseId, kind);
      if (pdf.error) return fail(pdf.error, 400);
      return ok({ ok: true, pdf: { key: pdf.file_key, sha256: pdf.sha256, size: pdf.size, version: pdf.report?.pdf_version } });
    }
    if (method !== 'GET') return fail('طريقة غير مدعومة', 405);
    let report = await loadFieldReport(env, caseId, kind);
    if (!report) return fail('احفظ التقرير أولًا ثم نزّل نسخته', 404);
    let bytes = null;
    if (report.pdf_key && env?.FILES?.get) {
      const object = await env.FILES.get(report.pdf_key).catch(() => null);
      if (object) bytes = await objectBytes(object);
    }
    if (!bytes) {
      const pdf = await attachFieldReportPdf(env, user, caseId, kind);
      if (pdf.error) return fail(pdf.error, 400);
      report = pdf.report;
      const object = await env.FILES.get(report.pdf_key).catch(() => null);
      bytes = object ? await objectBytes(object) : null;
    }
    if (!bytes) return fail('ملف PDF غير متوفر — أعد توليده', 409);
    const fileName = `WHB-${row.case_no}-${kind}-v${report.pdf_version || 1}.pdf`;
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="${fileName}"`,
        'x-document-sha256': report.pdf_sha256 || '',
        'x-document-version': String(report.pdf_version || 1),
        'cache-control': 'private, no-store',
      },
    });
  }

  /* ---------------- تقرير المسح الميداني / التثمين العقاري ---------------- */
  if (FIELD_REPORT_KINDS[resource]) {
    const spec = FIELD_REPORT_KINDS[resource];
    if (method === 'GET') {
      return ok({ report: await loadFieldReport(env, caseId, spec.kind), units: LAND_UNITS });
    }
    if (method === 'PUT' || method === 'POST') {
      const denied = fieldWriteDenied(user, spec.duties);
      if (denied) return fail(spec.kind === 'valuation' ? 'التثمين من عمل المهندس المثمّن' : 'المسح من عمل المهندس المساح أو عدل القسمة', 403);
    }
    if (method === 'POST' || method === 'PUT') {
      const body = await request.json().catch(() => ({}));
      const result = await saveFieldReport(env, user, caseId, spec.kind, body);
      if (result.error) return fail(result.error, 400);
      return ok(result.report);
    }
  }

  if (resource === 'draft' && (method === 'PUT' || method === 'POST')) {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (fieldWriteDenied(user, [])) return fail('صياغة المحضر من عمل المكتب — لا يعدّلها حساب ميداني', 403);
    if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    await env.DB.prepare(
      'UPDATE est_cases SET draft_preamble = ?, draft_facts = ?, draft_concentration = ?, draft_distribution = ?, updated_at = ? WHERE id = ?'
    )
      .bind(
        text(body.preamble ?? row.draft_preamble, 40000),
        text(body.facts ?? row.draft_facts, 40000),
        text(body.concentration ?? row.draft_concentration, 40000),
        text(body.distribution ?? row.draft_distribution, 40000),
        stamp(),
        caseId
      )
      .run();
    await auditEst(env, user, caseId, 'حفظ كتل الصياغة', 'الديباجة/الوقائع/التراكيز/الفروز');
    return ok(await loadEstCase(env, caseId));
  }

  /* ---------------- هيئة القسمة والخبراء ---------------- */
  if (resource === 'experts' && (method === 'PUT' || method === 'POST')) {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (fieldWriteDenied(user, [])) return fail('تعديل فريق الملف من صلاحية المكتب', 403);
    if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    await replaceExperts(env, caseId, cleanExperts(body.items || body.experts));
    await auditEst(env, user, caseId, 'تعديل هيئة القسمة', 'الهيئة والصلاحيات الميدانية');
    return ok(await loadEstCase(env, caseId));
  }

  /* ---------------- الورثة ---------------- */
  if (resource === 'heirs' && (method === 'PUT' || method === 'POST')) {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (fieldWriteDenied(user, [])) return fail('تعديل الورثة من صلاحية المكتب', 403);
    if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    const heirs = cleanHeirs(body.items || body.heirs, caseId);
    if (!heirs.length) return fail('أضف وارثًا واحدًا على الأقل', 400);
    const assets = await loadAll(env, 'SELECT * FROM est_assets WHERE case_id = ?', caseId);
    const liabilities = await loadAll(env, 'SELECT * FROM est_liabilities WHERE case_id = ?', caseId);
    const inheritance = computeEstateShares({ heirs, assets, liabilities, school: row.school });
    if (!inheritance.valid) {
      return fail(`التوزيع غير مكتمل (${inheritance.totalPercent}%) — صحّح الأنصبة قبل الحفظ`, 400);
    }
    await replaceHeirs(env, caseId, heirs);
    await auditEst(env, user, caseId, 'تعديل الورثة', `${heirs.length} وارثًا`);
    return ok(await loadEstCase(env, caseId));
  }

  /* ---------------- الأصول والمسح ---------------- */
  if (resource === 'assets' && (method === 'PUT' || method === 'POST')) {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (fieldWriteDenied(user, ['divider'])) return fail('حصر الأصول وجردها من عمل عدل القسمة', 403);
    if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    await replaceAssets(env, caseId, cleanAssets(body.items || body.assets));
    await auditEst(env, user, caseId, 'تعديل الأصول', 'حصر الأصول وبيانات المسح');
    return ok(await loadEstCase(env, caseId));
  }

  if (resource === 'survey' && seg[5] && (method === 'PUT' || method === 'PATCH')) {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (fieldWriteDenied(user, ['survey', 'divider'])) return fail('إدخال المسح من عمل المهندس المساح أو عدل القسمة', 403);
    if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const assetId = seg[5];
    const asset = await env.DB.prepare('SELECT * FROM est_assets WHERE id = ? AND case_id = ?').bind(assetId, caseId).first();
    if (!asset) return fail('الأصل غير موجود', 404);
    const body = await request.json().catch(() => ({}));
    const unit = SURVEY_UNITS[body.unit] ? body.unit : asset.unit;
    const area = Math.max(0, num(body.area, asset.area));
    const value = Math.max(0, num(body.value, asset.value));
    const now = stamp();
    const existing = await env.DB.prepare('SELECT * FROM est_survey_data WHERE asset_id = ?').bind(assetId).first();
    const payload = [
      body.method === 'مستندي' ? 'مستندي' : 'رقمي',
      area,
      unit,
      areaToSqm(area, unit),
      value,
      text(body.surveyor, 200),
      text(body.survey_date, 10) || null,
      text(body.report_file_key, 500),
      text(body.report_file_name, 300),
      text(body.map_file_key, 500),
      text(body.map_file_name, 300),
      text(body.notes, 2000),
      now,
    ];
    if (existing) {
      await env.DB.prepare(
        `UPDATE est_survey_data SET method=?, area=?, unit=?, area_sqm=?, value=?, surveyor=?, survey_date=?,
           report_file_key=?, report_file_name=?, map_file_key=?, map_file_name=?, notes=?, updated_at=? WHERE asset_id=?`
      )
        .bind(...payload, assetId)
        .run();
    } else {
      await env.DB.prepare(
        `INSERT INTO est_survey_data
          (id, case_id, asset_id, method, area, unit, area_sqm, value, surveyor, survey_date,
           report_file_key, report_file_name, map_file_key, map_file_name, notes, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(uid(), caseId, assetId, ...payload)
        .run();
    }
    await env.DB.prepare('UPDATE est_assets SET area=?, unit=?, area_sqm=?, value=? WHERE id=?')
      .bind(area, unit, areaToSqm(area, unit), value, assetId)
      .run();
    await auditEst(env, user, caseId, 'تحديث بيانات المسح', `${asset.title} — ${area} ${unit}`, 'est_survey_data', assetId);
    return ok(await loadEstCase(env, caseId));
  }

  if (resource === 'objection' && method === 'POST') {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    const body = await request.json().catch(() => ({}));
    const surveyId = text(body.survey_id, 80);
    if (surveyId) {
      await env.DB.prepare("UPDATE est_survey_data SET objection_status = 'filed' WHERE id = ? AND case_id = ?")
        .bind(surveyId, caseId)
        .run();
    }
    await env.DB.prepare('UPDATE est_cases SET objection_filed_at = ?, updated_at = ? WHERE id = ?')
      .bind(stamp(), stamp(), caseId)
      .run();
    await auditEst(env, user, caseId, 'تسجيل اعتراض على تقرير المسح', text(body.note, 500) || 'اعتراض مقدم');
    return ok(await loadEstCase(env, caseId));
  }

  /* ---------------- الخصوم والديون ---------------- */
  if (resource === 'liabilities' && (method === 'PUT' || method === 'POST')) {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
    const body = await request.json().catch(() => ({}));
    await replaceLiabilities(env, caseId, cleanLiabilities(body.items || body.liabilities));
    await auditEst(env, user, caseId, 'تعديل الخصوم', 'الديون ونفقات القسمة');
    return ok(await loadEstCase(env, caseId));
  }

  if (resource === 'liabilities' && seg[6] === 'receipt' && method === 'POST') {
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    const liabilityId = seg[5];
    const liability = await env.DB.prepare('SELECT * FROM est_liabilities WHERE id = ? AND case_id = ?')
      .bind(liabilityId, caseId)
      .first();
    if (!liability) return fail('البند غير موجود', 404);
    const body = await request.json().catch(() => ({}));
    const problem = await fileStoredProblem(env, body.file_key, true);
    if (problem) return fail(`صورة السند الموقّع إلزامية — ${problem}`, 400);
    await env.DB.prepare(
      'UPDATE est_liabilities SET receipt_no = ?, receipt_file_key = ?, receipt_file_name = ? WHERE id = ?'
    )
      .bind(text(body.receipt_no, 120) || receiptNoFor(row.case_no, liabilityId), text(body.file_key, 500), text(body.file_name, 300), liabilityId)
      .run();
    await auditEst(env, user, caseId, 'أرشفة سند استلام', liability.title, 'est_liabilities', liabilityId);
    return ok(await loadEstCase(env, caseId));
  }

  /* ---------------- الجلسات ---------------- */
  if (resource === 'sessions') {
    const sessionId = seg[5] || '';
    if (method !== 'GET' && fieldWriteDenied(user, ['clerk', 'divider'])) {
      return fail('رفع المحاضر من عمل أمين السر أو عدل القسمة', 403);
    }

    if (method === 'GET') return ok({ sessions: (await loadEstCase(env, caseId)).sessions });

    if (!sessionId && method === 'POST') {
      if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
      if (!row.proof_file_key) {
        return fail('لا يمكن جدولة أي جلسة فرز قبل رفع وثيقة إثبات صفة الورثة', 409);
      }
      const sessions = await loadAll(env, 'SELECT * FROM est_sessions WHERE case_id = ? ORDER BY seq ASC', caseId);
      const last = sessions[sessions.length - 1];
      if (last && last.status !== 'archived_locked') {
        return fail(`أرشف وارفع المحضر الموقّع للجلسة ${last.seq} (${last.minute_no}) قبل إنشاء جلسة جديدة`, 409);
      }
      const body = await request.json().catch(() => ({}));
      const seq = (sessions.reduce((m, s) => Math.max(m, Number(s.seq) || 0), 0) || 0) + 1;
      const minuteNo = formatMinuteNo(row.case_no, seq);
      const now = stamp();
      await env.DB.prepare(
        `INSERT INTO est_sessions
          (id, case_id, seq, minute_no, session_date, session_time, place, attendees, decisions, next_date,
           status, minute_letterhead, minute_court, minute_judge, minute_members,
           created_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
        .bind(
          uid(),
          caseId,
          seq,
          minuteNo,
          text(body.session_date || body.date, 10) || today(),
          text(body.session_time || body.time, 10),
          text(body.place, 300),
          text(body.attendees, 2000),
          text(body.decisions, 20000),
          text(body.next_date, 10),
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
      await auditEst(env, user, caseId, 'إنشاء جلسة فرز', minuteNo);
      return ok(await loadEstCase(env, caseId), 201);
    }

    if (sessionId) {
      const session = await env.DB.prepare('SELECT * FROM est_sessions WHERE id = ? AND case_id = ?')
        .bind(sessionId, caseId)
        .first();
      if (!session) return fail('الجلسة غير موجودة', 404);

      if (seg[6] === 'archive' && method === 'POST') {
        if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
        if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
        if (session.status === 'archived_locked' && !isAdmin(user)) {
          return fail('هذا المحضر مؤرشف ومقفل — لا يمكن استبداله إلا بصلاحية مدير المكتب', 423);
        }
        const body = await request.json().catch(() => ({}));
        const expectedSeal = await signatureManifest(estMinuteSignatureGroups(await loadEstCase(env, caseId)));
        /* الفحص والقفل والوسم في وحدة مشتركة مع التحكيم */
        const sealed = await archiveSignedMinute(env, {
          table: 'est_sessions',
          exhibitsTable: 'est_exhibits',
          sessionId,
          minuteNo: session.minute_no,
          body,
          user,
          expected: expectedSeal,
          now: stamp(),
          checkTextNames: false,
        });
        if (!sealed.ok) return fail(sealed.error, sealed.status);
        await auditEst(
          env,
          user,
          caseId,
          'أرشفة محضر فرز',
          `${session.minute_no} — مقفل للقراءة فقط${sealed.note}`,
          'est_sessions',
          sessionId
        );
        if (user.role === 'clerk') {
          await notifyUpload(env, user, {
            title: `محضر قسمة مؤرشف: ${session.minute_no}`,
            detail: `ملف ${row.case_no || ''} — جلسة ${session.session_date || ''}`,
            extraUserIds: [row.created_by],
          });
        }
        return ok(await loadEstCase(env, caseId));
      }

      if (method === 'PATCH' || method === 'PUT') {
        if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
        if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
        if (session.status === 'archived_locked') return fail('المحضر مؤرشف ومقفل — لا تعديل', 423);
        const body = await request.json().catch(() => ({}));
        /* ترويسة المحضر تُعدّل للمسودة فقط؛ المحضر المؤرشف مقفول قبل هذا السطر */
        const letterheadSaved =
          'minute_letterhead' in body || 'letterhead' in body
            ? normalizeMinuteLetterhead(body.minute_letterhead ?? body.letterhead)
            : normalizeMinuteLetterhead(session.minute_letterhead);
        const courtSaved = 'minute_court' in body ? text(body.minute_court, 200) : session.minute_court || '';
        const judgeSaved = 'minute_judge' in body ? text(body.minute_judge, 200) : session.minute_judge || '';
        const membersSaved = 'minute_members' in body ? text(body.minute_members, 500) : session.minute_members || '';
        await env.DB.prepare(
          `UPDATE est_sessions SET session_date = ?, session_time = ?, place = ?, attendees = ?, decisions = ?,
             next_date = ?, minute_letterhead = ?, minute_court = ?, minute_judge = ?, minute_members = ?,
             updated_at = ? WHERE id = ?`
        )
          .bind(
            text(body.session_date ?? session.session_date, 10),
            text(body.session_time ?? session.session_time, 10),
            text(body.place ?? session.place, 300),
            text(body.attendees ?? session.attendees, 2000),
            text(body.decisions ?? session.decisions, 20000),
            text(body.next_date ?? session.next_date, 10),
            letterheadSaved,
            courtSaved,
            judgeSaved,
            membersSaved,
            stamp(),
            sessionId
          )
          .run();
        await auditEst(env, user, caseId, 'تعديل جلسة فرز', session.minute_no, 'est_sessions', sessionId);
        return ok(await loadEstCase(env, caseId));
      }

      if (method === 'DELETE') {
        if (!canEditEst(perms) && !perms.canDelete) return fail('صلاحيتك للقراءة فقط — لا حذف', 403);
        if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
        if (session.status === 'archived_locked') return fail('المحضر مؤرشف ومقفل — لا يُعدّل ولا يُحذف', 423);
        await env.DB.prepare('DELETE FROM est_exhibits WHERE session_id = ?').bind(sessionId).run();
        await env.DB.prepare('DELETE FROM est_sessions WHERE id = ?').bind(sessionId).run();
        await auditEst(env, user, caseId, 'حذف مسودة جلسة فرز', `${session.minute_no} — مسودة غير مؤرشفة`);
        return ok(await loadEstCase(env, caseId));
      }
    }
    return fail('مسار الجلسات غير معروف', 404);
  }

  /* ---------------- حوافظ مستندات الورثة ---------------- */
  if (resource === 'exhibits') {
    if (method === 'GET') return ok({ exhibits: (await loadEstCase(env, caseId)).exhibits });
    if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    if (fieldWriteDenied(user, ['clerk', 'divider'])) return fail('مستندات الأطراف من عمل أمين السر أو عدل القسمة', 403);

    if (method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const sessionId = text(body.session_id, 80);
      const session = await env.DB.prepare('SELECT * FROM est_sessions WHERE id = ? AND case_id = ?')
        .bind(sessionId, caseId)
        .first();
      if (!session) return fail('اختر جلسة صحيحة — تُرقَّم المستندات داخل الجلسة', 400);
      if (session.status === 'archived_locked' && !isAdmin(user)) {
        return fail('جلسة هذا المستند مؤرشفة ومقفلة — الإضافة لمدير المكتب فقط', 423);
      }
      const heirId = text(body.heir_id, 80);
      const heir = heirId
        ? await env.DB.prepare('SELECT * FROM est_heirs WHERE id = ? AND case_id = ?').bind(heirId, caseId).first()
        : null;
      if (heirId && !heir) return fail('الوارث غير موجود في هذا الملف', 400);
      const rawPresented = text(body.presented_by, 200);
      /* رفع جماعي: عدة مستندات في طلب واحد، تُرقَّم بالتسلسل داخل الجلسة */
      const source = Array.isArray(body.items) && body.items.length ? body.items.slice(0, 30) : [body];
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM est_exhibits WHERE session_id = ?')
        .bind(sessionId)
        .first();
      let docSeq = Number(count?.n || 0);
      /* عدّاد مستقل لكل حافظة وارث داخل القضية كلها */
      const folderSeqs = new Map();
      /* إعادة الطلب بعد انقطاع: لا نُدرج ملفًا مرتبطًا بالجلسة مسبقًا */
      const incomingKeys = [...new Set(source.map((item) => text(item?.file_key, 500)).filter(Boolean))];
      const priorCodes = new Map();
      if (incomingKeys.length) {
        const marks = incomingKeys.map(() => '?').join(',');
        const prior = await env.DB.prepare(
          `SELECT file_key, ref_code FROM est_exhibits WHERE session_id = ? AND file_key IN (${marks})`
        )
          .bind(sessionId, ...incomingKeys)
          .all();
        for (const r of prior.results || []) priorCodes.set(r.file_key, r.ref_code);
      }
      const fresh = source.filter((item) => !priorCodes.has(text(item?.file_key, 500)));
      if (fresh.length === 0) {
        const codes = [...priorCodes.values()];
        return ok(
          {
            ...(await loadEstCase(env, caseId)),
            created: codes.length === 1 ? codes[0] : codes,
            created_codes: codes,
            deduped: true,
          },
          200
        );
      }
      /* التحقق من كل عناصر الدفعة (بما فيها الورثة والملفات) قبل أي إدراج */
      const now = stamp();
      const rowsToInsert = [];
      for (const item of fresh) {
        const title = text(item?.title, 300);
        if (!title) return fail('عنوان كل مستند مطلوب', 400);
        const problem = await fileStoredProblem(env, item?.file_key, true);
        if (problem) return fail(`${title}: ${problem}`, 400);
        docSeq += 1;
        const itemHeirId = text(item?.heir_id ?? heirId, 80);
        const itemHeir = itemHeirId === heirId
          ? heir
          : itemHeirId
            ? await env.DB.prepare('SELECT * FROM est_heirs WHERE id = ? AND case_id = ?').bind(itemHeirId, caseId).first()
            : null;
        if (itemHeirId && !itemHeir) return fail('الوارث غير موجود في هذا الملف', 400);
        const itemPresentedRaw = text(item?.presented_by ?? rawPresented, 200);
        const itemPresented =
          itemPresentedRaw === 'أحد الورثة' || (itemHeir && itemPresentedRaw === '')
            ? itemHeir
              ? `الوارث: ${itemHeir.name}`
              : 'أحد الورثة'
            : itemPresentedRaw;
        const folderKey = itemHeir?.id || '';
        if (!folderSeqs.has(folderKey)) {
          const maxRow = await env.DB.prepare(
            "SELECT COALESCE(MAX(folder_seq), 0) AS n FROM est_exhibits WHERE case_id = ? AND COALESCE(heir_id, '') = ?"
          )
            .bind(caseId, folderKey)
            .first();
          folderSeqs.set(folderKey, Number(maxRow?.n || 0));
        }
        const folderSeq = folderSeqs.get(folderKey) + 1;
        folderSeqs.set(folderKey, folderSeq);
        rowsToInsert.push({
          id: uid(),
          refCode: formatExhibitCode(session.minute_no, itemHeir?.heir_seq || 1, docSeq),
          heirId: itemHeir?.id || null,
          folderSeq,
          heirSeq: itemHeir?.heir_seq || null,
          docType: EXHIBIT_TYPES.includes(item?.doc_type ?? body.doc_type) ? (item.doc_type ?? body.doc_type) : 'بصيرة',
          minutePage: text(item?.minute_page ?? body.minute_page, 40),
          title,
          description: text(item?.description ?? body.description, 3000),
          fileKey: text(item?.file_key, 500),
          fileName: text(item?.file_name, 300),
          mime: text(item?.mime, 120) || 'application/pdf',
          size: Math.min(num(item?.size, 0), 25 * 1024 * 1024),
          submittedAt: text(item?.submitted_at ?? body.submitted_at, 10) || session.session_date || today(),
          presentedBy: itemPresented || (itemHeir ? `الوارث: ${itemHeir.name}` : ''),
        });
      }
      /* الإدراج في معاملة واحدة: إما تُحفظ الدفعة كاملة أو تتراجع كلها */
      const statements = rowsToInsert.map((r) =>
        env.DB.prepare(
          `INSERT INTO est_exhibits
            (id, case_id, session_id, session_seq, heir_id, heir_seq, folder_seq, ref_code, doc_type, minute_page, title,
             description, file_key, file_name, mime, size, locked, submitted_at, presented_by, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).bind(
          r.id,
          caseId,
          sessionId,
          session.seq,
          r.heirId,
          r.heirSeq,
          r.folderSeq,
          r.refCode,
          r.docType,
          r.minutePage,
          r.title,
          r.description,
          r.fileKey,
          r.fileName,
          r.mime,
          r.size,
          session.status === 'archived_locked' ? 1 : 0,
          r.submittedAt,
          r.presentedBy,
          user.id,
          now
        )
      );
      try {
        await runInsertBatch(env, statements, { table: 'est_exhibits', ids: rowsToInsert.map((r) => r.id) });
      } catch (e) {
        await deleteOrphanUploads(env, rowsToInsert.map((r) => r.fileKey));
        return fail(`تعذّر إدراج الدفعة كاملة — لم يُحفظ أي مستند: ${e?.message || e}`, 500);
      }
      const created = rowsToInsert.map((r) => r.refCode);
      for (const r of rowsToInsert) {
        await auditEst(env, user, caseId, 'إضافة مستند جلسة', `${r.refCode} — ${r.title}`, 'est_exhibits');
      }
      const data = await loadEstCase(env, caseId);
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
      const exhibit = await env.DB.prepare('SELECT * FROM est_exhibits WHERE id = ? AND case_id = ?')
        .bind(exhibitId, caseId)
        .first();
      if (!exhibit) return fail('المستند غير موجود', 404);
      if (exhibit.locked && !isAdmin(user)) return fail('المستند مؤرشف ومقفل — الحذف لمدير المكتب فقط', 423);
      if (!perms.canDelete && !isAdmin(user)) return fail('لا تملك صلاحية الحذف', 403);
      await env.DB.prepare('DELETE FROM est_exhibits WHERE id = ?').bind(exhibitId).run();
      await auditEst(env, user, caseId, 'حذف مستند وارث', exhibit.ref_code, 'est_exhibits', exhibitId);
      return ok(await loadEstCase(env, caseId));
    }
    return fail('مسار المستندات غير معروف', 404);
  }

  /* ---------------- التراكيز والفروز والتسليم ---------------- */
  if (resource === 'distributions') {
    const action = seg[5] || '';

    if (method === 'GET') {
      return ok({ distributions: (await loadEstCase(env, caseId)).distributions });
    }

    if (action === 'generate' && method === 'POST') {
      if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
      const body = await request.json().catch(() => ({}));
      const kind = DISTRIBUTION_KINDS.includes(body.kind) ? body.kind : '';
      if (!kind) return fail('نوع الأكليشة غير معروف', 400);
      const data = await loadEstCase(env, caseId);
      if (!data.inheritance.valid) return fail('التوزيع غير مكتمل 100% — لا يمكن توليد الأكليشة', 409);
      if (kind !== 'tarkeaz' && !data.distribution_locks.tarkeaz) {
        return fail('أرشف واقفل تراكيز القسمة الموقّعة أولًا', 409);
      }
      if (kind === 'delivery' && !data.distribution_locks.farz) {
        return fail('أرشف واقفل فروز القسمة الموقّعة أولًا', 409);
      }
      const allocations = data.inheritance.rows
        .filter((r) => r.percent > 0)
        .map((r) => ({
          name: r.name,
          percent: r.percent,
          share: r.share,
          capacity: (data.heirs || []).find((h) => h.name === r.name)?.signer_capacity || '',
          capacity_basis: (data.heirs || []).find((h) => h.name === r.name)?.capacity_basis || '',
          amount: r.amount,
          area_sqm: r.area_sqm,
          allocation: text(body.allocations?.[r.name], 2000) || data.assets.map((a) => a.title).join(' / '),
          delivered_at: '',
        }));
      const payload = {
        kind,
        generated_at: stamp(),
        generated_by: user.name || user.username,
        totals: data.inheritance.totals,
        allocations,
        court_name: text(body.court_name, 200),
        court_reg_no: text(body.court_reg_no, 120),
      };
      const existing = data.distributions[kind];
      const now = stamp();
      if (existing) {
        await env.DB.prepare(
          'UPDATE est_distributions SET payload_json = ?, court_name = ?, court_reg_no = ?, updated_at = ? WHERE id = ?'
        )
          .bind(JSON.stringify(payload), payload.court_name, payload.court_reg_no, now, existing.id)
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO est_distributions
            (id, case_id, kind, title, payload_json, status, court_name, court_reg_no, locked, created_by, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
        )
          .bind(
            uid(),
            caseId,
            kind,
            DISTRIBUTION_LABELS[kind],
            JSON.stringify(payload),
            'draft',
            payload.court_name,
            payload.court_reg_no,
            0,
            user.id,
            now,
            now
          )
          .run();
      }
      await auditEst(env, user, caseId, `توليد ${DISTRIBUTION_LABELS[kind]}`, `${allocations.length} وارثًا`, 'est_distributions');
      return ok(await loadEstCase(env, caseId));
    }

    if (action === 'sign' && method === 'POST') {
      if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      if (lockedFor(user)) return fail('الملف مقفل — التعديل لمدير المكتب فقط', 423);
      const body = await request.json().catch(() => ({}));
      const kind = DISTRIBUTION_KINDS.includes(body.kind) ? body.kind : '';
      const caseData = await loadEstCase(env, caseId);
      const existing = kind ? caseData.distributions[kind] : null;
      if (!kind || !existing) return fail('ولّد الأكليشة أولًا ثم ارفع النسخة الموقّعة', 409);
      /* القسمة الرضائية بلا سند تمثيل معرّضة للإبطال — لا تُقفل قبل استكمال الصفة */
      const blocked = capacityBlockMessage(caseData.capacity_gap);
      if (blocked) return fail(blocked, 409);
      if (existing.locked && !isAdmin(user)) return fail('الأكليشة مقفلة — التعديل لمدير المكتب فقط', 423);
      const problem = await fileStoredProblem(env, body.file_key, true);
      if (problem) return fail(`نسخة الأكليشة الموقّعة إلزامية — ${problem}`, 400);
      if (kind !== 'tarkeaz' && !(await loadEstCase(env, caseId)).distribution_locks.tarkeaz) {
        return fail('أرشف تراكيز القسمة أولًا', 409);
      }
      const now = stamp();
      /* بصمة الملف الموقّع المرفوع، وبصمة PDF التي وُقّعت — للمقارنة لاحقًا */
      let signedSha = null;
      try {
        const stored = env?.FILES?.get ? await env.FILES.get(text(body.file_key, 500)) : null;
        if (stored) signedSha = await sha256Hex(await objectBytes(stored));
      } catch {
        /* الملف غير قابل للقراءة الآن — تُسجّل البصمة عند التحقق */
      }
      await env.DB.prepare(
        `UPDATE est_distributions SET signed_file_key = ?, signed_file_name = ?, signed_at = ?, signed_by = ?,
           signed_sha256 = ?, signed_pdf_sha256 = ?,
           status = 'signed', locked = 1, updated_at = ? WHERE id = ?`
      )
        .bind(
          text(body.file_key, 500),
          text(body.file_name, 300),
          now,
          user.name || user.username,
          signedSha,
          existing.pdf_sha256 || null,
          now,
          existing.id
        )
        .run();
      if (kind === 'delivery') {
        await env.DB.prepare('UPDATE est_cases SET final_locked = 1, status = ?, updated_at = ? WHERE id = ?')
          .bind('منتهي', now, caseId)
          .run();
      }
      await auditEst(env, user, caseId, `قفل ${DISTRIBUTION_LABELS[kind]}`, text(body.file_name, 300), 'est_distributions', existing.id);
      return ok(await loadEstCase(env, caseId));
    }

    if (action === 'delivery' && method === 'POST') {
      if (!canEditEst(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      const existing = (await loadEstCase(env, caseId)).distributions.delivery;
      if (!existing) return fail('ولّد استمارة التسليم أولًا', 409);
      const body = await request.json().catch(() => ({}));
      const name = text(body.name, 200);
      const allocations = Array.isArray(existing.payload?.allocations) ? existing.payload.allocations : [];
      const target = allocations.find((a) => a.name === name);
      if (!target) return fail('الوارث غير موجود في الاستمارة', 400);
      target.delivered_at = text(body.delivered_at, 10) || today();
      target.receipt_file_key = text(body.file_key, 500);
      target.receipt_file_name = text(body.file_name, 300);
      const payload = { ...existing.payload, allocations };
      await env.DB.prepare('UPDATE est_distributions SET payload_json = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(payload), stamp(), existing.id)
        .run();
      await auditEst(env, user, caseId, 'تسجيل استلام وارث', `${name} — ${target.delivered_at}`, 'est_distributions', existing.id);
      return ok(await loadEstCase(env, caseId));
    }

    return fail('مسار الأكليشات غير معروف', 404);
  }

  return fail('مسار المواريث غير معروف', 404);
}

/* ------------------------------------------------------------------ */
/* البوابة الميدانية للعدول والمهندس المساحي                          */
/* ------------------------------------------------------------------ */
const fieldTokenFrom = (request) => {
  const header = request.headers.get('x-est-token') || '';
  if (header) return text(header, 300);
  const auth = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(est_[A-Za-z0-9._-]+)$/i.exec(auth);
  return m ? m[1] : '';
};

async function fieldExpert(env, token) {
  if (!token || token.length < 20) return null;
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT e.*, c.case_no, c.subject, c.deceased_name, c.status AS case_status
       FROM est_experts e JOIN est_cases c ON c.id = e.case_id
      WHERE e.field_token_hash = ? AND e.active = 1 AND e.mobile_access = 1 LIMIT 1`
  )
    .bind(hash)
    .first();
  if (!row) return null;
  if (!row.field_token_expires || Date.parse(row.field_token_expires) < Date.now()) return null;
  return row;
}

const fieldSafe = (e) => ({
  id: e.id,
  role: e.role,
  name: e.name,
  case_id: e.case_id,
  case_no: e.case_no,
});

async function fieldCaseBundle(env, expert) {
  const data = await loadEstCase(env, expert.case_id);
  return {
    expert: fieldSafe(expert),
    case: {
      id: data.case.id,
      case_no: data.case.case_no,
      subject: data.case.subject,
      deceased_name: data.case.deceased_name,
      status: data.case.status,
    },
    heirs: data.heirs.map((h) => ({ id: h.id, heir_seq: h.heir_seq, name: h.name, relation: h.relation })),
    assets: data.assets.map((a) => ({
      id: a.id,
      title: a.title,
      kind: a.kind,
      location: a.location,
      area: a.area,
      unit: a.unit,
      area_sqm: a.area_sqm,
      value: a.value,
      survey: a.survey,
    })),
    sessions: data.sessions.map((s) => ({
      id: s.id,
      seq: s.seq,
      minute_no: s.minute_no,
      session_date: s.session_date,
      status: s.status,
    })),
    exhibits: data.exhibits.map((x) => ({ id: x.id, ref_code: x.ref_code, title: x.title, heir_seq: x.heir_seq, file_key: x.file_key })),
    can: { archive_minutes: ['أمين سر', 'عدل', 'قسّام'].includes(expert.role), survey: expert.role === 'مهندس مساح' || expert.role === 'قسّام' || expert.role === 'عدل' },
  };
}

export async function handleEstFieldRoutes(ctx) {
  const { request, env, method, seg, sameOrigin } = ctx;
  if (seg[1] !== 'est' || seg[2] !== 'field') return null;

  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  if (seg[3] === 'login' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const username = text(body.username, 40).toLowerCase();
    const password = text(body.password, 100);
    if (!username || !password) return fail('اسم المستخدم وكلمة المرور مطلوبان', 400);
    const expert = await env.DB.prepare(
      `SELECT e.*, c.case_no, c.subject FROM est_experts e JOIN est_cases c ON c.id = e.case_id
        WHERE e.username = ? AND e.mobile_access = 1 AND e.active = 1 LIMIT 1`
    )
      .bind(username)
      .first();
    if (!expert || !(await verifyPassword(password, expert.password_hash))) {
      return fail('بيانات الدخول غير صحيحة أو الصلاحية غير ممنوحة', 401);
    }
    const token = `est_${uid().replace(/-/g, '')}${uid().slice(0, 8)}`;
    const expires = new Date(Date.now() + FIELD_TOKEN_DAYS * 864e5).toISOString();
    await env.DB.prepare('UPDATE est_experts SET field_token_hash = ?, field_token_expires = ? WHERE id = ?')
      .bind(await sha256Hex(token), expires, expert.id)
      .run();
    return ok({
      token,
      expires_at: expires,
      expert: { id: expert.id, name: expert.name, role: expert.role, case_id: expert.case_id, case_no: expert.case_no },
    });
  }

  const expert = await fieldExpert(env, fieldTokenFrom(request));
  if (!expert) return fail('جلسة ميدانية غير صالحة أو منتهية — أعد الدخول', 401);

  if (seg[3] === 'logout' && method === 'POST') {
    await env.DB.prepare('UPDATE est_experts SET field_token_hash = NULL, field_token_expires = NULL WHERE id = ?')
      .bind(expert.id)
      .run();
    return ok({ ok: true });
  }

  if (seg[3] === 'me' && method === 'GET') {
    return ok({ expert: fieldSafe(expert), expires_at: expert.field_token_expires });
  }

  if (seg[3] === 'cases' && !seg[4] && method === 'GET') {
    return ok({
      cases: [
        {
          id: expert.case_id,
          case_no: expert.case_no,
          subject: expert.subject,
          deceased_name: expert.deceased_name,
          status: expert.case_status,
          role: expert.role,
        },
      ],
    });
  }

  if (seg[3] === 'cases' && seg[4]) {
    if (seg[4] !== expert.case_id) return fail('هذا الملف ليس ضمن تكليفك', 403);
    const caseId = expert.case_id;

    if (!seg[5] && method === 'GET') return ok(await fieldCaseBundle(env, expert));

    if (seg[5] === 'assets' && seg[6] && seg[7] === 'survey' && (method === 'POST' || method === 'PUT')) {
      const body = await request.json().catch(() => ({}));
      const asset = await env.DB.prepare('SELECT * FROM est_assets WHERE id = ? AND case_id = ?')
        .bind(seg[6], caseId)
        .first();
      if (!asset) return fail('الأصل غير موجود', 404);
      const unit = SURVEY_UNITS[body.unit] ? body.unit : asset.unit;
      const area = Math.max(0, num(body.area));
      const value = Math.max(0, num(body.value, asset.value));
      const now = stamp();
      const existing = await env.DB.prepare('SELECT * FROM est_survey_data WHERE asset_id = ?').bind(asset.id).first();
      const payload = [
        area,
        unit,
        areaToSqm(area, unit),
        value,
        text(body.notes, 2000),
        text(expert.name, 200),
        text(body.survey_date, 10) || today(),
        now,
      ];
      if (existing) {
        await env.DB.prepare(
          `UPDATE est_survey_data SET area=?, unit=?, area_sqm=?, value=?, notes=?, surveyor=?, survey_date=?, updated_at=?
            WHERE asset_id=?`
        )
          .bind(...payload, asset.id)
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO est_survey_data
            (id, case_id, asset_id, method, area, unit, area_sqm, value, notes, surveyor, survey_date, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
        )
          .bind(uid(), caseId, asset.id, 'رقمي', ...payload)
          .run();
      }
      await env.DB.prepare('UPDATE est_assets SET area=?, unit=?, area_sqm=?, value=? WHERE id=?')
        .bind(area, unit, areaToSqm(area, unit), value, asset.id)
        .run();
      await auditEst(env, { id: expert.id, name: expert.name, role: expert.role }, caseId, 'مسح ميداني', `${asset.title} — ${area} ${unit}`);
      return ok(await fieldCaseBundle(env, expert));
    }

    if (seg[5] === 'files' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const name = text(body.name, 200).replace(/[^\w.\-]+/g, '_') || 'field-upload';
      const mime = text(body.mime, 120) || 'application/octet-stream';
      const raw = String(body.data_base64 || '');
      if (!raw) return fail('لا يوجد ملف مرفوع', 400);
      if (raw.length > 34 * 1024 * 1024) return fail('حجم الملف يتجاوز 25 ميجابايت', 400);
      let bytes;
      try {
        const binary = atob(raw);
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      } catch {
        return fail('ترميز الملف غير صالح', 400);
      }
      if (bytes.length > 25 * 1024 * 1024) return fail('حجم الملف يتجاوز 25 ميجابايت', 400);
      const key = `uploads/est/${caseId}/${uid()}-${name}`;
      if (!env.FILES?.put) return fail('مخزن الملفات غير مربوط', 500);
      await env.FILES.put(key, bytes, { httpMetadata: { contentType: mime } });
      return ok({ key, name, mime, size: bytes.length }, 201);
    }

    if (seg[5] === 'exhibits' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const session = await env.DB.prepare('SELECT * FROM est_sessions WHERE id = ? AND case_id = ?')
        .bind(text(body.session_id, 80), caseId)
        .first();
      if (!session) return fail('اختر جلسة صحيحة', 400);
      if (session.status === 'archived_locked') return fail('الجلسة مؤرشفة ومقفلة', 423);
      const heir = await env.DB.prepare('SELECT * FROM est_heirs WHERE id = ? AND case_id = ?')
        .bind(text(body.heir_id, 80), caseId)
        .first();
      const source = Array.isArray(body.items) && body.items.length ? body.items.slice(0, 30) : [body];
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM est_exhibits WHERE session_id = ?')
        .bind(session.id)
        .first();
      let docSeq = Number(count?.n || 0);
      const presentedBy =
        text(body.presented_by, 200) || `${text(expert.role, 80) || 'الميدان'}: ${text(expert.name, 200)}`;
      const now = stamp();
      const rowsToInsert = [];
      /* التحقق من كل عناصر الدفعة قبل الإدراج */
      for (const item of source) {
        const problem = await fileStoredProblem(env, item?.file_key, true);
        if (problem) return fail(`${text(item?.title, 300) || 'مستند'}: ${problem}`, 400);
        docSeq += 1;
        rowsToInsert.push({
          id: uid(),
          refCode: formatExhibitCode(session.minute_no, heir?.heir_seq || 1, docSeq),
          docType: EXHIBIT_TYPES.includes(item?.doc_type ?? body.doc_type) ? (item.doc_type ?? body.doc_type) : 'أخرى',
          minutePage: text(item?.minute_page ?? body.minute_page, 40),
          title: text(item?.title, 300) || 'مستند ميداني',
          description: text(item?.description ?? body.description, 3000),
          fileKey: text(item?.file_key, 500),
          fileName: text(item?.file_name, 300),
          mime: text(item?.mime, 120) || 'application/pdf',
          size: Math.min(num(item?.size, 0), 25 * 1024 * 1024),
        });
      }
      /* معاملة واحدة: تُحفظ الدفعة كاملة أو تتراجع كلها */
      const statements = rowsToInsert.map((r) =>
        env.DB.prepare(
          `INSERT INTO est_exhibits
            (id, case_id, session_id, session_seq, heir_id, heir_seq, ref_code, doc_type, minute_page, title,
             description, file_key, file_name, mime, size, locked, submitted_at, presented_by, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).bind(
          r.id,
          caseId,
          session.id,
          session.seq,
          heir?.id || null,
          heir?.heir_seq || null,
          r.refCode,
          r.docType,
          r.minutePage,
          r.title,
          r.description,
          r.fileKey,
          r.fileName,
          r.mime,
          r.size,
          0,
          today(),
          presentedBy,
          expert.id,
          now
        )
      );
      try {
        await runInsertBatch(env, statements, { table: 'est_exhibits', ids: rowsToInsert.map((r) => r.id) });
      } catch (e) {
        await deleteOrphanUploads(env, rowsToInsert.map((r) => r.fileKey));
        return fail(`تعذّر إدراج الدفعة كاملة — لم يُحفظ أي مستند: ${e?.message || e}`, 500);
      }
      for (const r of rowsToInsert) {
        await auditEst(env, { id: expert.id, name: expert.name, role: expert.role }, caseId, 'رفع مستند ميداني', r.refCode);
      }
      return ok(await fieldCaseBundle(env, expert), 201);
    }

    if (seg[5] === 'sessions' && seg[6] && seg[7] === 'archive' && method === 'POST') {
      const session = await env.DB.prepare('SELECT * FROM est_sessions WHERE id = ? AND case_id = ?')
        .bind(seg[6], caseId)
        .first();
      if (!session) return fail('الجلسة غير موجودة', 404);
      if (session.status === 'archived_locked') return fail('المحضر مؤرشف ومقفل مسبقًا', 423);
      const body = await request.json().catch(() => ({}));
      const problem = await fileStoredProblem(env, body.file_key, true);
      if (problem) return fail(`صورة المحضر الموقّع إلزامية — ${problem}`, 400);
      const now = stamp();
      await env.DB.prepare(
        `UPDATE est_sessions SET status='archived_locked', minutes_file_key=?, minutes_file_name=?, archived_at=?,
           archived_by=?, updated_at=? WHERE id=?`
      )
        .bind(text(body.file_key, 500), text(body.file_name, 300), now, expert.name, now, session.id)
        .run();
      await env.DB.prepare('UPDATE est_exhibits SET locked = 1 WHERE session_id = ?').bind(session.id).run();
      await auditEst(env, { id: expert.id, name: expert.name, role: expert.role }, caseId, 'أرشفة محضر ميدانيًا', session.minute_no);
      return ok(await fieldCaseBundle(env, expert));
    }

    return fail('مسار ميداني غير معروف', 404);
  }

  return fail('مسار البوابة الميدانية غير معروف', 404);
}
