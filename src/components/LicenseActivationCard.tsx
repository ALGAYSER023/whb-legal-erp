import { BadgeCheck, KeyRound } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { openTrialActivation } from './TrialActivationModal';

/**
 * بطاقة الترخيص في الإعدادات — تعرض حالة التجربة أو التفعيل،
 * وتفتح نافذة كود الجهاز والتفعيل عند الطلب.
 */
export default function LicenseActivationCard() {
  const { license } = useAuth();
  if (!license) return null;

  if (!license.trial) {
    return (
      <section className="card license-activation-card" aria-label="ترخيص النظام">
        <header className="module-head">
          <div>
            <h3>ترخيص النظام</h3>
            <p className="muted small">النسخة الكاملة مفعّلة على هذا الجهاز.</p>
          </div>
          <span className="pill"><BadgeCheck size={14} /> مفعّل</span>
        </header>
        <p className="muted small">
          المكتب: <strong data-no-translate>{license.office || '—'}</strong>
          {license.perpetual ? ' — ترخيص دائم مدى الحياة.' : license.expires_at ? ` — ينتهي ${license.expires_at}.` : ''}
        </p>
      </section>
    );
  }

  const left = Number(license.free_cases_left) || 0;
  const limit = Number(license.free_cases_limit) || 8;

  return (
    <section className="card license-activation-card" aria-label="ترخيص النظام">
      <header className="module-head">
        <div>
          <h3>ترخيص النظام</h3>
          <p className="muted small">
            أنت في النسخة التجريبية المجانية: متبقي لك {left} من {limit} قضايا/محررات مجانية.
          </p>
        </div>
        <span className="pill trial">تجريبي</span>
      </header>
      <p className="muted small">
        بعد استهلاك المعاملات الثمانية تبقى كل السجلات متاحة للاطلاع والطباعة والنسخ الاحتياطي، ولا تُضاف قضية
        أو محرر جديد حتى إدخال كود التفعيل.
      </p>
      <button type="button" className="btn primary small" onClick={openTrialActivation}>
        <KeyRound size={15} /> تفعيل النسخة الكاملة الآن
      </button>
    </section>
  );
}
