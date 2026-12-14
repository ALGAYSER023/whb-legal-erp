import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { saveOfflineCredential } from '../lib/offline-auth';
import { useAuth } from '../lib/auth';
import { PROFESSIONS } from '../../shared/professions.js';
import { isNativeApp, saveDeviceToken } from '../lib/connection';
import LanguageSwitch from '../components/LanguageSwitch';
import StandaloneRestore from '../components/StandaloneRestore';

export default function Setup() {
  const { refresh } = useAuth();
  const [fullName, setFullName] = useState('وهيب عبده علي الجمالي');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [profession, setProfession] = useState('lawyer');
  const [officeName, setOfficeName] = useState('');
  const [managerName, setManagerName] = useState('وهيب عبده علي الجمالي');
  const [notaryRegister, setNotaryRegister] = useState('');
  const [notaryArea, setNotaryArea] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    /* تطبيق الجوال يفتح مكتبه على محرّك محلي داخل WebView، وكوكي الجلسة
       لا يُخزَّن هناك — نطلب رمز جهاز فنبدأ الجلسة فور إنشاء الحساب. */
    const native = isNativeApp();
    try {
      const res = await api.post('/auth/setup', {
        device: native,
        full_name: fullName,
        username,
        password,
        profession,
        office_name: officeName,
        manager_name: managerName,
        notary_register: notaryRegister,
        notary_area: notaryArea,
      });
      if (res?.token) await saveDeviceToken(res.token, true);
      /* يحفظ بيانات الدخول للعمل دون إنترنت بعد أول تهيئة على الهاتف */
      await saveOfflineCredential(username, password, officeName);
      await refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-lang-row"><LanguageSwitch /></div>
        <div className="brand-mark large">و</div>
        <h1>تهيئة النظام لأول مرة</h1>
        <p className="muted">أنشئ حساب مدير المكتب. تُنشأ الجداول الناقصة تلقائيًا دون المساس بأي بيانات موجودة.</p>
        <label>
          الاسم الكامل
          <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
        </label>
        <label>
          اسم الدخول
          <input value={username} onChange={(e) => setUsername(e.target.value)} required minLength={3} />
        </label>
        <label>
          كلمة المرور (8 أحرف على الأقل)
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        </label>
        <label>
          الصفة المهنية
          <select value={profession} onChange={(e) => setProfession(e.target.value)}>
            {PROFESSIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <span className="muted small">تُكيَّف الأقسام والترويسة تلقائيًا، ويمكن تعديلها لاحقًا من الإعدادات.</span>
        </label>
        <label>
          اسم المكتب / الجهة (اختياري)
          <input value={officeName} onChange={(e) => setOfficeName(e.target.value)} placeholder="مثال: مكتب النور للمحاماة" />
        </label>
        <label>
          الاسم كما يظهر في الترويسة
          <input value={managerName} onChange={(e) => setManagerName(e.target.value)} />
        </label>
        {['notary', 'mixed'].includes(profession) && (
          <>
            <label>
              رقم القيد / الترخيص لدى الأمين الشرعي
              <input value={notaryRegister} onChange={(e) => setNotaryRegister(e.target.value)} />
            </label>
            <label>
              المنطقة / العزلة
              <input value={notaryArea} onChange={(e) => setNotaryArea(e.target.value)} />
            </label>
          </>
        )}
        {error && <div className="alert">{error}</div>}
        <button className="btn primary" disabled={busy}>
          {busy ? 'جارٍ التهيئة…' : profession === 'notary' ? 'إنشاء حساب الأمين الشرعي' : profession === 'arbitrator' ? 'إنشاء حساب المحكّم' : 'إنشاء الحساب والدخول'}
        </button>
      </form>
      {isNativeApp() && (
        <p className="muted small" style={{ textAlign: 'center', marginTop: 12 }}>
          عضو فريق؟ <Link to="/connect">الاتصال بخادم المكتب</Link>
        </p>
      )}
      <StandaloneRestore />
    </div>
  );
}
