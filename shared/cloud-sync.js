/**
 * بروتوكول المزامنة السحابية الهجينة — مصدر واحد للجوال واللابتوب والوسيط.
 *
 * - الجهاز يعمل محليًا 100% (SQLite على الجهاز). كل تغيير يُسجَّل في طابور
 *   `cloud_sync_outbox` عبر مشغّلات SQLite، ويُرفع مشفّرًا عند توفر الإنترنت.
 * - الوسيط السحابي لا يرى إلا مغلّفات AES-256-GCM؛ مفتاح التشفير من كلمة سر
 *   المكتب ولا يُرسل إلى الوسيط أبدًا.
 * - الحل التعارضي: الأحدث يفوز بمقارنة `updated_at` (أو `at`/`created_at`).
 */

export const SYNC_VERSION = 1;
export const SYNC_PROTOCOL = 'WHB-SYNC-1';
export const MAX_ENVELOPE_BYTES = 24 * 1024 * 1024;
export const MAX_FILE_BYTES = 6 * 1024 * 1024;
export const MAX_BATCH_ROWS = 300;
/* 3 ملفات × 6MB يبقى المغلّف المشفّر داخل حد الوسيط (26MB) */
export const MAX_FILES_PER_BATCH = 3;

/**
 * الجداول القابلة للمزامنة: بيانات العمل فقط. لا تُزامن الحسابات، الجلسات،
 * سجلات الدخول والتدقيق، ولا جداول الوسيط أو الفهرس النصي.
 */
export const SYNC_TABLE_PREFIXES = [
  'cases',
  'clients',
  'hearings',
  'case_',
  'client_',
  'finance_',
  'arb_',
  'est_',
  'notary_',
  'archive_',
  'notifications',
  'draft_',
];

/** جداول حساسة أو داخلية تُستثنى دائمًا حتى لو طابق اسمها بادئة مسموحة */
const SYNC_EXCLUDED = new Set([
  'clients_archive',
  'notary_registers',
]);

const INTERNAL_RE = /^(sqlite_|cloud_sync_|sync_|_|lib_sync_|legal_sources_fts|archive_documents_fts)/i;

/** هل يُسمح بمزامنة هذا الجدول؟ */
export function isSyncableTable(name) {
  const table = String(name || '').toLowerCase();
  if (!/^[a-z][a-z0-9_]*$/.test(table)) return false;
  if (INTERNAL_RE.test(table) || SYNC_EXCLUDED.has(table)) return false;
  if (/_(fts|content|segments|docsize|stat)$/.test(table)) return false;
  return SYNC_TABLE_PREFIXES.some((prefix) => table === prefix || table.startsWith(prefix));
}

/** أعمدة الملفات داخل الصفوف: agreement_file_key وأي *_file_key */
export function isFileColumn(name) {
  return /(^|_)file_key$|(^|_)logo_key$/i.test(String(name || ''));
}

/** طابع زمني للمقارنة: updated_at ثم at ثم created_at */
export function rowStamp(row, fallback = '') {
  if (!row || typeof row !== 'object') return fallback;
  for (const key of ['updated_at', 'at', 'created_at', 'exported_at']) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return fallback;
}

/**
 * هل يغلب الصف القادم الصف المحلي؟ غياب الصف المحلي يعني نعم، والطابع
 * الأحدث يفوز. التعادل يُحسم لصالح القادم حتى تتوحد الأجهزة.
 */
export function remoteWins(remoteRow, localRow, remoteFallback = '', localFallback = '') {
  if (!localRow) return true;
  return rowStamp(remoteRow, remoteFallback) >= rowStamp(localRow, localFallback);
}

/** يتحقق من مغلّف المزامنة ويقصّ الحقول غير المعروفة */
export function normalizeEnvelope(input) {
  const raw = input && typeof input === 'object' ? input : {};
  if (raw.v !== SYNC_VERSION) throw new Error('إصدار حزمة المزامنة غير مدعوم');
  const rows = [];
  for (const item of Array.isArray(raw.rows) ? raw.rows.slice(0, 2000) : []) {
    const table = String(item?.t || '').toLowerCase();
    const id = String(item?.id || '').trim();
    const op = item?.op === 'delete' ? 'delete' : 'upsert';
    if (!isSyncableTable(table) || !id || id.length > 200) continue;
    const row = op === 'upsert' && item.row && typeof item.row === 'object' ? item.row : null;
    if (op === 'upsert' && !row) continue;
    rows.push({ t: table, id, op, row, at: String(item?.at || '') });
  }
  const files = [];
  for (const item of Array.isArray(raw.files) ? raw.files.slice(0, MAX_FILES_PER_BATCH) : []) {
    const key = String(item?.key || '').trim();
    const data = String(item?.data || '');
    if (!key || !data || data.length > Math.ceil((MAX_FILE_BYTES * 4) / 3) + 8) continue;
    files.push({ key, mime: String(item?.mime || 'application/octet-stream').slice(0, 120), data });
  }
  return {
    v: SYNC_VERSION,
    device: String(raw.device || '').slice(0, 80),
    at: String(raw.at || new Date().toISOString()),
    rows,
    files,
  };
}
