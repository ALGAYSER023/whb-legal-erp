import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Smartphone } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { getServerUrl, isNativeApp, saveDeviceToken, saveServerUrl } from '../lib/connection';
import { parseInviteLink } from '../lib/invite';
import { saveInviteProfile, saveOfflineCredential } from '../lib/offline-auth';
import LanguageSwitch from '../components/LanguageSwitch';

type InviteMeta = {
  username: string;
  name: string;
  role: string;
  office?: string;
  modules?: string[];
  expires_at: string;
};

/**
 * فتح دعوة المكتب: يتحقق الخادم من الرمز لمرة واحدة، ثم يضع العضو كلمة مروره
 * بنفسه. لا تُستقبل كلمة مرور من الرسالة ولا من الرابط.
 */
export default function InviteLanding() {
  const { refresh } = useAuth();
  const native = isNativeApp();
  const link = useMemo(() => parseInviteLink(window.location.href), []);
  const [meta, setMeta] = useState<InviteMeta | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'submitting' | 'done' | 'error'>(
    link ? 'loading' : 'error'
  );
  const [error, setError] = useState(link ? '' : 'رابط الدعوة غير صالح أو ناقص — اطلب من مدير المكتب دعوة جديدة.');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  useEffect(() => {
    if (!link) return;
    let alive = true;
    (async () => {
      try {
        if (native && link.server && link.server !== window.location.origin) {
          const saved = await saveServerUrl(link.server);
          if (!saved) throw new Error('الدعوة تستخدم اتصالًا غير مشفّر (HTTP). اطلب من المكتب رابط HTTPS أو نفقًا آمنًا.');
        }
        const info = await api.get(`/auth/invite?token=${encodeURIComponent(link.token)}`);
        if (!alive) return;
        setMeta(info);
        setState('ready');
      } catch (e: any) {
        if (!alive) return;
        setError(e?.message || 'تعذّر التحقق من الدعوة — اطلب دعوة جديدة من مدير المكتب.');
        setState('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [link, native]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!link || !meta) return;
    setError('');
    if (password.length < 8) {
      setError('كلمة المرور يجب أن تكون 8 أحرف على الأقل.');
      return;
    }
    if (password !== confirm) {
      setError('تأكيد كلمة المرور غير مطابق.');
      return;
    }
    setState('submitting');
    try {
      const res = await api.post('/auth/invite/accept', {
        token: link.token,
        password,
        device: native,
      });
      if (res?.token) await saveDeviceToken(res.token, true);
      await saveOfflineCredential(meta.username, password, meta.office || '');
      await saveInviteProfile({
        username: meta.username,
        name: meta.name,
        role: meta.role,
        modules: Array.isArray(meta.modules) ? meta.modules : [],
        office: meta.office || '',
        server: getServerUrl() || link.server || '',
      });
      await refresh().catch(() => undefined);
      setState('done');
      window.setTimeout(() => window.location.replace(native ? '/mobile' : '/'), 600);
    } catch (e: any) {
      setError(e?.message || 'تعذّر إكمال الدعوة — اطلب دعوة جديدة من مدير المكتب.');
      setState('ready');
    }
  };

  return (
    <div className={`auth-wrap${native ? ' mobile-auth-wrap' : ''}`}>
      <div className="auth-card mobile-login-card">
        <div className="auth-lang-row">
          <LanguageSwitch />
        </div>
        <div className="brand-mark large">و</div>
        <h1>دعوة الدخول إلى تطبيق وَهْب ليكس</h1>

        {state === 'loading' && <p className="muted">جارٍ التحقق من الدعوة…</p>}

        {state === 'error' && (
          <>
            <div className="alert">{error}</div>
            <Link className="link small" to="/">
              العودة إلى شاشة الدخول
            </Link>
          </>
        )}

        {meta && state !== 'error' && state !== 'done' && (
          <>
            <div className="ok">
              <ShieldCheck size={16} /> دعوة صالحة لـ <strong data-no-translate>{meta.name}</strong>
              {meta.office ? ` — ${meta.office}` : ''}
            </div>
            <p className="muted small">
              اسم المستخدم: <strong dir="ltr">{meta.username}</strong>. ضع كلمة المرور التي تختارها الآن؛ لا تُرسل
              كلمة المرور في الرسالة أو الرابط.
            </p>
            <form className="stack" onSubmit={submit}>
              <label>
                كلمة المرور الجديدة
                <span className="password-field">
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    required
                    dir="ltr"
                  />
                </span>
              </label>
              <label>
                تأكيد كلمة المرور
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  dir="ltr"
                />
              </label>
              {error && <div className="alert">{error}</div>}
              <button className="btn primary wide" disabled={state === 'submitting'}>
                {state === 'submitting' ? 'جارٍ حفظ كلمة المرور…' : 'حفظ كلمة المرور والدخول'}
              </button>
            </form>
            <p className="muted small">
              <Smartphone size={14} /> الدعوة تعمل مرة واحدة فقط وتنتهي صلاحيتها بعد وقت قصير.
            </p>
          </>
        )}

        {state === 'done' && (
          <div className="ok">
            <ShieldCheck size={16} /> حُفظت كلمة المرور. جارٍ فتح التطبيق…
          </div>
        )}
      </div>
    </div>
  );
}
