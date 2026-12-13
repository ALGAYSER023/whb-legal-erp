import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { backupToDriveNow } from '../lib/auto-drive-backup';
import { formatDate } from '../lib/backup-common';
import { connectDriveAccount, driveMirrorSupported } from '../lib/drive-mirror';
import {
  desktopDriveSignOut,
  desktopDriveStatus,
  desktopDriveSupported,
} from '../lib/drive-desktop';
import { driveSignOut, driveStatus, driveSupported } from '../lib/local-engine/drive-native';
import { secureGet, secureSet } from '../lib/secure-storage';
import {
  autoBackupEnabled,
  lastAutoBackupAt,
  readStorageMode,
  saveStorageMode,
  setAutoBackupEnabled,
  STORAGE_PASSPHRASE_KEY,
  STORAGE_PASSPHRASE_MIN,
  storageWantsDrive,
  type StorageMode,
} from '../lib/storage-mode';

/**
 * إعدادات التخزين على هذا الجهاز:
 * (أ) التخزين الأساسي فقط، (ب) Google Drive، أو الاثنان.
 * الملفات تُشفّر قبل الرفع، والنسخ الاحتياطية المشفرة تُرفع تلقائيًا عند توفر الإنترنت.
 */
export default function StorageSettings({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const supported = driveMirrorSupported();
  const native = driveSupported();
  const [mode, setMode] = useState<StorageMode>(readStorageMode);
  const [account, setAccount] = useState<{ signedIn: boolean; email?: string; reason?: string }>({
    signedIn: false,
  });
  const [hasPassphrase, setHasPassphrase] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [auto, setAuto] = useState(autoBackupEnabled);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [last, setLast] = useState(lastAutoBackupAt);

  useEffect(() => {
    let active = true;
    secureGet(STORAGE_PASSPHRASE_KEY).then((value) => {
      if (active) setHasPassphrase(Boolean(value && value.length >= STORAGE_PASSPHRASE_MIN));
    });
    if (native) {
      driveStatus()
        .then((value) => {
          if (active) setAccount({ signedIn: value.signedIn, email: value.email });
        })
        .catch(() => undefined);
    } else if (desktopDriveSupported()) {
      desktopDriveStatus()
        .then((value) => {
          if (active) setAccount({ signedIn: value.signedIn, email: value.email, reason: value.reason });
        })
        .catch(() => undefined);
    }
    const onBackup = () => setLast(lastAutoBackupAt());
    window.addEventListener('whb:drive-backup', onBackup);
    return () => {
      active = false;
      window.removeEventListener('whb:drive-backup', onBackup);
    };
  }, [supported, native]);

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

  const changeMode = (next: StorageMode) => {
    setMode(next);
    saveStorageMode(next);
    setMessage(
      next === 'local'
        ? 'التخزين المحلي فقط — لا يُرفع شيء إلى Drive.'
        : 'سيُنسخ ما ترفعه بعد الآن إلى Google Drive مشفّرًا، شرط وجود كلمة السر وربط الحساب.'
    );
  };

  const saveKey = () =>
    run('pass', async () => {
      const value = passphrase.trim();
      if (value.length < STORAGE_PASSPHRASE_MIN) {
        throw new Error(`كلمة السر يجب أن تكون ${STORAGE_PASSPHRASE_MIN} أحرف على الأقل`);
      }
      await secureSet(STORAGE_PASSPHRASE_KEY, value);
      setHasPassphrase(true);
      setPassphrase('');
      setMessage(
        '✓ حُفظت كلمة سر التشفير ' +
          (typeof window !== 'undefined' && (window as any).whbDesktop?.secureStorage
            ? 'في خزانة اعتماد نظام التشغيل (DPAPI/Keychain/libsecret) — ملف %APPDATA%\\WHB-Legal-ERP\\secure-secrets.bin مشفّر — لا في localStorage.'
            : 'على هذا الجهاز (localStorage في المتصفح).') +
          ' احتفظ بها: لا يمكن فتح ملفات Drive بدونها.'
      );
    });

  const connect = () =>
    run('connect', async () => {
      const linked = await connectDriveAccount();
      setAccount({ signedIn: true, email: linked.email });
      setMessage(`✓ رُبط حساب Google Drive${linked.email ? ` (${linked.email})` : ''}.`);
    });

  const disconnect = () =>
    run('signout', async () => {
      if (native) await driveSignOut();
      else if (desktopDriveSupported()) await desktopDriveSignOut();
      setAccount({ signedIn: false });
      setMessage('فُصل حساب Google Drive من هذا الجهاز. التخزين المحلي لم يتأثر.');
    });

  const backupNow = () =>
    run('backup', async () => {
      if (!hasPassphrase) throw new Error('احفظ كلمة سر التشفير أولًا');
      if (!account.signedIn) throw new Error('اربط حساب Google Drive أولًا');
      const savedMode = readStorageMode();
      if (!storageWantsDrive(savedMode)) throw new Error('اختر Google Drive أو الخيارين معًا أولًا');
      const ok = await backupToDriveNow();
      if (!ok) throw new Error('تعذر رفع النسخة — تحقق من الإنترنت والاتصال بـDrive');
      setLast(lastAutoBackupAt());
      setMessage('✓ رُفعت نسخة احتياطية مشفرة إلى مجلد WHB Lex في Drive.');
    });

  const toggleAuto = (value: boolean) => {
    setAuto(value);
    setAutoBackupEnabled(value);
  };

  return (
    <section className={`card stack-sm${compact ? ' storage-card-compact' : ''}`}>
      <header className="module-head">
        <h3>التخزين والنسخ الاحتياطي</h3>
        <span className="pill">{mode === 'local' ? 'المحلي' : mode === 'drive' ? 'Drive' : 'المحلي + Drive'}</span>
      </header>
      <p className="muted small">
        اختر أين تُحفظ ملفات الأرشيف والحوافظ. يبقى الحفظ المحلي فوريًا دائمًا. عند اختيار Drive
        يُرفع كل ملف جديد مشفّرًا إلى مجلد <code>WHB Lex</code> في حسابك، وتُرفع النسخة الاحتياطية
        المشفرة تلقائيًا عند توفر الإنترنت.
      </p>

      <div className="stack-sm" role="radiogroup" aria-label="مكان التخزين">
        {(
          [
            ['local', 'التخزين الأساسي للنظام', 'على هذا الجهاز فقط — أسرع وأخصّ خصوصية، ويُنسخ يدويًا.'],
            ['drive', 'حساب Google Drive', 'نسخة مشفّرة في حسابك الشخصي عند توفر الإنترنت.'],
            ['both', 'الاثنان معًا', 'الأساسي على الجهاز + نسخة مشفّرة في Drive.'],
          ] as [StorageMode, string, string][]
        ).map(([value, label, hint]) => (
          <label
            key={value}
            className="row-actions"
            style={{ alignItems: 'flex-start', justifyContent: 'flex-start', cursor: 'pointer', gap: 10 }}
          >
            <input
              type="radio"
              name="storage-mode"
              checked={mode === value}
              onChange={() => changeMode(value)}
              disabled={value !== 'local' && !supported}
              style={{ marginTop: 4 }}
            />
            <span>
              <strong>{label}</strong>
              <span className="muted small" style={{ display: 'block' }}>
                {hint}
              </span>
            </span>
          </label>
        ))}
      </div>

      {!supported && (
        <div className="alert">
          رفع Google Drive متاح في تطبيق أندرويد أو نسخة اللابتوب. في المتصفح يبقى التخزين المحلي
          ومعه التصدير اليدوي من صفحة النسخ الاحتياطي.
        </div>
      )}

      {supported && storageWantsDrive(mode) && (
        <div className="stack-sm">
          <h4>حساب Google Drive</h4>
          {account.signedIn ? (
            <p className="muted small">
              متصل بحساب <strong>{account.email || 'Google'}</strong>. يرى التطبيق ملفاته فقط
              (صلاحية <code>drive.file</code>).
            </p>
          ) : (
            <p className="muted small">{account.reason || 'لم يُربط حساب بعد.'}</p>
          )}
          <footer className="modal-foot wrap">
            {!account.signedIn ? (
              <button
                type="button"
                className="btn primary small"
                onClick={connect}
                disabled={Boolean(busy)}
              >
                {busy === 'connect' ? 'جارٍ فتح Google…' : 'ربط حساب Google Drive'}
              </button>
            ) : (
              <button
                type="button"
                className="btn ghost small"
                onClick={disconnect}
                disabled={Boolean(busy)}
              >
                {busy === 'signout' ? 'جارٍ الفصل…' : 'فصل الحساب'}
              </button>
            )}
          </footer>

          <label>
            كلمة سر التشفير {hasPassphrase ? '(محفوظة)' : '(مطلوبة قبل الرفع)'}
            <input
              type="password"
              autoComplete="new-password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder={hasPassphrase ? 'محفوظة — أدخل بديلًا لتغييرها' : `${STORAGE_PASSPHRASE_MIN} أحرف على الأقل`}
            />
          </label>
          <p className="muted small">
            تُشفّر الملفات والنسخ قبل مغادرة الجهاز. لا يمكن فتحها من Drive بدون هذه الكلمة، ولا
            يستطيع التطبيق استعادتها إن نسيتها.
          </p>
          <footer className="modal-foot wrap">
            <button
              type="button"
              className="btn ghost small"
              onClick={saveKey}
              disabled={Boolean(busy) || passphrase.trim().length < STORAGE_PASSPHRASE_MIN}
            >
              {busy === 'pass' ? 'جارٍ الحفظ…' : hasPassphrase ? 'تغيير كلمة السر' : 'حفظ كلمة السر'}
            </button>
            {isAdmin && (
              <button
                type="button"
                className="btn primary small"
                onClick={backupNow}
                disabled={Boolean(busy) || !hasPassphrase || !account.signedIn}
              >
                {busy === 'backup' ? 'جارٍ إنشاء النسخة…' : 'نسخة مشفرة الآن'}
              </button>
            )}
          </footer>

          {isAdmin ? (
            <label className="row-actions" style={{ justifyContent: 'flex-start', gap: 10 }}>
              <input type="checkbox" checked={auto} onChange={(e) => toggleAuto(e.target.checked)} />
              <span>
                نسخة احتياطية مشفرة تلقائية عند توفر الإنترنت
                <span className="muted small" style={{ display: 'block' }}>
                  مرة كل يوم تقريبًا أثناء فتح التطبيق. آخر نسخة:{' '}
                  {last ? formatDate(new Date(last).toISOString()) : 'لا توجد بعد'}
                </span>
              </span>
            </label>
          ) : (
            <p className="muted small">
              النسخة الاحتياطية الكاملة يديرها مدير المكتب. ملفاتك تُنسخ مشفّرة إلى Drive عند الرفع.
            </p>
          )}
        </div>
      )}

      {message && <div className={message.startsWith('✓') ? 'ok' : 'alert'}>{message}</div>}
      {error && <div className="alert">{error}</div>}
    </section>
  );
}
