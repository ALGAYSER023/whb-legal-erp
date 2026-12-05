import { useState } from 'react';
import { Building2, Check, Users } from 'lucide-react';
import BrandLogo from '../components/BrandLogo';
import LanguageSwitch from '../components/LanguageSwitch';
import { useI18n } from '../lib/i18n';
import { BRAND } from '../../shared/brand.js';
import { isNativeApp } from '../lib/connection';
import { saveAppMode, type AppMode } from '../lib/app-mode';

/**
 * شاشة أول تشغيل: اختيار وضع الجهاز قبل أي دخول.
 * لا تعالج الدخول ولا الاتصال — تحفظ الوضع وتعيد التحميل فقط،
 * فيمر المستخدم بعدها على المسار القائم نفسه (تهيئة/دخول/اتصال).
 */
export default function Welcome() {
  const { t } = useI18n();
  const [busy, setBusy] = useState<AppMode | null>(null);
  const native = isNativeApp();

  const choose = (mode: AppMode) => {
    if (busy) return;
    setBusy(mode);
    saveAppMode(mode);
    /* إعادة تحميل لازمة ليُثبَّت محرّك الجهاز أو يُزال قبل أول طلب API */
    window.setTimeout(() => window.location.reload(), 60);
  };

  return (
    <div className="auth-wrap welcome-wrap">
      <div className="auth-card welcome-card">
        <div className="welcome-head">
          <BrandLogo size={58} />
          <LanguageSwitch />
        </div>

        <div>
          <h1>{t('مرحبًا بك في وَهْب ليكس')}</h1>
          <p className="muted" data-no-translate>{BRAND.tagline}</p>
        </div>

        <p className="muted welcome-question">
          {t('كيف ستستخدم النظام؟ اختر مرة واحدة، ويمكنك التبديل لاحقًا من الإعدادات.')}
        </p>

        <div className="mode-grid">
          <button
            type="button"
            className="mode-card"
            onClick={() => choose('standalone')}
            disabled={Boolean(busy)}
            aria-busy={busy === 'standalone'}
          >
            <span className="mode-icon"><Building2 size={22} /></span>
            <strong>{t('مكتب مستقل')}</strong>
            <span className="mode-desc">
              {t('أنت تدير المكتب: تنشئ الحسابات وتبدأ ببياناته على هذا الجهاز.')}
            </span>
            <ul>
              <li>{t('لا يحتاج حسابًا من مكتب آخر')}</li>
              <li>{t('يعمل دون إنترنت')}</li>
              {native && <li>{t('قاعدة بيانات كاملة محفوظة على هذا الجهاز')}</li>}
              {native && <li>{t('ترخيص بكود الجهاز — تجربة 8 قضايا مجانية')}</li>}
            </ul>
            <span className="mode-go">
              {busy === 'standalone' ? t('جارٍ التهيئة…') : t('ابدأ كمكتب مستقل')}
              {busy === 'standalone' ? null : <Check size={14} />}
            </span>
          </button>

          <button
            type="button"
            className="mode-card"
            onClick={() => choose('team')}
            disabled={Boolean(busy)}
            aria-busy={busy === 'team'}
          >
            <span className="mode-icon team"><Users size={22} /></span>
            <strong>{t('عضو فريق')}</strong>
            <span className="mode-desc">
              {t('لديك حساب يمنحه لك مدير المكتب، وتعمل على بياناته المشتركة.')}
            </span>
            <ul>
              <li>{t('دخول بحسابك من مدير المكتب')}</li>
              <li>{t('البيانات مشتركة مع الفريق')}</li>
              <li>{t('يتطلب الوصول إلى خادم المكتب')}</li>
            </ul>
            <span className="mode-go">
              {busy === 'team' ? t('جارٍ الفتح…') : t('الدخول كعضو فريق')}
              {busy === 'team' ? null : <Check size={14} />}
            </span>
          </button>
        </div>

        <p className="muted small welcome-foot">
          {t('يمكن تغيير الوضع لاحقًا من الإعدادات ← حول النظام، دون حذف أي بيانات.')}
        </p>
      </div>
    </div>
  );
}
