/**
 * مخزن بايتات في IndexedDB داخل WebView — قاعدة الجهاز وملفاتها.
 * واجهة صغيرة: get/put/delete/keys، والقيم Uint8Array.
 */
const DB_NAME = 'whb-local-engine';
const DB_VERSION = 1;
const STORE = 'kv';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذّر فتح تخزين الجهاز'));
  });
}

async function run(mode, action) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    let request;
    try {
      request = action(store);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذّر الوصول إلى تخزين الجهاز'));
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذّر حفظ بيانات الجهاز'));
    };
  });
}

export function createIdbStore() {
  return {
    async get(key) {
      const value = await run('readonly', (store) => store.get(key));
      return value ? new Uint8Array(value) : null;
    },
    async put(key, bytes) {
      await run('readwrite', (store) => store.put(bytes, key));
    },
    async delete(key) {
      await run('readwrite', (store) => store.delete(key));
    },
    async keys() {
      const keys = await run('readonly', (store) => store.getAllKeys());
      return keys.map(String);
    },
  };
}
