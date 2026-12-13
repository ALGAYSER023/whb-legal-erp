import { api } from './api';

/**
 * مزامنة دورية صامتة: تسحب الأخبار والتعميمات الرسمية في الخلفية فقط عند
 * توفر الإنترنت. تفشل بهدوء بلا رسائل، ولا تحجب فتح البرنامج.
 */

let started = false;
const EVERY = 6 * 60 * 60 * 1000;

async function runOnce() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    const res = await api.post('/lib/news/sync', {});
    if (res && res.skipped !== true) {
      window.dispatchEvent(new CustomEvent('whb:news-updated', { detail: res }));
    }
  } catch {
    /* صامتة: العمل بلا إنترنت ليس خطأ */
  }
  /* تحديث القوانين والأحكام من المصادر — يُنفَّذ لمدير المكتب فقط ويُتجاهل بهدوء لغيره */
  try {
    const res = await api.post('/lib/sync', {});
    if (res && Array.isArray(res.results)) {
      window.dispatchEvent(new CustomEvent('whb:library-updated', { detail: res }));
    }
  } catch {
    /* بلا إنترنت أو بلا صلاحية: لا شيء */
  }
}

export async function fetchNewsUnread(): Promise<number> {
  try {
    const res = await api.get('/lib/news?limit=1');
    return Number(res?.unread || 0);
  } catch {
    return 0;
  }
}

export function startBackgroundSync() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.setTimeout(runOnce, 4000);
  window.setInterval(runOnce, EVERY);
  window.addEventListener('online', () => window.setTimeout(runOnce, 1800));
}
