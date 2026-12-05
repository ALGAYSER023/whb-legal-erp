import { useState } from 'react';
import { Building2, Users } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { isNativeApp } from '../lib/connection';
import { appModeLabel, readAppMode, saveAppMode, type AppMode } from '../lib/app-mode';

/**
 * بطاقة وضع التشغيل في الإعدادات — تبديل مع إعادة تحميل.
 * لا تنقل بيانات بين الوضعين ولا تمس مسار الدخول.
 */
export default function AppModeCard() {
  const { t } = useI18n();
  const [mode, setMode] = useState<AppMode | null>(() => readAppMode());

  const change = (next: AppMode) => {
    if (next === mode) return;
    const confirmed = window.confirm(
      t('تبديل وضع التشغيل يعيد تحميل التطبيق. لن تُنقل البيانات بين الوضعين. هل تريد المتابعة؟')
    );
    if (!confirmed) return;
    saveAppMode(next);
    setMode(next);
    window.setTimeout(() => window.location.reload(), 60);
  };

  return (
    <div className="card">
      <header className="module-head">
        <div>
          <h3>{t('وضع التشغيل على هذا الجهاز')}</h3>
          <p className="muted small">
            {t('يحدد هذا الوضع كيف يصل النظام إلى بيانات المكتب على هذا الجهاز.')}
          </p>
        </div>
        <span className="pill">{t(appModeLabel(mode))}</span>
      </header>

      <div className="app-mode-options">
        <button
          type="button"
          className={`app-mode-option${mode === 'standalone' ? ' active' : ''}`}
          aria-pressed={mode === 'standalone'}
          onClick={() => change('standalone')}
        >
          <span className="app-mode-option-title">
            <Building2 size={16} />
            {t('مكتب مستقل')}
          </span>
          <span className="muted small">
            {isNativeApp()
              ? t('بيانات المكتب على هذا الجوال عبر محرّك محلي (تجريبي).')
              : t('الجهاز يدير مكتبه: الحسابات والبيانات والنسخ من هنا.')}
          </span>
        </button>

        <button
          type="button"
          className={`app-mode-option${mode === 'team' ? ' active' : ''}`}
          aria-pressed={mode === 'team'}
          onClick={() => change('team')}
        >
          <span className="app-mode-option-title">
            <Users size={16} />
            {t('عضو فريق')}
          </span>
          <span className="muted small">
            {t('الوصول إلى بيانات المكتب عبر خادمه وحسابك الذي يمنحه المدير.')}
          </span>
        </button>
      </div>

      <p className="muted small app-mode-hint">
        {t('التبديل يعيد تحميل التطبيق ولا ينقل البيانات؛ النسخ الاحتياطي مسؤولية مدير المكتب.')}
      </p>
    </div>
  );
}
