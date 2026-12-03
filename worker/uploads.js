/**
 * سلامة الرفع الجماعي:
 * - مفتاح R2 مشتق من مفتاح idempotency الذي يرسله العميل، فإعادة المحاولة
 *   بعد انقطاع الشبكة تعيد نفس المفتاح بدل إنشاء نسخة ثانية.
 * - حذف الملفات اليتيمة عند فشل إدراج الدفعة، بعد التأكد أنها غير مرتبطة
 *   بأي سجل في الجداول التي تحفظ file_key.
 */

const MAX_IDEMPOTENCY_KEY = 500;

/** اسم آمن لمفتاح R2 — يمنع المسارات النسبية والمحارف الغريبة */
export function uploadObjectName(name) {
  return String(name || 'file')
    .replace(/[^\w.\-\u0600-\u06FF]+/g, '_')
    .slice(-80) || 'file';
}

/**
 * مفتاح كائن حتمي لمستخدم + مفتاح idempotency.
 * نفس المستخدم ونفس المفتاح → نفس كائن R2، مهما تكرر الطلب.
 */
export async function idempotentUploadKey(userId, idempotencyKey, name, now = new Date()) {
  const scope = String(idempotencyKey || '').trim();
  if (!scope) return '';
  if (scope.length > MAX_IDEMPOTENCY_KEY) throw new Error('مفتاح idempotency طويل جدًا');
  const bytes = new TextEncoder().encode(`${userId}\n${scope}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 40);
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `uploads/${year}/${month}/${hash}-${uploadObjectName(name)}`;
}

/** أعمدة file_key في الجداول التي قد تربط ملفًا مرفوعًا */
const FILE_KEY_TABLES = [
  'arb_exhibits',
  'est_exhibits',
  'case_documents',
  'estate_documents',
  'client_documents',
  'archive_documents',
  'case_prior_actions',
  'client_poas',
  'arc_documents',
];

/** المفاتيح المرتبطة بأي سجل — استعلام واحد لكل جدول بدل استعلام لكل مفتاح */
async function referencedKeys(env, keys) {
  const referenced = new Set();
  const marks = keys.map(() => '?').join(',');
  for (const table of FILE_KEY_TABLES) {
    try {
      const rows = await env.DB.prepare(`SELECT file_key FROM ${table} WHERE file_key IN (${marks})`)
        .bind(...keys)
        .all();
      for (const row of rows.results || []) referenced.add(row.file_key);
    } catch {
      /* جدول غير موجود في نسخة أقدم — نكمل البحث في البقية */
    }
  }
  return referenced;
}

/**
 * يحذف مفاتيح الدفعة التي لم ترتبط بأي سجل.
 * يُستدعى فقط بعد فشل إدراج الدفعة (تراجعت كل صفوفها).
 * أفضل جهد: تعذّر الفحص أو الحذف لا يحجب رسالة فشل الإدراج الأصلية.
 */
export async function deleteOrphanUploads(env, keys) {
  if (!env?.FILES?.delete) return [];
  const unique = [...new Set((keys || []).map((k) => String(k || '').trim()).filter((k) => k.startsWith('uploads/')))];
  if (!unique.length) return [];
  const referenced = await referencedKeys(env, unique);
  const deleted = [];
  for (const key of unique) {
    if (referenced.has(key)) continue;
    try {
      await env.FILES.delete(key);
      deleted.push(key);
    } catch {
      /* تنظيف أفضل جهد — لا يغيّر نتيجة الإدراج */
    }
  }
  return deleted;
}
