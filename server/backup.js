/**
 * نسخ احتياطي ZIP محلي (قاعدة البيانات + مجلد الملفات) واستعادة آمنة.
 *
 * - النسخة تُبنى من نسخة متسقة عبر db.backup ثم تُشفّر AES-256-GCM بالكامل.
 * - التشفير بكلمة سر يختارها المدير (قابلة للاستعادة على جهاز آخر)، أو بمفتاح
 *   الخادم إن لم تُدخل كلمة سر.
 * - ZIP لا يحمل مفاتيح (`includes_keys: false`): مفتاح التشفير يعيش في مخزن
 *   مفاتيح نظام التشغيل خارج مجلد البيانات. الانتقال إلى جهاز جديد يتم عبر
 *   حزمة استعادة مفتاح منفصلة مشفّرة بكلمة مرور (server/key-recovery.js)،
 *   ثم يُعاد تغليفه ببصمة الجهاز الجديد عند الاستيراد.
 * - الاستعادة: رفض المسارات غير الآمنة، فحص سلامة SQLite ووجود مدير نشط،
 *   نسخة أمان إلزامية، استبدال ذري مع تراجع تلقائي عند الفشل.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import unzipper from 'unzipper';
import Database from 'better-sqlite3';
import { currentUser, ensureSchema, resetSchemaCache } from '../worker/index.js';
import {
  BACKUP_MAGIC,
  CryptoBox,
  decryptFile,
  derivePassphraseKey,
  encryptFile,
  fileHasMagic,
  isWrappedKey,
  readSystemSecret,
  unwrapKeyMaterial,
} from './crypto.js';
import {
  createKeyRecoveryBundle,
  openKeyRecoveryBundle,
  readRecoveryMarker,
  recoveryStatus,
  verifySampleDocuments,
  writeRecoveryMarker,
} from './key-recovery.js';

const MAX_ZIP_BYTES = 4 * 1024 * 1024 * 1024; // 4GB
const MAX_UNZIPPED_BYTES = 8 * 1024 * 1024 * 1024;
const RESTORE_CONFIRM = 'replace-local-data';

let restoring = false;
export const isRestoring = () => restoring;

function safeEntryPath(entryPath) {
  const normalized = String(entryPath || '').replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  const clean = path.posix.normalize(normalized);
  if (clean === '.' || clean.startsWith('../') || clean.includes('/../')) return null;
  return clean;
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sameOrigin(c) {
  const origin = c.req.header('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(c.req.url).host;
  } catch {
    return false;
  }
}

async function requireAdmin(c, env) {
  const user = await currentUser(c.req.raw, env).catch(() => null);
  if (!user) return { response: c.json({ error: 'غير مصرح' }, 401) };
  if (user.role !== 'admin') return { response: c.json({ error: 'للمدير فقط' }, 403) };
  if (!sameOrigin(c)) return { response: c.json({ error: 'طلب غير مسموح' }, 403) };
  return { user };
}

function requestIp(c) {
  return (
    String(c.req.header('x-forwarded-for') || '').split(',')[0].trim() ||
    c.req.header('x-real-ip') ||
    'local'
  );
}

/** تسجيل حدث تصدير/استيراد المفتاح في سجل التدقيق دون أي سر. */
async function auditRecovery(env, user, c, action, details) {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_trail
         (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, ip, at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        crypto.randomUUID(),
        'encryption_key',
        'recovery-bundle',
        action,
        user?.id || null,
        user?.name || null,
        user?.role || null,
        null,
        JSON.stringify(details || {}),
        requestIp(c),
        new Date().toISOString()
      )
      .run();
  } catch (e) {
    console.error('key recovery audit failed', e?.message || e);
  }
}

function readBoundedBody(c, limit = 64 * 1024) {
  return c.req.text().then((text) => {
    if (Buffer.byteLength(text, 'utf8') > limit) throw new Error('حجم الطلب أكبر من الحد المسموح');
    return text;
  });
}

async function pruneSafety(safetyRoot, keep = 2) {
  const entries = await fsp.readdir(safetyRoot, { withFileTypes: true }).catch(() => []);
  const dirs = entries
    .filter((e) => e.isDirectory() && e.name.startsWith('restore-'))
    .map((e) => e.name)
    .sort()
    .reverse();
  for (const name of dirs.slice(keep)) {
    await fsp.rm(path.join(safetyRoot, name), { recursive: true, force: true }).catch(() => {});
  }
}

function validateDatabase(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    /* قراءة متزامنة مع الخادم الحي: انتظار بدل فشل فوري عند قفل الكتابة */
    db.pragma('busy_timeout = 5000');
    db.pragma('journal_mode = WAL');
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const result = Object.values(integrity || {})[0];
    if (String(result).toLowerCase() !== 'ok') throw new Error(`فحص سلامة القاعدة فشل: ${result}`);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','cases','clients','legal_sources')")
      .all()
      .map((r) => r.name);
    if (!tables.includes('users')) throw new Error('النسخة لا تحتوي جدول المستخدمين');
    const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE lower(role) = 'admin' AND active = 1").get();
    if (!Number(admins?.n)) throw new Error('النسخة لا تحتوي مديرًا نشطًا — رفض الاستعادة');
  } finally {
    db.close();
  }
}

async function extractZip(zipPath, targetDir) {
  const directory = await unzipper.Open.file(zipPath);
  const entries = directory.files;
  let total = 0;
  for (const entry of entries) {
    const safe = safeEntryPath(entry.path);
    if (!safe) throw new Error('الملف المضغوط يحتوي مسارًا غير آمن');
    total += Number(entry.uncompressedSize) || 0;
    if (total > MAX_UNZIPPED_BYTES) throw new Error('حجم النسخة بعد فك الضغط أكبر من الحد المسموح');
    if (entry.type !== 'File') continue;
    const destination = path.resolve(targetDir, safe);
    if (!destination.startsWith(path.resolve(targetDir) + path.sep)) throw new Error('مسار استخراج غير آمن');
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    await pipeline(entry.stream(), fs.createWriteStream(destination));
  }
  return directory;
}

/** تراجع آمن: يستعيد الملفات السابقة إن فشل الاستبدال */
async function swapIn({ db, paths, tmpDb, tmpStorage }) {
  const prevDb = path.join(paths.data, '.restore-prev.db');
  const prevStorage = path.join(paths.data, '.restore-prev-storage');
  await fsp.rm(prevDb, { force: true });
  await fsp.rm(prevStorage, { recursive: true, force: true });

  db.close();
  let dbMoved = false;
  let storageMoved = false;
  try {
    await fsp.rename(paths.db, prevDb);
    dbMoved = true;
    await fsp.rename(paths.storage, prevStorage);
    storageMoved = true;

    await fsp.copyFile(tmpDb, paths.db);
    await fsp.rename(tmpStorage, paths.storage);

    await fsp.rm(`${paths.db}-wal`, { force: true });
    await fsp.rm(`${paths.db}-shm`, { force: true });
    db.open();
    db.prepare('SELECT 1 AS ok').first();
  } catch (e) {
    // تراجع فقط عمّا استُبدل فعلًا — لا تمس الملف الأصلي إن لم يُنقل
    try {
      if (db.db) db.close();
    } catch {
      /* ignore */
    }
    if (dbMoved) {
      await fsp.rm(paths.db, { force: true }).catch(() => {});
      await fsp.rm(`${paths.db}-wal`, { force: true }).catch(() => {});
      await fsp.rm(`${paths.db}-shm`, { force: true }).catch(() => {});
      await fsp.rename(prevDb, paths.db).catch(() => {});
    }
    if (storageMoved) {
      await fsp.rm(paths.storage, { recursive: true, force: true }).catch(() => {});
      await fsp.rename(prevStorage, paths.storage).catch(() => {});
    }
    db.open();
    throw e;
  }
  // تنظيف ما بعد النجاح — لا يُرجع العملية إلى الوراء
  await fsp.rm(prevDb, { force: true }).catch(() => {});
  await fsp.rm(prevStorage, { recursive: true, force: true }).catch(() => {});
}

function buildZip(zipPath, { dbFile, paths, port, encryptionFingerprint }) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    let settled = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
    output.on('close', () => done());
    output.on('error', done);
    archive.on('warning', (e) => console.error('zip warning', e.message));
    archive.on('error', done);
    archive.pipe(output);
    archive.file(dbFile, { name: 'whb-legal.db' });
    archive.append(
      JSON.stringify(
        {
          format: 'whb-legal-local-backup',
          version: 2,
          encryption: 'AES-256-GCM',
          key_storage: 'os-keychain',
          includes_keys: false,
          created_at: new Date().toISOString(),
          port,
          storage_key_fingerprint: encryptionFingerprint || null,
        },
        null,
        2
      ),
      { name: 'manifest.json' }
    );
    if (fs.existsSync(paths.storage)) archive.directory(paths.storage, 'storage');
    /*
     * R-17: لا تُضمَّن مفاتيح التشفير ولا سر النظام في أي نسخة احتياطية.
     * المفتاح يعيش في مخزن مفاتيح نظام التشغيل على جهاز المكتب، ويُصدَّر
     * منفصلًا عند الحاجة عبر تصدير مفتاح الاستعادة المخصّص.
     */
    archive.finalize();
  });
}

export function registerLocalBackupRoutes(app, { db, bucket, paths, env, port, cryptoBox }) {
  app.get('/api/admin/backup/zip', async (c) => {
    const auth = await requireAdmin(c, env);
    if (auth.response) return auth.response;

    const passphrase = String(c.req.header('X-Backup-Passphrase') || '');
    if (passphrase && passphrase.length < 8) {
      return c.json({ error: 'كلمة سر النسخة يجب أن تكون 8 أحرف على الأقل' }, 400);
    }
    let key;
    try {
      key = passphrase ? derivePassphraseKey(passphrase) : cryptoBox.key;
    } catch (e) {
      return c.json({ error: e.message }, 400);
    }

    const work = path.join(paths.tmp, `backup-${crypto.randomUUID()}`);
    const tmpDb = path.join(work, 'whb-legal.db');
    const zipPath = path.join(work, 'backup.zip');
    const encPath = path.join(work, 'backup.zip.enc');
    try {
      await fsp.mkdir(work, { recursive: true });
      await db.backup(tmpDb);
      await buildZip(zipPath, {
        dbFile: tmpDb,
        paths,
        port,
        encryptionFingerprint: cryptoBox.fingerprint,
      });
      await encryptFile(zipPath, encPath, key);
      await fsp.rm(zipPath, { force: true });
      await fsp.rm(tmpDb, { force: true });
    } catch (e) {
      await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
      return c.json({ error: `تعذر تجهيز النسخة: ${e.message}` }, 500);
    }

    const stream = fs.createReadStream(encPath);
    const cleanup = () => fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    stream.on('close', cleanup);
    stream.on('error', (e) => {
      console.error('backup stream error', e.message);
      cleanup();
    });

    const filename = `whb-legal-backup-${stamp()}.zip`;
    return new Response(Readable.toWeb(stream), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Backup-Encryption': 'AES-256-GCM',
        'X-Backup-Key-Mode': passphrase ? 'passphrase' : 'server',
      },
    });
  });

  /* ------------------------------------------------------------------ */
  /* حزمة استعادة مفتاح التشفير — منفصلة عن ZIP وبدون مفاتيح داخله       */
  /* ------------------------------------------------------------------ */
  app.get('/api/admin/key-recovery/status', async (c) => {
    const auth = await requireAdmin(c, env);
    if (auth.response) return auth.response;
    return c.json({
      ok: true,
      ...(await recoveryStatus(paths.keys, cryptoBox.fingerprint)),
      key_storage: cryptoBox.keyStorage,
    });
  });

  app.post('/api/admin/key-recovery/export', async (c) => {
    const auth = await requireAdmin(c, env);
    if (auth.response) return auth.response;
    let body;
    try {
      body = JSON.parse(await readBoundedBody(c, 8 * 1024));
    } catch (e) {
      return c.json({ error: e.message || 'طلب غير صالح' }, 400);
    }
    if (body?.confirm !== true) return c.json({ error: 'أكد تصدير حزمة الاستعادة أولًا' }, 400);
    let bundle;
    try {
      bundle = createKeyRecoveryBundle(cryptoBox.key, String(body.password || ''));
    } catch (e) {
      return c.json({ error: e.message }, 400);
    }
    const now = new Date().toISOString();
    try {
      const previous = await readRecoveryMarker(paths.keys);
      await writeRecoveryMarker(paths.keys, {
        version: 1,
        fingerprint: bundle.key_fingerprint,
        exported_at: now,
        ...(previous?.fingerprint === bundle.key_fingerprint && previous?.imported_at
          ? { imported_at: previous.imported_at }
          : {}),
        kdf: bundle.kdf,
        key_storage: cryptoBox.keyStorage,
      });
    } catch (e) {
      return c.json({ error: `تعذر حفظ حالة تصدير المفتاح: ${e.message}` }, 500);
    }
    await auditRecovery(env, auth.user, c, 'export', {
      format: bundle.format,
      version: bundle.version,
      key_fingerprint: bundle.key_fingerprint,
      kdf: bundle.kdf.name,
      iterations: bundle.kdf.iterations,
    });
    const filename = `whb-key-recovery-${now.slice(0, 10)}.whbrecovery`;
    return new Response(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Key-Fingerprint': bundle.key_fingerprint,
      },
    });
  });

  app.post('/api/admin/key-recovery/import', async (c) => {
    const auth = await requireAdmin(c, env);
    if (auth.response) return auth.response;
    let body;
    try {
      body = JSON.parse(await readBoundedBody(c, 80 * 1024));
    } catch (e) {
      return c.json({ error: e.message || 'طلب غير صالح' }, 400);
    }
    const password = String(body?.password || '');
    const bundleText = typeof body?.bundle === 'string' ? body.bundle : '';
    if (!bundleText) return c.json({ error: 'أرفق ملف حزمة استعادة المفتاح أولًا' }, 400);

    let decoded;
    try {
      decoded = openKeyRecoveryBundle(bundleText, password);
    } catch (e) {
      return c.json({ error: e.message }, 400);
    }

    const previousKey = Buffer.from(cryptoBox.key);
    const sameKey = decoded.fingerprint === cryptoBox.fingerprint;
    if (!sameKey) cryptoBox.setKey(decoded.key);

    let sample;
    try {
      sample = await verifySampleDocuments(bucket);
    } catch (e) {
      sample = { checked: 0, encrypted_checked: 0, failed: 1, ok: false, key_verified: false, note: e.message };
    }
    if (!sample.key_verified) {
      if (!sameKey) cryptoBox.setKey(previousKey);
      return c.json(
        {
          error: 'المفتاح لا يطابق المستندات المشفّرة في هذا الجهاز — لم يُغيَّر المفتاح الحالي',
          sample,
        },
        409
      );
    }

    let persisted = false;
    if (!sameKey) {
      if (typeof db.setFieldKey === 'function') db.setFieldKey(cryptoBox.key);
      try {
        if (!process.env.WHB_ENCRYPTION_KEY) {
          if (cryptoBox.keyStore) await cryptoBox.saveTo();
          else if (cryptoBox.keyFile) await cryptoBox.saveTo(cryptoBox.keyFile);
          persisted = Boolean(cryptoBox.keyStore || cryptoBox.keyFile);
        }
      } catch (e) {
        if (typeof db.setFieldKey === 'function') db.setFieldKey(previousKey);
        cryptoBox.setKey(previousKey);
        return c.json({ error: `تعذر حفظ المفتاح المستورد: ${e.message}` }, 500);
      }
    } else {
      persisted = true;
    }

    const now = new Date().toISOString();
    try {
      await writeRecoveryMarker(paths.keys, {
        version: 1,
        fingerprint: decoded.fingerprint,
        exported_at: decoded.created_at || now,
        imported_at: now,
        kdf: decoded.kdf,
        key_storage: cryptoBox.keyStorage,
      });
    } catch (e) {
      console.error('key recovery marker failed', e?.message || e);
    }
    await auditRecovery(env, auth.user, c, 'import', {
      key_fingerprint: decoded.fingerprint,
      source_created_at: decoded.created_at,
      kdf: decoded.kdf.name,
      persisted,
      sample_checked: sample.checked,
      sample_encrypted: sample.encrypted_checked,
    });

    return c.json({
      ok: true,
      fingerprint: decoded.fingerprint,
      key_storage: cryptoBox.keyStorage,
      persisted,
      sample,
      note: persisted
        ? sample.ok
          ? 'استُورد مفتاح التشفير وحُفظ في مخزن مفاتيح النظام، وفحص فك تشفير عينة المستندات بنجاح.'
          : 'استُورد المفتاح ونجح في فتح عينة واحدة على الأقل، لكن فشلت عينات أخرى — راجع تفاصيل الفحص.'
        : 'استُورد المفتاح في الذاكرة، لكنه لم يُحفظ لأن الخادم يعمل بمتغير WHB_ENCRYPTION_KEY. أعد تشغيلًا بمخزن مفاتيح نظام لحفظه.',
    });
  });

  app.post('/api/admin/key-recovery/verify', async (c) => {
    const auth = await requireAdmin(c, env);
    if (auth.response) return auth.response;
    const sample = await verifySampleDocuments(bucket);
    if (!sample.ok) {
      return c.json({ error: 'فشل فك تشفير عينة المستندات — المفتاح الحالي لا يطابق الملفات', sample }, 409);
    }
    return c.json({ ok: true, sample });
  });

  app.post('/api/admin/restore/zip', async (c) => {
    const auth = await requireAdmin(c, env);
    if (auth.response) return auth.response;
    if (c.req.query('confirm') !== RESTORE_CONFIRM) {
      return c.json({ error: 'أكد الاستعادة أولًا (confirm)' }, 400);
    }
    if (restoring) return c.json({ error: 'استعادة أخرى قيد التنفيذ' }, 409);
    restoring = true;

    const passphrase = String(c.req.header('X-Backup-Passphrase') || '');
    const work = path.join(paths.tmp, `restore-${crypto.randomUUID()}`);
    const upload = path.join(work, 'upload.bin');
    const unpacked = path.join(work, 'unpacked');
    try {
      await fsp.mkdir(unpacked, { recursive: true });
      let received = 0;
      const limiter = new Transform({
        transform(chunk, _enc, callback) {
          received += chunk.length;
          if (received > MAX_ZIP_BYTES) return callback(new Error('حجم ملف ZIP أكبر من الحد المسموح'));
          callback(null, chunk);
        },
      });
      if (!c.req.raw.body) return c.json({ error: 'لم يتم إرسال ملف' }, 400);
      await pipeline(Readable.fromWeb(c.req.raw.body), limiter, fs.createWriteStream(upload));

      let archivePath = upload;
      let keyMode = 'plain';
      if (await fileHasMagic(upload, BACKUP_MAGIC)) {
        const candidates = [];
        if (passphrase.length >= 8) {
          try {
            candidates.push({ mode: 'passphrase', key: derivePassphraseKey(passphrase) });
          } catch {
            /* كلمة سر غير صالحة — نجرّب مفتاح الخادم */
          }
        }
        candidates.push({ mode: 'server', key: cryptoBox.key });
        const decrypted = path.join(work, 'backup.zip');
        let opened = false;
        for (const candidate of candidates) {
          try {
            await decryptFile(upload, decrypted, candidate.key);
            opened = true;
            keyMode = candidate.mode;
            archivePath = decrypted;
            break;
          } catch {
            await fsp.rm(decrypted, { force: true }).catch(() => {});
          }
        }
        if (!opened) {
          return c.json(
            {
              error:
                'النسخة مشفّرة — كلمة السر غير صحيحة أو أن النسخة تعود لخادم بمفتاح تشفير مختلف. أدخل كلمة السر الأصلية.',
            },
            400
          );
        }
      }

      const directory = await extractZip(archivePath, unpacked);
      const names = new Set(directory.files.map((f) => safeEntryPath(f.path)));
      if (!names.has('whb-legal.db')) return c.json({ error: 'النسخة لا تحتوي whb-legal.db' }, 400);

      const tmpDb = path.join(unpacked, 'whb-legal.db');
      const tmpStorage = path.join(unpacked, 'storage');
      await fsp.mkdir(tmpStorage, { recursive: true });
      validateDatabase(tmpDb);

      // مفتاح تشفير الملفات داخل النسخة (للانتقال إلى جهاز/تنصيب جديد)
      // المفتاح مغلَّف ببصمة الجهاز المصدر + سر النظام المرافق للنسخة؛ يُفك هنا
      // ثم يُعاد تغليفه ببصمة هذا الجهاز عند الحفظ بعد الاستعادة.
      let restoredKey = null;
      let rewrapped = false;
      const keyEntry = path.join(unpacked, 'keys', 'encryption.key');
      if (fs.existsSync(keyEntry)) {
        const keyText = (await fsp.readFile(keyEntry, 'utf8')).trim();
        if (isWrappedKey(keyText)) {
          const secretEntry = path.join(unpacked, 'keys', 'system.secret');
          if (!fs.existsSync(secretEntry)) {
            return c.json({ error: 'النسخة تحتوي مفتاحًا مغلَّفًا دون سر النظام — لا يمكن فك التغليف' }, 400);
          }
          try {
            const carriedSecret = readSystemSecret(secretEntry);
            restoredKey = unwrapKeyMaterial(keyText, carriedSecret).key;
            rewrapped = true;
          } catch (e) {
            return c.json({ error: `تعذر فك تغليف مفتاح التشفير: ${e.message}` }, 400);
          }
        } else {
          try {
            restoredKey = new CryptoBox({ key: keyText }).key;
          } catch {
            return c.json({ error: 'مفتاح التشفير داخل النسخة غير صالح' }, 400);
          }
        }
      }

      // نسخة أمان إلزامية قبل أي استبدال (بلا مفاتيح — المفتاح في مخزن النظام)
      const safety = path.join(paths.safety, `restore-${stamp()}`);
      await fsp.mkdir(safety, { recursive: true });
      await db.backup(path.join(safety, 'whb-legal.db'));
      if (fs.existsSync(paths.storage)) await fsp.cp(paths.storage, path.join(safety, 'storage'), { recursive: true });
      await pruneSafety(paths.safety, 2);

      await swapIn({ db, paths, tmpDb, tmpStorage });

      if (restoredKey) {
        cryptoBox.setKey(restoredKey);
        if (typeof db.setFieldKey === 'function') db.setFieldKey(restoredKey);
        if (!process.env.WHB_ENCRYPTION_KEY) {
          // يُحفظ في مخزن المفاتيح إن وُجد، وإلا في ملف المفتاح المحلي
          if (cryptoBox.keyStore) await cryptoBox.saveTo();
          else if (cryptoBox.keyFile) await cryptoBox.saveTo(cryptoBox.keyFile);
        }
      }

      /* ZIP لا يحمل المفاتيح. إن كانت المستندات مشفّرة بمفتاح آخر، فُتحت
       * القاعدة لكن لم تُفتح الملفات؛ يجب استيراد حزمة الاستعادة الآن. */
      const postRestoreSample = await verifySampleDocuments(bucket).catch((e) => ({
        checked: 0,
        encrypted_checked: 0,
        failed: 1,
        ok: false,
        key_verified: false,
        note: e.message,
      }));
      const keyRecoveryRequired =
        postRestoreSample.encrypted_checked > 0 && postRestoreSample.key_verified === false;

      resetSchemaCache();
      await ensureSchema(env);

      return c.json({
        ok: true,
        safety_backup: path.basename(safety),
        encryption: 'AES-256-GCM',
        key_mode: keyMode,
        key_rewrapped: rewrapped,
        key_recovery_required: keyRecoveryRequired,
        sample: postRestoreSample,
        note: keyRecoveryRequired
          ? 'استُعيدت البيانات، لكن الملفات مشفّرة بمفتاح غير موجود على هذا الجهاز. استورد حزمة استعادة مفتاح التشفير ثم أعد فحص العينة. أُعيد تشغيل الجلسات — قد تحتاج تسجيل الدخول مجددًا'
          : 'أُعيد تشغيل الجلسات — قد تحتاج تسجيل الدخول مجددًا',
      });
    } catch (e) {
      console.error('restore failed', e && e.stack ? e.stack : e);
      return c.json({ error: e.message || 'فشلت الاستعادة' }, 400);
    } finally {
      restoring = false;
      await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  });
}
