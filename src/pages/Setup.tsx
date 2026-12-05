import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { PROFESSIONS } from '../../shared/professions.js';
import LanguageSwitch from '../components/LanguageSwitch';
import StandaloneRestore from '../components/StandaloneRestore';

export default function Setup() {
  const { refresh } = useAuth();
  const [fullName, setFullName] = useState('وهيب عبده علي الجمالي');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [profession, setProfession] = useState('lawyer');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/setup', { full_name: fullName, username, password, profession });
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
        {error && <div className="alert">{error}</div>}
        <button className="btn primary" disabled={busy}>
          {busy ? 'جارٍ التهيئة…' : 'إنشاء الحساب والدخول'}
        </button>
      </form>
      <StandaloneRestore />
    </div>
  );
}
