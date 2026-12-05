import { useEffect, useState } from 'react';
import {
  disableAppLock,
  enableAppLock,
  isAppLockEnabled,
  lockAppNow,
  readAppLock,
  saveAppLockBiometric,
  validateAppLockPassword,
} from '../lib/app-lock';
import {
  authenticateBiometric,
  biometricLabel,
  enrollBiometric,
  isBiometricAvailable,
} from '../lib/biometric';

/**
 * إعداد قفل التطبيق وتفعيله/تعطيله.
 * يظهر في «الإعدادات ← الأمان» وفي تطبيق الجوال لكل الأدوار.
 */
export default function AppLockSettings({ compact = false }: { compact?: boolean }) {
  const [config, setConfig] = useState(() => readAppLock());
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [wantBiometric, setWantBiometric] = useState(true);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [enabledRecovery, setEnabledRecovery] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const enabled = Boolean(config);

  useEffect(() => {
    isBiometricAvailable()
      .then(setBiometricAvailable)
      .catch(() => setBiometricAvailable(false));
  }, []);

  const refresh = () => {
    setConfig(readAppLock());
    setEnabledRecovery('');
    setPassword('');
    setConfirmPassword('');
    setDisablePassword('');
  };

  const turnOn = async () => {
    setError('');
    setMessage('');
    if (password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين');
      return;
    }
    const problem = validateAppLockPassword(password);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy('enable');
    try {
      const result = await enableAppLock(password);
      setConfig(result.config);
      setEnabledRecovery(result.recoveryCode);
      setMessage('فُعّل قفل التطبيق. احفظ رمز الاستعادة الظاهر الآن.');
      setPassword('');
      setConfirmPassword('');
      if (wantBiometric && biometricAvailable) {
        try {
          const record = await enrollBiometric();
          setConfig(saveAppLockBiometric(record));
          setMessage(`فُعّل قفل التطبيق وفتحه بـ${record.label}. احفظ رمز الاستعادة الظاهر الآن.`);
        } catch (e: any) {
          setError(`فُعّل قفل كلمة المرور، لكن تعذر تفعيل البصمة: ${e?.message || e}`);
        }
      }
    } catch (e: any) {
      setError(e?.message || 'تعذر تفعيل القفل');
    } finally {
      setBusy('');
    }
  };

  const enableBiometric = async () => {
    setError('');
    setMessage('');
    setBusy('biometric');
    try {
      const record = await enrollBiometric();
      setConfig(saveAppLockBiometric(record));
      setMessage(`فُعّل الفتح بـ${record.label}.`);
    } catch (e: any) {
      setError(e?.message || 'تعذر تفعيل البصمة');
    } finally {
      setBusy('');
    }
  };

  const removeBiometric = () => {
    try {
      setConfig(saveAppLockBiometric(null));
      setMessage('أُوقف الفتح بالبصمة. يبقى قفل كلمة المرور مفعّلًا.');
    } catch (e: any) {
      setError(e?.message || 'تعذر إيقاف البصمة');
    }
  };

  const testBiometric = async () => {
    if (!config?.biometric) return;
    setError('');
    setMessage('');
    setBusy('test');
    try {
      const ok = await authenticateBiometric(config.biometric);
      setMessage(ok ? '✓ البصمة تعمل على هذا الجهاز.' : 'لم تُؤكَّد البصمة.');
    } catch (e: any) {
      setError(e?.message || 'تعذر التحقق بالبصمة');
    } finally {
      setBusy('');
    }
  };

  const turnOff = async () => {
    setError('');
    setMessage('');
    setBusy('disable');
    try {
      const result = await disableAppLock(disablePassword);
      if (!result.ok) {
        setError(
          result.reason === 'locked'
            ? `محاولات كثيرة — أعد المحاولة بعد ${result.retry_after || 30} ثانية`
            : result.reason === 'wrong'
              ? `كلمة المرور غير صحيحة — بقيت ${result.remaining ?? 0} محاولات`
              : 'تعذر تعطيل القفل'
        );
        return;
      }
      refresh();
      setMessage('عُطّل قفل التطبيق. بيانات القضايا على هذا الجهاز لم تعد محمية بكلمة مرور.');
    } catch (e: any) {
      setError(e?.message || 'تعذر تعطيل القفل');
    } finally {
      setBusy('');
    }
  };

  const copyRecovery = async () => {
    try {
      await navigator.clipboard.writeText(enabledRecovery);
      setMessage('نُسخ رمز الاستعادة. احفظه في مكان آمن.');
    } catch {
      setError('تعذر النسخ — انقل الرمز يدويًا.');
    }
  };

  return (
    <section className={`card app-lock-settings${compact ? ' compact' : ''}`} aria-label="قفل التطبيق">
      <header className="module-head">
        <div>
          <h3>🔒 قفل التطبيق</h3>
          <p className="muted small">
            يحمي بيانات القضايا والتركات عند فتح التطبيق، بكلمة مرور أو بصمة الإصبع. يُحفظ محليًا على هذا الجهاز فقط.
          </p>
        </div>
        <span className={`pill ${enabled ? 'ok' : ''}`}>{enabled ? 'مفعّل' : 'غير مفعّل'}</span>
      </header>

      {!enabled && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            turnOn();
          }}
        >
          <div className="form-grid">
            <label>
              كلمة مرور القفل
              <input
                type="password"
                autoComplete="new-password"
                minLength={6}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            <label>
              تأكيد كلمة المرور
              <input
                type="password"
                autoComplete="new-password"
                minLength={6}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </label>
          </div>
          <label className="app-lock-check">
            <input
              type="checkbox"
              checked={wantBiometric && biometricAvailable}
              disabled={!biometricAvailable}
              onChange={(event) => setWantBiometric(event.target.checked)}
            />
            <span>
              تفعيل الفتح بـ{biometricLabel()}
              {!biometricAvailable && <span className="muted small"> — غير متاحة على هذا الجهاز، وسيبقى قفل كلمة المرور.</span>}
            </span>
          </label>
          <p className="muted small">
            عند التفعيل سيظهر رمز استعادة مرة واحدة. احفظه: هو الطريق الآمن لتعيين كلمة مرور جديدة إذا نسيت الحالية.
          </p>
          <button className="btn primary" disabled={busy === 'enable'}>
            {busy === 'enable' ? 'جارٍ التفعيل…' : 'تفعيل قفل التطبيق'}
          </button>
        </form>
      )}

      {enabled && (
        <div className="stack">
          <div className="app-lock-status">
            <div>
              <strong>قفل كلمة المرور</strong>
              <span className="muted small">
                آخر تحديث: {config?.updated_at ? new Date(config.updated_at).toLocaleString('ar-LY') : '—'}
              </span>
            </div>
            <span className="pill ok">نشط</span>
          </div>

          <div className="app-lock-status">
            <div>
              <strong>{config?.biometric ? `فتح بـ${config.biometric.label}` : 'فتح بالبصمة'}</strong>
              <span className="muted small">
                {config?.biometric
                  ? 'البصمة تفتح التطبيق دون كتابة كلمة المرور.'
                  : biometricAvailable
                    ? 'يمكنك إضافة البصمة كطريقة فتح ثانية.'
                    : 'بصمة الجهاز غير متاحة هنا؛ يبقى قفل كلمة المرور.'}
              </span>
            </div>
            {config?.biometric ? (
              <div className="row-actions">
                <button type="button" className="btn ghost small" onClick={testBiometric} disabled={busy === 'test'}>
                  اختبار
                </button>
                <button type="button" className="btn ghost small" onClick={removeBiometric}>
                  إيقاف
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn ghost small"
                onClick={enableBiometric}
                disabled={!biometricAvailable || busy === 'biometric'}
              >
                {busy === 'biometric' ? 'جارٍ التحقق…' : 'تفعيل البصمة'}
              </button>
            )}
          </div>

          <div className="row-actions">
            <button type="button" className="btn primary" onClick={lockAppNow}>
              🔒 قفل الآن
            </button>
          </div>

          <details className="app-lock-disable">
            <summary>تعطيل قفل التطبيق</summary>
            <p className="muted small">
              يتطلب كلمة المرور الحالية. بعد التعطيل تُعرض بيانات القضايا على هذا الجهاز دون قفل.
            </p>
            <label>
              كلمة المرور الحالية
              <input
                type="password"
                autoComplete="current-password"
                value={disablePassword}
                onChange={(event) => setDisablePassword(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn danger small"
              onClick={turnOff}
              disabled={!disablePassword || busy === 'disable'}
            >
              {busy === 'disable' ? 'جارٍ التعطيل…' : 'تعطيل القفل'}
            </button>
          </details>
        </div>
      )}

      {enabledRecovery && (
        <div className="app-lock-recovery">
          <strong>رمز الاستعادة — يظهر مرة واحدة</strong>
          <div className="app-lock-recovery-code" dir="ltr">
            {enabledRecovery}
          </div>
          <p className="muted small">
            اكتبه أو احفظه في مكان آمن. لا يمكن استعراضه لاحقًا؛ وبدونه تُستعاد الحماية بمسح القفل والبيانات المحلية.
          </p>
          <div className="row-actions">
            <button type="button" className="btn ghost small" onClick={copyRecovery}>
              نسخ الرمز
            </button>
            <button type="button" className="btn ghost small" onClick={() => setEnabledRecovery('')}>
              حفظته
            </button>
          </div>
        </div>
      )}

      {error && <div className="alert small">{error}</div>}
      {message && <div className="ok small">{message}</div>}
    </section>
  );
}
