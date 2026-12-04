import { useEffect, useRef, useState } from 'react';

export type PreviewTarget = { url: string; title?: string };

/** اسم تنزيل بامتداد صحيح: من العنوان أو من المسار/MIME */
export function downloadName(title: string | undefined, url: string): string {
  const fromUrl = (() => {
    try {
      return decodeURIComponent(new URL(url, 'http://x').pathname.split('/').pop() || '');
    } catch {
      return '';
    }
  })();
  const urlExt = (fromUrl.match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase();
  const clean = String(title || fromUrl || 'مستند').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'مستند';
  if (/\.(pdf|png|jpe?g|gif|webp|bmp|svg)$/i.test(clean)) return clean;
  return `${clean}${urlExt ? `.${urlExt}` : ''}`;
}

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

  /**
   * الطباعة: الطباعة من داخل إطار PDF ممنوعة في كثير من المتصفحات (وتُفشَل
   * صامتة في Electron). لذلك نجرّب أولًا الطباعة الأصلية عبر جسر سطح المكتب،
   * ثم نفتح المستند في تبويب مخصص للطباعة (/viewer.html?print=1) يطبع نفسه
   * بعد تحميله، ثم نرجع لطباعة الإطار كخيار أخير إن مُنع التبويب.
   */
  const printDocument = async () => {
    const desktop = (window as any).whbDesktop;
    if (typeof desktop?.printDocument === 'function') {
      try {
        const result = await desktop.printDocument(target.url);
        /* الإلغاء من المستخدم ليس فشلًا — لا نفتح تبويبًا إضافيًا */
        if (result?.ok !== false || result?.reason === 'cancelled') return;
      } catch {
        /* نكمل إلى تبويب الطباعة */
      }
    }
    const printUrl = new URL('/viewer.html', window.location.origin);
    printUrl.searchParams.set('url', target.url);
    if (target.title) printUrl.searchParams.set('title', target.title);
    printUrl.searchParams.set('print', '1');
    const tab = window.open(printUrl.toString(), '_blank', 'noopener');
    if (tab) return;
    try {
      const frame = frameRef.current;
      frame?.contentWindow?.focus();
      frame?.contentWindow?.print();
    } catch {
      window.open(target.url, '_blank', 'noopener');
    }
  };

  /**
   * الحفظ: ننزّل بايتات الملف ونحفظها باسمه الحقيقي (مع الامتداد).
   * رابط <a download> وحده قد يُهمَل إذا جاء Content-Disposition: inline،
   * أو يفتح الملف بدل تنزيله في Electron؛ لذلك نجلب الملف إلى Blob أولًا.
   */
  const saveCopy = async () => {
    const fileName = downloadName(target.title, target.url);
    try {
      const response = await fetch(target.url, { credentials: 'include' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = fileName;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch {
      /* شبكة/مصادقة: نرجع إلى الرابط المباشر بدل إفشال الزر */
      const link = document.createElement('a');
      link.href = target.url;
      link.download = fileName;
      link.rel = 'noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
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
