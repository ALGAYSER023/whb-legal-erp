import { useState } from 'react';
import { loadLocalEngine, localEngineEnabled } from '../lib/local-engine/boot';
import { restoreDatabaseBackup } from '../lib/local-engine/backup';

/**
 * استرجاع النسخة المستعادة على جهاز جديد قبل إنشاء حساب مدير.
 * يقرأ ملف .whbbackup، يتحقق من بصمة القاعدة والمفتاح، ثم يعيد التشغيل
 * لتظهر بيانات المكتب المستعادة وشاشة الدخول بحساباتها.
 */
export default function StandaloneRestore() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [passphrase, setPassphrase] = useState('');

  if (!localEngineEnabled()) return null;

  const restore = async (file: File | null) => {
    if (!file) return;
    if (passphrase.length < 12) {
      setError('أدخل كلمة سر النسخة (12 حرفًا على الأقل) قبل الاستعادة');
      return;
    }
    if (
      !window.confirm(
        'سيُستبدل أي حساب أو بيانات محلية حالية ببيانات النسخة الاحتياطية. هل تريد الاسترجاع الآن؟'
      )
    ) {
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const text = await file.text();
      const engine = await loadLocalEngine();
      const result = await restoreDatabaseBackup(engine, text, passphrase);
      setMessage(
        `✓ استُعيدت قاعدة البيانات والمفاتيح (${result.stats.cases} قضية، ${result.stats.documents} مستندًا). سيُعاد تشغيل التطبيق.`
      );
      try {
        indexedDB.deleteDatabase('whb-lex-offline');
      } catch {
        /* ignore */
      }
      window.setTimeout(() => window.location.reload(), 1600);
    } catch (e: any) {
      setError(e?.message || 'تعذر استرجاع النسخة');
      setBusy(false);
    }
  };

  return (
    <section className="card standalone-restore" aria-label="استرجاع نسخة احتياطية">
      <strong>استرجاع نسخة WHB Lex</strong>
      <p className="muted small">
        على جهاز جديد، أدخل كلمة سر النسخة ثم استرجع ملف القاعدة أولًا قبل إنشاء حساب. بعد إعادة التشغيل ادخل
        بحساب المكتب المستعاد، ثم استرجع ZIP المستندات من شاشة الجوال.
      </p>
      <input
        type="password"
        value={passphrase}
        onChange={(event) => setPassphrase(event.target.value)}
        placeholder="كلمة سر النسخة (12 حرفًا على الأقل)"
        autoComplete="current-password"
        disabled={busy}
        style={{ width: '100%', maxWidth: 360, marginBottom: 10 }}
      />
      <label className={`btn ghost small file-button${busy ? ' disabled' : ''}`}>
        {busy ? 'جارٍ التحقق والاسترجاع…' : 'اختيار ملف .whbbackup'}
        <input
          type="file"
          accept=".whbbackup,application/json"
          hidden
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0] || null;
            event.target.value = '';
            restore(file);
          }}
        />
      </label>
      {message && <div className="ok small">{message}</div>}
      {error && <div className="alert small">{error}</div>}
    </section>
  );
}
