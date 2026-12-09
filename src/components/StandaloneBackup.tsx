import { useEffect, useState } from 'react';
import { loadLocalEngine, localEngineEnabled } from '../lib/local-engine/boot';
import {
  createDatabaseBackup,
  createDocumentsBackup,
  restoreDatabaseBackup,
  restoreDocumentsBackup,
} from '../lib/local-engine/backup';
import {
  TELEGRAM_PACKAGE,
  saveBackupToDownloads,
  shareBackupFiles,
} from '../lib/local-engine/backup-native';
import {
  driveDownloadFile,
  driveFileKind,
  driveListBackups,
  driveSignIn,
  driveSignOut,
  driveStatus,
  driveSupported,
  driveUploadFiles,
  type DriveAccount,
  type DriveBackupFile,
} from '../lib/local-engine/drive-native';

type Prepared = Awaited<ReturnType<typeof prepare>>;

async function prepare(passphrase: string) {
  const engine = await loadLocalEngine();
  const [database, documents] = await Promise.all([
    createDatabaseBackup(engine, passphrase),
    createDocumentsBackup(engine),
  ]);
  return { engine, database, documents };
}

function formatSize(bytes: number): string {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} م.ب`;
  return `${Math.max(1, Math.round(value / 1024))} ك.ب`;
}

function formatDate(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ar-LY');
}

/**
 * النسخ الاحتياطي المستقل داخل تطبيق أندرويد:
 * قاعدة البيانات ومفتاح المستندات مغلّفًا داخل ملف مشفّر بكلمة سر، والمستندات
 * في ZIP، مع حفظ في Downloads، ونسخ مباشر إلى حساب Google Drive، ومشاركة عبر Telegram.
 * الاستعادة تتحقق من كلمة السر والبصمات قبل الكتابة.
 */
export default function StandaloneBackup() {
  if (!localEngineEnabled()) return null;
  return <BackupPanel />;
}

function BackupPanel() {
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [stats, setStats] = useState<Prepared['database']['stats'] | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [drive, setDrive] = useState<DriveAccount>({ signedIn: false });
  const [driveFiles, setDriveFiles] = useState<DriveBackupFile[] | null>(null);

  const native = driveSupported();

  useEffect(() => {
    if (!native) return;
    let active = true;
    driveStatus()
      .then((account) => {
        if (active) setDrive(account);
      })
      .catch(() => {
        if (active) setDrive({ signedIn: false });
      });
    return () => {
      active = false;
    };
  }, [native]);

  const run = async (kind: string, action: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (e: any) {
      setError(e?.message || 'تعذر إكمال العملية');
    } finally {
      setBusy('');
    }
  };

  const requirePassphrase = (): boolean => {
    if (passphrase.length < 12) {
      setError('كلمة سر النسخة يجب أن تكون 12 حرفًا على الأقل — بدونها لا يمكن استعادة النسخة');
      return false;
    }
    return true;
  };

  const exportDatabase = () => {
    if (!requirePassphrase()) return;
    return run('db-export', async () => {
      const engine = await loadLocalEngine();
      const backup = await createDatabaseBackup(engine, passphrase);
      setStats(backup.stats);
      const saved = await saveBackupToDownloads(
        new TextEncoder().encode(backup.text),
        backup.fileName,
        'application/json'
      );
      setMessage(
        `✓ حُفظت قاعدة البيانات المشفّرة (${Math.round(new TextEncoder().encode(backup.text).length / 1024)} ك.ب) في ${
          saved.location || 'Downloads'
        }. احفظ كلمة السر — لا يمكن فتح النسخة بدونها.`
      );
    });
  };

  const exportDocuments = () =>
    run('docs-export', async () => {
      const engine = await loadLocalEngine();
      const docs = await createDocumentsBackup(engine);
      const saved = await saveBackupToDownloads(docs.bytes, docs.fileName, 'application/zip');
      setMessage(
        `✓ حُفظ ZIP المستندات (${docs.count} مستندًا، ${Math.round(docs.totalBytes / 1024)} ك.ب) في ${
          saved.location || 'Downloads'
        }.`
      );
    });

  const shareTelegram = () => {
    if (!requirePassphrase()) return;
    return run('share-telegram', async () => {
      const bundle = await prepare(passphrase);
      setStats(bundle.database.stats);
      const result = await shareBackupFiles(
        [
          {
            bytes: new TextEncoder().encode(bundle.database.text),
            fileName: bundle.database.fileName,
            mimeType: 'application/json',
          },
          {
            bytes: bundle.documents.bytes,
            fileName: bundle.documents.fileName,
            mimeType: 'application/zip',
          },
        ],
        `نسخة WHB Lex — ${new Date().toLocaleDateString('ar-LY')}`,
        TELEGRAM_PACKAGE
      );
      setMessage(
        result.mode === 'chooser'
          ? 'تطبيق Telegram غير مثبت على هذا الهاتف — فُتحت قائمة المشاركة، اختر تطبيقًا آخر.'
          : result.mode === 'shared'
            ? `✓ أُرسلت النسخة (القاعدة المشفّرة + ${bundle.documents.count} مستندًا) إلى Telegram.`
            : 'المشاركة غير مدعومة في هذا المتصفح — نُزّلت النسختان إلى Downloads.'
      );
    });
  };

  const connectDrive = () =>
    run('drive-signin', async () => {
      const account = await driveSignIn();
      setDrive(account);
      setDriveFiles(await driveListBackups());
      setMessage(`✓ رُبط حساب Google Drive (${account.email}). التطبيق يصل إلى ملفاته فقط.`);
    });

  const disconnectDrive = () =>
    run('drive-signout', async () => {
      await driveSignOut();
      setDrive({ signedIn: false });
      setDriveFiles(null);
      setMessage('فُصل حساب Google Drive من هذا الهاتف.');
    });

  const refreshDrive = () =>
    run('drive-list', async () => {
      const files = await driveListBackups();
      setDriveFiles(files);
      setMessage(files.length ? `النسخ على Drive: ${files.length}.` : 'لا توجد نسخ على Drive بعد.');
    });

  const uploadToDrive = () => {
    if (!requirePassphrase()) return;
    return run('drive-upload', async () => {
      const bundle = await prepare(passphrase);
      setStats(bundle.database.stats);
      const uploaded = await driveUploadFiles([
        {
          bytes: new TextEncoder().encode(bundle.database.text),
          fileName: bundle.database.fileName,
          mimeType: 'application/json',
        },
        {
          bytes: bundle.documents.bytes,
          fileName: bundle.documents.fileName,
          mimeType: 'application/zip',
        },
      ]);
      const files = await driveListBackups().catch(() => null);
      if (files) setDriveFiles(files);
      setMessage(
        `✓ رُفعت ${uploaded.length} نسخة إلى مجلد WHB Lex في حسابك. الملفات مشفّرة بكلمة سرك، ولا يقرأها Drive.`
      );
    });
  };

  /** استبدال القاعدة بعد تأكيد المستخدم؛ يُنشئ نسخة أمان قبل الكتابة. */
  const restoreDatabaseText = async (text: string) => {
    if (!requirePassphrase()) return;
    if (
      !window.confirm(
        'سيُستبدل محتوى قاعدة البيانات الحالية ببيانات النسخة، وتُستعاد مفاتيح التشفير. تُنشأ نسخة أمان تلقائية قبل الاستبدال. هل تريد المتابعة؟'
      )
    ) {
      return;
    }
    const engine = await loadLocalEngine();
    const safety = await createDatabaseBackup(engine, passphrase);
    const result = await restoreDatabaseBackup(engine, text, passphrase);
    /* أي طلبات ميدانية معلّقة تخص القاعدة القديمة لا تُعاد على القاعدة المستعادة */
    try {
      indexedDB.deleteDatabase('whb-lex-offline');
    } catch {
      /* المتصفح قد يمنع الحذف */
    }
    setStats(result.stats);
    setMessage(
      `✓ استُعيدت قاعدة البيانات ومفتاح المستندات (${result.stats.cases} قضية، ${result.stats.documents} مستندًا). ` +
        `نسخة الأمان: ${safety.fileName}. سيُعاد تشغيل التطبيق.`
    );
    window.setTimeout(() => window.location.reload(), 1800);
  };

  const restoreDocumentsBytes = async (bytes: Uint8Array) => {
    if (
      !window.confirm(
        'ستُستعاد المستندات من ZIP وتُعاد إلى تخزين الجهاز المشفّر. استرجع قاعدة البيانات والمفاتيح أولًا إذا كانت النسخة على جهاز جديد. هل تريد المتابعة؟'
      )
    ) {
      return;
    }
    const engine = await loadLocalEngine();
    const result = await restoreDocumentsBackup(engine, bytes);
    setMessage(
      `✓ استُعيدت ${result.count} مستندًا (${Math.round(result.totalBytes / 1024)} ك.ب) وأُعيد تشفيرها على الجهاز.`
    );
  };

  const restoreDatabaseFile = (file: File | null) => {
    if (!file) return;
    return run('db-restore', async () => {
      await restoreDatabaseText(await file.text());
    });
  };

  const restoreDocumentsFile = (file: File | null) => {
    if (!file) return;
    return run('docs-restore', async () => {
      await restoreDocumentsBytes(new Uint8Array(await file.arrayBuffer()));
    });
  };

  const restoreFromDrive = (file: DriveBackupFile) =>
    run('drive-restore', async () => {
      const kind = driveFileKind(file.name);
      if (kind === 'unknown') throw new Error('ملف غير معروف — اختر نسخة .whbbackup أو .zip');
      const downloaded = await driveDownloadFile(file.id);
      if (kind === 'database') {
        await restoreDatabaseText(new TextDecoder().decode(downloaded.bytes));
      } else {
        await restoreDocumentsBytes(downloaded.bytes);
      }
    });

  return (
    <section className="card standalone-backup" aria-label="النسخ الاحتياطي المستقل">
      <header className="module-head">
        <div>
          <h3>💾 النسخ الاحتياطي المستقل</h3>
          <p className="muted small">
            يعمل داخل تطبيق أندرويد بلا خادم. قاعدة البيانات ومفتاح المستندات مغلّفًا داخل ملف مشفّر واحد،
            والمستندات في ZIP موثّق ببصمات SHA-256. النسخة تُرفع مشفّرة، ولا تُرسل إلى أي خادم.
          </p>
        </div>
        <span className="pill">المكتب المستقل</span>
      </header>

      <div className="backup-section">
        <strong>كلمة سر النسخة</strong>
        <p className="muted small">
          إلزامية لتصدير ملف <code>.whbbackup</code> وللاستعادة. بدونها لا يمكن فتح النسخة أو الوصول إلى مفتاح
          المستندات. استخدم كلمة سر طويلة لا تحتفظ بها مع ملف النسخة.
        </p>
        <input
          type="password"
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          placeholder="12 حرفًا على الأقل"
          autoComplete="new-password"
          disabled={Boolean(busy)}
          style={{ width: '100%', maxWidth: 360 }}
        />
      </div>

      {stats && (
        <div className="backup-stats">
          <span>
            <strong>{stats.cases}</strong> قضية
          </span>
          <span>
            <strong>{stats.clients}</strong> موكل
          </span>
          <span>
            <strong>{stats.documents}</strong> مستند
          </span>
          <span>
            <strong>{stats.files}</strong> ملف
          </span>
        </div>
      )}

      <div className="backup-section">
        <strong>Google Drive — حفظ مباشر في حسابك</strong>
        {!native ? (
          <p className="muted small">
            الحفظ المباشر في Google Drive متاح في تطبيق أندرويد. في المتصفح استخدم «تصدير إلى Downloads» ثم
            ارفع الملف من موقع Drive.
          </p>
        ) : !drive.signedIn ? (
          <>
            <p className="muted small">
              لا يحتاج التطبيق إلى لابتوب ولا خادم ولا تطبيق Drive. اربط حسابك مرة واحدة، فيرفع التطبيق النسختين
              إلى مجلد WHB Lex في Drive ويستعيدهما منه. الصلاحية <code>drive.file</code> تعطي التطبيق ملفاته
              فقط، لا بقية ملفاتك. الحد الأقصى للنسخة الواحدة 64 م.ب؛ ما زاد عنها صدّره إلى Downloads ثم
              ارفعه من موقع Drive.
            </p>
            <button className="btn primary small" onClick={connectDrive} disabled={Boolean(busy)}>
              {busy === 'drive-signin' ? 'جارٍ فتح Google…' : 'ربط حساب Google Drive'}
            </button>
          </>
        ) : (
          <>
            <p className="muted small">
              متصل بحساب <strong>{drive.email || 'Google'}</strong>. الرفع والاستعادة يجريان داخل التطبيق
              بلا قائمة مشاركة، والبيانات على Drive تبقى مشفّرة بكلمة سرك.
            </p>
            <div className="row-actions">
              <button className="btn primary small" onClick={uploadToDrive} disabled={Boolean(busy)}>
                {busy === 'drive-upload' ? 'جارٍ الرفع…' : 'حفظ نسخة في Drive'}
              </button>
              <button className="btn ghost small" onClick={refreshDrive} disabled={Boolean(busy)}>
                {busy === 'drive-list' ? 'جارٍ القراءة…' : 'عرض النسخ على Drive'}
              </button>
              <button className="btn ghost small" onClick={disconnectDrive} disabled={Boolean(busy)}>
                {busy === 'drive-signout' ? 'جارٍ الفصل…' : 'فصل الحساب'}
              </button>
            </div>
            {driveFiles && driveFiles.length > 0 && (
              <ul className="drive-files">
                {driveFiles.map((file) => (
                  <li key={file.id}>
                    <span>
                      <strong>{file.name}</strong>
                      <span className="muted small">
                        {' '}
                        — {formatSize(file.size)} — {formatDate(file.createdTime)}
                      </span>
                    </span>
                    <button
                      className="btn ghost small"
                      onClick={() => restoreFromDrive(file)}
                      disabled={Boolean(busy)}
                    >
                      {busy === 'drive-restore' ? 'جارٍ الاستعادة…' : 'استعادة'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {driveFiles && driveFiles.length === 0 && (
              <p className="muted small">لا توجد نسخ على Drive بعد.</p>
            )}
          </>
        )}
      </div>

      <div className="backup-section">
        <strong>تصدير إلى Downloads</strong>
        <p className="muted small">احفظ النسخة على الجهاز، ثم انقلها أو شاركها كما تشاء.</p>
        <div className="row-actions">
          <button className="btn primary small" onClick={exportDatabase} disabled={Boolean(busy)}>
            {busy === 'db-export' ? 'جارٍ التصدير…' : 'تصدير قاعدة البيانات المشفّرة'}
          </button>
          <button className="btn ghost small" onClick={exportDocuments} disabled={Boolean(busy)}>
            {busy === 'docs-export' ? 'جارٍ التجهيز…' : 'تصدير ZIP المستندات'}
          </button>
        </div>
      </div>

      <div className="backup-section">
        <strong>مشاركة عبر Telegram</strong>
        <p className="muted small">
          يُنشئ الزر النسختين (القاعدة المشفّرة وZIP المستندات) ثم يفتح Telegram. إن لم يكن مثبتًا تُفتح قائمة
          المشاركة.
        </p>
        <button className="btn ghost small" onClick={shareTelegram} disabled={Boolean(busy)}>
          {busy === 'share-telegram' ? 'جارٍ المشاركة…' : 'مشاركة إلى Telegram'}
        </button>
      </div>

      <div className="backup-section">
        <strong>استرجاع من هذا الهاتف</strong>
        <p className="muted small">
          على جهاز جديد: أدخل كلمة السر، ثم استرجع قاعدة البيانات أولًا (ثم يُعاد التشغيل)، وبعدها استرجع ZIP
          المستندات.
        </p>
        <div className="row-actions">
          <label className={`btn ghost small file-button${busy ? ' disabled' : ''}`}>
            {busy === 'db-restore' ? 'جارٍ الاسترجاع…' : 'استرجاع القاعدة من الهاتف'}
            <input
              type="file"
              accept=".whbbackup,application/json"
              hidden
              disabled={Boolean(busy)}
              onChange={(event) => {
                const file = event.target.files?.[0] || null;
                event.target.value = '';
                restoreDatabaseFile(file);
              }}
            />
          </label>
          <label className={`btn ghost small file-button${busy ? ' disabled' : ''}`}>
            {busy === 'docs-restore' ? 'جارٍ الاسترجاع…' : 'استرجاع ZIP المستندات من الهاتف'}
            <input
              type="file"
              accept=".zip,application/zip"
              hidden
              disabled={Boolean(busy)}
              onChange={(event) => {
                const file = event.target.files?.[0] || null;
                event.target.value = '';
                restoreDocumentsFile(file);
              }}
            />
          </label>
        </div>
      </div>

      {message && <div className="ok small">{message}</div>}
      {error && <div className="alert small">{error}</div>}

      <p className="muted small backup-warning">
        ⚠ ملف القاعدة مشفّر بكلمة سرك. احفظ كلمة السر في مكان منفصل وآمن؛ بدونها لا يمكن استعادة النسخة أو فك
        تشفير مفتاح المستندات. البيانات محفوظة على هذا الهاتف وحده، والنسخ إلى Drive يدوي — لا مزامنة تلقائية.
      </p>
    </section>
  );
}
