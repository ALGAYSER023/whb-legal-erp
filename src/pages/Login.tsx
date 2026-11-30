import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, isNetworkError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { getServerUrl, isNativeApp, saveDeviceToken } from '../lib/connection';
import BrandLogo from '../components/BrandLogo';
import { BRAND } from '../../shared/brand.js';

export default function Login() {
  const { refresh } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetMsg, setResetMsg] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/auth/login', {
        username: username.trim(),
        password,
        ...(isNativeApp() ? { device: true } : {}),
      });
      if (res?.token) await saveDeviceToken(res.token);
      await refresh();
    } catch (e: any) {
      const server = getServerUrl();
      if (isNetworkError(e)) {
        setError(
          `تعذر الوصول إلى خادم المكتب${server ? ` (${server})` : ''} — تأكد أن الخادم يعمل وأن الهاتف على نفس الشبكة، أو امسح باركود الاستضافة من جديد.`
        );
      } else {
        setError(e.message || 'تعذر تسجيل الدخول');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <BrandLogo size={78} />
        <h1>{BRAND.full}</h1>
        <p className="muted">{BRAND.tagline}</p>
        <p className="muted small">سجّل الدخول باسم المستخدم وكلمة المرور التي أرسلها لك مدير المكتب.</p>
        <label>
          اسم الدخول أو البريد
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
        </label>
        <label>
          كلمة المرور
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <div className="alert">{error}</div>}
        <button className="btn primary" disabled={busy}>
          {busy ? 'جارٍ الدخول…' : 'تسجيل الدخول'}
        </button>
        <button type="button" className="link like-link" onClick={() => setResetOpen((v) => !v)}>
          نسيت كلمة المرور؟
        </button>
        <p className="muted small auth-field-link">
          عدلٌ أو مهندس مساح؟ <Link className="link" to="/field">بوابة الميدان للعدول والمهندسين ←</Link>
        </p>
        {resetOpen && (
          <div className="card">
            <p className="muted small">
              اطلب من مدير المكتب رمز استعادة (صالح ٣٠ دقيقة)، ثم أدخل الرمز وكلمة المرور الجديدة.
            </p>
            <label>
              رمز الاستعادة
              <input
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value.toUpperCase())}
                placeholder="10 أحرف"
                dir="ltr"
                autoComplete="one-time-code"
                required
              />
            </label>
            <label>
              كلمة المرور الجديدة
              <input
                type="password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
            </label>
            {resetMsg && <div className={resetMsg.startsWith('تم') ? 'ok' : 'alert'}>{resetMsg}</div>}
            <button
              type="button"
              className="btn ghost"
              disabled={resetBusy}
              onClick={async () => {
                setResetBusy(true);
                setResetMsg('');
                try {
                  await api.post('/auth/reset-password', {
                    username,
                    code: resetCode,
                    password: resetPassword,
                  });
                  setResetMsg('تم تغيير كلمة المرور — سجّل الدخول الآن.');
                  setPassword('');
                  setResetCode('');
                  setResetPassword('');
                  setResetOpen(false);
                } catch (e: any) {
                  setResetMsg(e.message || 'تعذّرت الاستعادة');
                } finally {
                  setResetBusy(false);
                }
              }}
            >
              {resetBusy ? 'جارٍ التحقق…' : 'تعيين كلمة المرور'}
            </button>
          </div>
        )}
        {isNativeApp() && (
          <>
            <p className="muted small" dir="ltr">
              {getServerUrl() || 'لم يُضبط خادم المكتب بعد'}
            </p>
            <Link className="link" to="/connect">
              تغيير اتصال خادم المكتب أو مسح باركود الاستضافة
            </Link>
          </>
        )}
      </form>
    </div>
  );
}
