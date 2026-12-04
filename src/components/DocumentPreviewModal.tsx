import { useEffect, useRef, useState } from 'react';

export type PreviewTarget = { url: string; title?: string };

/** نوع المستند من امتداد الرابط (بعد إزالة الاستعلام والمرساة) */
export function documentKind(url: string): 'pdf' | 'image' | 'other' {
  const clean = String(url || '').split('#')[0].split('?')[0].toLowerCase();
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(clean)) return 'image';
  if (clean.endsWith('.pdf')) return 'pdf';
  return 'other';
}

/**
 * عارض مستندات و PDF مدمج — يفتح فوق واجهة النظام دون مغادرتها، بشريط تحكم
 * فيه الطباعة والحفظ وزر إغلاق أحمر كبير، وتكبير/تصغير، وإغلاق بـEsc أو
 * بالنقر خارج الإطار. يعمل في المتصفح وفي Electron (نفس أصل التطبيق).
 */
export default function DocumentPreviewModal({
  target,
  kindHint,
  onClose,
}: {
  target: PreviewTarget;
  /* نوع مؤكد من MIME أو امتداد الاسم حين يكون الرابط بلا امتداد */
  kindHint?: 'pdf' | 'image' | 'other';
  onClose: () => void;
}) {
  const kind = kindHint && kindHint !== 'other' ? kindHint : documentKind(target.url);
  const [zoom, setZoom] = useState(100);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setZoom(100);
  }, [target.url]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === '+' || event.key === '=') {
        setZoom((z) => Math.min(250, z + 25));
      } else if (event.key === '-') {
        setZoom((z) => Math.max(50, z - 25));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const title = target.title || 'معاينة المستند';
  /* متصفح PDF المدمج يقبل #zoom، والصور تُكبَّر بـCSS */
  const frameSrc = kind === 'pdf' ? `${target.url}${target.url.includes('#') ? '' : `#zoom=${zoom}`}` : target.url;

  const printDocument = () => {
    try {
      const frame = frameRef.current;
      frame?.contentWindow?.focus();
      frame?.contentWindow?.print();
    } catch {
      window.open(target.url, '_blank', 'noopener');
    }
  };

  const saveCopy = () => {
    const link = document.createElement('a');
    link.href = target.url;
    link.download = target.title || '';
    link.rel = 'noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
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
            {kind !== 'other' && (
              <div className="zoom">
                <button className="btn ghost small" onClick={() => setZoom((z) => Math.max(50, z - 25))} aria-label="تصغير">
                  −
                </button>
                <span dir="ltr">{zoom}%</span>
                <button className="btn ghost small" onClick={() => setZoom((z) => Math.min(250, z + 25))} aria-label="تكبير">
                  +
                </button>
              </div>
            )}
            <button className="btn primary small" onClick={printDocument}>
              🖨 طباعة المستند
            </button>
            <button className="btn ghost small" onClick={saveCopy}>
              ⤓ حفظ نسخة
            </button>
            <button className="btn doc-viewer-close" onClick={onClose} autoFocus>
              ✕ إغلاق والعودة للملف
            </button>
          </div>
        </header>

        <div className="doc-viewer-body">
          {kind === 'pdf' && (
            <iframe
              ref={frameRef}
              src={frameSrc}
              title={title}
              data-no-translate
              className="doc-viewer-frame"
            />
          )}
          {kind === 'image' && (
            // eslint-disable-next-line jsx-a11y/img-redundant-alt
            <img
              src={target.url}
              alt={title}
              data-no-translate
              style={{ transform: `scale(${zoom / 100})` }}
            />
          )}
          {kind === 'other' && (
            <div className="doc-viewer-other">
              <p className="muted">لا تتوفر معاينة داخلية لهذا النوع من الملفات.</p>
              <div className="row-actions">
                <button className="btn primary" onClick={saveCopy}>
                  ⤓ حفظ نسخة
                </button>
                <a className="btn ghost" href={target.url} target="_blank" rel="noreferrer">
                  فتح في تبويب مستقل
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
