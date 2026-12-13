/**
 * نسخة احتياطية مشفّرة تلقائية إلى Google Drive.
 * تعمل عند فتح التطبيق وعند عودة الإنترنت، وبفاصل 6 ساعات، ومرة كل 20 ساعة.
 * الجوال: ملف قاعدة البيانات المشفّر (.whbbackup).
 * اللابتوب: ZIP الخادم المشفّر بكلمة السر نفسها.
 */
import { fetchBackupZip } from './backup-common';
import { driveMirrorSupported, uploadPreparedToDrive } from './drive-mirror';
import { createDatabaseBackup } from './local-engine/backup';
import { loadLocalEngine, localEngineEnabled } from './local-engine/boot';
import { driveSupported } from './local-engine/drive-native';
import { secureGet } from './secure-storage';
import {
  autoBackupEnabled,
  lastAutoBackupAt,
  markAutoBackupAt,
  STORAGE_PASSPHRASE_KEY,
  STORAGE_PASSPHRASE_MIN,
  storageWantsDrive,
} from './storage-mode';

const INTERVAL_MS = 6 * 60 * 60 * 1000;
const MIN_GAP_MS = 20 * 60 * 60 * 1000;
let started = false;
let running = false;
let stopTimer: (() => void) | null = null;

async function runBackup(force = false): Promise<boolean> {
  if (running) return false;
  if (!storageWantsDrive() || !driveMirrorSupported()) return false;
  if (!force && !autoBackupEnabled()) return false;
  if (!navigator.onLine) return false;
  if (!force && Date.now() - lastAutoBackupAt() < MIN_GAP_MS) return false;
  const passphrase = await secureGet(STORAGE_PASSPHRASE_KEY);
  if (!passphrase || passphrase.length < STORAGE_PASSPHRASE_MIN) return false;
  running = true;
  try {
    if (driveSupported() && localEngineEnabled()) {
      const engine = await loadLocalEngine();
      const backup = await createDatabaseBackup(engine, passphrase);
      const bytes = new TextEncoder().encode(backup.text);
      const ok = await uploadPreparedToDrive(bytes, backup.fileName, 'application/octet-stream');
      if (!ok) return false;
    } else {
      const zip = await fetchBackupZip(passphrase);
      const ok = await uploadPreparedToDrive(zip.bytes, zip.name, 'application/zip');
      if (!ok) return false;
    }
    markAutoBackupAt();
    window.dispatchEvent(new CustomEvent('whb:drive-backup', { detail: { at: Date.now() } }));
    return true;
  } catch {
    return false;
  } finally {
    running = false;
  }
}

/** نسخة مشفّرة الآن (يدويًا من إعدادات التخزين). */
export const backupToDriveNow = (): Promise<boolean> => runBackup(true);

/** يبدأ المؤقت مرة واحدة في عمر الصفحة. */
export function startAutoDriveBackup(): () => void {
  if (started) return stopTimer || (() => undefined);
  started = true;
  const kick = () => {
    void runBackup();
  };
  const timer = window.setInterval(kick, INTERVAL_MS);
  const first = window.setTimeout(kick, 45_000);
  window.addEventListener('online', kick);
  stopTimer = () => {
    started = false;
    stopTimer = null;
    window.clearInterval(timer);
    window.clearTimeout(first);
    window.removeEventListener('online', kick);
  };
  return stopTimer;
}
