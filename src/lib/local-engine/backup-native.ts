/**
 * جسر حفظ/مشاركة النسخ الاحتياطية.
 * في تطبيق أندرويد يستخدم MediaStore + FileProvider (Downloads وTelegram
 * وGoogle Drive). في المتصفح يهبط إلى تنزيل الملفات أو Web Share.
 */
import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '../connection';

type BackupFilePayload = {
  fileName: string;
  mimeType: string;
  dataBase64: string;
};

type BackupFilesPlugin = {
  saveToDownloads(options: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  }): Promise<{ ok: boolean; location: string; size: number }>;
  share(options: {
    files: BackupFilePayload[];
    title: string;
    target?: string;
  }): Promise<{ ok: boolean; count: number; targetMissing?: boolean }>;
};

const Plugin = registerPlugin<BackupFilesPlugin>('BackupFiles');

export const TELEGRAM_PACKAGE = 'org.telegram.messenger';
export const GOOGLE_DRIVE_PACKAGE = 'com.google.android.apps.docs';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(new ArrayBuffer(bytes.length));
  copy.set(bytes);
  return copy.buffer;
}

function downloadInBrowser(bytes: Uint8Array, fileName: string, mimeType: string) {
  const blob = new Blob([ownedBuffer(bytes)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function saveBackupToDownloads(
  bytes: Uint8Array,
  fileName: string,
  mimeType: string
): Promise<{ mode: 'downloads' | 'browser'; location?: string }> {
  if (isNativeApp()) {
    const result = await Plugin.saveToDownloads({
      fileName,
      mimeType,
      dataBase64: toBase64(bytes),
    });
    return { mode: 'downloads', location: result?.location };
  }
  downloadInBrowser(bytes, fileName, mimeType);
  return { mode: 'browser' };
}

export async function shareBackupFiles(
  files: { bytes: Uint8Array; fileName: string; mimeType: string }[],
  title: string,
  target?: string
): Promise<{ mode: 'shared' | 'downloaded' | 'chooser'; count: number }> {
  if (!files.length) throw new Error('لا توجد ملفات للمشاركة');
  if (isNativeApp()) {
    const result = await Plugin.share({
      files: files.map((file) => ({
        fileName: file.fileName,
        mimeType: file.mimeType,
        dataBase64: toBase64(file.bytes),
      })),
      title,
      ...(target ? { target } : {}),
    });
    return {
      mode: result?.targetMissing ? 'chooser' : 'shared',
      count: result?.count || files.length,
    };
  }

  try {
    const shareFiles = files.map(
      (file) => new File([ownedBuffer(file.bytes)], file.fileName, { type: file.mimeType })
    );
    if (navigator.share && navigator.canShare?.({ files: shareFiles })) {
      await navigator.share({ title, files: shareFiles });
      return { mode: 'shared', count: files.length };
    }
  } catch (error: any) {
    if (error?.name === 'AbortError') return { mode: 'shared', count: 0 };
    throw error;
  }
  for (const file of files) downloadInBrowser(file.bytes, file.fileName, file.mimeType);
  return { mode: 'downloaded', count: files.length };
}
