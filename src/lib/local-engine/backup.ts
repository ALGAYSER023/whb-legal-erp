/**
 * نسخ احتياطي مستقل لتطبيق أندرويد:
 *  - قاعدة SQLite ومفتاح تشفير المرفقات مغلّفًا داخل ظرف AES-256-GCM بكلمة سر.
 *  - مفتاح الملفات نفسه لا يُكتب خامًا في الحمولة، بل يُغلّف بمفتاح مشتق من كلمة السر.
 *  - مستندات الجهاز في ZIP قياسي (STORE) مع بيان وبصمات SHA-256.
 *
 * الملفات تُقرأ من طبقة المحرّك لا من واجهات الشبكة، لذلك تعمل في وضع
 * المكتب المستقل بلا خادم. الاستعادة تتحقق من كلمة السر والبصمات قبل الكتابة.
 */
import { createZip, readZip } from './zip.ts';
import type { ZipEntry } from './zip';

const BACKUP_FORMAT = 'whb-standalone-backup';
const DOCS_FORMAT = 'whb-documents-zip';
const DATABASE_VERSION = 3;
const DOCS_VERSION = 1;
const KDF_ITERATIONS = 310_000;
const MIN_PASSPHRASE_LENGTH = 12;
const BACKUP_AAD = new TextEncoder().encode(`${BACKUP_FORMAT}|${DATABASE_VERSION}`);
const BACKUP_AAD_V2 = new TextEncoder().encode(`${BACKUP_FORMAT}|2`);
const FILE_KEY_AAD = new TextEncoder().encode(`${BACKUP_FORMAT}|file-key|1`);

export type BackupStats = {
  users: number;
  clients: number;
  cases: number;
  documents: number;
  estate_cases: number;
  files: number;
};

export type DatabaseBackupResult = {
  fileName: string;
  text: string;
  stats: BackupStats;
  databaseSha256: string;
};

export type DocumentsBackupResult = {
  fileName: string;
  bytes: Uint8Array;
  count: number;
  totalBytes: number;
};

type WrappedFileKey = {
  name: 'AES-256-GCM';
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string };
  iv: string;
  data: string;
};

type BackupFile = {
  format: typeof BACKUP_FORMAT;
  version: number;
  created_at: string;
  database: { name: string; size: number; sha256: string; base64: string };
  keys: {
    /** الإصدار 3: مفتاح الملفات مغلّف، ولا يظهر خامًا في الحمولة. */
    wrapped_file_key?: WrappedFileKey;
    /** الإصدار 2 القديم فقط: يُقبل للاستعادة ولا يُكتب في نسخة جديدة. */
    file_key?: string;
  };
  stats: BackupStats;
};

type EncryptedBackup = {
  format: typeof BACKUP_FORMAT;
  version: number;
  encrypted: true;
  created_at: string;
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string };
  cipher: { name: 'AES-256-GCM'; iv: string; data: string };
};

type DocsManifest = {
  format: typeof DOCS_FORMAT;
  version: number;
  created_at: string;
  entries: {
    key: string;
    size: number;
    sha256: string;
    mime: string;
    custom_metadata?: Record<string, string>;
  }[];
};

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

function ownedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.length));
  copy.set(bytes);
  return copy;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ownedBytes(bytes)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function stampName(kind: 'standalone' | 'documents', now = new Date()): string {
  const date = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  return kind === 'standalone'
    ? `whb-standalone-${date}.whbbackup`
    : `whb-documents-${date}.zip`;
}

function normalizePassphrase(passphrase: string): string {
  const value = String(passphrase ?? '');
  if (value.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`كلمة سر النسخة يجب أن تكون ${MIN_PASSPHRASE_LENGTH} حرفًا على الأقل`);
  }
  return value;
}

async function deriveBackupKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations = KDF_ITERATIONS
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function wrapFileKey(fileKey: Uint8Array, passphrase: string): Promise<WrappedFileKey> {
  const secret = normalizePassphrase(passphrase);
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await deriveBackupKey(secret, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: FILE_KEY_AAD },
    key,
    ownedBytes(fileKey)
  );
  return {
    name: 'AES-256-GCM',
    kdf: { name: 'PBKDF2-SHA256', iterations: KDF_ITERATIONS, salt: toBase64(salt) },
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(ciphertext)),
  };
}

async function unwrapFileKey(wrapped: WrappedFileKey, passphrase: string): Promise<string> {
  if (
    wrapped?.name !== 'AES-256-GCM' ||
    wrapped?.kdf?.name !== 'PBKDF2-SHA256' ||
    typeof wrapped?.kdf?.salt !== 'string' ||
    typeof wrapped?.iv !== 'string' ||
    typeof wrapped?.data !== 'string'
  ) {
    throw new Error('مفتاح الملفات في النسخة مفقود أو غير مغلّف بشكل صحيح');
  }
  const iterations = Number(wrapped.kdf.iterations);
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) {
    throw new Error('عدد تكرارات KDF لمفتاح الملفات غير مقبول');
  }
  const salt = fromBase64(wrapped.kdf.salt);
  const iv = fromBase64(wrapped.iv);
  const ciphertext = fromBase64(wrapped.data);
  if (salt.length < 16 || iv.length !== 12 || !ciphertext.length) {
    throw new Error('بيانات تغليف مفتاح الملفات غير صالحة');
  }
  let plain: ArrayBuffer;
  try {
    const key = await deriveBackupKey(normalizePassphrase(passphrase), ownedBytes(salt), iterations);
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ownedBytes(iv), additionalData: FILE_KEY_AAD },
      key,
      ownedBytes(ciphertext)
    );
  } catch {
    throw new Error('تعذّر فك تغليف مفتاح الملفات — النسخة تالفة أو كلمة السر غير صحيحة');
  }
  if (plain.byteLength !== 32) throw new Error('مفتاح الملفات في النسخة ليس 32 بايت');
  return toBase64(new Uint8Array(plain));
}

async function encryptBackupPayload(payload: BackupFile, passphrase: string): Promise<EncryptedBackup> {
  const secret = normalizePassphrase(passphrase);
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await deriveBackupKey(secret, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: BACKUP_AAD },
    key,
    new TextEncoder().encode(JSON.stringify(payload))
  );
  return {
    format: BACKUP_FORMAT,
    version: DATABASE_VERSION,
    encrypted: true,
    created_at: payload.created_at,
    kdf: { name: 'PBKDF2-SHA256', iterations: KDF_ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-256-GCM', iv: toBase64(iv), data: toBase64(new Uint8Array(ciphertext)) },
  };
}

function validateBackupPayload(payload: any, version: number): BackupFile {
  if (payload?.format !== BACKUP_FORMAT || Number(payload?.version) !== version) {
    throw new Error('محتوى النسخة الاحتياطية غير معروف أو غير مدعوم');
  }
  const hasDatabase =
    typeof payload?.database?.base64 === 'string' &&
    Boolean(payload.database.base64) &&
    typeof payload?.database?.sha256 === 'string';
  const hasWrappedKey = Boolean(payload?.keys?.wrapped_file_key);
  const hasLegacyRawKey = typeof payload?.keys?.file_key === 'string' && Boolean(payload.keys.file_key);
  if (!hasDatabase || !payload?.stats) {
    throw new Error('النسخة الاحتياطية ناقصة: القاعدة أو المفتاح مفقود');
  }
  if (version >= 3 && (!hasWrappedKey || hasLegacyRawKey)) {
    throw new Error('النسخة الحديثة يجب أن تحمل مفتاح ملفات مغلّفًا فقط، لا مفتاحًا خامًا');
  }
  if (version < 3 && !hasLegacyRawKey) {
    throw new Error('النسخة القديمة لا تحتوي مفتاح الملفات');
  }
  return payload as BackupFile;
}

async function decryptBackup(text: string, passphrase: string): Promise<BackupFile> {
  let envelope: any;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new Error('ملف النسخة الاحتياطية ليس JSON صالحًا');
  }
  if (Number(envelope?.version) === 1 || envelope?.encrypted === false) {
    throw new Error('هذه نسخة قديمة غير مشفّرة — أنشئ نسخة جديدة بكلمة سر من الجهاز المحدّث');
  }
  const version = Number(envelope?.version);
  if (
    envelope?.format !== BACKUP_FORMAT ||
    ![2, DATABASE_VERSION].includes(version) ||
    envelope?.encrypted !== true
  ) {
    throw new Error('صيغة النسخة الاحتياطية غير معروفة أو غير مشفّرة');
  }
  if (
    envelope?.kdf?.name !== 'PBKDF2-SHA256' ||
    envelope?.cipher?.name !== 'AES-256-GCM' ||
    typeof envelope?.kdf?.salt !== 'string' ||
    typeof envelope?.cipher?.iv !== 'string' ||
    typeof envelope?.cipher?.data !== 'string'
  ) {
    throw new Error('بيانات تشفير النسخة غير مكتملة');
  }
  const iterations = Number(envelope.kdf.iterations);
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) {
    throw new Error('عدد تكرارات KDF في النسخة غير مقبول');
  }
  const secret = normalizePassphrase(passphrase);
  const salt = fromBase64(envelope.kdf.salt);
  const iv = fromBase64(envelope.cipher.iv);
  const ciphertext = fromBase64(envelope.cipher.data);
  if (salt.length < 16 || iv.length !== 12 || !ciphertext.length) {
    throw new Error('بيانات تشفير النسخة غير صالحة');
  }
  let plain: ArrayBuffer;
  try {
    const key = await deriveBackupKey(secret, ownedBytes(salt), iterations);
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ownedBytes(iv), additionalData: version === 2 ? BACKUP_AAD_V2 : BACKUP_AAD },
      key,
      ownedBytes(ciphertext)
    );
  } catch {
    throw new Error('كلمة السر غير صحيحة أو النسخة تالفة');
  }
  let payload: any;
  try {
    payload = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('محتوى النسخة الاحتياطية تالف');
  }
  return validateBackupPayload(payload, version);
}

export async function backupStats(engine: any): Promise<BackupStats> {
  const count = async (table: string) => {
    try {
      const row = await engine.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
      return Math.max(0, Number(row?.n) || 0);
    } catch {
      return 0;
    }
  };
  const [users, clients, cases, documents, estate_cases] = await Promise.all([
    count('users'),
    count('clients'),
    count('cases'),
    count('documents'),
    count('est_cases'),
  ]);
  let files = 0;
  try {
    files = (await engine.env.FILES.list({ limit: 100_000 })).objects.length;
  } catch {
    files = 0;
  }
  return { users, clients, cases, documents, estate_cases, files };
}

export async function createDatabaseBackup(
  engine: any,
  passphrase: string,
  now = new Date()
): Promise<DatabaseBackupResult> {
  if (typeof engine?.exportDatabase !== 'function') {
    throw new Error('المحرّك المحلي لا يدعم تصدير قاعدة البيانات');
  }
  const secret = normalizePassphrase(passphrase);
  if (engine.flush) await engine.flush();
  const bytes: Uint8Array = await engine.exportDatabase();
  if (!bytes?.length) throw new Error('قاعدة البيانات فارغة — لم يُنشأ نسخ احتياطي');
  const fileKey: string = await engine.exportFileKey();
  if (!fileKey) throw new Error('مفتاح تشفير الملفات غير متاح');
  const fileKeyBytes = fromBase64(fileKey);
  if (fileKeyBytes.length !== 32) throw new Error('مفتاح تشفير الملفات في المحرّك ليس 32 بايت');
  const digest = await sha256Hex(bytes);
  const stats = await backupStats(engine);
  const payload: BackupFile = {
    format: BACKUP_FORMAT,
    version: DATABASE_VERSION,
    created_at: now.toISOString(),
    database: { name: 'whb-standalone.sqlite', size: bytes.length, sha256: digest, base64: toBase64(bytes) },
    keys: { wrapped_file_key: await wrapFileKey(fileKeyBytes, secret) },
    stats,
  };
  const envelope = await encryptBackupPayload(payload, secret);
  return {
    fileName: stampName('standalone', now),
    text: JSON.stringify(envelope),
    stats,
    databaseSha256: digest,
  };
}

export async function restoreDatabaseBackup(
  engine: any,
  text: string,
  passphrase: string
): Promise<{ stats: BackupStats; databaseSha256: string }> {
  const payload = await decryptBackup(text, passphrase);
  const bytes = fromBase64(payload.database.base64);
  if (Number(payload.database.size) && bytes.length !== Number(payload.database.size)) {
    throw new Error('حجم قاعدة البيانات داخل النسخة لا يطابق البيان');
  }
  const digest = await sha256Hex(bytes);
  if (digest !== payload.database.sha256) {
    throw new Error('بصمة قاعدة البيانات غير مطابقة — النسخة تالفة أو معدّلة');
  }
  const fileKey = payload.keys.wrapped_file_key
    ? await unwrapFileKey(payload.keys.wrapped_file_key, passphrase)
    : String(payload.keys.file_key || '');
  const keyBytes = fromBase64(fileKey);
  if (keyBytes.length !== 32) throw new Error('مفتاح الملفات في النسخة ليس 32 بايت');
  if (typeof engine?.importDatabase !== 'function' || typeof engine?.setFileKey !== 'function') {
    throw new Error('المحرّك المحلي لا يدعم استعادة النسخة');
  }
  await engine.importDatabase(bytes);
  await engine.setFileKey(fileKey);
  if (engine.flush) await engine.flush();
  return { stats: payload.stats, databaseSha256: digest };
}

export async function createDocumentsBackup(
  engine: any,
  now = new Date()
): Promise<DocumentsBackupResult> {
  const listed = await engine.env.FILES.list({ limit: 100_000 });
  const entries: ZipEntry[] = [];
  const manifest: DocsManifest = {
    format: DOCS_FORMAT,
    version: DOCS_VERSION,
    created_at: now.toISOString(),
    entries: [],
  };
  let totalBytes = 0;
  for (const item of listed.objects) {
    const object = await engine.env.FILES.get(item.key);
    if (!object) continue;
    const bytes = new Uint8Array(await object.arrayBuffer());
    const mime = object.httpMetadata?.contentType || 'application/octet-stream';
    manifest.entries.push({
      key: item.key,
      size: bytes.length,
      sha256: await sha256Hex(bytes),
      mime,
      custom_metadata: object.customMetadata || {},
    });
    entries.push({ name: `documents/${item.key}`, bytes });
    totalBytes += bytes.length;
  }
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  const zip = createZip([{ name: 'manifest.json', bytes: manifestBytes }, ...entries]);
  return {
    fileName: stampName('documents', now),
    bytes: zip,
    count: entries.length,
    totalBytes,
  };
}

export async function restoreDocumentsBackup(
  engine: any,
  zipBytes: Uint8Array
): Promise<{ count: number; totalBytes: number }> {
  const files = readZip(zipBytes);
  const manifestBytes = files.get('manifest.json');
  if (!manifestBytes) throw new Error('ZIP المستندات لا يحتوي manifest.json');
  let manifest: DocsManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch {
    throw new Error('بيان ZIP المستندات غير صالح');
  }
  if (manifest?.format !== DOCS_FORMAT || Number(manifest?.version) !== DOCS_VERSION) {
    throw new Error('صيغة ZIP المستندات غير معروفة');
  }
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  if (!entries.length) throw new Error('ZIP المستندات لا يحتوي ملفات');

  /* التحقق من كل الملفات أولًا قبل كتابة أي مستند */
  const verified: { key: string; bytes: Uint8Array; mime: string; customMetadata: Record<string, string> }[] = [];
  for (const entry of entries) {
    const key = String(entry?.key || '');
    if (!key) throw new Error('مفتاح مستند مفقود في البيان');
    const content = files.get(`documents/${key}`);
    if (!content) throw new Error(`مستند مفقود داخل ZIP: ${key}`);
    if (content.length !== Number(entry.size)) throw new Error(`حجم مستند غير مطابق: ${key}`);
    if ((await sha256Hex(content)) !== entry.sha256) throw new Error(`بصمة مستند غير مطابقة: ${key}`);
    verified.push({
      key,
      bytes: content,
      mime: entry.mime || 'application/octet-stream',
      customMetadata: entry.custom_metadata || {},
    });
  }

  let totalBytes = 0;
  for (const item of verified) {
    await engine.env.FILES.put(item.key, item.bytes, {
      httpMetadata: { contentType: item.mime },
      customMetadata: item.customMetadata,
    });
    totalBytes += item.bytes.length;
  }
  return { count: verified.length, totalBytes };
}
