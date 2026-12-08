import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, Loader2, Settings2, Wifi, WifiOff } from 'lucide-react';
import { api, isNetworkError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  getServerUrl,
  isNativeApp,
  saveDeviceToken,
  setRememberLogin,
} from '../lib/connection';
import { ensureOfficeServer } from '../lib/discovery';
import {
  getOfflineProfile,
  saveOfflineCredential,
  clearOfflineCredential,
  hasOfflineCredential,
} from '../lib/offline-auth';
import { handleInviteUrl } from '../lib/invite';
import BrandLogo from '../components/BrandLogo';
import LanguageSwitch from '../components/LanguageSwitch';
import { useI18n } from '../lib/i18n';
import { localEngineEnabled } from '../lib/local-engine/boot';

export default function Login() {
  const { refresh, offlineLogin } = useAuth();
  const { t } = useI18n();
  const native = isNativeApp();
  /* مكتب مستقل على الجهاز: الدخول يجري على محرّك هذا الجهاز بلا بحث عن خادم */
  const localFirst = localEngineEnabled() && !getServerUrl();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [office, setOffice] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetMsg, setResetMsg] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  useEffect(() => {
    if (!native) return;
    let alive = true;
    getOfflineProfile()
      .then((profile) => {
        if (!alive) return;
        if (profile?.office) setOffice(profile.office);
        if (profile?.username) setUsername(profile.username);
      })
      .catch(() => undefined);
    // اكتشاف صامت في الخلفية: لا يمنع المستخدم من الكتابة أو الدخول المحلي.
    if (localFirst) return () => {
      alive = false;
    };
    setDiscovering(true);
    ensureOfficeServer((text) => alive && setStatus(text))
      .then((server) => {
        if (!alive) return;
        setStatus(server ? 'تم العثور على خادم المكتب — سجّل الدخول.' : '');
      })
      .catch(() => undefined)
      .finally(() => alive && setDiscovering(false));
    return () => {
      alive = false;
    };
  }, [native, localFirst]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = username.trim();
    if (!name || !password) {
      setError('أدخل اسم المستخدم وكلمة المرور');
      return;
    }
    setBusy(true);
    setError('');
    setStatus('');
    try {
      if (native) {
        if (localFirst) {
          try {
            // المحرّك المحلي يرد من JavaScript: كوكي الجلسة لا يُخزَّن في WebView،
            // فيلزم رمز جهاز صريح وإلا نجح الطلب بلا جلسة وعاد المستخدم لشاشة الدخول.
            const res = await api.post('/auth/login', { username: name, password, device: true });
            if (!res?.token) throw new Error('تعذر بدء جلسة على هذا الجهاز — أعد المحاولة');
            await saveDeviceToken(res.token, remember);
            await setRememberLogin(remember);
            await refresh();
            if (remember) await saveOfflineCredential(name, password, office);
            else await clearOfflineCredential();
            return;
          } catch (e: any) {
            if (!isNetworkError(e)) throw e;
          }
          setStatus('جارٍ الدخول بوضع العمل الميداني المحفوظ…');
          await setRememberLogin(remember);
          await offlineLogin(name, password);
          return;
        }
        if (!getServerUrl()) {
          setStatus('جارٍ البحث عن خادم المكتب…');
          const offlineReady = await hasOfflineCredential();
          // من سبق أن دخل على هذا الجهاز لا نُبطئه 12 ثانية في مسح الشبكة:
          // نمنح الاكتشاف مهلة قصيرة ثم نكمل بالوضع الميداني المحفوظ.
          await Promise.race([
            ensureOfficeServer(setStatus),
            new Promise<string>((resolve) => window.setTimeout(() => resolve(''), offlineReady ? 2200 : 10000)),
          ]);
        }
        if (getServerUrl()) {
          try {
            const res = await api.post('/auth/login', { username: name, password, device: true });
            if (res?.token) await saveDeviceToken(res.token, remember);
            await setRememberLogin(remember);
            await refresh();
            if (remember) {
              await saveOfflineCredential(name, password, office);
            } else {
              await clearOfflineCredential();
            }
            return;
          } catch (e: any) {
            if (!isNetworkError(e)) throw e;
          }
        }
        // لا خادم أو انقطاع اتصال: نفس بيانات الدخول تفتح آخر جلسة محفوظة.
        setStatus('لا يوجد اتصال بخادم المكتب — جارٍ الدخول بوضع العمل الميداني…');
        await setRememberLogin(remember);
        await offlineLogin(name, password);
        return;
      }

      const res = await api.post('/auth/login', {
        username: name,
        password,
      });
      if (res?.token) await saveDeviceToken(res.token);
      await refresh();
    } catch (e: any) {
      if (isNetworkError(e)) {
        setError(
          native
            ? 'تعذر الاتصال بخادم المكتب. إن وصلتك دعوة من المكتب فافتح رابطها أولًا؛ وبعد أول دخول ناجح يعمل التطبيق دون إنترنت.'
            : 'تعذر الوصول إلى خادم المكتب — تأكد أن الخادم يعمل وأن الجهاز على الشبكة.'
        );
      } else {
        setError(e.message || 'تعذر تسجيل الدخول');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`auth-wrap${native ? ' mobile-auth-wrap' : ''}`}>
      <form className={`auth-card${native ? ' mobile-login-card' : ''}`} onSubmit={submit}>
        <div className="auth-lang-row">
          <LanguageSwitch />
        </div>
        <BrandLogo size={native ? 84 : 78} />
        <h1>{t('دخول المكتب')}</h1>
        {office && <p className="muted">{office}</p>}
        {native ? (
          <p className="muted small">
            أدخل اسم المستخدم وكلمة المرور التي وضعتها عند فتح الدعوة. إن وصلتك دعوة المكتب من واتساب فسيكون
            الاتصال محفوظًا تلقائيًا، ويعمل الدخول من المنزل أو المحكمة حتى لو كان خادم المكتب مغلقًا.
          </p>
        ) : (
          <p className="muted small">سجّل الدخول باسم المستخدم وكلمة المرور التي وضعتها عند فتح دعوة المكتب.</p>
        )}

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
          <label htmlFor="login-password">كلمة المرور</label>
          <span className="password-field">
            <input
              id="login-password"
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
              title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </span>
        </div>

        {native && (
          <label className="remember-line">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>تذكر بيانات دخولي على هذا الجهاز</span>
          </label>
        )}

        {status && (
          <div className="login-status muted small">
            {discovering ? <Loader2 size={14} className="spin" /> : <Wifi size={14} />}
            <span>{status}</span>
          </div>
        )}
        {error && <div className="alert">{error}</div>}

        <button className="btn primary wide login-submit" disabled={busy}>
          {busy ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}
        </button>

        {!native && (
          <>
            <button type="button" className="link like-link" onClick={() => setResetOpen((v) => !v)}>
              نسيت كلمة المرور؟
            </button>
            <p className="muted small auth-field-link">
              عدلٌ أو مهندس مساح؟ <Link className="link" to="/field">بوابة الميدان للعدول والمهندسين ←</Link>
            </p>
          </>
        )}

        {native && (
          <div className="native-login-advanced">
            <button
              type="button"
              className="advanced-toggle"
              onClick={() => setAdvanced((v) => !v)}
              aria-expanded={advanced}
            >
              <Settings2 size={14} />
              <span>إعدادات الاتصال المتقدمة</span>
            </button>
            {advanced && (
              <div className="advanced-panel">
                <p className="muted small">
                  للطوارئ فقط. التطبيق يتصل تلقائيًا بخادم المكتب؛ لا تحتاج إلى مسح QR أو إدخال رابط.
                </p>
                <p className="muted small" dir="ltr">
                  {getServerUrl() || 'لم يُعثر على خادم بعد'}
                </p>
                <Link className="btn ghost small" to="/connect">
                  <WifiOff size={14} />
                  فتح إعدادات الاتصال اليدوية
                </Link>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={async () => {
                    setError('');
                    try {
                      const text = await navigator.clipboard.readText();
                      const applied = await handleInviteUrl(text);
                      if (!applied) throw new Error('الحافظة لا تحتوي رابط دعوة صالحًا');
                      setStatus('حُفظت الدعوة — أكمل فيها بوضع كلمة مرورك.');
                    } catch (e: any) {
                      setError(e?.message || 'تعذرت قراءة رابط الدعوة من الحافظة');
                    }
                  }}
                >
                  لصق رابط الدعوة من الحافظة
                </button>
              </div>
            )}
          </div>
        )}

        {!native && resetOpen && (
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
      </form>
    </div>
  );
}
