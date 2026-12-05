import { getDeviceToken, getOfficeTunnelUrl, getServerUrl, saveServerUrl } from './connection';
import { getLanguage } from './language';
import { localEngineEnabled } from './local-engine/boot';

export type Json = Record<string, any>;

/** في تطبيق أندرويد تُبنى الطلبات على خادم المكتب المحفوظ؛ على الويب تبقى نسبية */
const apiBase = () => {
  const server = getServerUrl();
  return server ? `${server}/api` : '/api';
};

/** رابط مطلق لمسار API — يستخدمه أي fetch لا يمر عبر request() (تنزيل/استعادة) */
export const apiUrl = (path: string) => apiBase() + (path.startsWith('/') ? path : `/${path}`);

/** رأس الجلسة لطلبات fetch المباشرة داخل التطبيق (Bearer) */
export const authHeaders = (): Record<string, string> => {
  const token = getDeviceToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/** كوكي الجلسة على الويب فقط؛ داخل التطبيق الخادم أصل آخر فلا تُرسل كوكيز */
export const apiCredentials = (): RequestCredentials =>
  getServerUrl() && getDeviceToken() ? 'omit' : 'same-origin';

/** مهلة الطلب — يمنع بقاء زر الدخول «جارٍ الدخول…» بلا نهاية عند تعذّر الوصول للخادم */
const REQUEST_TIMEOUT_MS = 20000;

async function request(path: string, init: RequestInit = {}): Promise<any> {
  const token = getDeviceToken();
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  // دون شبكة أصلًا: لا نُعلّق شاشة الدخول 20 ثانية قبل فتح الوضع الميداني.
  if (typeof navigator !== 'undefined' && navigator.onLine === false && !localEngineEnabled()) {
    throw new TypeError('Failed to fetch');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const timeoutError = () =>
    new Error('انتهت مهلة الاتصال بخادم المكتب — تحقق من عنوان الخادم وأن الهاتف على الشبكة');
  /* المهلة تشمل جسم الاستجابة أيضًا: انتظار بلا نهاية يُبقي شاشة التحميل معلقة */
  try {
    let res: Response;
    try {
      res = await fetch(apiBase() + path, {
        credentials: token ? 'omit' : 'same-origin',
        ...init,
        signal: controller.signal,
        headers: { ...headers, ...((init.headers as Record<string, string>) || {}) },
      });
    } catch (e: any) {
      // خارج شبكة المكتب: نجرب نفق الاتصال المحفوظ من الدعوة ثم نثبته عنوانًا
      const tunnel = getOfficeTunnelUrl();
      if (tunnel && tunnel !== getServerUrl()) {
        try {
          res = await fetch(`${tunnel}/api${path}`, {
            credentials: token ? 'omit' : 'same-origin',
            ...init,
            signal: controller.signal,
            headers: { ...headers, ...((init.headers as Record<string, string>) || {}) },
          });
          await saveServerUrl(tunnel);
        } catch {
          throw e?.name === 'AbortError' ? timeoutError() : e;
        }
      } else {
        throw e?.name === 'AbortError' ? timeoutError() : e;
      }
    }
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: text };
    }
    if (!res.ok) {
      const error: any = new Error(data?.error || `خطأ ${res.status}`);
      error.status = res.status;
      if (data?.code) error.code = data.code;
      /* القضية التاسعة: تفتح نافذة التفعيل في أي صفحة كانت */
      if (data?.code === 'TRIAL_LIMIT' && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('whb:trial-limit', { detail: data.trial || null }));
      }
      throw error;
    }
    /* إنشاء قضية يستهلك رصيد التجربة — نحدّث الشريط فورًا */
    if (
      typeof window !== 'undefined' &&
      ['/cases', '/arb/cases', '/est/cases', '/notary'].includes(path) &&
      typeof init?.method === 'string' &&
      init.method.toUpperCase() === 'POST'
    ) {
      window.dispatchEvent(new CustomEvent('whb:trial-count-changed'));
    }
    return data;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw timeoutError();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * هل الفشل سببه انقطاع الشبكة (وليس رفضًا من الخادم)؟
 * يُستخدم للسماح بالعرض من نسخة محفوظة محليًا دون منح أي صلاحية.
 */
export function isNetworkError(e: unknown): boolean {
  const err = e as any;
  return (
    (typeof TypeError !== 'undefined' && err instanceof TypeError) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    /failed to fetch|networkerror|load failed|network request failed|انتهت مهلة الاتصال/i.test(String(err?.message || ''))
  );
}

export const api = {
  get: (path: string) => request(path),
  /** صفحة HTML معتمدة (طباعة محرر أو نموذج) — تعمل على الخادم والمحرك المحلي */
  html: async (path: string): Promise<string> => {
    const token = getDeviceToken();
    const res = await fetch(apiBase() + path, {
      credentials: token ? 'omit' : 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      let message = 'تعذّر تجهيز صفحة الطباعة';
      try {
        message = JSON.parse(text)?.error || message;
      } catch {
        /* html */
      }
      throw new Error(message);
    }
    return text;
  },
  post: (path: string, body?: unknown) => request(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  patch: (path: string, body: unknown) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: (path: string, body: unknown) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
  del: (path: string) => request(path, { method: 'DELETE' }),
  /** رفع ملف؛ مفتاح idempotency يجعل إعادة المحاولة تعيد نفس مفتاح التخزين */
  upload: async (file: File, idempotencyKey?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (idempotencyKey) form.append('idempotency_key', idempotencyKey);
    return api.postForm('/files', form) as Promise<{ key: string; size: number; mime: string; deduped?: boolean }>;
  },
  /** رفع نموذج (ملف) إلى مسار API — يستخدم عنوان خادم المكتب على الجوال */
  postForm: async (path: string, form: FormData): Promise<any> => {
    const token = getDeviceToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    let res: Response;
    try {
      res = await fetch(apiBase() + path, {
        method: 'POST',
        body: form,
        credentials: token ? 'omit' : 'same-origin',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: controller.signal,
      });
    } catch (e: any) {
      if (e?.name === 'AbortError') throw new Error('انتهت مهلة رفع الملف — تحقق من الاتصال');
      throw e;
    } finally {
      clearTimeout(timer);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'فشل رفع الملف');
    return data;
  },
};

export const printUrl = (path: string) => {
  const base = getServerUrl() ? `${getServerUrl()}/api` : '/api';
  const token = getDeviceToken();
  const full = `${base}${path.startsWith('/') ? path : `/${path}`}`;
  if (!token) return full;
  return `${full}${full.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`;
};

export const fileUrl = (key: string) =>
  `${apiBase()}/files/${key.split('/').map(encodeURIComponent).join('/')}${getDeviceToken() ? `?access_token=${encodeURIComponent(getDeviceToken())}` : ''}`;

export const uiLocale = () => (getLanguage() === 'en' ? 'en-GB' : 'ar-LY');

export const fmtMoney = (n: number | string | null | undefined) =>
  new Intl.NumberFormat(uiLocale(), { maximumFractionDigits: 2 }).format(Number(n || 0));

export const fmtDate = (v: string | null | undefined) => {
  if (!v) return '—';
  // التواريخ المجرّدة (YYYY-MM-DD) تُقرأ محليًا لا بتوقيت UTC، وإلا انزاح اليوم
  // في المناطق الزمنية سالبة الإزاحة
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v).slice(0, 10));
  const d = iso ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) : new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return new Intl.DateTimeFormat(uiLocale(), { dateStyle: 'medium' }).format(d);
};
