/**
 * اختيار مكان التخزين على هذا الجهاز: المحلي، Google Drive، أو الاثنان معًا.
 * التفضيل خاص بالجهاز (localStorage) ويُقرأ من كل شاشات الرفع.
 */
export type StorageMode = 'local' | 'drive' | 'both';

const MODE_KEY = 'whb.storage.mode';
const AUTO_KEY = 'whb.storage.auto';
const LAST_KEY = 'whb.storage.lastBackup';
export const STORAGE_PASSPHRASE_KEY = 'whb.storage.passphrase';

const EVENT = 'whb:storage-mode';

export function readStorageMode(): StorageMode {
  try {
    const value = localStorage.getItem(MODE_KEY);
    return value === 'drive' || value === 'both' ? value : 'local';
  } catch {
    return 'local';
  }
}

export function storageWantsDrive(mode = readStorageMode()): boolean {
  return mode === 'drive' || mode === 'both';
}

export function saveStorageMode(mode: StorageMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* تخزين محجوب */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: mode }));
}

export function onStorageModeChange(callback: (mode: StorageMode) => void): () => void {
  const handler = (event: Event) => {
    const mode = (event as CustomEvent<StorageMode>).detail;
    callback(mode === 'drive' || mode === 'both' ? mode : 'local');
  };
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

/** النسخة الاحتياطية المشفرة التلقائية إلى Drive (افتراضي: مفعّلة مع Drive). */
export function autoBackupEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAutoBackupEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, enabled ? '1' : '0');
  } catch {
    /* تخزين محجوب */
  }
}

export function lastAutoBackupAt(): number {
  try {
    return Number(localStorage.getItem(LAST_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markAutoBackupAt(time = Date.now()): void {
  try {
    localStorage.setItem(LAST_KEY, String(time));
  } catch {
    /* تخزين محجوب */
  }
}

/** أقل طول مقبول لكلمة سر تشفير ملفات Drive والنسخ. */
export const STORAGE_PASSPHRASE_MIN = 8;
