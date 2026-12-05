/**
 * فحص استجابة /api/mobile قبل عرضها.
 * الواجهة تعرض «جارٍ تحميل بيانات الجوال…» ما دامت لا تملك بيانات ولا خطأ،
 * فاستجابة فارغة أو ناقصة كانت تُبقي الشاشة معلّقة بلا أي رسالة. هذا الفحص
 * يحوّل كل شكل غير صالح إلى رسالة خطأ ظاهرة قابلة لإعادة المحاولة.
 */
export function mobileDataProblem(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return 'لم تصل بيانات الجوال من الخادم — أعد المحاولة';
  }
  if ('error' in data && !data.role) return String(data.error || 'تعذر تحميل بيانات الجوال');
  if (!data.role) return 'استجابة الجوال بلا دور مستخدم — أعد المحاولة';
  for (const key of ['hearings', 'cases', 'tasks', 'drafts']) {
    if (!Array.isArray(data[key])) return `استجابة الجوال ناقصة (${key}) — أعد المحاولة`;
  }
  if (!data.stats || typeof data.stats !== 'object') return 'استجابة الجوال بلا ملخص إحصائي — أعد المحاولة';
  return '';
}
