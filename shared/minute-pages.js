/**
 * ثوابت صفحات المحضر الورقي — وحدة صغيرة تستوردها الواجهة دون تحميل مولّد
 * الطباعة كاملًا، ويستوردها المولّد نفسه لتبقى القيم واحدة.
 */

/** الخيارات المعروضة في الشاشة: 2 أو 3 أو 4 صفحات */
export const MINUTE_PAGE_OPTIONS = [2, 3, 4];

/** يُقبل أي عدد من 1 إلى 6، والافتراضي 3 */
export function normalizeMinutePages(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : 3;
}
