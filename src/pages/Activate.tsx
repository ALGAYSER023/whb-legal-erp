import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth, type LicenseStatus } from '../lib/auth';
import BrandLogo, { SupportContact } from '../components/BrandLogo';
import LanguageSwitch from '../components/LanguageSwitch';
import { BRAND } from '../../shared/brand.js';

const REASON_TEXT: Record<string, string> = {
  NO_LICENSE: 'هذا النسخة غير مفعّلة بعد. أرسل رقم الجهاز أدناه إلى مورّد النظام للحصول على مفتاح التفعيل.',
  EXPIRED: 'انتهى اشتراك هذه النسخة. أدخل مفتاح تجديد مرتبطًا برقم الجهاز نفسه.',
  HARDWARE_MISMATCH: 'ملف الترخيص الحالي يخص جهازًا آخر. أرسل رقم الجهاز أدناه للحصول على ترخيص مطابق.',
  INVALID: 'ملف الترخيص تالف أو غير موقّع. أدخل مفتاح التفعيل الصحيح.',
};

export default function Activate({ status }: { status: LicenseStatus }) {
  const { refresh } = useAuth();
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(status.hardware_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/license/activate', { key });
      await refresh();
    } catch (e: any) {
      setError(e.message || 'تعذر تفعيل النظام');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-lang-row"><LanguageSwitch /></div>
        <BrandLogo size={72} />
        <h1>تفعيل {BRAND.full}</h1>
        <p className="muted">{REASON_TEXT[status.reason || 'NO_LICENSE'] || status.message || REASON_TEXT.NO_LICENSE}</p>

        <label>
          رقم الجهاز (Hardware ID)
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input value={status.hardware_id} readOnly dir="ltr" style={{ flex: 1 }} onFocus={(e) => e.target.select()} />
            <button type="button" className="btn ghost small" onClick={copyId}>
              {copied ? 'تم النسخ' : 'نسخ'}
            </button>
          </div>
        </label>
        <p className="muted small">هذا الرقم ثابت لهذا الجهاز ويُربط به الترخيص. لا تشاركه إلا مع مورّد النظام.</p>

        {status.licensed === false && status.expires_at && (
          <p className="muted small">
            الترخيص السابق: {status.office || '—'} — ينتهي {status.expires_at}
          </p>
        )}

        <label>
          مفتاح التفعيل
          <textarea
            value={key}
            onChange={(e) => setKey(e.target.value)}
            rows={4}
            dir="ltr"
            placeholder="WHB1.…"
            required
            autoFocus
          />
        </label>
        {error && <div className="alert">{error}</div>}
        <button className="btn primary" disabled={busy || !key.trim()}>
          {busy ? 'جارٍ التحقق…' : 'تفعيل النظام'}
        </button>
        <p className="muted small">بعد التفعيل ستُطلب منك تهيئة حساب المدير إن لم يكن موجودًا.</p>
        <SupportContact />
      </form>
    </div>
  );
}
