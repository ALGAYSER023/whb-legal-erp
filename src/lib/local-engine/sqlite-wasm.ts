/**
 * تحميل SQLite-WASM داخل WebView من أصول التطبيق نفسها.
 *
 * لا يُستورد sql.js كوحدة: ملفه Emscripten ضخم يُسقط Rollup عند البناء.
 * ينسخه scripts/prepare-sqljs.mjs إلى public/local-engine/ ويُحمَّل بوسم
 * <script> من أصل التطبيق، فلا شبكة ولا eval.
 */
import { createSqlJsDriver } from './sql-driver.js';

declare global {
  interface Window {
    initSqlJs?: (config?: { locateFile?: (file: string) => string }) => Promise<any>;
  }
}

const baseUrl = () => {
  const base = String((import.meta as any).env?.BASE_URL || '/');
  return new URL(base.endsWith('/') ? base : `${base}/`, window.location.href);
};

let loading: Promise<Window['initSqlJs']> | null = null;

function loadSqlJs(): Promise<Window['initSqlJs']> {
  if (window.initSqlJs) return Promise.resolve(window.initSqlJs);
  if (loading) return loading;

  loading = new Promise<Window['initSqlJs']>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('local-engine/sql-wasm.js', baseUrl()).toString();
    script.async = true;
    script.onload = () => {
      if (window.initSqlJs) resolve(window.initSqlJs);
      else reject(new Error('لم يُهيَّأ محرّك SQLite المحلي'));
    };
    script.onerror = () => reject(new Error('تعذّر تحميل محرّك SQLite المحلي'));
    document.head.appendChild(script);
  }).then((init) => {
    window.initSqlJs = init;
    return init;
  });

  return loading;
}

export async function createWasmDriver(
  { bytes = null, onWrite = null }: { bytes?: Uint8Array | null; onWrite?: (() => void) | null } = {}
) {
  const initSqlJs = await loadSqlJs();
  if (!initSqlJs) throw new Error('تعذّر تحميل محرّك SQLite المحلي');
  const SQL = await initSqlJs({
    locateFile: (file) => new URL(`local-engine/${file}`, baseUrl()).toString(),
  });
  return createSqlJsDriver(SQL, { bytes, onWrite });
}
