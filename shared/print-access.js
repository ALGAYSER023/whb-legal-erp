/**
 * @deprecated لم يعد خادم worker يستخدم هذه القائمة. رمز الجلسة لم يُعد
 * يُقبل في `?access_token`؛ صار التحقق عبر جدول access_tokens ورموز قصيرة
 * العمر مقيدة بالمستخدم والمسار الفعلي (path) في `worker/index.js`.
 * تُركت الدالة لاختبارات قديمة فقط، ولا يجوز الاعتماد عليها لتأمين مسار جديد.
 *
 * كانت تحدد المسارات التي تُفتح في تبويب مستقل بلا ترويسة Authorization:
 * نافذة طباعة المحاضر والمستندات، معاينة الملفات، وسند الصرف.
 */
const TOKEN_PREFIXES = ['/api/files/', '/api/arb/', '/api/arbitration/', '/api/est/', '/api/estates/'];

const VOUCHER_PATH = /^\/api\/finance\/transactions\/[^/]+\/voucher$/;

export function queryTokenAllowed(pathname) {
  const path = String(pathname || '');
  return TOKEN_PREFIXES.some((prefix) => path.startsWith(prefix)) || VOUCHER_PATH.test(path);
}
