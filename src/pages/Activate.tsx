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
  TRIAL_EXPIRED: 'انتهت فترة التجربة المجانية (7 أيام). أرسل رقم الجهاز أدناه إلى مورّد النظام للحصول على كود التفعيل، وبياناتك محفوظة كما هي.',
};

export default function Activate({ status }: { status: LicenseStatus }) {
  const { refresh } = useAuth();
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [trialBusy, setTrialBusy] = useState(false);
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

  /* مشاركة كود الجهاز مع المورّد عبر واتساب — بلا إنترنت على التطبيق نفسه */
  const shareWhatsApp = () => {
    const phone = BRAND.phones[0]?.whatsapp || '';
    const message =
      `مرحبًا، أطلب كود تفعيل ${BRAND.full}.\n` +
      `الجهاز: ${status.device_name || 'هاتف أندرويد'}\n` +
      `كود الجهاز: ${status.hardware_id}`;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank');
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

  const startTrial = async () => {
    setTrialBusy(true);
    setError('');
    try {
      await api.post('/license/trial', {});
      await refresh();
    } catch (e: any) {
      setError(e?.message || 'تعذّر بدء التجربة المجانية');
    } finally {
      setTrialBusy(false);
    }
  };

  const trialAvailable =
    Boolean(status.activation_required && status.trial && !status.trial_expired) &&
    Number(status.trial_days_left ?? 0) > 0;

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-lang-row"><LanguageSwitch /></div>
        <BrandLogo size={72} />
        <h1>تفعيل {BRAND.full}</h1>
        <p className="muted">{status.message || REASON_TEXT[status.reason || 'NO_LICENSE'] || REASON_TEXT.NO_LICENSE}</p>

        <p className="muted small">
          اسم الجهاز: <strong data-no-translate>{status.device_name || 'هاتف أندرويد'}</strong>
        </p>

        <label>
          كود الجهاز (Device ID)
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input value={status.hardware_id} readOnly dir="ltr" style={{ flex: 1 }} onFocus={(e) => e.target.select()} />
            <button type="button" className="btn ghost small" onClick={copyId}>
              {copied ? 'تم النسخ' : 'نسخ'}
            </button>
            <button type="button" className="btn primary small" onClick={shareWhatsApp}>
              مشاركة عبر واتساب
            </button>
          </div>
        </label>
        <p className="muted small">
          هذا الكود فريد وثابت لهذا الجهاز ويُربط به الترخيص. أرسله للمورّد عبر واتساب، ثم أدخل كود التفعيل
          الذي يصلك — يعمل التفعيل دون إنترنت 100%. لا تشاركه مع أي جهة أخرى.
        </p>

        {trialAvailable && (
          <div className="trial-start-box">
            <strong>التجربة المجانية: {status.trial_days_left ?? 7} أيام</strong>
            <p className="muted small">
              كل الأقسام متاحة، مع حد {status.free_cases_limit ?? 8} قضايا/محررات. تبدأ المهلة مرة واحدة ولا تُعاد
              عند إغلاق التطبيق.
            </p>
            <button type="button" className="btn ghost" onClick={startTrial} disabled={trialBusy || busy}>
              {trialBusy ? 'جارٍ بدء التجربة…' : `بدء التجربة المجانية (${status.trial_days_left ?? 7} أيام)`}
            </button>
          </div>
        )}

        {!status.activation_required && status.trial && (
          <p className="muted small">
            استخدمت {status.free_cases_used ?? 0} من {status.free_cases_limit ?? 8} قضايا/محررات، والمتبقي{' '}
            {status.free_cases_left ?? 0}. تفعيل النسخة الكاملة مدى الحياة بلا حد للقضايا والمحررات.
          </p>
        )}

        {status.licensed === false && status.expires_at && (
          <p className="muted small">
            الترخيص السابق: {status.office || '—'} — ينتهي {status.expires_at}
          </p>
        )}

        <div className="auth-or"><span>أو أدخل كود التفعيل الدائم</span></div>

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
