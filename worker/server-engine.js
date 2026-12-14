/**
 * محركات الملفات الثقيلة: mupdf وsharp وtesseract.js.
 *
 * هذه الحزم تعمل على الحاسوب أو الخادم المحلي فقط، ولا تُشحن مع منصة Workers
 * التي يستضيف الموقع. حين يطلبها مسار على الموقع يفشل الاستيراد، وهنا نمنح كل
 * مسار رسالة عربية واحدة مفهومة بدل خطأ إنجليزي غامض أو تعطّل صامت.
 *
 * القاعدة: لا نكسر بقية العمل — الحفظ والرفع والطباعة تبقى تعمل، ويُعلن للمستخدم
 * ما نجح وما يحتاج النسخة المكتبية.
 */

/**
 * قراءة متغير بيئة بأمان: `process` غير معرّف على Workers بلا nodejs_compat،
 * وطلبه مباشرة يوقف المسار بخطأ ReferenceError. هنا نعيد undefined بهدوء.
 */
export function serverEnv(name) {
  try {
    return typeof process !== 'undefined' && process.env ? process.env[name] : undefined;
  } catch {
    return undefined;
  }
}

export const ENGINE_MESSAGES = {
  qr:
    'مسح بصمة QR غير متاح على نسخة الموقع — هذه الخاصية تحتاج البرنامج المثبت على الحاسوب. أعد أرشفة المحضر من النسخة المكتبية.',
  ocr:
    'القراءة الضوئية (OCR) غير متاحة على نسخة الموقع — تحتاج البرنامج المثبت على الحاسوب. أدخل نص المستند يدويًا من شاشة التدقيق، أو شغّل القراءة من النسخة المكتبية.',
  pdfPages:
    'تحويل صفحات PDF إلى صور غير متاح على نسخة الموقع — حوّل الملف إلى صور من النسخة المكتبية ثم ارفع الصور.',
  pdfText:
    'استخراج نص ملفات PDF غير متاح على نسخة الموقع — ارفع الملف من النسخة المكتبية، أو ارفع نسخة Word أو ملفًا نصيًا.',
};

/**
 * يحمّل محركًا خاصًا بالخادم. إن غاب يعيد خطأً عربيًا واحدًا يحمل `userMessage`
 * ليعرضه المسار كما هو.
 */
export async function loadDesktopEngine(loader, message) {
  try {
    return await loader();
  } catch {
    const error = new Error(message);
    error.userMessage = message;
    throw error;
  }
}

/** رسالة الخطأ للعرض: العربية الصريحة إن وُجدت، وإلا سبب مختصر بعد جملة عربية */
export function engineMessage(error, fallback) {
  if (error?.userMessage) return error.userMessage;
  const detail = String(error?.message || error || '').trim().slice(0, 160);
  return detail ? `${fallback} — ${detail}` : fallback;
}
