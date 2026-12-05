/**
 * إنشاء محرّك الجهاز داخل WebView:
 *  1) قاعدة SQLite-WASM تُحمَّل من بايتات محفوظة في IndexedDB.
 *  2) مفتاح ملفات عشوائي يُحفظ في تخزين التطبيق ويُستخدم لتشفير المرفقات.
 *  3) حفظ دوري للقاعدة بعد الكتابات (لا ننتظر إغلاق التطبيق).
 *
 * ملاحظة أمنية: مفتاح الملفات في تخزين التطبيق (Preferences) وليس في
 * مخزن مفاتيح نظام بعد؛ يُستبدل في مرحلة لاحقة بمكوّن أصلي.
 */
import { Preferences } from '@capacitor/preferences';
import { createIdbStore } from './idb-store.js';
import { createLocalEngine } from './engine.js';
import { createFileCrypto } from './file-crypto.js';
import { createWasmDriver } from './sqlite-wasm.js';

const DB_KEY = '__whb_db__';
const FILE_KEY = 'whb.local.engine.filekey';
const SAVE_DELAY_MS = 350;

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function fromBase64(value: string): Uint8Array {
  const text = atob(value);
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

async function readStoredKey(): Promise<string> {
  try {
    return (await Preferences.get({ key: FILE_KEY })).value || '';
  } catch {
    try {
      return localStorage.getItem(FILE_KEY) || '';
    } catch {
      return '';
    }
  }
}

async function writeStoredKey(value: string): Promise<void> {
  try {
    await Preferences.set({ key: FILE_KEY, value });
  } catch {
    try {
      localStorage.setItem(FILE_KEY, value);
    } catch {
      /* لا تخزين متاح — المفتاح يبقى لهذه الجلسة فقط */
    }
  }
}

async function fileKey(): Promise<Uint8Array> {
  const stored = await readStoredKey();
  if (stored) {
    try {
      const bytes = fromBase64(stored);
      if (bytes.length === 32) return bytes;
    } catch {
      /* مفتاح تالف — يُولَّد غيره */
    }
  }
  const created = crypto.getRandomValues(new Uint8Array(32));
  await writeStoredKey(toBase64(created));
  return created;
}

export async function createBrowserEngine() {
  const store = createIdbStore();
  const persisted = await store.get(DB_KEY);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();
  let driver: any = null;

  const snapshot = async () => {
    if (!driver) return;
    await store.put(DB_KEY, driver.export());
  };

  const scheduleSave = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      chain = chain.then(snapshot).catch((error) => {
        console.warn('local engine snapshot failed', error);
      });
    }, SAVE_DELAY_MS);
  };

  const flush = async () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    chain = chain.then(snapshot);
    await chain;
  };

  driver = await createWasmDriver({ bytes: persisted, onWrite: scheduleSave });
  const engine = await createLocalEngine({
    driver,
    store,
    fileCrypto: await createFileCrypto(await fileKey()),
    /* النسخة التجريبية: 8 قضايا، والبوابة يفرضها worker قبل الإدراج */
    license: { trial: true, trial_limit: 8, office: '' },
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
      void flush();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void flush();
    });
  }

  /* علامة صريحة لحارس الحزمة: هذا chunk محرّك الجهاز لا الحزمة الرئيسية */
  return { ...engine, flush, engineTag: 'whb-local-engine' };
}
