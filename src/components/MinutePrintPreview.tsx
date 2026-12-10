import { useEffect, useRef, useState } from 'react';
import { api, printUrl } from '../lib/api';
import { isNativeApp } from '../lib/connection';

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

  const printNow = () => {
    setNotice('');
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
            {isNativeApp() && (
              <a
                className="btn ghost small"
                href={printUrl(path)}
                target="_blank"
                rel="noreferrer"
                title="إن لم تظهر نافذة الطباعة في التطبيق، افتح نسخة للطباعة في المتصفح"
              >
                فتح للطباعة في المتصفح
              </a>
            )}
            <button className="btn doc-viewer-close" onClick={onClose} autoFocus>
              ✕ إغلاق والعودة للملف
            </button>
          </div>
        </header>
        <div className="doc-viewer-body">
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
