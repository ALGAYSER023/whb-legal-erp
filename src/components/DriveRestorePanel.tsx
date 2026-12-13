import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatDate, formatSize } from '../lib/backup-common';
import {
  downloadRestorableDriveFile,
  isEncryptedDriveFile,
  listRestorableDriveFiles,
  originalNameFromEncrypted,
  restoreEncryptedDriveFile,
  type DriveRestorableFile,
} from '../lib/drive-restore';
import { secureGet } from '../lib/secure-storage';
import { STORAGE_PASSPHRASE_KEY, STORAGE_PASSPHRASE_MIN } from '../lib/storage-mode';

export default function DriveRestorePanel() {
  const [files, setFiles] = useState<DriveRestorableFile[] | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [hasPassphrase, setHasPassphrase] = useState(false);

  useEffect(() => {
    let active = true;
    secureGet(STORAGE_PASSPHRASE_KEY).then((value) => {
      if (active) setHasPassphrase(Boolean(value && value.length >= STORAGE_PASSPHRASE_MIN));
    });
    return () => {
      active = false;
    };
  }, []);

  const refresh = async () => {
    setBusy('list');
    setError('');
    setMessage('');
    try {
      const list = await listRestorableDriveFiles();
      setFiles(list);
      setMessage(list.length ? `الملفات على Drive: ${list.length}.` : 'لا توجد ملفات على Drive بعد.');
    } catch (e: any) {
      setError(e?.message || 'تعذر قراءة ملفات Drive');
      setFiles([]);
    } finally {
      setBusy('');
    }
  };

  const decryptAndDownload = async (file: DriveRestorableFile) => {
    setBusy(file.id);
    setError('');
    setMessage('');
    try {
      const pass =
        passphrase.trim().length >= STORAGE_PASSPHRASE_MIN
          ? passphrase.trim()
          : await secureGet(STORAGE_PASSPHRASE_KEY);
      const restored = await restoreEncryptedDriveFile(file.id, pass || undefined);
      const blob = new Blob([restored.bytes as any], { type: restored.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = restored.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`✓ فُكّ تشفير «${file.name}» ونُزّل باسم «${restored.name}».`);
    } catch (e: any) {
      setError(e?.message || 'تعذر فك تشفير الملف');
    } finally {
      setBusy('');
    }
  };

  const decryptAndReturnToArchive = async (file: DriveRestorableFile) => {
    setBusy(`archive-${file.id}`);
    setError('');
    setMessage('');
    try {
      const pass =
        passphrase.trim().length >= STORAGE_PASSPHRASE_MIN
          ? passphrase.trim()
          : await secureGet(STORAGE_PASSPHRASE_KEY);
      const restored = await restoreEncryptedDriveFile(file.id, pass || undefined);
      const f = new File([restored.bytes as any], restored.name, { type: restored.mime });
      const uploaded = await api.upload(f);
      setMessage(
        `✓ أُعيد «${restored.name}» إلى الأرشيف (مفتاح ${uploaded.key}).`
      );
    } catch (e: any) {
      setError(e?.message || 'تعذر إعادة الملف إلى الأرشيف');
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card stack-sm">
      <header className="module-head">
        <h3>استعادة ملفات Drive المشفرة</h3>
        <span className="pill">WHB Lex</span>
      </header>
      <p className="muted small">
        يعرض هذا القسم ملفات مجلد <code>WHB Lex</code> على Drive (بما فيها الملفات المشفّرة
        <code>.whbenc</code>). أدخل كلمة سر التخزين لفك التشفير، ثم نزّل الملف أو أعدّه إلى
        الأرشيف.
      </p>

      <label>
        كلمة سر التشفير {hasPassphrase ? '(محفوظة — أدخل بديلًا)' : `(${STORAGE_PASSPHRASE_MIN} أحرف على الأقل)`}
        <input
          type="password"
          autoComplete="new-password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          placeholder={hasPassphrase ? 'محفوظة' : `${STORAGE_PASSPHRASE_MIN} أحرف على الأقل`}
          disabled={Boolean(busy)}
        />
      </label>

      <footer className="modal-foot wrap">
        <button type="button" className="btn primary small" onClick={refresh} disabled={Boolean(busy)}>
          {busy === 'list' ? 'جارٍ القراءة…' : 'عرض ملفات Drive'}
        </button>
      </footer>

      {files && files.length > 0 && (
        <ul className="drive-files">
          {files.map((file) => (
            <li key={file.id}>
              <span>
                <strong>{file.name}</strong>
                {isEncryptedDriveFile(file.name) && (
                  <span className="muted small"> → {originalNameFromEncrypted(file.name)}</span>
                )}
                <span className="muted small">
                  {' '}— {formatSize(file.size)} — {formatDate(file.createdTime)}
                </span>
              </span>
              <span className="row-actions" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => decryptAndDownload(file)}
                  disabled={Boolean(busy)}
                >
                  {busy === file.id ? 'جارٍ الفك…' : 'فك وتنزيل'}
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => decryptAndReturnToArchive(file)}
                  disabled={Boolean(busy) || !isEncryptedDriveFile(file.name)}
                  title={isEncryptedDriveFile(file.name) ? 'إعادة الملف المشفّر إلى الأرشيف' : 'متاح للملفات المشفّرة فقط'}
                >
                  {busy === `archive-${file.id}` ? 'جارٍ الإعادة…' : 'إعادة إلى الأرشيف'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {files && files.length === 0 && <p className="muted small">لا توجد ملفات على Drive.</p>}

      {message && <div className="ok small">{message}</div>}
      {error && <div className="alert small">{error}</div>}
    </section>
  );
}
