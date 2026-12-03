import { BRAND, supportWhatsApp } from '../../shared/brand.js';
import { useI18n } from '../lib/i18n';

/** شعار الميزان الذهبي — نسخة SVG مضمّنة تعمل دون إنترنت وفي التطبيق الأصلي */
export function BrandMark({ size = 44, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      role="img"
      data-no-translate
      aria-label={BRAND.full}
    >
      <defs>
        <linearGradient id="whbNavy" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#131F38" />
          <stop offset="1" stopColor="#0F172A" />
        </linearGradient>
        <linearGradient id="whbGold" gradientUnits="userSpaceOnUse" x1="120" y1="120" x2="904" y2="960">
          <stop offset="0" stopColor="#F7E5A6" />
          <stop offset="0.42" stopColor="#D4AF37" />
          <stop offset="1" stopColor="#A67C1F" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="224" fill="url(#whbNavy)" />
      <rect
        x="30"
        y="30"
        width="964"
        height="964"
        rx="198"
        fill="none"
        stroke="url(#whbGold)"
        strokeOpacity="0.5"
        strokeWidth="7"
      />
      <g stroke="url(#whbGold)" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <circle cx="512" cy="206" r="27" fill="url(#whbGold)" stroke="none" />
        <path d="M512 236 V 634" />
        <path d="M268 318 H 756" />
        <path d="M268 318 L 198 444 M 268 318 L 338 444" />
        <path d="M756 318 L 686 444 M 756 318 L 826 444" />
        <path d="M512 634 H 662" />
        <path d="M414 684 H 610" />
      </g>
      <path d="M186 444 H 350 Q 342 534 268 534 Q 194 534 186 444 Z" fill="url(#whbGold)" />
      <path d="M674 444 H 838 Q 830 534 756 534 Q 682 534 674 444 Z" fill="url(#whbGold)" />
      <g stroke="url(#whbGold)" strokeWidth="21" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M286 716 L 312 816 L 340 754 L 368 816 L 394 716" />
        <path d="M440 716 V 816 M 522 716 V 816 M 440 768 H 522" />
        <path d="M568 716 V 816" />
        <path d="M568 716 H 610 A 25 25 0 0 1 610 766 H 568" />
        <path d="M568 766 H 616 A 25 25 0 0 1 616 816 H 568" />
      </g>
      <g stroke="url(#whbGold)" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M404 864 V 910 H 444" />
        <path d="M486 864 V 910 M 486 864 H 522 M 486 887 H 518 M 486 910 H 522" />
        <path d="M560 864 L 618 910 M 618 864 L 560 910" />
      </g>
    </svg>
  );
}

/** الشعار الكامل: الميزان + الاسم العربي والإنجليزي + العبارة التعريفية */
export default function BrandLogo({
  size = 52,
  compact = false,
  className = '',
}: {
  size?: number;
  compact?: boolean;
  className?: string;
}) {
  const { language, t } = useI18n();
  return (
    <div
      className={`brand-lockup${compact ? ' compact' : ''}${className ? ` ${className}` : ''}`}
      data-no-translate
    >
      <BrandMark size={size} />
      <div className="brand-lockup-text">
        <strong>
          {language === 'en' ? (
            BRAND.nameEn
          ) : (
            <>
              {BRAND.nameAr} <span className="brand-lockup-en">| {BRAND.nameEn}</span>
            </>
          )}
        </strong>
        {!compact && <small>{t(BRAND.tagline)}</small>}
      </div>
    </div>
  );
}

/** بيانات الدعم الفني والمبيعات — تُستخدم في التفعيل والإعدادات وتنبيه التجديد */
export function SupportContact({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`support-contact${compact ? ' compact' : ''}`}>
      {!compact && (
        <div className="support-head">
          <BrandMark size={30} />
          <strong>{BRAND.full}</strong>
        </div>
      )}
      <p>{BRAND.supportText}</p>
      <div className="support-actions">
        {BRAND.phones.map((phone) => (
          <a key={phone.display} className="btn ghost small" href={`tel:${phone.tel}`} dir="ltr">
            📞 {phone.display}
          </a>
        ))}
        {BRAND.phones.map((phone) => (
          <a
            key={`wa-${phone.display}`}
            className="btn primary small"
            href={supportWhatsApp(phone.display)}
            target="_blank"
            rel="noreferrer"
            dir="ltr"
          >
            واتساب {phone.display}
          </a>
        ))}
      </div>
    </div>
  );
}
