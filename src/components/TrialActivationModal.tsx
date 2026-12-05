import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BRAND } from '../../shared/brand.js';

export const TRIAL_LIMIT_EVENT = 'whb:trial-limit';

/** يفتح نافذة التفعيل من أي مكان (شريط التجربة أو رفض القضية التاسعة) */
export function openTrialActivation() {
  window.dispatchEvent(new CustomEvent(TRIAL_LIMIT_EVENT));
}

/**
 * نافذة «تفعيل ترخيص النظام» — تعرض اسم الجهاز وكوده مع نسخ/واتساب،
 * وتفعّل بكود موقّع يعمل دون إنترنت. لا تغلق إلا بإغلاق صريح.
 */
export default function TrialActivationModal() {
  const { license, settings, refresh } = useAuth();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const show = () => {
      setOpen(true);
      setDone(false);
      setError('');
      setKey('');
    };
    window.addEventListener(TRIAL_LIMIT_EVENT, show);
    return () => window.removeEventListener(TRIAL_LIMIT_EVENT, show);
  }, []);

  if (!open) return null;

  const deviceId = license?.hardware_id || '';
  const systemDeviceName = String(license?.device_name || '').trim();
  const deviceName =
    systemDeviceName && systemDeviceName !== 'هذا الجهاز'
      ? systemDeviceName
      : 'اسم الجهاز غير متاح من النظام — استخدم كود الجهاز أدناه';
  const office =
    settings?.office_name ||
    (license?.office && license.office !== 'النسخة التجريبية المجانية' ? license.office : '');
  const message =
    `مرحبًا، أطلب كود تفعيل ${BRAND.full}.\n` +
    `${office ? `المكتب: ${office}\n` : ''}` +
    `الجهاز: ${deviceName}\n` +
    `كود الجهاز (Device ID): ${deviceId}`;

  const copyAndShare = async () => {
    try {
      await navigator.clipboard.writeText(deviceId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
    const phone = BRAND.phones[0]?.whatsapp || '';
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/license/activate', { key });
      await refresh();
      setDone(true);
      setKey('');
    } catch (e: any) {
      setError(e?.message || 'تعذّر تفعيل النسخة');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="trial-modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div
        className="trial-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trial-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="trial-modal-close" aria-label="إغلاق" onClick={() => setOpen(false)}>
          ✕
        </button>
        <h2 id="trial-modal-title">تفعيل ترخيص النظام</h2>
        <p className="muted">
          استخدمت المعاملات المجانية الثمانية (قضايا أو محررات توثيق). السجلات الحالية تبقى متاحة للاطلاع
          والطباعة والنسخ الاحتياطي، وإضافة أي قضية أو محرر جديد تحتاج كود التفعيل.
        </p>

        {done ? (
          <div className="alert ok">تم تفعيل النسخة الكاملة مدى الحياة. يمكنك إضافة قضايا ومحررات بلا حدود.</div>
        ) : (
          <>
            <dl className="trial-device">
              <dt>اسم الجهاز</dt>
              <dd><strong data-no-translate>{deviceName}</strong></dd>
              <dt>كود الجهاز (Device ID)</dt>
              <dd dir="ltr" className="mono">{deviceId || '—'}</dd>
            </dl>
            <button type="button" className="btn primary small" onClick={copyAndShare} disabled={!deviceId}>
              {copied ? 'تم النسخ — فتح واتساب…' : 'نسخ وإرسال كود الجهاز عبر واتساب لطلب التفعيل'}
            </button>

            <form onSubmit={submit} className="trial-form">
              <label>
                كود التفعيل
                <textarea
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                  rows={3}
                  dir="ltr"
                  placeholder="WHB1.…"
                  required
                />
              </label>
              {error && <div className="alert">{error}</div>}
              <button className="btn primary" disabled={busy || !key.trim()}>
                {busy ? 'جارٍ التحقق…' : 'تفعيل النسخة الكاملة مدى الحياة'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
