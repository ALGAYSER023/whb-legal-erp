/**
 * زر «رفع إلى Drive» في نسخة اللابتوب عبر Google Drive for desktop.
 *
 * الواجهة لا ترفع شيئًا بنفسها: ترسل بايتات ZIP المشفّرة إلى العملية الرئيسية،
 * فتكتبها في مجلد WHB Lex داخل مجلد Drive المتزامن. Drive يرفعها تلقائيًا.
 */
import { getDesktopBridge } from './desktop';

export const driveFolderSupported = (): boolean => Boolean(getDesktopBridge()?.driveFolder);

function bridge() {
  const value = getDesktopBridge()?.driveFolder;
  if (!value) throw new Error('الحفظ في مجلد Drive متاح في نسخة اللابتوب فقط');
  return value;
}

function fail<T extends { error?: string }>(result: T | undefined): T {
  if (!result) throw new Error('لم يصل رد من التطبيق');
  if (result.error) throw new Error(result.error);
  return result;
}

export type DriveFolderStatus = {
  found: boolean;
  path: string;
  source?: 'auto' | 'chosen';
  error?: string;
};

export async function driveFolderStatus(): Promise<DriveFolderStatus> {
  if (!driveFolderSupported()) return { found: false, path: '' };
  try {
    return await bridge().status();
  } catch {
    return { found: false, path: '' };
  }
}

export async function driveFolderChoose(): Promise<DriveFolderStatus> {
  const result = fail(await bridge().choose());
  return { found: Boolean(result.found), path: String(result.path || ''), source: 'chosen' };
}

export async function driveFolderSave(file: {
  name: string;
  bytes: Uint8Array;
}): Promise<{ path: string; name: string; size: number }> {
  const result = fail(await bridge().save({ name: file.name, data: file.bytes }));
  if (!result.path) throw new Error('لم يُحفظ الملف في مجلد Drive');
  return {
    path: String(result.path),
    name: String(result.name || file.name),
    size: Number(result.size) || file.bytes.length,
  };
}
