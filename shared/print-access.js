/**
 * المسارات التي تُفتح في تبويب/نافذة مستقلة بلا ترويسة Authorization:
 * نافذة طباعة المحاضر والمستندات، معاينة الملفات، وسند الصرف.
 *
 * هذه المسارات وحدها يُقبل لها رمز الجلسة من `?access_token` (وفي طلبات GET
 * فقط، انظر `currentUser`). إغفال أي مسار هنا يعني أن زر الطباعة يفتح تبويبًا
 * يرجع 401 بدل المحضر — وهو ما كان يحدث لمحاضر التركات.
 */
const TOKEN_PREFIXES = ['/api/files/', '/api/arb/', '/api/arbitration/', '/api/est/', '/api/estates/'];

const VOUCHER_PATH = /^\/api\/finance\/transactions\/[^/]+\/voucher$/;

export function queryTokenAllowed(pathname) {
  const path = String(pathname || '');
  return TOKEN_PREFIXES.some((prefix) => path.startsWith(prefix)) || VOUCHER_PATH.test(path);
}
