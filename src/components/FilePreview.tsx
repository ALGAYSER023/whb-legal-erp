import { fileUrl } from '../lib/api';

export function previewKind(mime?: string | null, name?: string | null) {
  const type = String(mime || '').toLowerCase();
  const ext = String(name || '').toLowerCase().split('.').pop() || '';
  if (type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(ext)) return 'image';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  return 'other';
}

/** معاينة داخلية فورية للصور وملفات PDF دون مغادرة النظام */
export default function FilePreview({
  fileKey,
  fileName,
  mime,
  title,
  onClose,
}: {
  fileKey: string;
  fileName?: string | null;
  mime?: string | null;
  title?: string | null;
  onClose: () => void;
}) {
  const kind = previewKind(mime, fileName);
  const src = fileUrl(fileKey);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal preview-modal" onClick={(e) => e.stopPropagation()}>
        <header className="module-head">
          <h3 data-no-translate={Boolean(title || fileName)}>{title || fileName || 'معاينة الملف'}</h3>
          <div className="module-tools">
            <a className="btn ghost small" href={src} target="_blank" rel="noreferrer">
              فتح في تبويب
            </a>
            <button className="btn small" onClick={onClose}>
              إغلاق
            </button>
          </div>
        </header>
        {kind === 'image' && <img className="preview-image" src={src} alt={title || fileName || 'معاينة'} data-no-translate />}
        {kind === 'pdf' && <iframe className="preview-frame" src={src} title={title || fileName || 'PDF'} data-no-translate />}
        {kind === 'other' && (
          <div className="preview-other">
            <p className="muted">لا تتوفر معاينة داخلية لهذا النوع من الملفات.</p>
            <a className="btn primary small" href={src} target="_blank" rel="noreferrer">
              تنزيل / فتح الملف
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
