import { useCallback, useEffect, useState } from 'react';
import { apiCredentials, apiUrl, authHeaders } from '../lib/api';

const MIN_PASSWORD = 12;

type SampleResult = {
  checked: number;
  encrypted_checked: number;
  failed: number;
  ok: boolean;
  note: string;
  failures?: { key: string; error: string }[];
};

type RecoveryStatus = {
  exported: boolean;
  needs_export: boolean;
  matches: boolean;
  fingerprint: string | null;
  bundle_fingerprint: string | null;
  exported_at: string | null;
  imported_at: string | null;
  key_storage?: string;
};

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => ({}));
  return String(data?.error || fallback);
}

function formattedDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ar');
}

export default function KeyRecoveryPanel({ onImported }: { onImported?: () => void }) {
  const [status, setStatus] = useState<RecoveryStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sample, setSample] = useState<SampleResult | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/admin/key-recovery/status'), {
        credentials: apiCredentials(),
        headers: authHeaders(),
      });
      if (res.status === 401 || res.status === 403) {
        setHidden(true);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setStatus(data);
      setHidden(false);
    } catch {
      /* تبقى اللوحة صامتة عند تعذر القراءة المؤقت */
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  if (hidden) return null;

  const exportBundle = async () => {
    setError('');
    setMessage('');
    setSample(null);
    if (password.length < MIN_PASSWORD) {
      setError(`كلمة مرور الاستعادة يجب أن تكون ${MIN_PASSWORD} حرفًا على الأقل`);
      return;
    }
    if (password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(apiUrl('/admin/key-recovery/export'), {
        method: 'POST',
        credentials: apiCredentials(),
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ password, confirm: true }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, 'تعذر تصدير حزمة الاستعادة'));
      const blob = await res.blob();
      const date = new Date().toISOString().slice(0, 10);
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const fileName = match?.[1] || `whb-key-recovery-${date}.whbrecovery`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setPassword('');
      setConfirmPassword('');
      setMessage('تم تنزيل حزمة استعادة المفتاح. احفظها وكلمة مرورها في مكانين آمنين منفصلين عن السيرفر.');
      await loadStatus();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const importBundle = async () => {
    setError('');
    setMessage('');
    setSample(null);
    if (!importFile) {
      setError('اختر ملف حزمة الاستعادة أولًا');
      return;
    }
    if (importPassword.length < MIN_PASSWORD) {
      setError(`كلمة مرور الاستعادة يجب أن تكون ${MIN_PASSWORD} حرفًا على الأقل`);
      return;
    }
    setBusy(true);
    try {
      const text = await importFile.text();
      const res = await fetch(apiUrl('/admin/key-recovery/import'), {
        method: 'POST',
        credentials: apiCredentials(),
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ password: importPassword, bundle: text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.sample) setSample(data.sample);
        throw new Error(data?.error || 'تعذر استيراد حزمة المفتاح');
      }
      setImportPassword('');
      setImportFile(null);
      setSample(data.sample || null);
      setMessage(data.note || 'تم استيراد مفتاح التشفير والتحقق من عينة المستندات.');
      onImported?.();
      await loadStatus();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const verifySamples = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch(apiUrl('/admin/key-recovery/verify'), {
        method: 'POST',
        credentials: apiCredentials(),
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      setSample(data.sample || null);
      if (!res.ok) throw new Error(data?.error || 'فشل فحص عينة المستندات');
      setMessage(data.sample?.note || 'نجح فحص عينة المستندات.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" aria-label="حزمة استعادة مفتاح التشفير">
      <header className="module-head">
        <h3>حزمة استعادة مفتاح التشفير</h3>
        <span className="pill">محمية بكلمة مرور</span>
      </header>
      <p className="muted small">
        النسخة الاحتياطية ZIP لا تحمل مفاتيح التشفير عمدًا. للانتقال إلى جهاز جديد، صدّر حزمة المفتاح هذه
        واحفظها خارج السيرفر، ثم استوردها بعد استعادة البيانات. الحزمة مشفّرة بـ AES-256-GCM بمفتاح مشتق
        من كلمة مرورك عبر PBKDF2-SHA256. لا تُحفظ كلمة المرور في أي مكان.
      </p>

      {status?.needs_export ? (
        <div className="alert">
          <strong>لم تُصدَّر حزمة استعادة مفتاح التشفير بعد.</strong>{' '}
          {status.matches
            ? 'أنشئها الآن واحفظها في مكان آمن مستقل عن هذا الجهاز.'
            : 'تغيّر مفتاح التشفير الحالي أو أن آخر حزمة تعود لمفتاح سابق؛ صدّر حزمة جديدة الآن.'}
        </div>
      ) : status ? (
        <div className="ok">
          حزمة استعادة محفوظة ومطابقة للمفتاح الحالي
          {status.exported_at ? ` — آخر تصدير: ${formattedDate(status.exported_at)}` : ''}
          {status.imported_at ? ` — آخر استيراد: ${formattedDate(status.imported_at)}` : ''}.
        </div>
      ) : null}

      <div className="backup-section">
        <h4>1) تصدير حزمة المفتاح</h4>
        <div className="form-grid">
          <label>
            كلمة مرور الاستعادة الرئيسية
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={`${MIN_PASSWORD} حرفًا على الأقل`}
              autoComplete="new-password"
              disabled={busy}
            />
          </label>
          <label>
            تأكيد كلمة المرور
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="أعد كتابة كلمة المرور"
              autoComplete="new-password"
              disabled={busy}
            />
          </label>
        </div>
        <footer className="modal-foot wrap">
          <button type="button" className="btn primary" onClick={exportBundle} disabled={busy}>
            {busy ? 'جارٍ التنفيذ…' : 'تنزيل حزمة استعادة المفتاح'}
          </button>
          <button type="button" className="btn ghost small" onClick={verifySamples} disabled={busy}>
            فحص عينة المستندات
          </button>
        </footer>
      </div>

      <div className="backup-section">
        <h4>2) استيراد المفتاح بعد الاستعادة على جهاز جديد</h4>
        <div className="form-grid">
          <label className="span-2">
            ملف الحزمة (.whbrecovery)
            <input
              type="file"
              accept=".whbrecovery,application/json"
              disabled={busy}
              onChange={(e) => setImportFile(e.target.files?.[0] || null)}
            />
          </label>
          <label className="span-2">
            كلمة مرور الاستعادة
            <input
              type="password"
              value={importPassword}
              onChange={(e) => setImportPassword(e.target.value)}
              autoComplete="off"
              disabled={busy}
            />
          </label>
        </div>
        <footer className="modal-foot wrap">
          <button type="button" className="btn primary" onClick={importBundle} disabled={busy || !importFile}>
            {busy ? 'جارٍ التحقق…' : 'استيراد المفتاح وفحص العينة'}
          </button>
        </footer>
        <p className="muted small">
          يستورد المفتاح فقط إذا نجح فك تشفير عينة المستندات؛ وإلا يبقى المفتاح الحالي دون تغيير.
          {status?.key_storage ? ` مكان الحفظ: ${status.key_storage}.` : ''}
        </p>
      </div>

      {sample && (
        <div className={sample.ok ? 'ok' : 'alert'}>
          {sample.note}
          {sample.checked > 0 ? ` (تم فحص ${sample.checked} ملفًا، منها ${sample.encrypted_checked} مشفّرًا)` : ''}
          {sample.failures?.length ? (
            <ul className="small">
              {sample.failures.map((item) => (
                <li key={item.key}>
                  {item.key}: {item.error}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
      {message && <div className="ok">{message}</div>}
      {error && <div className="alert">{error}</div>}
    </div>
  );
}
