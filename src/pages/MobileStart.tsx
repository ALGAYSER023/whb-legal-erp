import { useEffect, useRef, useState } from 'react';
import { BriefcaseBusiness, Eye, EyeOff, Loader2, UserRound, WifiOff } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { isNetworkError } from '../lib/api';
import { isNativeApp, saveDeviceToken, setRememberLogin } from '../lib/connection';
import { localEngineEnabled } from '../lib/local-engine/boot';
import { readAppMode, saveAppMode, type AppMode } from '../lib/app-mode';
import { saveOfflineCredential } from '../lib/offline-auth';
import BrandLogo from '../components/BrandLogo';
import LanguageSwitch from '../components/LanguageSwitch';

type View = 'choice' | 'office' | 'member';
const VIEW_KEY = 'whb.start.view';

function startView(): View {
  try {
    const value = sessionStorage.getItem(VIEW_KEY);
    return value === 'office' || value === 'member' ? value : 'choice';
  } catch {
    return 'choice';
  }
}

/**
 * شاشة بداية الجوال: خياران واضحان من أول لحظة.
 * - مكتب مستقل: إنشاء مكتب وحساب المدير على هذا الجهاز، ثم الدخول فورًا بلا إنترنت.
 * - عضو فريق: اسم المستخدم وكلمة المرور التي عيّنها له المدير، بلا روابط دعوة.
 */
export default function MobileStart({ needsSetup = false }: { needsSetup?: boolean }) {
  const { refresh, offlineLogin } = useAuth();
  const [view, setView] = useState<View>(startView);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  /* نموذج المكتب */
  const [officeName, setOfficeName] = useState('');
  const [managerName, setManagerName] = useState('');
  const [officePassword, setOfficePassword] = useState('');
  const [logo, setLogo] = useState<File | null>(null);
  const [logoUrl, setLogoUrl] = useState('');
  const [showOfficePassword, setShowOfficePassword] = useState(false);
  const [adminLogin, setAdminLogin] = useState('admin');
  const logoInput = useRef<HTMLInputElement | null>(null);

  /* نموذج عضو الفريق */
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const native = isNativeApp();
  const canCreateOffice = needsSetup;
  const adminUsername = 'admin';

  /* يُقرأ اختيار ما بعد إعادة التحميل مرة واحدة فقط */
  useEffect(() => {
    try {
      sessionStorage.removeItem(VIEW_KEY);
    } catch {
      /* تخزين الجلسة محجوب */
    }
  }, []);

  useEffect(() => {
    if (!logo) {
      setLogoUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(logo);
    setLogoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  useEffect(() => {
    setError('');
    setNotice('');
  }, [view]);

  const switchMode = (mode: AppMode) => {
    const modeChanged = readAppMode() !== mode;
    const engineChanged = mode === 'standalone' ? !localEngineEnabled() : localEngineEnabled();
    if (!modeChanged && !engineChanged) return false;
    saveAppMode(mode);
    try {
      sessionStorage.setItem(VIEW_KEY, mode === 'standalone' ? 'office' : 'member');
    } catch {
      /* تخزين الجلسة محجوب */
    }
    window.location.reload();
    return true;
  };

  const openOffice = () => {
    if (switchMode('standalone')) return;
    setView('office');
  };

  const openMember = () => {
    if (switchMode('team')) return;
    setView('member');
  };

  const createOffice = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const office = officeName.trim();
    const manager = managerName.trim();
    if (!office) return setError('اكتب اسم المكتب');
    if (!manager) return setError('اكتب اسم المحامي المدير');
    if (officePassword.length < 8) return setError('كلمة المرور 8 أحرف على الأقل');
    setBusy('office');
    try {
      const res = await api.post('/auth/setup', {
        device: native,
        full_name: manager,
        username: adminUsername,
        password: officePassword,
        profession: 'lawyer',
        office_name: office,
        manager_name: manager,
      });
      if (res?.token) await saveDeviceToken(res.token, true);
      await setRememberLogin(true);
      if (logo) {
        try {
          const uploaded = await api.upload(logo);
          await api.patch('/settings', { logo_key: uploaded.key });
        } catch {
          /* المكتب أُنشئ؛ الشعار يمكن إضافته لاحقًا من الإعدادات */
        }
      }
      await saveOfflineCredential(adminUsername, officePassword, office);
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'تعذر إنشاء المكتب — أعد المحاولة');
      setBusy('');
    }
  };

  const loginAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!officePassword) return setError('أدخل كلمة المرور');
    setBusy('office');
    const name = adminLogin.trim() || adminUsername;
    try {
      const res = await api.post('/auth/login', { username: name, password: officePassword, device: native });
      if (!res?.token) throw new Error('تعذر بدء الجلسة — أعد المحاولة');
      await saveDeviceToken(res.token, true);
      await setRememberLogin(true);
      await saveOfflineCredential(name, officePassword, officeName);
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'كلمة المرور غير صحيحة');
      setBusy('');
    }
  };

  const loginMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const name = username.trim();
    if (!name || !password) return setError('أدخل اسم المستخدم وكلمة المرور');
    setBusy('member');
    try {
      try {
        const res = await api.post('/auth/login', { username: name, password, device: native });
        if (!res?.token) throw new Error('تعذر بدء الجلسة — أعد المحاولة');
        await saveDeviceToken(res.token, true);
        await setRememberLogin(true);
        await saveOfflineCredential(name, password, '');
        await refresh();
        return;
      } catch (err: any) {
        if (!isNetworkError(err)) throw err;
      }
      /* دون شبكة: نفس بيانات الدخول تفتح آخر جلسة محفوظة على هذا الجهاز */
      await setRememberLogin(true);
      await offlineLogin(name, password);
    } catch (err: any) {
      setError(
        err?.message ||
          'أول دخول لعضو الفريق يحتاج الإنترنت مرة واحدة لجلب الحساب. بعدها يعمل التطبيق دون إنترنت.'
      );
      setBusy('');
    }
  };

  return (
    <div className="start-wrap">
      <div className="start-card">
        <div className="auth-lang-row">
          <LanguageSwitch />
        </div>
        <div className="start-brand">
          <BrandLogo size={72} />
          <p className="muted small">نظام إدارة مكتب المحاماة — يعمل على هذا الجهاز دون إنترنت.</p>
        </div>

        {view === 'choice' && (
          <>
            <h1 className="start-title">كيف تريد الدخول؟</h1>
            <p className="muted small start-sub">اختر مرة واحدة. يمكنك تغيير الوضع لاحقًا من الإعدادات.</p>
            <div className="start-choices">
              <button type="button" className="start-choice primary" onClick={openOffice}>
                <span className="start-choice-icon"><BriefcaseBusiness size={26} /></span>
                <span>
                  <strong>مكتب مستقل / مدير مكتب</strong>
                  <span className="muted small">
                    {canCreateOffice
                      ? 'أنشئ مكتبك على هذا الهاتف في دقيقة، وادخل فورًا بكل الصلاحيات.'
                      : 'ادخل إلى مكتبك المحفوظ على هذا الجهاز بكلمة المرور.'}
                  </span>
                </span>
              </button>
              <button type="button" className="start-choice" onClick={openMember}>
                <span className="start-choice-icon"><UserRound size={26} /></span>
                <span>
                  <strong>عضو فريق / محامٍ أو متدرب</strong>
                  <span className="muted small">
                    ادخل باسم المستخدم وكلمة المرور اللذين عيّنهما لك مدير المكتب.
                  </span>
                </span>
              </button>
            </div>
            <p className="muted small start-foot">
              <WifiOff size={13} /> لا حاجة إلى رابط دعوة ولا إلى الاتصال بشبكة المكتب المحلية.
            </p>
          </>
        )}

        {view === 'office' && (
          <form className="start-form" onSubmit={canCreateOffice ? createOffice : loginAdmin}>
            <button type="button" className="start-back" onClick={() => setView('choice')}>
              ← رجوع
            </button>
            <h1 className="start-title">{canCreateOffice ? 'أنشئ مكتبك الآن' : 'دخول مدير المكتب'}</h1>
            <p className="muted small start-sub">
              {canCreateOffice
                ? 'بيانات المكتب تبقى على هذا الهاتف. لا يُرسل شيء إلى أي خادم.'
                : 'أدخل اسم الدخول وكلمة مرور المدير.'}
            </p>

            {canCreateOffice && (
              <>
                <label className="start-logo" htmlFor="office-logo">
                  <span className="start-logo-preview">
                    {logoUrl ? <img src={logoUrl} alt="شعار المكتب" /> : <BriefcaseBusiness size={24} />}
                  </span>
                  <span>
                    <strong>{logo ? logo.name : 'شعار المكتب (اختياري)'}</strong>
                    <span className="muted small">اضغط لاختيار صورة الشعار من الهاتف.</span>
                  </span>
                  <input
                    id="office-logo"
                    ref={logoInput}
                    type="file"
                    accept="image/*"
                    className="hidden-input"
                    onChange={(e) => setLogo(e.target.files?.[0] || null)}
                  />
                </label>
                <label>
                  اسم المكتب
                  <input
                    value={officeName}
                    onChange={(e) => setOfficeName(e.target.value)}
                    placeholder="مثال: مكتب النور للمحاماة"
                    autoFocus
                    required
                  />
                </label>
                <label>
                  اسم المحامي المدير
                  <input
                    value={managerName}
                    onChange={(e) => setManagerName(e.target.value)}
                    placeholder="الاسم كما يظهر في الترويسة"
                    required
                  />
                </label>
              </>
            )}

            {!canCreateOffice && (
              <label>
                اسم الدخول
                <input
                  value={adminLogin}
                  onChange={(e) => setAdminLogin(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  dir="ltr"
                  required
                />
              </label>
            )}

            <div className="field">
              <label htmlFor="office-password">كلمة المرور</label>
              <span className="password-field">
                <input
                  id="office-password"
                  type={showOfficePassword ? 'text' : 'password'}
                  value={officePassword}
                  onChange={(e) => setOfficePassword(e.target.value)}
                  autoComplete={canCreateOffice ? 'new-password' : 'current-password'}
                  minLength={canCreateOffice ? 8 : undefined}
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowOfficePassword((v) => !v)}
                  aria-label={showOfficePassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showOfficePassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </div>

            {error && <div className="alert">{error}</div>}
            {notice && <div className="ok">{notice}</div>}
            <button className="btn primary wide start-submit" disabled={Boolean(busy)}>
              {busy === 'office' ? (
                <><Loader2 size={16} className="spin" /> جارٍ التجهيز…</>
              ) : canCreateOffice ? (
                'إنشاء المكتب والدخول'
              ) : (
                'دخول'
              )}
            </button>
            {canCreateOffice && (
              <p className="muted small">
                اسم الدخول للمدير: <code dir="ltr">{adminUsername}</code> — تغيّره من إعدادات المكتب.
              </p>
            )}
          </form>
        )}

        {view === 'member' && (
          <form className="start-form" onSubmit={loginMember}>
            <button type="button" className="start-back" onClick={() => setView('choice')}>
              ← رجوع
            </button>
            <h1 className="start-title">دخول عضو الفريق</h1>
            <p className="muted small start-sub">
              استخدم اسم المستخدم وكلمة المرور اللذين أنشأهما لك مدير المكتب. لا تحتاج عنوان خادم.
            </p>
            <label>
              اسم المستخدم
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                required
              />
            </label>
            <div className="field">
              <label htmlFor="member-password">كلمة المرور</label>
              <span className="password-field">
                <input
                  id="member-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  dir="ltr"
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </div>
            {error && <div className="alert">{error}</div>}
            {notice && <div className="ok">{notice}</div>}
            <button className="btn primary wide start-submit" disabled={Boolean(busy)}>
              {busy === 'member' ? <><Loader2 size={16} className="spin" /> جارٍ الدخول…</> : 'دخول'}
            </button>
            <p className="muted small">
              بعد أول دخول ناجح تُحفظ الجلسة، ويفتح التطبيق دون إنترنت. تُزامن البيانات عبر الوسيط السحابي
              المشفّر عند توفر الإنترنت.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
