/* Service Worker — تشغيل /mobile دون إنترنت بعد زيارة واحدة.
 *
 * قواعد بسيطة ومحدودة:
 *  - عند التثبيت: تُخزَّن قشرة التطبيق (/) و/manifest.json والأيقونات.
 *  - التنقّل: الشبكة أولًا؛ وعند الفشل تُخدم القشرة المخزّنة لأي مسار SPA.
 *    لا تُخزَّن صفحات أخرى، فلا ينمو الكاش ولا تُحفظ بيانات مستخدم.
 *  - /assets و/icons: كاش أولًا (أسماؤها تحمل بصمة) مع تحديث في الخلفية.
 *  - /api/: لا كاش إطلاقًا — البيانات تحتاج جلسة، والجوال يحفظ نسخته بنفسه.
 */
const CACHE = 'whb-legal-v5';
const SHELL = [
  '/',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/brand/whb-lex-icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => undefined))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith('whb-legal-') && key !== CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          if (fresh && fresh.ok) {
            const cache = await caches.open(CACHE);
            cache.put('/', fresh.clone()).catch(() => undefined);
          }
          return fresh;
        } catch {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match('/')) ||
            new Response('<!doctype html><meta charset="utf-8"><p dir="rtl">لا توجد نسخة محفوظة — افتح التطبيق مرة على شبكة المكتب.</p>', {
              status: 503,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            })
          );
        }
      })()
    );
    return;
  }

  if (/^\/(assets|icons|brand)\//.test(url.pathname) || url.pathname === '/manifest.json') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const hit = await cache.match(request);
        if (hit) {
          fetch(request)
            .then((res) => {
              if (res && res.ok) cache.put(request, res.clone()).catch(() => undefined);
            })
            .catch(() => undefined);
          return hit;
        }
        const res = await fetch(request).catch(() => null);
        if (res && res.ok) cache.put(request, res.clone()).catch(() => undefined);
        return res || new Response('', { status: 504 });
      })()
    );
  }
});
