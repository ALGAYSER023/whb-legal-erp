/**
 * واجهة التشفير قبل رفع الملفات إلى Google Drive.
 * التنفيذ في shared/drive-crypto.js ليُختبر بالعقدة.
 */
export {
  DRIVE_ENCRYPTED_SUFFIX,
  decryptForDrive,
  encryptForDrive,
  encryptedDriveName,
  isEncryptedDriveFile,
  originalNameFromEncrypted,
} from '../../shared/drive-crypto.js';
