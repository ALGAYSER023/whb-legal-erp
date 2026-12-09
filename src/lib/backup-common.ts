/**
 * أدوات مشتركة لنسخ النسخ الاحتياطية: حجم مقروء، تاريخ مقروء، وجلب نسخة ZIP
 * المشفّرة من الخادم بالاسم الزمني نفسه في كل مكان.
 */
import { apiCredentials, apiUrl, authHeaders } from './api';

export function formatSize(bytes: number): string {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} م.ب`;
  return `${Math.max(1, Math.round(value / 1024))} ك.ب`;
}

export function formatDate(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ar-LY');
}

/** نسخة ZIP المشفّرة بكلمة السر، باسمها الزمني الجاهز للحفظ أو الرفع. */
export async function fetchBackupZip(passphrase: string): Promise<{ bytes: Uint8Array; name: string }> {
  const response = await fetch(apiUrl('/admin/backup/zip'), {
    credentials: apiCredentials(),
    headers: { ...authHeaders(), 'X-Backup-Passphrase': passphrase },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data?.error || 'تعذر تجهيز النسخة المشفّرة');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  return { bytes, name: `whb-legal-backup-${stamp}.zip` };
}
