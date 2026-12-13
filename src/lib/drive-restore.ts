/**
 * استعادة ملفات Drive المشفرة داخل التطبيق.
 *
 * - يعرض الملفات من مجلد WHB Lex (بما فيها .whbenc).
 * - يفك التشفير بكلمة سر التخزين.
 * - يعيد الملف إلى الأرشيف/القضية (عبر api.upload) أو ينزّله محليًا.
 */
import { decryptForDrive, isEncryptedDriveFile, originalNameFromEncrypted } from './drive-crypto.ts';

import { desktopDriveDownload, desktopDriveList, desktopDriveSupported } from './drive-desktop.ts';
import { driveDownloadFile, driveListBackups, driveSupported } from './local-engine/drive-native.ts';
import { secureGet } from './secure-storage.ts';
import { STORAGE_PASSPHRASE_KEY, STORAGE_PASSPHRASE_MIN } from './storage-mode.ts';

export { isEncryptedDriveFile, originalNameFromEncrypted } from './drive-crypto.ts';

export type DriveRestorableFile = {
  id: string;
  name: string;
  size: number;
  createdTime: string;
  encrypted: boolean;
};

/** MIME تقريبي بحسب الامتداد. */
export function mimeFromName(name: string): string {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return 'application/octet-stream';
}

/** قائمة ملفات Drive (WHB Lex) — موحدة لسطح المكتب والجوال. */
export async function listRestorableDriveFiles(): Promise<DriveRestorableFile[]> {
  if (driveSupported()) {
    const files = await driveListBackups();
    return files.map((f) => ({
      id: f.id,
      name: f.name,
      size: f.size,
      createdTime: f.createdTime,
      encrypted: isEncryptedDriveFile(f.name),
    }));
  }
  if (desktopDriveSupported()) {
    const files = await desktopDriveList();
    return files.map((f) => ({
      id: f.id,
      name: f.name,
      size: f.size,
      createdTime: f.createdTime,
      encrypted: isEncryptedDriveFile(f.name),
    }));
  }
  throw new Error('Google Drive متاح في تطبيق أندرويد أو نسخة اللابتوب فقط');
}

/** تنزيل ملف من Drive (موحّد). */
export async function downloadRestorableDriveFile(
  id: string
): Promise<{ fileName: string; mimeType: string; bytes: Uint8Array }> {
  if (driveSupported()) return driveDownloadFile(id);
  if (desktopDriveSupported()) return desktopDriveDownload(id);
  throw new Error('Google Drive متاح في تطبيق أندرويد أو نسخة اللابتوب فقط');
}

/** فك تشفير ملف Drive بكلمة السر. يرمي إن كانت الكلمة خاطئة. */
export async function decryptRestoredFile(
  bytes: Uint8Array,
  passphrase: string
): Promise<Uint8Array> {
  const value = String(passphrase || '').trim();
  if (value.length < STORAGE_PASSPHRASE_MIN) {
    throw new Error(`كلمة السر يجب أن تكون ${STORAGE_PASSPHRASE_MIN} أحرف على الأقل`);
  }
  return decryptForDrive(bytes, value);
}

/** استعادة ملف Drive مشفّر: تنزيل + فك تشفير + إرجاع اسم/بايتات/MIME. */
export async function restoreEncryptedDriveFile(
  id: string,
  passphrase?: string
): Promise<{ name: string; bytes: Uint8Array; mime: string }> {
  const pass =
    passphrase && passphrase.trim().length >= STORAGE_PASSPHRASE_MIN
      ? passphrase.trim()
      : await secureGet(STORAGE_PASSPHRASE_KEY);
  if (!pass || pass.length < STORAGE_PASSPHRASE_MIN) {
    throw new Error('احفظ كلمة سر التشفير في إعدادات التخزين أولًا');
  }
  const downloaded = await downloadRestorableDriveFile(id);
  if (!isEncryptedDriveFile(downloaded.fileName)) {
    return { name: downloaded.fileName, bytes: downloaded.bytes, mime: downloaded.mimeType || mimeFromName(downloaded.fileName) };
  }
  const plain = await decryptRestoredFile(downloaded.bytes, pass);
  const name = originalNameFromEncrypted(downloaded.fileName);
  return { name, bytes: plain, mime: mimeFromName(name) };
}

