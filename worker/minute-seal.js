/**
 * التحقق من بصمات صفحات المحضر الموقّع قبل أرشفته.
 * يقرأ الملف من التخزين (بلا إرساله لأي طرف خارجي)، يستخرج QR كل صفحة،
 * ويقارن المرجع والعدد والترقيم. أي فشل يمنع القفل ويُبقي الجلسة مسودة.
 * النسخة الورقية الممسوحة (بلا QR وبلا طبقة نص) تُقبل مع وسم `paperOnly`
 * ليُسجَّل في التدقيق ويظهر في ملف الجلسة.
 */
import { minuteSealProblem, missingMinuteNames } from '../shared/minute-integrity.js';
import { scanMinuteQrCodes } from './minute-qr-scan.js';

/** نتيجة الفحص: `problem` رسالة المنع أو '' ، و`paperOnly` نسخة ورقية بلا بصمة. */
export async function signedMinutesReview(env, { key, fileName, ref, expected, checkTextNames = true }) {
  if (!env?.FILES?.get) return { problem: 'تعذّر قراءة النسخة الموقّعة من مخزن الملفات', paperOnly: false };
  let object;
  try {
    object = await env.FILES.get(key);
  } catch (e) {
    return { problem: `تعذّر قراءة النسخة الموقّعة: ${e?.message || e}`, paperOnly: false };
  }
  if (!object) return { problem: 'النسخة الموقّعة غير موجودة في المخزن — أعد رفعها', paperOnly: false };
  let scan;
  try {
    const bytes = Buffer.from(await object.arrayBuffer());
    scan = await scanMinuteQrCodes(bytes, object.httpMetadata?.contentType || '', fileName);
  } catch (e) {
    return { problem: e?.userMessage || `تعذّر فحص بصمات الصفحات: ${e?.message || e}`, paperOnly: false };
  }
  const codes = (Array.isArray(scan?.codes) ? scan.codes : []).filter(Boolean);
  if (!codes.length) {
    /*
     * المحضر يُطبع ثم يُكتب بخط اليد ويُوقّع ثم يُصوّر بالسكانر أو الكاميرا،
     * وقد لا يقرأ السكانر رمز QR. غياب البصمة في ملف بلا طبقة نص = ورقة
     * ورقية ممسوحة، فتُقبل كما هي وتُوسم. أما ملف رقمي فيه نص مطبوع بلا بصمة
     * فيُرفض، لأن غيابها فيه يعني استبدال صفحات.
     */
    if (String(scan?.text || '').trim()) {
      return {
        problem: 'لا تحمل النسخة الموقّعة أي بصمة QR — أعد طباعة المحضر ورفع النسخة الأصلية',
        paperOnly: false,
      };
    }
    return { problem: '', paperOnly: true };
  }
  const structural = minuteSealProblem(codes, { ref, pageCount: scan.pageCount, expected });
  if (structural) return { problem: structural, paperOnly: false };
  /* في PDF الرقمي نتحقق أيضًا من ظهور الأسماء المطبوعة؛ الصور الممسوحة تعتمد على QR */
  const missing = checkTextNames ? missingMinuteNames(scan.text, expected?.names || []) : [];
  if (missing.length) {
    const sample = missing.slice(0, 3).map((name) => String(name).split(' — ')[0]).join('، ');
    return {
      problem: `أسماء/توقيعات ناقصة في النسخة الموقّعة (${missing.length}): ${sample}${missing.length > 3 ? '…' : ''} — أعد الطباعة والتوقيع`,
      paperOnly: false,
    };
  }
  return { problem: '', paperOnly: false };
}
