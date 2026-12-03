import { useState, type ReactNode } from 'react';
import { api, fileUrl } from '../lib/api';
import { MINUTE_PAGE_OPTIONS } from '../../shared/minute-pages.js';
import { uploadBatchId, uploadFileKey } from '../../shared/upload-resume.js';

/**
 * أدوات الجلسات على الجوال — تخطيط واحد لقضايا التحكيم والتركات:
 * شريط عدد صفحات المحضر، بطاقة كل جلسة مع طباعة المحضر وعرض الموقّع، ورفع
 * عدة مستندات دفعة واحدة. تبقى الحقول الخاصة بكل وحدة (الطرف، الوارث، نوع
 * المستند…) عند شاشتها عبر `fields`، وتبقى أزرار الأرشفة/الحذف عبر
 * `renderSessionFooter`، فلا يتغير السلوك الظاهر لأي شاشة.
 */

export type MobileSessionRow = {
  id: string;
  minute_no: string;
  session_date?: string | null;
  place?: string | null;
  status?: string | null;
  minutes_file_key?: string | null;
};

type DocumentItem = {
  title: string;
  file_key: string;
  file_name: string;
  mime: string;
  size: number;
};

type DocumentsConfig = {
  /** عنوان داخل النموذج — يُحذف إن لم يُمرَّر */
  title?: string;
  fields: ReactNode;
  endpoint: string;
  buildBody: (items: DocumentItem[]) => unknown;
  canSubmit: boolean;
  submitLabel?: (count: number) => string;
  fileLabel?: string;
  /** عند تمريره يصبح النموذج مطويًا خلف زر بهذا النص */
  collapsibleLabel?: string;
  cancelLabel?: string;
  /** رسالة عند محاولة الحفظ بلا ملفات؛ مع تعطيل الزر يبقى غير قابلة للوصول */
  emptyError?: string;
  /** تعطيل زر الحفظ حين لا ملفات (افتراضي: نعم) */
  disableOnEmpty?: boolean;
  upload?: (file: File, idempotencyKey?: string) => Promise<any>;
  onDone: (count: number) => void | Promise<void>;
  onError: (message: string) => void;
};

export default function MobileSessionTools({
  sessions,
  pages,
  onPagesChange,
  printHref,
  dateText,
  emptyText,
  signedLabel = 'عرض المحضر الموقّع',
  signedVisible,
  renderSessionFooter,
  beforeDocuments,
  documents,
}: {
  sessions: MobileSessionRow[];
  pages: number;
  onPagesChange: (pages: number) => void;
  printHref: (session: MobileSessionRow) => string;
  dateText: (session: MobileSessionRow) => string;
  emptyText: string;
  signedLabel?: string;
  /** شرط إضافي لإظهار رابط المحضر الموقّع (يبقى وجود الملف شرطًا) */
  signedVisible?: (session: MobileSessionRow) => boolean;
  renderSessionFooter?: (session: MobileSessionRow) => ReactNode;
  beforeDocuments?: ReactNode;
  documents?: DocumentsConfig;
}) {
  const [files, setFiles] = useState<File[]>([]);
  /** الملفات التي نجح رفعها — تبقى بعد فشل الشبكة لمتابعة الدفعة */
  const [uploaded, setUploaded] = useState<Record<number, DocumentItem>>({});
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(!documents?.collapsibleLabel);

  const submit = async () => {
    if (!documents || saving) return;
    if (files.length === 0) {
      if (documents.emptyError) documents.onError(documents.emptyError);
      return;
    }
    setSaving(true);
    const done = { ...uploaded };
    try {
      const batchId = uploadBatchId(documents.endpoint, files);
      const upload = documents.upload || api.upload;
      const items: DocumentItem[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        if (!done[i]) {
          const up = await upload(file, uploadFileKey(batchId, i));
          done[i] = {
            title: file.name.replace(/\.[^.]+$/, '') || 'مستند',
            file_key: up.key,
            file_name: file.name,
            mime: up.mime,
            size: up.size,
          };
          setUploaded({ ...done });
        }
        items.push(done[i]);
      }
      await api.post(documents.endpoint, documents.buildBody(items));
      setFiles([]);
      setUploaded({});
      if (documents.collapsibleLabel) setOpen(false);
      await documents.onDone(items.length);
    } catch (e: any) {
      /* فشل من الخادم بعد الإدراج يعني أن ملفات الدفعة نُظّفت، فأعد رفعها.
         انقطاع الشبكة لا يمسحها: الخادم يعيد نفس المفاتيح بـidempotency. */
      if (Number(e?.status) >= 400) setUploaded({});
      const resume = Number(e?.status) >= 400
        ? ' — أعد المحاولة؛ ستُرفع الملفات غير المحفوظة فقط.'
        : Object.keys(done).length
          ? ' — أعد المحاولة لمتابعة الدفعة من حيث توقفت دون رفع الملفات المكتملة مرة أخرى.'
          : '';
      documents.onError(`${e?.message || 'تعذر رفع المستندات'}${resume}`);
    } finally {
      setSaving(false);
    }
  };

  const uploadedCount = Object.keys(uploaded).length;
  const submitText =
    uploadedCount > 0 && !saving
      ? `متابعة الرفع (تم ${uploadedCount} من ${files.length})`
      : documents?.submitLabel
        ? documents.submitLabel(files.length)
        : 'حفظ المستند';

  return (
    <>
      <div className="row-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h5>المحاضر والجلسات ({sessions.length})</h5>
        <label className="small">
          صفحات المحضر{' '}
          <select value={pages} onChange={(e) => onPagesChange(Number(e.target.value))}>
            {MINUTE_PAGE_OPTIONS.map((n: number) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>
      {sessions.length === 0 && <p className="muted small">{emptyText}</p>}
      {sessions.map((s) => (
        <div key={s.id} className="arb-mobile-session">
          <div className="module-head">
            <div>
              <b dir="ltr">{s.minute_no}</b>
              <div className="muted small">{dateText(s)} — {s.place || '—'}</div>
            </div>
            <span className={`pill ${s.status === 'archived_locked' ? 'ok' : 'warn'}`}>
              {s.status === 'archived_locked' ? 'مؤرشف' : 'بانتظار الرفع'}
            </span>
          </div>
          <div className="row-actions">
            <a className="btn ghost small" href={printHref(s)} target="_blank" rel="noreferrer">
              🖨 طباعة المحضر ({pages} صفحات)
            </a>
            {s.minutes_file_key && (signedVisible?.(s) ?? true) && (
              <a className="btn ghost small" href={fileUrl(s.minutes_file_key)} target="_blank" rel="noreferrer">
                {signedLabel}
              </a>
            )}
          </div>
          {renderSessionFooter?.(s)}
        </div>
      ))}

      {beforeDocuments}
      {documents &&
        (documents.collapsibleLabel && !open ? (
          <button className="btn ghost wide" onClick={() => setOpen(true)}>
            {documents.collapsibleLabel}
          </button>
        ) : (
          <div className="arb-mobile-form">
            {documents.title && <h5>{documents.title}</h5>}
            {documents.fields}
            <label className="btn ghost small arb-camera">
              {documents.fileLabel || '📎 اختيار عدة ملفات (سكانر / PDF / صور)'}
              <input
                type="file"
                accept="application/pdf,image/*"
                multiple
                className="hidden-input"
                onChange={(e) => {
                  setFiles(Array.from(e.target.files || []));
                  setUploaded({});
                }}
              />
            </label>
            {files.length > 0 && (
              <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }}>
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`}>{f.name}</li>
                ))}
              </ul>
            )}
            {documents.cancelLabel ? (
              <div className="row-actions">
                <button
                  className="btn primary small"
                  disabled={
                    saving ||
                    !documents.canSubmit ||
                    (documents.disableOnEmpty !== false && files.length === 0)
                  }
                  onClick={submit}
                >
                  {saving ? 'جارٍ الرفع…' : submitText}
                </button>
                <button className="btn ghost small" onClick={() => setOpen(false)}>
                  {documents.cancelLabel}
                </button>
              </div>
            ) : (
              <button
                className="btn primary small"
                disabled={
                  saving ||
                  !documents.canSubmit ||
                  (documents.disableOnEmpty !== false && files.length === 0)
                }
                onClick={submit}
              >
                {saving ? 'جارٍ الرفع…' : submitText}
              </button>
            )}
          </div>
        ))}
    </>
  );
}
