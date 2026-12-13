/**
 * Google Drive في نسخة اللابتوب (Electron).
 *
 * كل المنطق في العملية الرئيسية: OAuth بعنوان loopback، وتخزين الرمز في خزانة
 * اعتماد النظام. هذه الواجهة تمرّر الملفات فقط (بايتات) ولا ترى أي رمز.
 * النسخة المرفوعة هي ZIP الخادم المشفّر بكلمة السر، ولا يُعاد تشفيرها هنا.
 */
import { getDesktopBridge, type DesktopDriveFile, type DesktopDriveStatus } from './desktop.ts';

export type { DesktopDriveFile } from './desktop.ts';

export const desktopDriveSupported = (): boolean => Boolean(getDesktopBridge()?.drive);

function bridge() {
  const value = getDesktopBridge()?.drive;
  if (!value) throw new Error('رفع Google Drive متاح في نسخة اللابتوب فقط');
  return value;
}

function fail<T extends { error?: string }>(result: T | undefined): T {
  if (result?.error) throw new Error(result.error);
  return result as T;
}

export async function desktopDriveStatus(): Promise<DesktopDriveStatus> {
  if (!desktopDriveSupported()) return { signedIn: false, available: false };
  try {
    return await bridge().status();
  } catch {
    return { signedIn: false, available: false };
  }
}

export async function desktopDriveConnect(): Promise<DesktopDriveStatus> {
  const result = fail(await bridge().connect());
  if (!result?.signedIn) throw new Error('لم يكتمل ربط حساب Google Drive');
  return result;
}

export async function desktopDriveSignOut(): Promise<void> {
  if (!desktopDriveSupported()) return;
  fail(await bridge().signOut());
}

export async function desktopDriveList(): Promise<DesktopDriveFile[]> {
  const result = fail(await bridge().list());
  return Array.isArray(result?.files) ? result.files : [];
}

export async function desktopDriveUpload(file: {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}): Promise<DesktopDriveFile> {
  const result = fail(
    await bridge().upload({
      name: file.name,
      mimeType: file.mimeType,
      data: file.bytes,
    })
  );
  if (!result?.id) throw new Error('لم يعد Drive معرّفًا للملف — تحقق من قائمة نسخ Drive');
  return {
    id: String(result.id),
    name: String(result.name || file.name),
    size: Number(result.size) || file.bytes.length,
    createdTime: String(result.createdTime || new Date().toISOString()),
  };
}

export async function desktopDriveDownload(
  id: string
): Promise<{ fileName: string; mimeType: string; bytes: Uint8Array }> {
  if (!id) throw new Error('معرّف الملف مطلوب');
  const result = fail(await bridge().download({ id }));
  const bytes = result?.data instanceof Uint8Array ? result.data : new Uint8Array();
  if (!bytes.length) throw new Error('الملف الذي نزّل من Drive فارغ');
  return {
    fileName: String(result?.fileName || 'whb-legal-backup.zip'),
    mimeType: String(result?.mimeType || 'application/zip'),
    bytes,
  };
}
