import { Languages } from 'lucide-react';
import { preloadEnglishDictionary, useI18n } from '../lib/i18n';

/** مبدّل لغة الواجهة — يعمل على كل الشاشات ويحفظ الاختيار محليًا. */
export default function LanguageSwitch({ compact = false }: { compact?: boolean }) {
  const { language, toggleLanguage } = useI18n();
  const next = language === 'ar' ? 'English' : 'العربية';
  // تحميل القاموس عند اقتراب المؤشر/اللمس يجعل التبديل الفعلي فوريًا دون
  // تحميله مسبقًا لمستخدمي العربية الذين لا يبدّلون اللغة.
  const prepareEnglish = () => {
    if (language === 'ar') void preloadEnglishDictionary().catch(() => {});
  };
  return (
    <button
      type="button"
      className={`lang-switch${compact ? ' compact' : ''}`}
      onPointerEnter={prepareEnglish}
      onFocus={prepareEnglish}
      onTouchStart={prepareEnglish}
      onClick={toggleLanguage}
      title={language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
      aria-label={language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
    >
      <Languages size={15} />
      <span>{compact ? (language === 'ar' ? 'EN' : 'ع') : next}</span>
    </button>
  );
}
