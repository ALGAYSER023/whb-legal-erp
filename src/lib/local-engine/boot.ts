/**
 * تشغيل محرّك البيانات المحلي داخل التطبيق — خلف راية تجريبية.
 *
 * الراية: localStorage['whb.local.engine'] = '1' أو VITE_LOCAL_ENGINE=1 وقت البناء.
 * حين تكون مطفأة (الافتراضي) لا يُثبَّت أي اعتراض ولا يتغيّر سلوك fetch إطلاقًا.
 *
 * بعض المسارات ليست في worker/index.js أصلًا (الترخيص، معلومات الخادم، النسخ
 * الاحتياطي، النفق) فيجب أن تبقى على خادم المكتب.
 */
const FLAG_KEY = 'whb.local.engine';

const SERVER_ONLY_ROUTES = [
  /^\/api\/server\//,
  /^\/api\/admin\/(backup|restore|remote-access)(\/|$)/,
];

/**
 * الترخيص داخل التطبيق المستقل لا يمر بخادم: التحقق من توقيع المفتاح
 * يجري محليًا، والتجربة (8 قضايا) تبدأ تلقائيًا عند أول تشغيل.
 */
async function localLicenseResponse(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  getEngine: () => Promise<any>
): Promise<Response> {
  const mod = await import('./local-license.js');
  const request = input instanceof Request ? input : new Request(input, init);
  const caseCount = async () => {
    try {
      const engine = await getEngine();
      const row = await engine.DB.prepare(
        `SELECT (SELECT COUNT(*) FROM cases) + (SELECT COUNT(*) FROM arb_cases) + (SELECT COUNT(*) FROM est_cases) + (SELECT COUNT(*) FROM notary_docs) AS n`
      ).first();
      return Math.max(0, Number(row?.n) || 0);
    } catch {
      return 0;
    }
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  try {
    if (new URL(request.url).pathname === '/api/license/activate') {
      const body = await request.json().catch(() => ({}));
      const status = await mod.activateLocalLicense(String(body?.key || ''), await caseCount());
      return json(status);
    }
    if (new URL(request.url).pathname === '/api/license/trial') {
      const status = await mod.startLocalTrial(await caseCount());
      return json(status);
    }
    return json(await mod.localLicenseStatus(await caseCount()));
  } catch (error: any) {
    return json({ error: error?.message || 'تعذّر تفعيل التطبيق' }, 400);
  }
}

export function localEngineEnabled(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(FLAG_KEY) === '1') return true;
  } catch {
    /* تخزين محجوب */
  }
  return String((import.meta as any).env?.VITE_LOCAL_ENGINE || '') === '1';
}

let installed = false;
let enginePromise: Promise<any> | null = null;

/**
 * المحرّك المحلي الواحد للتطبيق — تستخدمه واجهة النسخ الاحتياطي أيضًا،
 * فلا تُفتح قاعدة ثانية على ملفات IndexedDB نفسها.
 */
export function loadLocalEngine(): Promise<any> {
  if (!localEngineEnabled()) {
    return Promise.reject(new Error('المكتب المستقل غير مفعّل على هذا الجهاز'));
  }
  if (!enginePromise) {
    enginePromise = import('./browser.js')
      .then((module) => module.createBrowserEngine())
      .catch((error) => {
        enginePromise = null;
        throw error;
      });
  }
  return enginePromise;
}

export function installLocalEngine(): void {
  if (installed || typeof window === 'undefined' || !localEngineEnabled()) return;
  installed = true;

  const originalFetch = window.fetch.bind(window);
  const getEngine = () => loadLocalEngine();

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL;
    try {
      url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    } catch {
      return originalFetch(input, init);
    }
    if (!url.pathname.startsWith('/api/')) return originalFetch(input, init);
    if (
      url.pathname === '/api/license' ||
      url.pathname === '/api/license/activate' ||
      url.pathname === '/api/license/trial'
    ) {
      return localLicenseResponse(input, init, getEngine);
    }
    if (SERVER_ONLY_ROUTES.some((pattern) => pattern.test(url.pathname))) {
      return originalFetch(input, init);
    }

    try {
      const engine = await getEngine();
      const request = input instanceof Request ? new Request(input) : new Request(url.toString(), init);
      return await engine.fetch(request);
    } catch (error) {
      console.warn('local engine unavailable, falling back to the office server', error);
      return originalFetch(input, init);
    }
  };
}
