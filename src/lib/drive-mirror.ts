/**
 * نسخ ملفات الأرشيف والحوافظ إلى Google Drive في الخلفية.
 * - يُشفّر الملف أولًا بكلمة سر التخزين، فلا يقرأ Drive محتواه.
 * - يعمل على الجوال (إضافة DriveBackup) وعلى اللابتوب (Electron) فقط.
 * - أي فشل صامت: التخزين المحلي هو المصدر، ولا يتوقف الحفظ بسبب Drive.
 */
import { encryptedDriveName, encryptForDrive } from './drive-crypto.ts';
import { driveSignIn, driveStatus, driveSupported, driveUploadFiles } from './local-engine/drive-native.ts';
import {
  desktopDriveConnect,
  desktopDriveStatus,
  desktopDriveSupported,
  desktopDriveUpload,
} from './drive-desktop.ts';
import { secureGet } from './secure-storage.ts';
import { STORAGE_PASSPHRASE_KEY, STORAGE_PASSPHRASE_MIN, storageWantsDrive } from './storage-mode.ts';

export const driveMirrorSupported = (): boolean => driveSupported() || desktopDriveSupported();

/** هل الحساب مربوط ويوجد مفتاح تشفير؟ */
export async function driveMirrorReady(): Promise<{ ready: boolean; email?: string; reason?: string }> {
  if (!storageWantsDrive()) return { ready: false, reason: 'التخزين المحلي فقط' };
  const passphrase = await secureGet(STORAGE_PASSPHRASE_KEY);
  if (!passphrase || passphrase.length < STORAGE_PASSPHRASE_MIN) {
    return { ready: false, reason: 'أدخل كلمة سر التخزين المشفّر في إعدادات التخزين' };
  }
  if (driveSupported()) {
    const account = await driveStatus();
    return account.signedIn
      ? { ready: true, email: account.email }
      : { ready: false, reason: 'اربط حساب Google Drive في إعدادات التخزين' };
  }
  if (desktopDriveSupported()) {
    const status = await desktopDriveStatus();
    return status.signedIn
      ? { ready: true, email: status.email }
      : { ready: false, reason: 'اربط حساب Google Drive في إعدادات التخزين' };
  }
  return { ready: false, reason: 'رفع Drive متاح في تطبيق الجوال أو نسخة اللابتوب' };
}

/** يربط الحساب على المنصة الحالية. */
export async function connectDriveAccount(): Promise<{ email?: string }> {
  if (driveSupported()) {
    const account = await driveSignIn();
    return { email: account.email };
  }
  if (desktopDriveSupported()) {
    const status = await desktopDriveConnect();
    return { email: status.email };
  }
  throw new Error('ربط Google Drive متاح في تطبيق الجوال أو نسخة اللابتوب فقط');
}

/** حالة رفع ملف واحد إلى Drive. */
export type DriveMirrorStatus = 'pending' | 'done' | 'failed' | 'skipped';
export type DriveMirrorEntry = {
  key: string;
  status: DriveMirrorStatus;
  error?: string;
  name?: string;
  mime?: string;
  bytes?: Uint8Array;
  at: number;
};

const mirrorStatuses = new Map<string, DriveMirrorEntry>();

function emitMirrorStatus(entry: DriveMirrorEntry) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('whb:drive-mirror-status', { detail: entry }));
  } catch {
    /* ignore */
  }
}

export function getDriveMirrorStatus(key: string): DriveMirrorEntry | undefined {
  return mirrorStatuses.get(String(key || ''));
}

export function getAllDriveMirrorStatuses(): DriveMirrorEntry[] {
  return Array.from(mirrorStatuses.values());
}

export function onDriveMirrorStatus(callback: (entry: DriveMirrorEntry) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<DriveMirrorEntry>).detail;
    if (detail) callback(detail);
  };
  window.addEventListener('whb:drive-mirror-status', handler);
  return () => window.removeEventListener('whb:drive-mirror-status', handler);
}

/** يرفع نسخة مشفّرة من ملف واحد؛ لا يرمي استثناءً إلى شاشة الرفع. */
export async function mirrorUploadToDrive(file: File, key?: string): Promise<boolean> {
  const id = String(key || file.name || '');
  if (!id) return false;
  const bytes = new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0)));
  const entry: DriveMirrorEntry = {
    key: id,
    status: 'pending',
    name: file.name,
    mime: file.type,
    bytes: bytes.length ? bytes : undefined,
    at: Date.now(),
  };
  mirrorStatuses.set(id, entry);
  emitMirrorStatus(entry);

  const finish = (status: DriveMirrorStatus, error?: string) => {
    const next: DriveMirrorEntry = {
      ...entry,
      status,
      error,
      at: Date.now(),
      // لا نحتفظ بالبايتات بعد النجاح/التخطي لتوفير الذاكرة؛ تُبقى عند الفشل لإعادة المحاولة.
      bytes: status === 'failed' ? entry.bytes : undefined,
    };
    mirrorStatuses.set(id, next);
    emitMirrorStatus(next);
    return status === 'done';
  };

  try {
    if (!storageWantsDrive()) return finish('skipped', 'التخزين المحلي فقط');
    const passphrase = await secureGet(STORAGE_PASSPHRASE_KEY);
    if (!passphrase || passphrase.length < STORAGE_PASSPHRASE_MIN) {
      return finish('failed', 'أدخل كلمة سر التخزين المشفّر في إعدادات التخزين');
    }
    if (!bytes.length) return finish('failed', 'ملف فارغ');
    const encrypted = await encryptForDrive(bytes, passphrase);
    const name = encryptedDriveName(file.name || 'document');

    if (driveSupported()) {
      const account = await driveStatus();
      if (!account.signedIn) return finish('failed', 'اربط حساب Google Drive في إعدادات التخزين');
      await driveUploadFiles([{ bytes: encrypted, fileName: name, mimeType: 'application/octet-stream' }]);
      return finish('done');
    }
    if (desktopDriveSupported()) {
      const status = await desktopDriveStatus();
      if (!status.signedIn) return finish('failed', 'اربط حساب Google Drive في إعدادات التخزين');
      await desktopDriveUpload({ name, mimeType: 'application/octet-stream', bytes: encrypted });
      return finish('done');
    }
    return finish('skipped', 'رفع Drive متاح في تطبيق أندرويد أو نسخة اللابتوب');
  } catch (e: any) {
    return finish('failed', e?.message || 'تعذر الرفع إلى Drive');
  }
}

/** إعادة محاولة رفع ملف failed/pending إلى Drive. */
export async function retryDriveMirror(key: string): Promise<boolean> {
  const entry = mirrorStatuses.get(String(key || ''));
  if (!entry?.bytes || !entry.name) return false;
  const file = new File([entry.bytes as any], entry.name, { type: entry.mime || 'application/octet-stream' });
  return mirrorUploadToDrive(file, key);
}

/** ينسخ ملفًا جاهزًا (مثل نسخة مشفرة) إلى Drive. */
export async function uploadPreparedToDrive(
  bytes: Uint8Array,
  name: string,
  mimeType = 'application/octet-stream'
): Promise<boolean> {
  try {
    if (driveSupported()) {
      const account = await driveStatus();
      if (!account.signedIn) return false;
      await driveUploadFiles([{ bytes, fileName: name, mimeType }]);
      return true;
    }
    if (desktopDriveSupported()) {
      const status = await desktopDriveStatus();
      if (!status.signedIn) return false;
      await desktopDriveUpload({ name, mimeType, bytes });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
