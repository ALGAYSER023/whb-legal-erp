/**
 * نسخ احتياطي مستقل لتطبيق أندرويد:
 *  - قاعدة SQLite كاملة + مفتاح تشفير المرفقات في ملف واحد.
 *  - مستندات الجهاز في ZIP قياسي (STORE) مع بيان وبصمات SHA-256.
 *
 * الملفات تُقرأ من طبقة المحرّك لا من واجهات الشبكة، لذلك تعمل في وضع
 * المكتب المستقل بلا خادم. الاستعادة تتحقق من البصمات قبل كتابة أي شيء.
 */
import { createZip, readZip } from './zip.ts';
import type { ZipEntry } from './zip';

const BACKUP_FORMAT = 'whb-standalone-backup';
const DOCS_FORMAT = 'whb-documents-zip';
const VERSION = 1;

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

type BackupFile = {
  format: typeof BACKUP_FORMAT;
  version: number;
  created_at: string;
  database: { name: string; size: number; sha256: string; base64: string };
  keys: { file_key: string };
  stats: BackupStats;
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
  now = new Date()
): Promise<DatabaseBackupResult> {
  if (typeof engine?.exportDatabase !== 'function') {
    throw new Error('المحرّك المحلي لا يدعم تصدير قاعدة البيانات');
  }
  if (engine.flush) await engine.flush();
  const bytes: Uint8Array = await engine.exportDatabase();
  if (!bytes?.length) throw new Error('قاعدة البيانات فارغة — لم يُنشأ نسخ احتياطي');
  const fileKey: string = await engine.exportFileKey();
  if (!fileKey) throw new Error('مفتاح تشفير الملفات غير متاح');
  const digest = await sha256Hex(bytes);
  const stats = await backupStats(engine);
  const payload: BackupFile = {
    format: BACKUP_FORMAT,
    version: VERSION,
    created_at: now.toISOString(),
    database: { name: 'whb-standalone.sqlite', size: bytes.length, sha256: digest, base64: toBase64(bytes) },
    keys: { file_key: fileKey },
    stats,
  };
  return {
    fileName: stampName('standalone', now),
    text: JSON.stringify(payload),
    stats,
    databaseSha256: digest,
  };
}

function parseBackup(text: string): BackupFile {
  let payload: any;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('ملف النسخة الاحتياطية ليس JSON صالحًا');
  }
  if (payload?.format !== BACKUP_FORMAT || Number(payload?.version) !== VERSION) {
    throw new Error('صيغة النسخة الاحتياطية غير معروفة أو غير مدعومة');
  }
  if (
    typeof payload?.database?.base64 !== 'string' ||
    !payload.database.base64 ||
    typeof payload?.database?.sha256 !== 'string' ||
    typeof payload?.keys?.file_key !== 'string' ||
    !payload.keys.file_key
  ) {
    throw new Error('النسخة الاحتياطية ناقصة: القاعدة أو المفتاح مفقود');
  }
  return payload as BackupFile;
}

export async function restoreDatabaseBackup(
  engine: any,
  text: string
): Promise<{ stats: BackupStats; databaseSha256: string }> {
  const payload = parseBackup(text);
  const bytes = fromBase64(payload.database.base64);
  if (Number(payload.database.size) && bytes.length !== Number(payload.database.size)) {
    throw new Error('حجم قاعدة البيانات داخل النسخة لا يطابق البيان');
  }
  const digest = await sha256Hex(bytes);
  if (digest !== payload.database.sha256) {
    throw new Error('بصمة قاعدة البيانات غير مطابقة — النسخة تالفة أو معدّلة');
  }
  const keyBytes = fromBase64(payload.keys.file_key);
  if (keyBytes.length !== 32) throw new Error('مفتاح الملفات في النسخة ليس 32 بايت');
  if (typeof engine?.importDatabase !== 'function' || typeof engine?.setFileKey !== 'function') {
    throw new Error('المحرّك المحلي لا يدعم استعادة النسخة');
  }
  await engine.importDatabase(bytes);
  await engine.setFileKey(payload.keys.file_key);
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
    version: VERSION,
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
  if (manifest?.format !== DOCS_FORMAT || Number(manifest?.version) !== VERSION) {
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
