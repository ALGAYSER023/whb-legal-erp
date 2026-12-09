import { useEffect, useState } from 'react';
import { apiCredentials, apiUrl, authHeaders } from '../lib/api';
import {
  desktopDriveConnect,
  desktopDriveDownload,
  desktopDriveList,
  desktopDriveSignOut,
  desktopDriveStatus,
  desktopDriveSupported,
  desktopDriveUpload,
  type DesktopDriveFile,
} from '../lib/drive-desktop';

type Props = {
  /** كلمة سر نسخة ZIP — النسخة لا تُرفع إلا مشفّرة بها. */
  passphrase: string;
  /** يستعيد ZIP عبر مسار الاستعادة الموجود في الإعدادات. */
  restoreZip: (file: File) => void | Promise<void>;
};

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
 * طريقة ثانوية داخل بطاقة Drive في نسخة اللابتوب: ربط حساب المكتب مرة واحدة،
 * ثم رفع ZIP المشفّر مباشرة وعرض النسخ واستعادتها. الرمز يبقى في خزانة اعتماد
 * النظام، والملف يبقى مشفّرًا بكلمة السر.
 */
export default function DesktopDriveBackup({ passphrase, restoreZip }: Props) {
  const supported = desktopDriveSupported();
  const [account, setAccount] = useState<{ signedIn: boolean; email?: string; reason?: string }>({
    signedIn: false,
  });
  const [files, setFiles] = useState<DesktopDriveFile[] | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!supported) return;
    let active = true;
    desktopDriveStatus()
      .then(async (status) => {
        if (!active) return;
        setAccount(status);
        if (!status.signedIn) return;
        const list = await desktopDriveList().catch(() => []);
        if (active) setFiles(list);
      })
      .catch(() => {
        if (active) setAccount({ signedIn: false });
      });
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

  const connect = () =>
    run('connect', async () => {
      const linked = await desktopDriveConnect();
      setAccount(linked);
      setFiles(await desktopDriveList().catch(() => []));
      setMessage(`✓ رُبط حساب Google Drive${linked.email ? ` (${linked.email})` : ''}.`);
    });

  const disconnect = () =>
    run('signout', async () => {
      await desktopDriveSignOut();
      setAccount({ signedIn: false });
      setFiles(null);
      setMessage('فُصل حساب Google Drive من هذا الجهاز.');
    });

  const save = () => {
    if (!passphrase || passphrase.length < 8) {
      setMessage('أدخل كلمة سر النسخة (8 أحرف على الأقل) في الحقل أعلاه — تُرفع النسخة مشفّرة بها فقط');
      return;
    }
    return run('upload', async () => {
      const response = await fetch(apiUrl('/admin/backup/zip'), {
        credentials: apiCredentials(),
        headers: { ...authHeaders(), 'X-Backup-Passphrase': passphrase },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || 'تعذر تجهيز النسخة المشفّرة');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const uploaded = await desktopDriveUpload({
        name: `whb-legal-backup-${stamp}.zip`,
        mimeType: 'application/zip',
        bytes,
      });
      setFiles(await desktopDriveList().catch(() => null));
      setMessage(
        `✓ رُفعت النسخة المشفّرة (${formatSize(uploaded.size)}) إلى مجلد WHB Lex في حسابك.`
      );
    });
  };

  const refresh = () =>
    run('list', async () => {
      const list = await desktopDriveList();
      setFiles(list);
      setMessage(list.length ? ` النسخ على Drive: ${list.length}.` : 'لا توجد نسخ على Drive بعد.');
    });

  const restore = (file: DesktopDriveFile) =>
    run('restore', async () => {
      const downloaded = await desktopDriveDownload(file.id);
      const copy = new Uint8Array(new ArrayBuffer(downloaded.bytes.length));
      copy.set(downloaded.bytes);
      await restoreZip(new File([copy.buffer], downloaded.fileName, { type: 'application/zip' }));
      setMessage(`بدأ استرجاع «${file.name}» من Drive.`);
    });

  return (
    <section className="stack-sm standalone-backup">
      <h4>الرفع المباشر بحساب Google Drive</h4>
      <p className="muted small">
        يربط هذا القسم حساب Google Drive الخاص بالمكتب مرة واحدة. يرفع التطبيق نسخة ZIP المشفّرة بكلمة
        السر إلى مجلد <code>WHB Lex</code>، ويستعيدها منه. الصلاحية <code>drive.file</code> تعطي التطبيق
        ملفاته فقط، والرمز محفوظ في خزانة اعتماد نظام التشغيل (Windows أو macOS أو Linux).
      </p>

      {!account.signedIn ? (
        <>
          {account.reason && <div className="alert">{account.reason}</div>}
          <footer className="modal-foot wrap">
            <button type="button" className="btn primary" onClick={connect} disabled={Boolean(busy)}>
              {busy === 'connect' ? 'جارٍ فتح المتصفح…' : 'ربط حساب Google Drive'}
            </button>
          </footer>
        </>
      ) : (
        <>
          <p className="muted small">
            متصل بحساب <strong>{account.email || 'Google'}</strong>. لا يرى التطبيق بقية ملفات Drive.
          </p>
          <footer className="modal-foot wrap">
            <button type="button" className="btn primary" onClick={save} disabled={Boolean(busy)}>
              {busy === 'upload' ? 'جارٍ الرفع…' : 'حفظ نسخة في Drive'}
            </button>
            <button type="button" className="btn ghost small" onClick={refresh} disabled={Boolean(busy)}>
              {busy === 'list' ? 'جارٍ القراءة…' : 'عرض النسخ على Drive'}
            </button>
            <button type="button" className="btn ghost small" onClick={disconnect} disabled={Boolean(busy)}>
              {busy === 'signout' ? 'جارٍ الفصل…' : 'فصل الحساب'}
            </button>
          </footer>
          {files && files.length > 0 && (
            <ul className="drive-files">
              {files.map((file) => (
                <li key={file.id}>
                  <span>
                    <strong>{file.name}</strong>
                    <span className="muted small">
                      {' '}
                      — {formatSize(file.size)} — {formatDate(file.createdTime)}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => restore(file)}
                    disabled={Boolean(busy)}
                  >
                    {busy === 'restore' ? 'جارٍ الاستعادة…' : 'استعادة'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {files && files.length === 0 && <p className="muted small">لا توجد نسخ على Drive بعد.</p>}
        </>
      )}

      {message && <div className={message.startsWith('✓') ? 'ok' : 'alert'}>{message}</div>}
      <p className="muted small">
        الاستعادة تستخدم كلمة سر النسخة أعلاه، وتحفظ نسخة أمان تلقائية قبل الاستبدال. لا تُرفع نسخة
        غير مشفّرة.
      </p>
    </section>
  );
}
