/**
 * التحقق من بصمات صفحات المحضر الموقّع قبل أرشفته.
 * يقرأ الملف من التخزين (بلا إرساله لأي طرف خارجي)، يستخرج QR كل صفحة،
 * ويقارن المرجع والعدد والترقيم. أي فشل يمنع القفل ويُبقي الجلسة مسودة.
 */
import { minuteSealProblem } from '../shared/minute-integrity.js';
import { scanMinuteQrCodes } from './minute-qr-scan.js';

export async function signedMinutesProblem(env, { key, fileName, ref }) {
  if (!env?.FILES?.get) return 'تعذّر قراءة النسخة الموقّعة من مخزن الملفات';
  let object;
  try {
    object = await env.FILES.get(key);
  } catch (e) {
    return `تعذّر قراءة النسخة الموقّعة: ${e?.message || e}`;
  }
  if (!object) return 'النسخة الموقّعة غير موجودة في المخزن — أعد رفعها';
  let scan;
  try {
    const bytes = Buffer.from(await object.arrayBuffer());
    scan = await scanMinuteQrCodes(bytes, object.httpMetadata?.contentType || '', fileName);
  } catch (e) {
    return `تعذّر فحص بصمات الصفحات: ${e?.message || e}`;
  }
  return minuteSealProblem(scan.codes, { ref, pageCount: scan.pageCount });
}
