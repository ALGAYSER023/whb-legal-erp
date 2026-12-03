/**
 * طابور مزامنة محلي لحزم الجلسات (محاضر + صور) التي تُلتقط دون إنترنت.
 * يُخزَّن في IndexedDB (وليس localStorage) لأن الصور قد تتجاوز حده، ويُعاد
 * إرساله تلقائيًا عند عودة الاتصال أو فتح التطبيق.
 */
import { api, isNetworkError } from './api';
import type { SyncPackage } from './whbsync';

const DB_NAME = 'whb-lex-offline';
const DB_VERSION = 1;
const STORE = 'sync-packages';

export const OFFLINE_SYNC_EVENT = 'whb:offline-sync';

export type PendingPackage = {
  id: string;
  created_at: string;
  package: SyncPackage;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذر فتح التخزين المحلي'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذر حفظ البيانات المحلية'));
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('تعذر حفظ البيانات المحلية'));
    };
  });
}

export async function enqueueSyncPackage(pkg: SyncPackage): Promise<number> {
  const row: PendingPackage = {
    id: `${pkg.id}-${Date.now()}`,
    created_at: new Date().toISOString(),
    package: pkg,
  };
  await withStore('readwrite', (store) => store.put(row));
  const count = await pendingSyncCount();
  window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT, { detail: { pending: count } }));
  return count;
}

export async function pendingSyncCount(): Promise<number> {
  try {
    return await withStore('readonly', (store) => store.count());
  } catch {
    return 0;
  }
}

export async function flushSyncPackages(): Promise<{ synced: number; pending: number }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { synced: 0, pending: await pendingSyncCount() };
  }
  let rows: PendingPackage[] = [];
  try {
    rows = (await withStore('readonly', (store) => store.getAll())) as PendingPackage[];
  } catch {
    return { synced: 0, pending: 0 };
  }
  let synced = 0;
  for (const row of rows) {
    try {
      await api.post('/sync/import', { package: row.package });
      await withStore('readwrite', (store) => store.delete(row.id));
      synced += 1;
    } catch (e) {
      // خطأ شبكة: نتوقف ونبقي الطابور. خطأ رفض من الخادم يبقى أيضًا للمراجعة
      // بدل حذف محضر لم يُحفظ فعلًا.
      if (isNetworkError(e)) break;
    }
  }
  const pending = await pendingSyncCount();
  window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT, { detail: { pending, synced } }));
  return { synced, pending };
}
