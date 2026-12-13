import { useEffect, useRef, useState } from 'react';
import { api, printUrl, sharePrintUrl } from '../lib/api';
import { getServerUrl, isNativeApp } from '../lib/connection';
import { nativePrintSupported, printHtmlNative } from '../lib/print-native';

/**
 * معاينة محضر الجلسة داخل النظام.
 *
 * كانت المعاينة تُفتح كصفحة خادم مستقلة، في تطبيق أندرويد يفتحها WebView في
 * متصفح الجهاز بلا جلسة الدخول (رمز الجهاز محفوظ داخل التطبيق فقط)، فتبدو
 * كأن المحضر لم يُولَّد. الآن يُجلب HTML بالرمز نفسه ويُعرض في إطار داخل
 * الصفحة، والطباعة تُطلَب من الإطار بلا مغادرة النظام.
 */
export default function MinutePrintPreview({
  path,
  title,
  onClose,
}: {
  /** مسار الطباعة داخل API، مثل /arb/cases/…/print/minutes?session=… */
  path: string;
  title: string;
  onClose: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sharing, setSharing] = useState(false);
  /* رابط خارجي متاح إذا كان خادم المكتب معروفًا أو كنا في متصفح على شبكة المكتب.
     المكتب المستقل على الهاتف بلا خادم: يُشارك ملف PDF بعد حفظه. */
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const localOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin);
  const canShareLink =
    Boolean(getServerUrl()) || (!isNativeApp() && /^https?:/.test(origin) && !localOrigin);

  useEffect(() => {
    let alive = true;
    setHtml('');
    setError('');
    setNotice('');
    api
      .html(path)
      .then((page) => {
        if (alive) setHtml(page);
      })
      .catch((e: any) => {
        if (alive) setError(e?.message || 'تعذّر تجهيز المحضر للمعاينة.');
      });
    return () => {
      alive = false;
    };
  }, [path]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  /* رابط المشاركة يُصدر عند الطلب: صالح أسبوعًا لهذا المحضر فقط. */
  const shareLink = async (): Promise<string> => {
    setSharing(true);
    setNotice('');
    try {
      return await sharePrintUrl(path);
    } finally {
      setSharing(false);
    }
  };

  const shareWhatsApp = async () => {
    const link = await shareLink();
    const text = encodeURIComponent(`${title}\n${link}`);
    window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener');
  };

  const shareEmail = async () => {
    const link = await shareLink();
    const subject = encodeURIComponent(title);
    const body = encodeURIComponent(`المحضر عبر رابط النظام (صالح أسبوعًا):\n${link}`);
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  const shareNative = async () => {
    const link = await shareLink();
    try {
      if (navigator.share) {
        await navigator.share({ title, text: title, url: link });
        return;
      }
      window.open(`https://wa.me/?text=${encodeURIComponent(`${title}\n${link}`)}`, '_blank', 'noopener');
    } catch (e: any) {
      if (e?.name !== 'AbortError') setNotice('تعذر فتح المشاركة — استخدم زر واتساب أو البريد.');
    }
  };

  /* تصدير PDF: Electron يطبع إلى ملف، والجوال يفتح نافذة الطباعة حيث «حفظ كملف PDF». */
  const exportPdf = async () => {
    setNotice('');
    const bridge = (window as any).whbDesktop;
    if (bridge?.exportPdf) {
      try {
        const result = await bridge.exportPdf(printUrl(path), `${title}.pdf`);
        setNotice(result?.canceled ? 'أُلغي التصدير.' : '✓ حُفظ ملف PDF على الجهاز.');
        return;
      } catch {
        setNotice('تعذر تصدير PDF من التطبيق — استخدم الطباعة ثم حفظ كملف PDF.');
        return;
      }
    }
    if (nativePrintSupported()) {
      try {
        await printHtmlNative(html, title, window.location.origin);
        setNotice('في نافذة الطباعة اختر «حفظ كملف PDF»، ثم شاركه من ملفات الجهاز.');
        return;
      } catch (e: any) {
        setNotice(e?.message || 'تعذر فتح نافذة الطباعة على الجهاز.');
        return;
      }
    }
    printNow();
  };

  const printNow = () => {
    setNotice('');
    /* في أندرويد نستخدم نافذة الطباعة الأصلية بدل window.print غير المدعومة */
    if (nativePrintSupported()) {
      void exportPdf();
      return;
    }
    const win = frame.current?.contentWindow;
    if (!win) {
      setNotice('انتظر اكتمال المعاينة ثم أعد الطباعة.');
      return;
    }
    try {
      win.focus();
      win.print();
    } catch {
      setNotice('لم يقبل التطبيق أمر الطباعة.');
    }
  };

  return (
    <div
      className="doc-viewer-back"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="doc-viewer">
        <header className="doc-viewer-bar">
          <strong className="doc-viewer-title" title={title} data-no-translate>
            {title}
          </strong>
          <div className="doc-viewer-actions">
            {notice && (
              <span className="muted small" role="status">
                {notice}
              </span>
            )}
            <button className="btn primary small" onClick={printNow} disabled={!html}>
              🖨 طباعة المحضر
            </button>
            <button className="btn ghost small" onClick={exportPdf} disabled={!html} title="حفظ المحضر ملف PDF">
              ⬇ PDF
            </button>
            {canShareLink && (
            <button
              className="btn ghost small"
              onClick={shareWhatsApp}
              disabled={!html || sharing}
              title="مشاركة رابط المحضر في واتساب — صالح أسبوعًا"
            >
              {sharing ? '…' : 'واتساب'}
            </button>
            )}
            {canShareLink && (
            <button
              className="btn ghost small"
              onClick={shareEmail}
              disabled={!html || sharing}
              title="مشاركة رابط المحضر عبر البريد — صالح أسبوعًا"
            >
              بريد
            </button>
            )}
            {canShareLink && (
            <button
              className="btn ghost small"
              onClick={shareNative}
              disabled={!html || sharing}
              title="مشاركة عبر تطبيقات الجهاز"
            >
              مشاركة
            </button>
            )}
            <button className="btn doc-viewer-close" onClick={onClose} autoFocus>
              ✕ إغلاق والعودة للملف
            </button>
          </div>
        </header>
        <div className="doc-viewer-body">
          {!canShareLink && (
            <p className="muted small" style={{ margin: '8px 12px' }}>
              المكتب مستقل بلا خادم خارجي: اضغط «PDF» لحفظ المحضر، ثم شارك الملف من واتساب أو البريد.
            </p>
          )}
          {error && <p className="alert">{error}</p>}
          {!html && !error && <p className="muted">جارٍ تجهيز المحضر…</p>}
          {html && (
            <iframe
              ref={frame}
              srcDoc={html}
              title={title}
              data-no-translate
              className="doc-viewer-frame"
            />
          )}
        </div>
      </div>
    </div>
  );
}
