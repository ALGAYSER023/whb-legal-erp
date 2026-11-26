import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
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

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/auth/login', {
        username,
        password,
        ...(isNativeApp() ? { device: true } : {}),
      });
      if (res?.token) await saveDeviceToken(res.token);
      await refresh();
    } catch (e: any) {
      setError(e.message || 'تعذر تسجيل الدخول');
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
        <p className="muted small">سجّل الدخول للمتابعة إلى النظام</p>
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
        {isNativeApp() && (
          <>
            <p className="muted small" dir="ltr">
              {getServerUrl() || 'لم يُضبط خادم المكتب بعد'}
            </p>
            <Link className="link" to="/connect">
              تغيير اتصال خادم المكتب
            </Link>
          </>
        )}
      </form>
    </div>
  );
}
