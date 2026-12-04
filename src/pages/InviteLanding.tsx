import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Smartphone } from 'lucide-react';
import { consumeInviteUrl, deepLinkForCode, inviteCodeFromUrl } from '../lib/invite';
import { isNativeApp } from '../lib/connection';
import LanguageSwitch from '../components/LanguageSwitch';

/**
 * صفحة الدعوة: تُفتح من رابط الواتساب. داخل التطبيق تحفظ الاتصال والصلاحيات
 * بصمت ثم تنقل لشاشة الدخول؛ وفي المتصفح تعرض زر فتح التطبيق كبديل.
 */
export default function InviteLanding() {
  const code = useMemo(() => {
    const fromUrl = inviteCodeFromUrl(window.location.href);
    if (fromUrl) return fromUrl;
    try {
      return new URLSearchParams(window.location.search).get('config') || '';
    } catch {
      return '';
    }
  }, []);
  const native = isNativeApp();
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>(code ? 'working' : 'error');

  useEffect(() => {
    if (!code) return;
    let alive = true;
    consumeInviteUrl(window.location.href)
      .then((ok) => {
        if (!alive) return;
        setState(ok ? 'done' : 'error');
        if (ok) window.setTimeout(() => window.location.replace('/'), 700);
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
    };
  }, [code]);

  return (
    <div className={`auth-wrap${native ? ' mobile-auth-wrap' : ''}`}>
      <div className="auth-card mobile-login-card">
        <div className="auth-lang-row">
          <LanguageSwitch />
        </div>
        <div className="brand-mark large">و</div>
        <h1>دعوة الدخول إلى تطبيق وَهْب ليكس</h1>

        {state === 'working' && <p className="muted">جارٍ حفظ اتصال المكتب على هذا الجهاز…</p>}
        {state === 'done' && (
          <div className="ok">
            <ShieldCheck size={16} /> حُفظ اتصال المكتب وصلاحيات حسابك. سجّل الدخول باسم المستخدم وكلمة المرور.
          </div>
        )}
        {state === 'error' && (
          <div className="alert">
            رابط الدعوة غير صالح أو ناقص. اطلب من مدير المكتب إرسال رسالة الدعوة من جديد.
          </div>
        )}

        {!native && code && (
          <>
            <p className="muted small">
              إن لم يُفتح التطبيق تلقائيًا، اضغط الزر التالي من جوالك — سيطلب منك فتح «وَهْب ليكس».
            </p>
            <a className="btn success wide" href={deepLinkForCode(code)}>
              <Smartphone size={16} /> فتح تطبيق وَهْب ليكس وربط الخادم
            </a>
            <p className="muted small">
              بعد الربط افتح التطبيق وأدخل اسم المستخدم وكلمة المرور المرسلين في الرسالة. يعمل الدخول بعد ذلك دون
              إنترنت ويرسل تقاريرك عند عودة الاتصال.
            </p>
          </>
        )}

        <Link className="link small" to="/">
          متابعة إلى شاشة الدخول
        </Link>
      </div>
    </div>
  );
}
