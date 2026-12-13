/**
 * جسر Google Drive المباشر لتطبيق أندرويد.
 *
 * - الصلاحية drive.file: التطبيق يرى ويغيّر الملفات التي أنشأها فقط.
 * - يعمل في التطبيق الأصلي فقط؛ في المتصفح لا يوجد جسر.
 * - الملفات تُرفع مشفّرة بكلمة سر النسخة، فلا يقرأ Drive محتواها.
 */
import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '../connection.ts';

export type DriveAccount = { signedIn: boolean; email?: string };

export type DriveBackupFile = {
  id: string;
  name: string;
  size: number;
  createdTime: string;
};

type DriveBackupPlugin = {
  status(): Promise<DriveAccount>;
  signIn(): Promise<DriveAccount>;
  signOut(): Promise<{ ok: boolean }>;
  upload(options: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  }): Promise<{ id: string; name: string; size: number; createdTime?: string }>;
  list(): Promise<{ files: DriveBackupFile[] }>;
  download(options: {
    fileId: string;
  }): Promise<{ fileName: string; mimeType: string; size: number; dataBase64: string }>;
};

const Plugin = registerPlugin<DriveBackupPlugin>('DriveBackup');

export const driveSupported = () => isNativeApp();

/** سقف الرفع/التنزيل في جسر Android (base64 عبر WebView) — نفس السقف في DriveBackupPlugin.java. */
export const DRIVE_MAX_BYTES = 64 * 1024 * 1024;
export const DRIVE_MAX_LABEL = '64 م.ب';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(String(value || ''));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function requireNative() {
  if (!driveSupported()) {
    throw new Error('الربط المباشر بـGoogle Drive متاح في تطبيق أندرويد فقط');
  }
}

export async function driveStatus(): Promise<DriveAccount> {
  if (!driveSupported()) return { signedIn: false };
  try {
    return await Plugin.status();
  } catch {
    return { signedIn: false };
  }
}

export async function driveSignIn(): Promise<DriveAccount> {
  requireNative();
  const account = await Plugin.signIn();
  if (!account?.signedIn) throw new Error('لم يكتمل ربط حساب Google Drive');
  return account;
}

export async function driveSignOut(): Promise<void> {
  if (!driveSupported()) return;
  await Plugin.signOut();
}

export async function driveUploadFiles(
  files: { bytes: Uint8Array; fileName: string; mimeType: string }[]
): Promise<DriveBackupFile[]> {
  requireNative();
  if (!files.length) throw new Error('لا توجد ملفات للرفع');
  const uploaded: DriveBackupFile[] = [];
  for (const file of files) {
    if (file.bytes.length > DRIVE_MAX_BYTES) {
      throw new Error(
        `«${file.fileName}» أكبر من ${DRIVE_MAX_LABEL} — صدّره إلى Downloads ثم ارفعه من موقع Drive.`
      );
    }
    const result = await Plugin.upload({
      fileName: file.fileName,
      mimeType: file.mimeType,
      dataBase64: toBase64(file.bytes),
    });
    uploaded.push({
      id: result.id,
      name: result.name || file.fileName,
      size: result.size || file.bytes.length,
      createdTime: result.createdTime || new Date().toISOString(),
    });
  }
  return uploaded;
}

export async function driveListBackups(): Promise<DriveBackupFile[]> {
  requireNative();
  const result = await Plugin.list();
  return Array.isArray(result?.files) ? result.files : [];
}

export async function driveDownloadFile(
  fileId: string
): Promise<{ fileName: string; mimeType: string; bytes: Uint8Array }> {
  requireNative();
  if (!fileId) throw new Error('معرّف الملف مطلوب');
  const result = await Plugin.download({ fileId });
  const bytes = fromBase64(result.dataBase64);
  if (bytes.length > DRIVE_MAX_BYTES) {
    throw new Error(`«${result.fileName}» أكبر من ${DRIVE_MAX_LABEL}.`);
  }
  return { fileName: result.fileName, mimeType: result.mimeType, bytes };
}

/** يميّز ملف القاعدة المشفّر من ZIP المستندات بحسب الامتداد. */
export function driveFileKind(fileName: string): 'database' | 'documents' | 'unknown' {
  const name = String(fileName || '').toLowerCase();
  if (name.endsWith('.whbbackup')) return 'database';
  if (name.endsWith('.zip')) return 'documents';
  return 'unknown';
}
