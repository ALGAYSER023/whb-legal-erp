import { useEffect, useState, type ReactNode } from 'react';
import { fetchBackupZip, formatSize } from '../lib/backup-common';
import {
  driveFolderChoose,
  driveFolderSave,
  driveFolderStatus,
  driveFolderSupported,
} from '../lib/drive-folder-desktop';

type Props = {
  /** كلمة سر نسخة ZIP — النسخة المكتوبة في Drive تبقى مشفّرة بها. */
  passphrase: string;
  /** الطريقة البديلة (ربط الحساب) داخل قسم ثانوي مطوي. */
  children?: ReactNode;
};

/**
 * «رفع إلى Drive» بلا ربط حساب: يكتب التطبيق ZIP المشفّر من الخادم في مجلد
 * «WHB Lex» داخل مجلد Google Drive المتزامن، ويرفعها Google Drive for desktop
 * تلقائيًا إلى حساب المكتب.
 */
export default function DesktopDriveFolder({ passphrase, children }: Props) {
  const supported = driveFolderSupported();
  const [status, setStatus] = useState<{ found: boolean; path: string; source?: string }>({
    found: false,
    path: '',
  });
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!supported) return;
    let active = true;
    driveFolderStatus()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [supported]);

  if (!supported) return null;

  const run = async (kind: string, action: () => Promise<void>) => {
    setBusy(kind);
    setMessage('');
    try {
      await action();
    } catch (error: any) {
      setMessage(error?.message || 'تعذر إكمال العملية');
    } finally {
      setBusy('');
    }
  };

  const choose = () =>
    run('choose', async () => {
      const picked = await driveFolderChoose();
      setStatus(picked);
      setMessage(`اخترت المجلد: ${picked.path}`);
    });

  const save = () => {
    if (!status.found) {
      setMessage('اختر مجلد Google Drive أولًا — أو ثبّت Google Drive for desktop وأعد فتح التطبيق');
      return;
    }
    if (!passphrase || passphrase.length < 8) {
      setMessage('أدخل كلمة سر النسخة (8 أحرف على الأقل) في الحقل أعلاه — تُحفظ النسخة مشفّرة بها فقط');
      return;
    }
    return run('save', async () => {
      const { bytes, name } = await fetchBackupZip(passphrase);
      const saved = await driveFolderSave({ name, bytes });
      setMessage(
        `✓ حُفظت النسخة المشفّرة (${formatSize(saved.size)}) في ${saved.path}. يرفعها Google Drive تلقائيًا إلى حساب المكتب.`
      );
    });
  };

  return (
    <div className="card standalone-backup">
      <header className="module-head">
        <h3>رفع النسخة إلى Google Drive</h3>
        <span className="pill">الطريقة الافتراضية: مجلد متزامن</span>
      </header>
      <p className="muted">
        إن كان <strong>Google Drive for desktop</strong> مثبتًا على هذا الجهاز ومسجّلًا بحساب المكتب،
        يكتب التطبيق نسخة ZIP المشفّرة بكلمة السر في مجلد <code>WHB Lex</code> داخل مجلد Drive، ويرفعها
        Drive تلقائيًا. لا رمز ولا ربط حساب، والملف يبقى مشفّرًا. طريقة ربط الحساب المباشرة قسم مطوي
        في نهاية البطاقة.
      </p>

      <p className={status.found ? 'ok small' : 'arb-warn small'}>
        {status.found
          ? `✓ مجلد Drive: ${status.path}${status.source === 'chosen' ? ' (اخترته أنت)' : ' (اكتُشف تلقائيًا)'}`
          : '🔒 لم يُعثر على مجلد Google Drive — ثبّت Google Drive for desktop أو اختر المجلد يدويًا.'}
      </p>

      <footer className="modal-foot wrap">
        <button type="button" className="btn primary" onClick={save} disabled={Boolean(busy) || !status.found}>
          {busy === 'save' ? 'جارٍ الحفظ…' : 'رفع إلى Drive'}
        </button>
        <button type="button" className="btn ghost small" onClick={choose} disabled={Boolean(busy)}>
          {busy === 'choose' ? 'جارٍ الفتح…' : 'اختيار مجلد Drive'}
        </button>
      </footer>

      {message && <div className={message.startsWith('✓') ? 'ok' : 'alert'}>{message}</div>}
      <p className="muted small">
        الحفظ نسخة داخل مجلد متزامن، لا رفع مباشر: يحتاج Drive for desktop إلى اتصال بالإنترنت ليرفعها.
        ولا تُرفع نسخة غير مشفّرة.
      </p>

      {children && (
        <details className="drive-link">
          <summary>ربط حساب Google Drive مباشرة (طريقة بديلة)</summary>
          <div className="stack-sm">{children}</div>
        </details>
      )}
    </div>
  );
}
