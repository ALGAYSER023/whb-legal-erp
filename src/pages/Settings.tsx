import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import ModulePanel from '../components/ModulePanel';
import { ROLE_LABELS } from '../../shared/modules.js';

export default function Settings() {
  const { user, refresh } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [settings, setSettings] = useState<any>({});
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [schema, setSchema] = useState<any>(null);
  const [tab, setTab] = useState<'office' | 'staff' | 'security' | 'db'>('office');

  useEffect(() => {
    api
      .get('/bootstrap')
      .then((b) => setSettings(b.settings || {}))
      .catch((e) => setError(e.message));
  }, []);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved('');
    setError('');
    try {
      const res = await api.patch('/settings', settings);
      if (res.settings) setSettings(res.settings);
      setSaved('تم حفظ بيانات المكتب.');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg('');
    try {
      await api.post('/auth/password', { password });
      setPassword('');
      setPwMsg('تم تغيير كلمة المرور وتسجيل الخروج من الجلسات الأخرى.');
      await refresh();
    } catch (e: any) {
      setPwMsg(e.message);
    }
  };

  const loadSchema = async () => {
    try {
      setSchema(await api.get('/admin/schema'));
    } catch (e: any) {
      setError(e.message);
    }
  };

  const field = (key: string, label: string, type = 'text') => (
    <label>
      {label}
      <input type={type} value={settings[key] ?? ''} onChange={(e) => setSettings({ ...settings, [key]: e.target.value })} />
    </label>
  );

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>الإعدادات</h2>
        <p className="muted">بيانات المكتب، الفريق والصلاحيات، والأمان.</p>
      </section>

      <div className="tabs">
        {[
          ['office', 'بيانات المكتب'],
          ['staff', 'الفريق والصلاحيات'],
          ['security', 'الأمان'],
          ...(isAdmin ? [['db', 'قاعدة البيانات'] as [string, string]] : []),
        ].map(([key, label]) => (
          <button key={key} className={`tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key as any)}>
            {label}
          </button>
        ))}
      </div>

      {error && <div className="alert">{error}</div>}

      {tab === 'office' && (
        <form className="card" onSubmit={saveSettings}>
          <h3>بيانات المكتب والترويسة</h3>
          <div className="form-grid">
            {field('office_name', 'اسم المكتب')}
            {field('department', 'القسم')}
            {field('phone', 'الهاتف')}
            {field('email', 'البريد')}
            <label className="span-2">
              العنوان
              <input value={settings.address ?? ''} onChange={(e) => setSettings({ ...settings, address: e.target.value })} />
            </label>
            <label className="span-2">
              نص الترويسة (تذييل المحاضر)
              <textarea
                rows={3}
                value={settings.letterhead ?? ''}
                onChange={(e) => setSettings({ ...settings, letterhead: e.target.value })}
              />
            </label>
          </div>
          {saved && <div className="ok">{saved}</div>}
          <footer className="modal-foot">
            <button className="btn primary">حفظ التغييرات</button>
          </footer>
        </form>
      )}

      {tab === 'staff' && (
        <div className="stack">
          {isAdmin ? (
            <ModulePanel moduleKey="staff" title="المحامون والفريق" />
          ) : (
            <div className="card">
              <p className="muted">إدارة الفريق متاحة لمدير المكتب فقط.</p>
            </div>
          )}
          <div className="card">
            <h3>الأدوار الحالية</h3>
            <ul className="list">
              {Object.entries(ROLE_LABELS).map(([k, v]) => (
                <li key={k}>
                  <strong>{v as string}</strong>
                  <span className="muted">{k}</span>
                </li>
              ))}
            </ul>
            <p className="muted small">
              صلاحية الحذف منفصلة عن التعديل: تُمنح لكل عضو على حدة من حقل «صلاحية الحذف».
            </p>
          </div>
        </div>
      )}

      {tab === 'security' && (
        <form className="card" onSubmit={changePassword}>
          <h3>تغيير كلمة المرور</h3>
          <div className="form-grid">
            <label>
              كلمة المرور الجديدة
              <input type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
          </div>
          {pwMsg && <div className="ok">{pwMsg}</div>}
          <footer className="modal-foot">
            <button className="btn primary">تحديث كلمة المرور</button>
          </footer>
        </form>
      )}

      {tab === 'db' && isAdmin && (
        <div className="card">
          <header className="module-head">
            <h3>فحص قاعدة البيانات (قراءة فقط)</h3>
            <button className="btn ghost small" onClick={loadSchema}>
              تحديث الفحص
            </button>
          </header>
          {!schema && <p className="muted">اعرض الجداول الموجودة وعدد صفوفها للتأكد من توافق المخطط دون أي تعديل.</p>}
          {schema && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الجدول</th>
                    <th>عدد الصفوف</th>
                  </tr>
                </thead>
                <tbody>
                  {schema.tables.map((t: any) => (
                    <tr key={t.name}>
                      <td>{t.name}</td>
                      <td>{schema.counts[t.name] ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
