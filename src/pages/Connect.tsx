import { useState } from 'react';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import jsQR from 'jsqr';
import {
  disconnectServer,
  getDeviceToken,
  getServerUrl,
  normalizeServer,
  saveServerUrl,
  serverFromQr,
} from '../lib/connection';
import { isNativeApp } from '../lib/connection';

/** فك رمز QR من صورة الكاميرا محليًا على الجهاز (بلا إرسال لأي خادم) */
async function decodeQrImage(dataUrl: string): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('تعذر قراءة الصورة الملتقطة'));
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('المتصفح لا يدعم معالجة الصور');
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const result = jsQR(pixels.data, pixels.width, pixels.height);
  return result?.data || '';
}

/**
 * شاشة إعداد اتصال الهاتف بخادم المكتب.
 * تقبل IP الشبكة المحلية أو رابط النفق HTTPS، أو رمز QR من
 * إعدادات سطح المكتب (الشبكة والوصول عن بُعد).
 */
export default function Connect() {
  const current = getServerUrl();
  const [url, setUrl] = useState(current);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [testing, setTesting] = useState<{ ok: boolean; text: string } | null>(null);

  const test = async (candidate: string): Promise<boolean> => {
    const base = normalizeServer(candidate);
    if (!base) {
      setTesting({ ok: false, text: 'أدخل عنوانًا صالحًا يبدأ بـ http:// أو https://' });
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
            ? 'انتهت مهلة الاتصال — تحقق من العنوان وأن الهاتف على نفس الشبكة أو النفق يعمل.'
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
      setError('أدخل عنوانًا صالحًا مثل http://192.168.1.10:3000 أو رابط النفق https://…');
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

  /** مسح رمز QR: يفتح الكاميرا، يقرأ الرابط، يحفظه ويتصل بالخادم تلقائيًا */
  const scan = async () => {
    setBusy('scan');
    setError('');
    setMessage('');
    setTesting(null);
    try {
      // طلب صلاحية الكاميرا (أندرويد) — تُتجاهل على الويب بلا كاميرا أصلية
      try {
        await Camera.requestPermissions({ permissions: ['camera'] });
      } catch {
        /* التصوير عبر نية النظام يعمل حتى لو رُفضت الصلاحية */
      }
      const photo = await Camera.getPhoto({
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
        quality: 90,
        promptLabelHeader: 'مسح رمز QR',
        promptLabelPhoto: 'من الصور',
        promptLabelPicture: 'التقاط صورة',
      });
      if (!photo.dataUrl) throw new Error('لم تُلتقط صورة');
      const text = await decodeQrImage(photo.dataUrl);
      if (!text) throw new Error('لم يُعثر على رمز QR واضح — قرّب الكاميرا من الرمز وأعد المحاولة');
      const base = serverFromQr(text);
      if (!base) throw new Error('رمز QR لا يحتوي عنوان خادم صالح');
      setUrl(base);
      setMessage(`قُرئ رمز الاتصال: ${base} — جارٍ الحفظ…`);
      if (!(await test(base))) {
        throw new Error('قُرئ رمز QR لكن تعذّر الاتصال بالخادم — تحقق من الشبكة أو النفق');
      }
      if (base !== current) await disconnectServer();
      await saveServerUrl(base);
      window.location.replace('/');
    } catch (e: any) {
      setError(e?.message || 'تعذر مسح الرمز');
    } finally {
      setBusy('');
    }
  };

  const reset = async () => {
    if (!window.confirm('فصل الهاتف عن خادم المكتب؟ ستبقى البيانات المحفوظة لكن لن تتمكن من المزامنة حتى تعيد الاتصال.')) return;
    await disconnectServer();
    setUrl('');
    setTesting(null);
    setMessage('فُصل الاتصال. أدخل عنوان الخادم أو امسح رمز QR.');
    window.location.reload();
  };

  return (
    <div className="auth-wrap">
      <form
        className="auth-card connect-card"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="brand-mark large">و</div>
        <h1>ربط الهاتف بخادم المكتب</h1>
        <p className="muted">
          أدخل عنوان خادم المكتب على شبكة الواي فاي، أو رابط النفق الخارجي، أو امسح رمز QR من
          «الإعدادات ← الشبكة والوصول عن بُعد» على سطح المكتب.
        </p>

        <label>
          عنوان الخادم
          <input
            dir="ltr"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="http://192.168.1.10:3000 أو https://xxx.trycloudflare.com"
            autoComplete="url"
          />
        </label>

        {testing && <div className={testing.ok ? 'ok' : 'alert'}>{testing.text}</div>}
        {message && <div className="ok">{message}</div>}
        {error && <div className="alert">{error}</div>}

        <div className="connect-actions">
          <button type="button" className="btn primary" onClick={scan} disabled={Boolean(busy)}>
            {busy === 'scan' ? 'جارٍ المسح…' : '📷 مسح رمز QR بالكاميرا'}
          </button>
          <button type="button" className="btn ghost" onClick={() => test(url)} disabled={Boolean(busy)}>
            {busy === 'test' ? 'جارٍ الاختبار…' : 'اختبار الاتصال'}
          </button>
        </div>

        <button className="btn primary wide" disabled={Boolean(busy) || !url.trim()}>
          {busy === 'save' ? 'جارٍ الحفظ…' : 'حفظ الاتصال والمتابعة'}
        </button>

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
    </div>
  );
}
