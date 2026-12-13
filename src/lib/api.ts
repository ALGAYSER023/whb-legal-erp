import { getDeviceToken, getOfficeTunnelUrl, getServerUrl, isNativeApp, saveServerUrl } from './connection';
import { getLanguage } from './language';
import { localEngineEnabled } from './local-engine/boot';
import { compressImage } from './image-compress';

export type Json = Record<string, any>;

/** تطبيق سطح المكتب: كل الطلبات إلى الخادم المحلي المدمج على نفس الأصل فقط */
const isDesktopShell = () =>
  typeof window !== 'undefined' && Boolean((window as any).whbDesktop?.windowControls);

/** في تطبيق أندرويد تُبنى الطلبات على خادم المكتب المحفوظ؛ على الويب تبقى نسبية */
const apiBase = () => {
  if (isDesktopShell()) return '/api';
  const server = getServerUrl();
  return server ? `${server}/api` : '/api';
};

/**
 * رموز روابط قصيرة العمر. لا تُستخدم كجلسة: الخادم يقبلها فقط في GET/HEAD
 * وعلى المسار نفسه (مع الاستعلام) الذي صدرت له، ولا يقبلها في Authorization.
 * تُجلب مسبقًا وتُجدَّد قبل الانتهاء حتى تبقى روابط الملفات والطباعة تعمل.
 */
const ACCESS_LINK_PARAM = 'whb_link';
const accessTokenCache = new Map<string, { token: string; expiresAt: number }>();
const accessTokenRequests = new Map<string, Promise<string>>();
let accessTokenEpoch = 0;
let accessTokenRefresh: Promise<void> | null = null;
let nativeWindowOpen: typeof window.open | null = null;
let accessLinkHandlerInstalled = false;

function accessTokenFor(path: string): string {
  const item = accessTokenCache.get(path);
  if (!item || item.expiresAt <= Date.now() + 5000) return '';
  return item.token;
}

function accessPathKey(url: URL): string {
  return `${url.pathname}${url.search}`;
}

function withAccessToken(full: string): string {
  const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost/';
  const url = new URL(full, base);
  url.searchParams.delete('access_token');
  const token = accessTokenFor(accessPathKey(url));
  if (token) url.searchParams.set('access_token', token);
  return url.toString();
}

function isPrintPath(pathname: string): boolean {
  return /(?:^|\/)(?:print|voucher|docx|export|approved|cover)(?:\/|$)/.test(pathname);
}

function isAccessPath(pathname: string): boolean {
  return pathname.startsWith('/api/files/') || (pathname.startsWith('/api/') && isPrintPath(pathname));
}

async function issueAccessToken(path: string, epoch: number): Promise<string> {
  const device = getDeviceToken();
  if (!device) return '';
  const res = await fetch(`${apiBase()}/access-token`, {
    method: 'POST',
    credentials: 'omit',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${device}`,
    },
    body: JSON.stringify({ path }),
  });
  if (!res.ok) throw new Error(`access token ${path}: ${res.status}`);
  const data = await res.json();
  if (!data?.token) throw new Error(`access token ${path}: empty`);
  if (epoch !== accessTokenEpoch) return '';
  const expiresAt = Date.parse(data.expires_at) || Date.now() + 5 * 60 * 1000;
  accessTokenCache.set(path, { token: String(data.token), expiresAt });
  return String(data.token);
}

/** طلب واحد لكل مسار حتى لو نقر المستخدم مرتين أو طلبت الصورة والرابط معًا. */
function requestAccessToken(path: string): Promise<string> {
  const current = accessTokenFor(path);
  if (current) return Promise.resolve(current);
  const pending = accessTokenRequests.get(path);
  if (pending) return pending;
  if (!getDeviceToken()) return Promise.resolve('');
  const request = issueAccessToken(path, accessTokenEpoch);
  let tracked: Promise<string>;
  tracked = request.finally(() => {
    if (accessTokenRequests.get(path) === tracked) accessTokenRequests.delete(path);
  });
  accessTokenRequests.set(path, tracked);
  return tracked;
}

/** يضمن رمزًا صالحًا للمسار نفسه عند النقر، بدل الاعتماد على نسخة قديمة داخل رابط مبني مسبقًا. */
async function ensureAccessToken(path: string): Promise<string> {
  const current = accessTokenFor(path);
  if (current) return current;
  if (!getDeviceToken()) return '';
  if (accessTokenRefresh) {
    await accessTokenRefresh.catch(() => undefined);
    const afterRefresh = accessTokenFor(path);
    if (afterRefresh) return afterRefresh;
  }
  try {
    const token = await requestAccessToken(path);
    applyAccessTokensToDom();
    return token;
  } catch {
    return '';
  }
}

export function clearAccessTokens(): void {
  accessTokenEpoch += 1;
  accessTokenCache.clear();
  accessTokenRequests.clear();
  applyAccessTokensToDom();
}

export async function refreshAccessTokens(): Promise<void> {
  if (!getDeviceToken()) {
    clearAccessTokens();
    return;
  }
  if (accessTokenRefresh) return accessTokenRefresh;
  const paths = collectAccessPaths(document);
  if (!paths.size) {
    applyAccessTokensToDom();
    return;
  }
  accessTokenRefresh = Promise.all(
    [...paths].map((path) => requestAccessToken(path).catch(() => ''))
  )
    .then(() => {
      applyAccessTokensToDom();
    })
    .catch(() => {
      // يبقى الرمز السابق إن كان ما زال صالحًا؛ وإلا تعمل الروابط بالكوكي
      // على الويب فقط، أما التطبيق الأصلي فيحتاج اتصالًا لإصدار الرمز.
    })
    .finally(() => {
      accessTokenRefresh = null;
    });
  return accessTokenRefresh;
}

type AccessLinkInfo = { path: string; url: URL };

/** يتعرّف على روابط الملفات والطباعة القديمة والجديدة، حتى لو كان رمزها منتهيًا. */
function accessLinkInfo(raw: string): AccessLinkInfo | null {
  if (typeof window === 'undefined') return null;
  let url: URL;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return null;
  }
  if (!isAccessPath(url.pathname)) return null;
  url.searchParams.delete('access_token');
  return { path: accessPathKey(url), url };
}

function buildResolvedAccessUrl(info: AccessLinkInfo, token: string): string {
  const url = new URL(info.url.toString());
  url.searchParams.delete(ACCESS_LINK_PARAM);
  url.searchParams.delete('access_token');
  if (token) url.searchParams.set('access_token', token);
  return url.toString();
}

/** رابط ملف/طباعة برمز وصول صالح — يُجدَّد إن كان الرمز منتهيًا. */
export async function freshAccessUrl(raw: string): Promise<string> {
  const info = accessLinkInfo(raw);
  if (!info) return raw;
  const token = await ensureAccessToken(info.path);
  return buildResolvedAccessUrl(info, token);
}

/** يجمع مسارات الملفات والطباعة الظاهرة في DOM، بلا أي فئة عامة. */
function collectAccessPaths(root: ParentNode): Set<string> {
  const paths = new Set<string>();
  const add = (element: Element) => {
    const attribute = element.tagName === 'A' ? 'href' : 'src';
    const raw = element.getAttribute(attribute);
    if (!raw) return;
    const info = accessLinkInfo(raw);
    if (info) paths.add(info.path);
  };
  if (root instanceof Element) add(root);
  root.querySelectorAll?.('a[href], img[src], iframe[src], source[src]').forEach(add);
  return paths;
}

/** يحدّث الروابط الظاهرة (بما فيها الصور والإطارات) بعد كل تجديد. */
function applyAccessTokensToDom(): void {
  if (typeof document === 'undefined') return;
  const elements = document.querySelectorAll<HTMLElement>('a[href], img[src], iframe[src], source[src]');
  elements.forEach((element) => {
    const attribute = element.tagName === 'A' ? 'href' : 'src';
    const raw = element.getAttribute(attribute);
    if (!raw) return;
    const info = accessLinkInfo(raw);
    if (!info) return;
    const next = buildResolvedAccessUrl(info, accessTokenFor(info.path));
    try {
      if (new URL(raw, window.location.href).toString() !== next) element.setAttribute(attribute, next);
    } catch {
      /* رابط غير قابل للتحليل */
    }
  });
}

async function prefetchAccessPaths(paths: Set<string>): Promise<void> {
  if (!getDeviceToken()) return;
  const missing = [...paths].filter((path) => !accessTokenFor(path));
  if (!missing.length) return;
  await Promise.all(missing.map((path) => requestAccessToken(path).catch(() => '')));
  applyAccessTokensToDom();
}

/**
 * نافذة انتظار تُفتح قبل الطلب حتى لا يحجب مانع النوافذ المنبثقة النافذة النهائية.
 * في تطبيق الجوال لا نفتح about:blank، لأن أندرويد يفتحه في المتصفح على صفحة بيضاء.
 */
export function openWaitingWindow(message: string): Window | null {
  if (isNativeApp()) return null;
  const win = window.open('', '_blank');
  if (win) {
    try {
      win.document.title = message;
      win.document.body.innerHTML = `<p style="font-family:sans-serif;padding:2rem;text-align:center">${message}</p>`;
    } catch {
      /* نافذة لا تقبل الكتابة — تُترك حتى التنقل */
    }
  }
  return win;
}

function openPlaceholder(target: string, features?: string): Window | null {
  if (!nativeWindowOpen) return null;
  const cleanFeatures = String(features || '')
    .replace(/\b(noopener|noreferrer)\b/gi, '')
    .replace(/,\s*,/g, ',')
    .replace(/^,|,$/g, '');
  return nativeWindowOpen('about:blank', target || '_blank', cleanFeatures);
}

async function resolveAndOpen(
  info: AccessLinkInfo,
  raw: string,
  target: string,
  features: string | undefined,
  placeholder: Window | null
): Promise<void> {
  try {
    const token = await ensureAccessToken(info.path);
    const destination = buildResolvedAccessUrl(info, token);
    if (placeholder && !placeholder.closed) {
      try {
        placeholder.opener = null;
      } catch {
        /* بعض المتصفحات تمنع تعديل opener */
      }
      placeholder.location.replace(destination);
      return;
    }
    /* التنقل العلوي: في التطبيق يفتح WebViewClient عنوان خادم المكتب في متصفح الجهاز. */
    window.location.assign(destination);
  } catch {
    if (placeholder && !placeholder.closed) placeholder.close();
    try {
      window.location.assign(raw);
    } catch {
      /* لا مسار بديل */
    }
  }
}

function beginAccessOpen(raw: string, target: string, features?: string): Window | null {
  const info = accessLinkInfo(raw);
  if (!info) return null;
  /* في تطبيق الجوال لا نفتح نافذة about:blank: أندرويد يرسلها إلى المتصفح
     على صفحة بيضاء. ننتظر الرمز ثم نفتح الرابط النهائي نفسه. */
  const placeholder =
    isNativeApp() || target === '_self' || target === '_top' ? null : openPlaceholder(target, features);
  void resolveAndOpen(info, raw, target, features, placeholder);
  return placeholder;
}

/**
 * اعتراض واحد لكل التطبيق: روابط `<a>` المبنية مسبقًا ونوافذ `window.open`
 * تعيد إصدار الرمز عند النقر إن كان منتهيًا، ثم تفتح العنوان الجديد.
 */
export function installAccessLinkHandler(): void {
  if (accessLinkHandlerInstalled || typeof window === 'undefined') return;
  accessLinkHandlerInstalled = true;
  nativeWindowOpen = window.open.bind(window);

  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const raw = typeof url === 'string' ? url : url?.toString() || '';
    if (raw && accessLinkInfo(raw)) return beginAccessOpen(raw, target || '_blank', features);
    return nativeWindowOpen!(url as string, target, features);
  }) as typeof window.open;

  document.addEventListener(
    'click',
    (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const element = event.target as Element | null;
      const anchor = element?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const raw = anchor.getAttribute('href') || '';
      if (!accessLinkInfo(raw)) return;
      /* روابط المرفقات القابلة للعرض يفتحها العارض المدمج بدل اعتراضها هنا */
      try {
        const page = new URL(anchor.href, window.location.href).pathname;
        if (page.includes('/api/files/') && /\.(pdf|png|jpe?g|gif|webp|bmp|svg)$/i.test(page)) return;
      } catch {
        /* رابط غير صالح — يُترك للمعالج العام */
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      beginAccessOpen(anchor.href, anchor.target || '_self', undefined);
    },
    true
  );

  // الصور والإطارات تُعرض مباشرة بلا نقر؛ نجهّز رمز كل مسار جديد فور ظهوره.
  const observer = new MutationObserver((records) => {
    const paths = new Set<string>();
    records.forEach((record) => {
      record.addedNodes.forEach((node) => {
        if (node instanceof Element) collectAccessPaths(node).forEach((path) => paths.add(path));
      });
    });
    if (paths.size) void prefetchAccessPaths(paths);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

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
/* كان 20 ثانية: انتظار طويل يوهم بتعطل التطبيق عند العمل دون إنترنت. */
const REQUEST_TIMEOUT_MS = 8000;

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
    new Error(
      isDesktopShell()
        ? 'تعذّر الوصول إلى الخادم المحلي — يجري إعادة تشغيله تلقائيًا، أعد المحاولة بعد لحظة'
        : 'تعذّر الوصول إلى الخادم — تحقّق من الاتصال بالإنترنت'
    );
  /* سطح المكتب: الخادم المحلي قد يكون في لحظة إعادة تشغيل صامتة — نعيد المحاولة */
  const fetchWithRetry = async (target: string): Promise<Response> => {
    const attempts = isDesktopShell() ? 6 : 1;
    let lastError: any = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await fetch(target, {
          credentials: token ? 'omit' : 'same-origin',
          ...init,
          signal: controller.signal,
          headers: { ...headers, ...((init.headers as Record<string, string>) || {}) },
        });
      } catch (e: any) {
        lastError = e;
        if (e?.name === 'AbortError' || attempt === attempts - 1) throw e;
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
    throw lastError;
  };
  /* المهلة تشمل جسم الاستجابة أيضًا: انتظار بلا نهاية يُبقي شاشة التحميل معلقة */
  try {
    let res: Response;
    try {
      res = await fetchWithRetry(apiBase() + path);
    } catch (e: any) {
      // خارج شبكة المكتب: نجرب نفق الاتصال المحفوظ من الدعوة ثم نثبته عنوانًا
      const tunnel = isDesktopShell() ? '' : getOfficeTunnelUrl();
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
    /failed to fetch|networkerror|load failed|network request failed|تعذّر الوصول|انتهت مهلة الاتصال/i.test(String(err?.message || ''))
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
    /* ضغط الصور عند نقطة واحدة: كل الشاشات تستفيد بلا تغيير */
    const prepared = await compressImage(file);
    const form = new FormData();
    form.append('file', prepared);
    if (idempotencyKey) form.append('idempotency_key', idempotencyKey);
    const result = (await api.postForm('/files', form)) as {
      key: string;
      size: number;
      mime: string;
      deduped?: boolean;
    };
    /* نسخة مشفّرة إلى Drive في الخلفية إن كان الخيار مفعّلًا */
    void import('./drive-mirror')
      .then((module) => module.mirrorUploadToDrive(prepared, result.key))
      .catch(() => undefined);
    return { ...result, name: prepared.name, originalSize: file.size, compressed: prepared.size < file.size };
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

/**
 * رابط مشاركة لمحضر مطبوع: رمز وصول لأسبوع، لا يصلح إلا لمسار الطباعة نفسه.
 * يُستخدم في واتساب والبريد، بدل رمز المعاينة القصير (10 دقائق).
 */
export async function sharePrintUrl(path: string): Promise<string> {
  const base = printUrl(path);
  const url = new URL(base, typeof window !== 'undefined' ? window.location.href : 'http://localhost/');
  url.searchParams.delete('access_token');
  const target = `${url.pathname}${url.search}`;
  const device = getDeviceToken();
  if (!device) return url.toString();
  try {
    const res = await fetch(`${apiBase()}/access-token`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${device}` },
      body: JSON.stringify({ path: target, share: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.token) url.searchParams.set('access_token', String(data.token));
  } catch {
    /* يُشارك الرابط بلا رمز: قد يطلبه النظام عند الفتح */
  }
  return url.toString();
}

export const printUrl = (path: string) => {
  const base = isDesktopShell() || !getServerUrl() ? '/api' : `${getServerUrl()}/api`;
  return withAccessToken(`${base}${path.startsWith('/') ? path : `/${path}`}`);
};

export const fileUrl = (key: string) =>
  withAccessToken(`${apiBase()}/files/${key.split('/').map(encodeURIComponent).join('/')}`);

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
