/**
 * إنشاء محرّك الجهاز داخل WebView:
 *  1) قاعدة SQLite-WASM تُحمَّل من بايتات محفوظة في IndexedDB.
 *  2) مفتاح ملفات عشوائي يُحفظ في تخزين التطبيق ويُستخدم لتشفير المرفقات.
 *  3) حفظ دوري للقاعدة بعد الكتابات (لا ننتظر إغلاق التطبيق).
 *
 * مفتاح الملفات يُحفظ في Android Keystore عبر SecureStorage، مع ترحيل
 * المفتاح القديم من Preferences/localStorage وحذفه بعد الترحيل.
 */
import { Preferences } from '@capacitor/preferences';
import { secureGet, secureSet } from '../secure-storage';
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
  const secure = await secureGet(FILE_KEY);
  if (secure) return secure;
  // ترحيل مفتاح قديم من Preferences/localStorage إلى Keystore ثم حذفه.
  try {
    const legacy = (await Preferences.get({ key: FILE_KEY })).value || '';
    if (legacy) {
      await secureSet(FILE_KEY, legacy);
      await Preferences.remove({ key: FILE_KEY }).catch(() => {});
      return legacy;
    }
  } catch {
    /* لا يوجد مفتاح قديم */
  }
  try {
    const legacy = localStorage.getItem(FILE_KEY) || '';
    if (legacy) {
      await secureSet(FILE_KEY, legacy);
      localStorage.removeItem(FILE_KEY);
      return legacy;
    }
  } catch {
    /* تخزين محجوب */
  }
  return '';
}

async function writeStoredKey(value: string): Promise<void> {
  // على أندرويد يرمي secureSet إن لم يتوفر Keystore؛ لا نكتب المفتاح خامًا.
  await secureSet(FILE_KEY, value);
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
  let activeFileKey = toBase64(await fileKey());
  const engine = await createLocalEngine({
    driver,
    store,
    fileCrypto: await createFileCrypto(fromBase64(activeFileKey)),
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
  return {
    ...engine,
    flush,
    engineTag: 'whb-local-engine',
    /** المفتاح الحالي بصيغة base64 لملف النسخة الاحتياطية. */
    async exportFileKey() {
      return activeFileKey;
    },
    /** استعادة مفتاح المرفقات ثم إعادة تشفيرها عند استرجاع ZIP المستندات. */
    async setFileKey(value: string) {
      const bytes = fromBase64(String(value || ''));
      if (bytes.length !== 32) throw new Error('مفتاح الملفات في النسخة ليس 32 بايت');
      activeFileKey = toBase64(bytes);
      engine.setFileCrypto(await createFileCrypto(bytes));
      await writeStoredKey(activeFileKey);
    },
    /** استبدال القاعدة وحفظ لقطة فورية بدل انتظار المؤقت. */
    async importDatabase(bytes: Uint8Array) {
      await engine.importDatabase(bytes);
      await flush();
    },
  };
}
