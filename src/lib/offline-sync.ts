/**
 * طابور مزامنة محلي لحزم الجلسات (محاضر + صور) التي تُلتقط دون إنترنت.
 * يُخزَّن في IndexedDB (وليس localStorage) لأن الصور قد تتجاوز حده، ويُعاد
 * إرساله تلقائيًا عند عودة الاتصال أو فتح التطبيق.
 */
import { api, isNetworkError } from './api';
import type { SyncPackage } from './whbsync';

const DB_NAME = 'whb-lex-offline';
const DB_VERSION = 2;
const STORE = 'sync-packages';
const REQUESTS = 'pending-requests';

export const OFFLINE_SYNC_EVENT = 'whb:offline-sync';

export type PendingPackage = {
  id: string;
  created_at: string;
  package: SyncPackage;
};

/** طلب API محفوظ محليًا (تقرير مسح/تثمين/محضر) بانتظار عودة الاتصال */
export type PendingRequest = {
  id: string;
  created_at: string;
  path: string;
  body: unknown;
  label: string;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(REQUESTS)) db.createObjectStore(REQUESTS, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذر فتح التخزين المحلي'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
  name: string = STORE
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const request = action(tx.objectStore(name));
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

/** يحفظ طلبًا لم يُرسل (انقطاع اتصال) في طابور المزامنة */
export async function enqueueRequest(path: string, body: unknown, label = ''): Promise<number> {
  const row: PendingRequest = {
    id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    created_at: new Date().toISOString(),
    path,
    body,
    label,
  };
  await withStore('readwrite', (store) => store.put(row), REQUESTS);
  const count = await pendingRequestCount();
  window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT, { detail: { pending: count, queued: true } }));
  return count;
}

export async function pendingRequestCount(): Promise<number> {
  try {
    return await withStore('readonly', (store) => store.count(), REQUESTS);
  } catch {
    return 0;
  }
}

async function flushRequests(): Promise<{ sent: number; pending: number }> {
  let rows: PendingRequest[] = [];
  try {
    rows = (await withStore('readonly', (store) => store.getAll(), REQUESTS)) as PendingRequest[];
  } catch {
    return { sent: 0, pending: 0 };
  }
  let sent = 0;
  for (const row of rows) {
    try {
      await api.post(row.path, row.body);
      await withStore('readwrite', (store) => store.delete(row.id), REQUESTS);
      sent += 1;
    } catch (e) {
      if (isNetworkError(e)) break;
      // رفض من الخادم: يبقى الطلب للمراجعة بدل ضياعه
    }
  }
  return { sent, pending: await pendingRequestCount() };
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
  const requests = await flushRequests();
  const pending = (await pendingSyncCount()) + requests.pending;
  window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_EVENT, { detail: { pending, synced: synced + requests.sent } }));
  return { synced: synced + requests.sent, pending };
}
