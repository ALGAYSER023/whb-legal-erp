import { useEffect, useRef, useState } from 'react';
import {
  APP_LOCK_EVENT,
  isAppLockEnabled,
  readAppLock,
  resetAppLockWithRecovery,
  verifyAppLockPassword,
  wipeAppLockAndLocalData,
} from '../lib/app-lock';
import { authenticateBiometric } from '../lib/biometric';
import { api } from '../lib/api';
import { clearDeviceToken } from '../lib/connection';

const AUTO_LOCK_AFTER_MS = 60_000;

/** لا تُركَّب شاشات القضايا إطلاقًا ما دام القفل مغلقًا. */
export default function AppLockGate({ children }: { children: React.ReactNode }) {
  const [locked, setLocked] = useState(() => isAppLockEnabled());
  const hiddenAt = useRef(0);

  useEffect(() => {
    const onLockEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ enabled?: boolean; lock?: boolean }>).detail || {};
      if (!isAppLockEnabled()) {
        setLocked(false);
        return;
      }
      if (detail.lock) setLocked(true);
    };
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt.current = Date.now();
      } else if (hiddenAt.current && Date.now() - hiddenAt.current >= AUTO_LOCK_AFTER_MS) {
        hiddenAt.current = 0;
        if (isAppLockEnabled()) setLocked(true);
      }
    };
    window.addEventListener(APP_LOCK_EVENT, onLockEvent);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener(APP_LOCK_EVENT, onLockEvent);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  if (!isAppLockEnabled()) return <>{children}</>;
  if (locked) {
    return (
      <AppLockScreen
        onUnlocked={() => {
          hiddenAt.current = 0;
          setLocked(false);
        }}
      />
    );
  }
  return <>{children}</>;
}

function AppLockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const config = readAppLock();
  const [mode, setMode] = useState<'password' | 'recovery' | 'wipe'>('password');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [newRecoveryCode, setNewRecoveryCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [biometricError, setBiometricError] = useState('');

  const unlock = async () => {
    setError('');
    setBiometricError('');
    setBusy('password');
    try {
      const result = await verifyAppLockPassword(password);
      if (result.ok) {
        onUnlocked();
        return;
      }
      if (result.reason === 'locked') {
        setError(`محاولات كثيرة خاطئة — أعد المحاولة بعد ${result.retry_after || 30} ثانية.`);
      } else {
        setError(
          result.remaining === undefined
            ? 'كلمة المرور غير صحيحة'
            : `كلمة المرور غير صحيحة — بقيت ${result.remaining} محاولات`
        );
      }
      setPassword('');
    } finally {
      setBusy('');
    }
  };

  const unlockWithFingerprint = async () => {
    if (!config?.biometric) return;
    setError('');
    setBiometricError('');
    setBusy('biometric');
    try {
      const ok = await authenticateBiometric(config.biometric);
      if (ok) onUnlocked();
      else setBiometricError('لم تُؤكَّد البصمة');
    } catch (e: any) {
      setBiometricError(e?.message || 'تعذر التحقق بالبصمة');
    } finally {
      setBusy('');
    }
  };

  const recover = async () => {
    setError('');
    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين');
      return;
    }
    setBusy('recovery');
    try {
      const result = await resetAppLockWithRecovery(code, newPassword);
      if (!result.ok) {
        setError(
          result.reason === 'locked'
            ? `محاولات كثيرة خاطئة — أعد المحاولة بعد ${result.retry_after || 30} ثانية.`
            : 'رمز الاستعادة غير صحيح'
        );
        return;
      }
      setNewRecoveryCode(result.recoveryCode || '');
      setPassword('');
      setCode('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (e: any) {
      setError(e?.message || 'تعذرت الاستعادة');
    } finally {
      setBusy('');
    }
  };

  const wipe = async () => {
    if (
      !window.confirm(
        'سيُمسح قفل التطبيق وكل بيانات القضايا المحفوظة على هذا الجهاز، وستُنهى الجلسة الحالية. ستحتاج إلى تسجيل الدخول من جديد. هل تريد المتابعة؟'
      )
    ) {
      return;
    }
    setBusy('wipe');
    setError('');
    try {
      await wipeAppLockAndLocalData();
      await api.post('/auth/logout').catch(() => undefined);
      await clearDeviceToken().catch(() => undefined);
      window.location.reload();
    } catch (e: any) {
      setError(e?.message || 'تعذر مسح بيانات القفل');
      setBusy('');
    }
  };

  if (newRecoveryCode) {
    return (
      <div className="app-lock-screen" role="dialog" aria-modal="true" aria-label="قفل التطبيق">
        <div className="card app-lock-card">
          <div className="app-lock-mark">✓</div>
          <h2>تم تعيين كلمة مرور جديدة</h2>
          <p className="muted">
            احفظ رمز الاستعادة الجديد الآن. لن يظهر مرة أخرى، وهو وسيلتك الوحيدة لاستعادة القفل إذا نسيت كلمة المرور.
          </p>
          <div className="app-lock-recovery-code" dir="ltr">
            {newRecoveryCode}
          </div>
          <p className="muted small">أُلغي قفل البصمة السابق. يمكنك تفعيل البصمة من جديد بعد فتح التطبيق.</p>
          <button className="btn primary wide" onClick={onUnlocked}>
            حفظت الرمز — فتح التطبيق
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-lock-screen" role="dialog" aria-modal="true" aria-label="قفل التطبيق">
      <div className="card app-lock-card">
        <div className="app-lock-mark">🔒</div>
        <h2>التطبيق مقفل</h2>
        <p className="muted">
          {mode === 'password' && 'أدخل كلمة مرور القفل أو استخدم بصمة الإصبع لعرض بيانات القضايا.'}
          {mode === 'recovery' && 'أدخل رمز الاستعادة الذي حفظته عند تفعيل القفل، ثم عيّن كلمة مرور جديدة.'}
          {mode === 'wipe' && 'الاستعادة القسرية تحذف القفل والبيانات المحلية، وتُنهي الجلسة الحالية.'}
        </p>

        {mode === 'password' && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              unlock();
            }}
          >
            <label>
              كلمة مرور القفل
              <input
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            {error && <div className="alert small">{error}</div>}
            <button className="btn primary wide" disabled={busy === 'password' || !password}>
              {busy === 'password' ? 'جارٍ التحقق…' : 'فتح التطبيق'}
            </button>
            {config?.biometric && (
              <>
                <button
                  type="button"
                  className="btn ghost wide"
                  onClick={unlockWithFingerprint}
                  disabled={busy === 'biometric'}
                >
                  {busy === 'biometric' ? 'جارٍ التحقق…' : `☝ ${config.biometric.label || 'فتح بالبصمة'}`}
                </button>
                {biometricError && <div className="alert small">{biometricError}</div>}
              </>
            )}
            <div className="app-lock-links">
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setMode('recovery');
                  setError('');
                }}
              >
                نسيت كلمة المرور؟
              </button>
              <button
                type="button"
                className="link-btn danger"
                onClick={() => {
                  setMode('wipe');
                  setError('');
                }}
              >
                مسح البيانات المحلية
              </button>
            </div>
          </form>
        )}

        {mode === 'recovery' && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              recover();
            }}
          >
            <label>
              رمز الاستعادة
              <input
                dir="ltr"
                autoComplete="one-time-code"
                placeholder="XXXX-XXXX-XXXX"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                required
              />
            </label>
            <label>
              كلمة المرور الجديدة
              <input
                type="password"
                autoComplete="new-password"
                minLength={6}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </label>
            <label>
              تأكيد كلمة المرور الجديدة
              <input
                type="password"
                autoComplete="new-password"
                minLength={6}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </label>
            {error && <div className="alert small">{error}</div>}
            <button className="btn primary wide" disabled={busy === 'recovery'}>
              {busy === 'recovery' ? 'جارٍ الاستعادة…' : 'استعادة القفل'}
            </button>
            <button
              type="button"
              className="btn ghost wide"
              onClick={() => {
                setMode('password');
                setError('');
              }}
            >
              رجوع
            </button>
          </form>
        )}

        {mode === 'wipe' && (
          <div className="stack">
            <div className="alert">
              لا يمكن استرجاع البيانات المحلية بعد المسح. إلا أن بيانات المكتب تبقى على الخادم وتعود بعد تسجيل الدخول.
            </div>
            {error && <div className="alert small">{error}</div>}
            <button className="btn danger wide" onClick={wipe} disabled={busy === 'wipe'}>
              {busy === 'wipe' ? 'جارٍ المسح…' : 'مسح القفل والبيانات المحلية'}
            </button>
            <button type="button" className="btn ghost wide" onClick={() => setMode('password')}>
              رجوع
            </button>
          </div>
        )}

        <p className="muted small app-lock-foot">التحقق يجري على هذا الجهاز فقط — لا تُرسل كلمة المرور إلى الخادم.</p>
      </div>
    </div>
  );
}
