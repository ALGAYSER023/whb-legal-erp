import { useState } from 'react';
import { loadLocalEngine, localEngineEnabled } from '../lib/local-engine/boot';
import {
  createDatabaseBackup,
  createDocumentsBackup,
  restoreDatabaseBackup,
  restoreDocumentsBackup,
} from '../lib/local-engine/backup';
import {
  GOOGLE_DRIVE_PACKAGE,
  TELEGRAM_PACKAGE,
  saveBackupToDownloads,
  shareBackupFiles,
} from '../lib/local-engine/backup-native';

type Prepared = Awaited<ReturnType<typeof prepare>>;

async function prepare(passphrase: string) {
  const engine = await loadLocalEngine();
  const [database, documents] = await Promise.all([
    createDatabaseBackup(engine, passphrase),
    createDocumentsBackup(engine),
  ]);
  return { engine, database, documents };
}

/**
 * النسخ الاحتياطي المستقل داخل تطبيق أندرويد:
 * قاعدة البيانات ومفتاح المستندات مغلّفًا داخل ملف مشفّر بكلمة سر، والمستندات
 * في ZIP، مع حفظ في Downloads ومشاركة عبر Telegram أو Google Drive.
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

  const requirePassphrase = (): boolean => {
    if (passphrase.length < 12) {
      setError('كلمة سر النسخة يجب أن تكون 12 حرفًا على الأقل — بدونها لا يمكن استعادة النسخة');
      return false;
    }
    return true;
  };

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

  const share = (target: 'telegram' | 'drive') => {
    if (!requirePassphrase()) return;
    return run(`share-${target}`, async () => {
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
        target === 'telegram' ? TELEGRAM_PACKAGE : GOOGLE_DRIVE_PACKAGE
      );
      setMessage(
        result.mode === 'chooser'
          ? `تطبيق ${target === 'telegram' ? 'Telegram' : 'Google Drive'} غير مثبت على هذا الهاتف — فُتحت قائمة المشاركة، اختر تطبيقًا آخر.`
          : result.mode === 'shared'
            ? `✓ أُرسلت النسخة (القاعدة المشفّرة + ${bundle.documents.count} مستندًا) إلى ${
                target === 'telegram' ? 'Telegram' : 'Google Drive'
              }.`
            : 'المشاركة غير مدعومة في هذا المتصفح — نُزّلت النسختان إلى Downloads.'
      );
    });
  };

  const restoreDatabase = (file: File | null) => {
    if (!file) return;
    if (passphrase.length < 12) {
      setError('أدخل كلمة سر النسخة (12 حرفًا على الأقل) قبل الاستعادة');
      return;
    }
    return run('db-restore', async () => {
      if (
        !window.confirm(
          'سيُستبدل محتوى قاعدة البيانات الحالية ببيانات النسخة، وتُستعاد مفاتيح التشفير. تُنشأ نسخة أمان تلقائية قبل الاستبدال. هل تريد المتابعة؟'
        )
      ) {
        return;
      }
      const text = await file.text();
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
    });
  };

  const restoreDocuments = (file: File | null) =>
    run('docs-restore', async () => {
      if (!file) return;
      if (
        !window.confirm(
          'ستُستعاد المستندات من ZIP وتُعاد إلى تخزين الجهاز المشفّر. استرجع قاعدة البيانات والمفاتيح أولًا إذا كانت النسخة على جهاز جديد. هل تريد المتابعة؟'
        )
      ) {
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const engine = await loadLocalEngine();
      const result = await restoreDocumentsBackup(engine, bytes);
      setMessage(
        `✓ استُعيدت ${result.count} مستندًا (${Math.round(result.totalBytes / 1024)} ك.ب) وأُعيد تشفيرها على الجهاز.`
      );
    });

  return (
    <section className="card standalone-backup" aria-label="النسخ الاحتياطي المستقل">
      <header className="module-head">
        <div>
          <h3>💾 النسخ الاحتياطي المستقل</h3>
          <p className="muted small">
            يعمل داخل تطبيق أندرويد بلا خادم. قاعدة البيانات ومفتاح المستندات مغلّفًا داخل ملف مشفّر واحد،
            والمستندات في ZIP موثّق ببصمات SHA-256. لا تُرسل النسخ إلى أي خادم.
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
        <strong>مشاركة النسخة الكاملة</strong>
        <p className="muted small">
          يُنشئ الزر النسختين (القاعدة المشفّرة وZIP المستندات) ثم يفتح تطبيق Drive أو Telegram المثبّت على
          هذا الهاتف. تُحفظ الملفات في حسابك أنت، لا في حساب المطوّر. إن لم يكن التطبيق مثبتًا تُفتح قائمة المشاركة.
        </p>
        <div className="row-actions">
          <button className="btn ghost small" onClick={() => share('telegram')} disabled={Boolean(busy)}>
            {busy === 'share-telegram' ? 'جارٍ المشاركة…' : 'مشاركة إلى Telegram'}
          </button>
          <button className="btn ghost small" onClick={() => share('drive')} disabled={Boolean(busy)}>
            {busy === 'share-drive' ? 'جارٍ التجهيز…' : 'إرسال إلى تطبيق Google Drive'}
          </button>
        </div>
      </div>

      <div className="backup-section">
        <strong>استرجاع</strong>
        <p className="muted small">
          على جهاز جديد: أدخل كلمة السر، ثم استرجع قاعدة البيانات أولًا (ثم يُعاد التشغيل)، وبعدها استرجع ZIP
          المستندات. يفتح زر الاسترجاع منتقي ملفات أندرويد، ويمكنك منه اختيار الملف من Downloads أو من حساب
          Google Drive مباشرة.
        </p>
        <div className="row-actions">
          <label className={`btn ghost small file-button${busy ? ' disabled' : ''}`}>
            {busy === 'db-restore' ? 'جارٍ الاسترجاع…' : 'استرجاع القاعدة من الهاتف أو Google Drive'}
            <input
              type="file"
              accept=".whbbackup,application/json"
              hidden
              disabled={Boolean(busy)}
              onChange={(event) => {
                const file = event.target.files?.[0] || null;
                event.target.value = '';
                restoreDatabase(file);
              }}
            />
          </label>
          <label className={`btn ghost small file-button${busy ? ' disabled' : ''}`}>
            {busy === 'docs-restore' ? 'جارٍ الاسترجاع…' : 'استرجاع ZIP المستندات من الهاتف أو Drive'}
            <input
              type="file"
              accept=".zip,application/zip"
              hidden
              disabled={Boolean(busy)}
              onChange={(event) => {
                const file = event.target.files?.[0] || null;
                event.target.value = '';
                restoreDocuments(file);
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
