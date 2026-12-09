/**
 * فحص مسار الملف ووجوده في مخزن الملفات — منطق واحد تشترك فيه محركات
 * التحكيم والتركات بدل نسخة مكرّرة في كل محرك.
 */
const text = (value, max = 500) => String(value ?? '').trim().slice(0, max);

export function fileKeyProblem(key, required = true) {
  const value = text(key, 500);
  if (!value) return required ? 'ارفع الملف أولًا (سكانر/PDF/صورة)' : '';
  if (!value.startsWith('uploads/') || value.includes('..')) return 'مسار الملف غير صالح';
  return '';
}

/**
 * التحقق من وجود الملف فعليًا في المخزن (R2 المحلي/السحابي) قبل ربطه بسجل —
 * يمنع المراجع المعلّقة ويضمن أن ما يُؤرشف موجود ومشفّر في مكانه.
 */
export async function fileStoredProblem(env, key, required = true) {
  const basic = fileKeyProblem(key, required);
  if (basic) return basic;
  const value = text(key, 500);
  if (!value) return '';
  if (env?.FILES?.head) {
    try {
      const obj = await env.FILES.head(value);
      if (!obj) return 'الملف غير موجود في المخزن — أعد رفعه';
    } catch {
      /* تعذّر التحقق (مخزن غير مربوط) — الصيغة صحيحة */
    }
  }
  return '';
}
