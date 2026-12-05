import { useEffect } from 'react';
import { useAuth } from '../lib/auth';
import { BRAND, supportWhatsApp } from '../../shared/brand.js';
import { BrandMark } from './BrandLogo';
import { openTrialActivation } from './TrialActivationModal';

/**
 * تنبيه الاشتراك السنوي:
 * - قبل 15 يومًا من الانتهاء: تنبيه تجديد.
 * - بعد الانتهاء: فترة سماح 7 أيام مع تنبيه.
 * - بعد السماح: وضع القراءة والنسخ الاحتياطي فقط، مع رابط إدخال مفتاح التجديد.
 */
export default function LicenseNotice() {
  const { license, refresh } = useAuth();

  useEffect(() => {
    if (!license?.trial) return;
    const update = () => refresh();
    window.addEventListener('whb:trial-count-changed', update);
    return () => window.removeEventListener('whb:trial-count-changed', update);
  }, [license?.trial, refresh]);

  if (!license) return null;

  if (license.trial) {
    const left = Number(license.free_cases_left) || 0;
    const limit = Number(license.free_cases_limit) || 8;
    const daysLeft = Number(license.trial_days_left ?? 7);
    const exhausted = Boolean(license.trial_expired) || left === 0;
    const title = license.activation_required
      ? 'ابدأ التجربة المجانية (7 أيام) أو فعّل النسخة الكاملة'
      : exhausted
        ? `انتهت الفترة التجريبية (${limit} قضايا أو 7 أيام) — السجلات الحالية محفوظة ومتاحة، والجديد يحتاج تفعيلًا.`
        : `نسخة تجريبية مجانية — متبقي ${daysLeft} يومًا و${left} من ${limit} قضايا/محررات`;
    return (
      <div className={`license-notice trial-banner${exhausted ? ' exhausted' : ''}`} role="status">
        <div className="license-notice-head">
          <BrandMark size={34} />
          <strong>{title}</strong>
        </div>
        <div className="support-actions">
          <span className="trial-sep" aria-hidden="true">|</span>
          <button type="button" className="btn primary small" onClick={openTrialActivation}>
            فعّل النسخة الكاملة الآن
          </button>
        </div>
      </div>
    );
  }

  const readOnly = Boolean(license.read_only);
  const grace = license.state === 'grace';
  const days = Number(license.days_left);
  const nearExpiry =
    Boolean(license.licensed) &&
    !license.perpetual &&
    Number.isFinite(days) &&
    days <= 15;

  if (!readOnly && !grace && !nearExpiry) return null;

  const title = readOnly
    ? `انتهى اشتراك ${BRAND.full} — وضع القراءة والنسخ الاحتياطي فقط`
    : grace
      ? `انتهت مدة الاشتراك — فترة السماح تتبقى ${license.grace_days_left ?? 0} يومًا`
      : days <= 0
        ? `اشتراك ${BRAND.full} يحتاج تجديدًا الآن`
        : `اشتراك ${BRAND.full} ينتهي خلال ${days} يومًا`;

  return (
    <div className="license-notice" role="status">
      <div className="license-notice-head">
        <BrandMark size={34} />
        <strong>{title}</strong>
      </div>
      <p>
        {BRAND.supportText}
        {readOnly ? ' — بياناتك محفوظة كما هي، ويمكنك تنزيل نسخة احتياطية في أي وقت.' : ''}
      </p>
      <div className="support-actions">
        {BRAND.phones.map((phone) => (
          <a key={phone.display} className="btn ghost small" href={`tel:${phone.tel}`} dir="ltr">
            📞 {phone.display}
          </a>
        ))}
        <a
          className="btn primary small"
          href={supportWhatsApp(BRAND.phones[0].display)}
          target="_blank"
          rel="noreferrer"
          dir="ltr"
        >
          واتساب
        </a>
        <a className="btn ghost small" href="/activate">
          إدخال مفتاح التجديد
        </a>
      </div>
    </div>
  );
}
