import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import LanguageSwitch from '../components/LanguageSwitch';
import {
  disconnectServer,
  getDeviceToken,
  getServerUrl,
  isNativeApp,
  normalizeServer,
  saveServerUrl,
  serverFromQr,
} from '../lib/connection';
import { readAppMode, saveAppMode } from '../lib/app-mode';
import CloudSyncCard from '../components/CloudSyncCard';

/**
 * شاشة إعداد اتصال الهاتف بخادم المكتب.
 * يقبل IP الشبكة المحلية أو رابط النفق HTTPS، أو باركود QR من
 * إعدادات سطح المكتب (الشبكة والوصول عن بُعد).
 *
 * قراءة الباركود تتم من بث الكاميرا مباشرة (getUserMedia) بلا التقاط صورة
 * ولا إرسال أي إطار إلى خادم — التفكيك يجري داخل الجهاز عبر jsQR.
 */
export default function Connect() {
  const standalone = readAppMode() === 'standalone';
  const current = getServerUrl();
  const [url, setUrl] = useState(current);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [testing, setTesting] = useState<{ ok: boolean; text: string } | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanError, setScanError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const test = async (candidate: string): Promise<boolean> => {
    const base = normalizeServer(candidate);
    if (!base) {
      setTesting({ ok: false, text: 'أدخل عنوان HTTPS آمنًا (http غير مسموح على أندرويد)' });
      return false;
    }
    setBusy('test');
    setTesting(null);
    setError('');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${base}/api/health`, { signal: controller.signal, credentials: 'omit' });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`الخادم رد بالرمز ${res.status}`);
      const data = await res.json().catch(() => ({}));
      if (!data?.ok) throw new Error('الرد ليس من خادم نظام المكتب');
      setTesting({ ok: true, text: `تم الاتصال بخادم المكتب (${base}).` });
      return true;
    } catch (e: any) {
      setTesting({
        ok: false,
        text:
          e?.name === 'AbortError'
            ? 'انتهت مهلة الاتصال — تحقق من العنوان واتصال الإنترنت.'
            : `تعذر الاتصال: ${e?.message || e}`,
      });
      return false;
    } finally {
      setBusy('');
    }
  };

  const save = async () => {
    const base = normalizeServer(url);
    if (!base) {
      setError('أدخل رابط HTTPS صالحًا مثل https://xxx.trycloudflare.com — HTTP غير مسموح على أندرويد.');
      return;
    }
    setBusy('save');
    setError('');
    try {
      const ok = await test(base);
      if (!ok) return;
      if (base !== current) {
        // تغيير الخادم يلغي جلسة الجهاز السابقة
        await disconnectServer();
      }
      await saveServerUrl(base);
      setMessage('حُفظ اتصال المكتب. سجّل الدخول بحسابك.');
      window.location.replace('/');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  /** يطبّق عنوان الخادم المقروء من الباركود ويتحقق منه ثم يحفظه */
  const applyScanned = async (raw: string) => {
    const base = serverFromQr(raw);
    if (!base) {
      setError('الباركود لا يحتوي عنوان استضافة صالح — اطلب من مدير المكتب باركود الربط الجديد.');
      return;
    }
    setUrl(base);
    setMessage(`قُرئ عنوان الاستضافة: ${base} — جارٍ التحقق…`);
    if (!(await test(base))) {
      setError('قُرئ الباركود لكن تعذّر الاتصال بالخادم — تحقق من الشبكة أو النفق.');
      return;
    }
    if (base !== current) await disconnectServer();
    await saveServerUrl(base);
    window.location.replace('/');
  };

  /**
   * كاميرا مباشرة: نطلب بث الفيديو ثم نقرأ الإطارات دوريًا بـjsQR.
   * لا نلتقط صورة ولا نفتح تطبيق الكاميرا، ولا يغادر أي إطار الجهاز.
   */
  useEffect(() => {
    if (!scanOpen) return;
    let cancelled = false;
    let timer: number | undefined;
    const canvas = document.createElement('canvas');

    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('هذا المتصفح لا يدعم الكاميرا المباشرة — استخدم تطبيق الجوال أو أدخل عنوان الاستضافة يدويًا.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) throw new Error('تعذّر تشغيل معاينة الكاميرا.');
        video.srcObject = stream;
        await video.play().catch(() => undefined);

        const tick = () => {
          if (cancelled) return;
          if (video.readyState >= 2 && video.videoWidth > 0) {
            const scale = Math.min(1, 720 / video.videoWidth);
            canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const result = jsQR(pixels.data, pixels.width, pixels.height);
              if (result?.data) {
                cancelled = true;
                stopCamera();
                setScanOpen(false);
                applyScanned(result.data);
                return;
              }
            }
          }
          timer = window.setTimeout(tick, 180);
        };
        tick();
      } catch (e: any) {
        if (cancelled) return;
        stopCamera();
        const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
        setScanError(
          denied
            ? 'لم يُسمح بالكاميرا. فعّل إذن الكاميرا للتطبيق ثم أعد المحاولة، أو أدخل عنوان الاستضافة يدويًا.'
            : e?.message || 'تعذّر تشغيل الكاميرا المباشرة.'
        );
      }
    };

    start();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      stopCamera();
    };
    // applyScanned/test يقرآن أحدث عنوان من الإغلاق الحالي؛ البث لا يُعاد تشغيله إلا بفتح الماسح.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanOpen]);

  const scan = () => {
    setError('');
    setMessage('');
    setTesting(null);
    setScanError('');
    setScanOpen(true);
  };

  const closeScan = () => {
    setScanOpen(false);
    setScanError('');
  };

  const reset = async () => {
    if (!window.confirm('فصل الهاتف عن خادم المكتب؟ ستبقى البيانات المحفوظة لكن لن تتمكن من المزامنة حتى تعيد الاتصال.')) return;
    await disconnectServer();
    setUrl('');
    setTesting(null);
    setMessage('فُصل الاتصال. أدخل عنوان الخادم أو امسح الباركود.');
    window.location.reload();
  };

  if (standalone) {
    return (
      <div className="auth-wrap">
        <div className="auth-card connect-card">
          <div className="auth-lang-row"><LanguageSwitch /></div>
          <div className="brand-mark large">و</div>
          <h1>وضع المكتب المستقل</h1>
          <p className="muted">
            هذا الجهاز يدير بياناته بنفسه، ولا يحتاج الاتصال بشبكة المكتب. إن كنت عضوًا في فريق فاختر
            «عضو فريق» من شاشة البداية ثم أدخل اسم المستخدم وكلمة المرور.
          </p>
          <button
            type="button"
            className="btn ghost wide"
            onClick={() => {
              saveAppMode('team');
              window.location.reload();
            }}
          >
            الدخول كعضو فريق
          </button>
          <a className="btn primary wide" href="/">العودة إلى النظام</a>
        </div>
        <div className="stack" style={{ width: 'min(560px, 100%)', marginTop: 16 }}>
          <CloudSyncCard />
        </div>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <form
        className="auth-card connect-card"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="auth-lang-row"><LanguageSwitch /></div>
        <div className="brand-mark large">و</div>
        <h1>ربط الهاتف بخادم المكتب</h1>
        <p className="muted">
          يحدّد مدير المكتب الاستضافة من «الإعدادات ← الشبكة والوصول عن بُعد»، ويرسل لك رابطها وكلمة المرور.
          أدخل العنوان يدويًا، أو امسح باركود الاستضافة بكاميرا الهاتف مباشرة.
        </p>

        <label>
          عنوان الاستضافة
          <input
            dir="ltr"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://xxx.trycloudflare.com"
            autoComplete="url"
          />
        </label>

        {testing && <div className={testing.ok ? 'ok' : 'alert'}>{testing.text}</div>}
        {message && <div className="ok">{message}</div>}
        {error && <div className="alert">{error}</div>}

        <div className="connect-actions">
          <button type="button" className="btn primary" onClick={scan} disabled={Boolean(busy) || scanOpen}>
            {scanOpen ? 'الكاميرا تعمل…' : '📷 مسح الباركود (كاميرا مباشرة)'}
          </button>
          <button type="button" className="btn ghost" onClick={() => test(url)} disabled={Boolean(busy)}>
            {busy === 'test' ? 'جارٍ الاختبار…' : 'اختبار الاتصال'}
          </button>
        </div>

        <button className="btn primary wide" disabled={Boolean(busy) || !url.trim()}>
          {busy === 'save' ? 'جارٍ الحفظ…' : 'حفظ الاتصال والمتابعة'}
        </button>

        <p className="muted small">
          بعد حفظ الاستضافة سجّل الدخول باسم المستخدم وكلمة المرور اللذين عيّنهما لك مدير المكتب.
          لا تُحفظ كلمة المرور على الهاتف.
        </p>

        {current && (
          <footer className="modal-foot wrap">
            <span className="muted small">
              المتصل حاليًا: <code dir="ltr">{current}</code>
            </span>
            <button type="button" className="btn danger small" onClick={reset}>
              فصل الاتصال
            </button>
          </footer>
        )}

        {!isNativeApp() && (
          <p className="muted small">
            في المتصفح يعمل النظام من نفس الخادم تلقائيًا، ويمكن استخدام هذه الشاشة لتثبيت عنوان خادم آخر.
          </p>
        )}
        {getDeviceToken() && <p className="muted small">هذا الجهاز مرتبط بجلسة محفوظة.</p>}
      </form>

      {scanOpen && (
        <div className="modal-back" role="dialog" aria-modal="true" aria-label="مسح باركود الاستضافة" onClick={closeScan}>
          <div className="modal scan-modal" onClick={(e) => e.stopPropagation()}>
            <h3>مسح باركود الاستضافة</h3>
            <p className="muted small">
              وجّه الكاميرا إلى باركود QR الذي يعرضه مدير المكتب. يُقرأ الرمز من البث مباشرة — دون التقاط صورة
              ودون إرسال الكاميرا إلى أي خادم.
            </p>
            <div className="scan-stage">
              <video ref={videoRef} className="scan-video" autoPlay muted playsInline />
              <div className="scan-frame" aria-hidden="true" />
            </div>
            {scanError && <div className="alert">{scanError}</div>}
            <footer className="modal-foot">
              <button type="button" className="btn ghost" onClick={closeScan}>
                إغلاق
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
