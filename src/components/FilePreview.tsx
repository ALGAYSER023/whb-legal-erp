import { fileUrl } from '../lib/api';
import DocumentPreviewModal from './DocumentPreviewModal';

export function previewKind(mime?: string | null, name?: string | null) {
  const type = String(mime || '').toLowerCase();
  const ext = String(name || '').toLowerCase().split('.').pop() || '';
  if (type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(ext)) return 'image';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  return 'other';
}

/**
 * معاينة داخلية فورية للصور وملفات PDF دون مغادرة النظام.
 * بقيت هذه الواجهة للتوافق مع الشاشات القائمة، وتستخدم العارض المدمج الموحّد.
 */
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
  const url = fileUrl(fileKey);
  const kind = previewKind(mime, fileName);
  return (
    <DocumentPreviewModal
      target={{ url, title: String(title || fileName || 'معاينة الملف') }}
      kindHint={kind === 'other' ? undefined : kind}
      onClose={onClose}
    />
  );
}
