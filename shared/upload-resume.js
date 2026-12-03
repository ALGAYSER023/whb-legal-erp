/**
 * بصمة دفعة الرفع: نفس الملفات ونفس النطاق (نهاية الجلسة) تعطي نفس المعرّف
 * بعد إعادة المحاولة أو إعادة تحميل الصفحة، فتصل الطلبات إلى نفس مفاتيح R2.
 * لا تُستخدم للسرية — فقط لاشتقاق مفاتيح idempotency.
 */
export function uploadBatchId(scope, files) {
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  const feed = (value) => {
    const text = String(value);
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
    }
  };
  feed(scope);
  (files || []).forEach((file, index) => {
    feed(`${index}\u0000${file?.name || ''}\u0000${file?.size || 0}\u0000${file?.lastModified || 0}`);
  });
  return `u${h1.toString(36)}${h2.toString(36)}`;
}

/** مفتاح idempotency لملف واحد داخل الدفعة */
export function uploadFileKey(batchId, index) {
  return `${batchId}:${index}`;
}
