import { Link } from 'react-router-dom';
import BrandLogo from '../components/BrandLogo';
import MobileEstates from '../components/MobileEstates';
import LanguageSwitch from '../components/LanguageSwitch';
import AppLockSettings from '../components/AppLockSettings';

/**
 * شاشة مستقلة لبوابة الميدان (العدول والمهندسون المساحون).
 * تُفتح بمسارها الخاص /field دون الحاجة إلى جلسة مكتب، ولا تظهر لزائر شاشة الدخول.
 */
export default function FieldPortal() {
  return (
    <div className="auth-wrap field-portal">
      <div className="field-portal-inner">
        <header className="field-portal-head">
          <div className="auth-lang-row"><LanguageSwitch /></div>
          <BrandLogo size={64} />
          <h1>بوابة الميدان</h1>
          <p className="muted small">مسار مستقل لحسابات الميدان — لا حاجة لحساب مكتب.</p>
        </header>

        <MobileEstates />

        <AppLockSettings compact />

        <footer className="field-portal-foot">
          <Link className="link" to="/">
            العودة إلى دخول المكتب
          </Link>
        </footer>
      </div>
    </div>
  );
}
