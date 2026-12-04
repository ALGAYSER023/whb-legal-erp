/**
 * ثوابت صفحات المحضر الورقي — وحدة صغيرة تستوردها الواجهة دون تحميل مولّد
 * الطباعة كاملًا، ويستوردها المولّد نفسه لتبقى القيم واحدة.
 */

/** الخيارات المعروضة في الشاشة: من صفحة واحدة إلى ست صفحات مسطرة */
export const MINUTE_PAGE_OPTIONS = [1, 2, 3, 4, 5, 6];

/** وسم الصفحات كما يظهر في القوائم: «صفحة واحدة» و«٢ صفحات» */
export function minutePagesLabel(value) {
  const n = normalizeMinutePages(value);
  return n === 1 ? 'صفحة واحدة' : n === 2 ? 'صفحتان' : `${n} صفحات`;
}

/** يُقبل أي عدد من 1 إلى 6، والافتراضي 3 */
export function normalizeMinutePages(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : 3;
}
