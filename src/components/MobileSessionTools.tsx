import { useRef, useState, type ReactNode } from 'react';
import { api, fileUrl } from '../lib/api';
import { MINUTE_PAGE_OPTIONS } from '../../shared/minute-pages.js';
import MinuteLetterheadSelect from './MinuteLetterheadSelect';
import { isOfficialMinuteLetterhead } from '../../shared/minute-letterheads.js';
import MinutePrintPreview from './MinutePrintPreview';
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
  minutes_file_name?: string | null;
  /** 1 = النسخة الموقّعة ورقة ممسوحة بلا بصمة QR */
  minutes_paper_only?: number | null;
  /** ترويسة المحضر المحفوظة مع الجلسة */
  minute_letterhead?: string | null;
  /** بيانات القالب الرسمي (المحكمة/القاضي/الأعضاء) المحفوظة مع الجلسة */
  minute_court?: string | null;
  minute_judge?: string | null;
  minute_members?: string | null;
};

type DocumentItem = {
  title: string;
  file_key: string;
  file_name: string;
  mime: string;
  size: number;
};

type NewSessionResult = {
  /** ينشئ الجلسة على الخادم؛ true يعني النجاح فتُصفَّر الحقول المشتركة */
  ok: boolean;
  /** رابط محضر الجلسة الجديدة — يُعرض زرًا داخل الصفحة لا نافذة منبثقة */
  url?: string;
  /** نص الإشعار وزر الفتح، مثل «محضر MIN-12 جاهز للطباعة» */
  label?: string;
};

type NewSessionConfig = {
  create: (form: { session_date: string; session_time: string; place: string }) => Promise<NewSessionResult>;
  /** false عند نقص وثيقة أو قفل الملف — تعطيل الزر قبل الطلب */
  canCreate: boolean;
  blockedReason?: string;
  title?: string;
  hint?: ReactNode;
  submitLabel?: string;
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

/**
 * وثيقة إلزامية لإنشاء الجلسة (اتفاق التحكيم / إثبات صفة الورثة): تُرفع من
 * الهاتف مباشرة فتُربط بالملف، بدل انتظار نسخة المكتب.
 */
type RequiredDocConfig = {
  title: string;
  hint?: ReactNode;
  /** true عندما تكون الوثيقة مؤرشفة في الملف */
  uploaded: boolean;
  fileName?: string | null;
  /** يرفع الملف ويربطه بالملف؛ false عند الفشل (الرسالة تظهر في الشاشة) */
  upload: (file: File) => Promise<boolean>;
  fileLabel?: string;
  uploadLabel?: string;
};

export default function MobileSessionTools({
  sessions,
  pages,
  onPagesChange,
  letterhead,
  onLetterheadChange,
  printHref,
  updateLetterhead,
  updateOfficialData,
  dateText,
  emptyText,
  signedLabel = 'عرض المحضر الموقّع',
  signedVisible,
  renderSessionFooter,
  requiredDoc,
  newSession,
  beforeDocuments,
  documents,
}: {
  sessions: MobileSessionRow[];
  pages: number;
  onPagesChange: (pages: number) => void;
  letterhead: string;
  onLetterheadChange: (letterhead: string) => void;
  printHref: (session: MobileSessionRow) => string;
  /** يحفظ ترويسة المحضر لمسودة الجلسة فور اختيارها */
  updateLetterhead?: (session: MobileSessionRow, letterhead: string) => void | Promise<void>;
  /** يحفظ بيانات الترويسة الرسمية (المحكمة/القاضي/الأعضاء) للمسودة */
  updateOfficialData?: (
    session: MobileSessionRow,
    data: { minute_court: string; minute_judge: string; minute_members: string }
  ) => void | Promise<void>;
  dateText: (session: MobileSessionRow) => string;
  emptyText: string;
  signedLabel?: string;
  /** شرط إضافي لإظهار رابط المحضر الموقّع (يبقى وجود الملف شرطًا) */
  signedVisible?: (session: MobileSessionRow) => boolean;
  renderSessionFooter?: (session: MobileSessionRow) => ReactNode;
  /** بطاقة رفع الوثيقة الإلزامية — تُعرَض أعلى نموذج إنشاء الجلسة */
  requiredDoc?: RequiredDocConfig;
  /** نموذج إنشاء جلسة/محضر جديد — يُعرَض أعلى قائمة المحاضر */
  newSession?: NewSessionConfig;
  beforeDocuments?: ReactNode;
  documents?: DocumentsConfig;
}) {
  const today = () => new Date().toISOString().slice(0, 10);
  const [draft, setDraft] = useState({ session_date: today(), session_time: '', place: '' });
  const [creating, setCreating] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  /** الملفات التي نجح رفعها — تبقى بعد فشل الشبكة لمتابعة الدفعة */
  const [uploaded, setUploaded] = useState<Record<number, DocumentItem>>({});
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(!documents?.collapsibleLabel);
  /** آخر جلسة أُنشئت — يبقى زر فتح محضرها ظاهرًا في الصفحة */
  const [created, setCreated] = useState<{ url?: string; label: string } | null>(null);
  const [preview, setPreview] = useState<{ path: string; title: string } | null>(null);
  const [docFile, setDocFile] = useState<File | undefined>();
  const [docBusy, setDocBusy] = useState(false);
  const docInput = useRef<HTMLInputElement>(null);

  const createBlocked = !newSession?.canCreate || Boolean(newSession?.blockedReason);

  /** رابط الطباعة قد يكون مطلقًا (خادم المكتب) — نستخرج مسار API لجلب HTML بالرمز */
  const apiPath = (url: string) => {
    try {
      const parsed = new URL(url, window.location.href);
      return `${parsed.pathname.replace(/^\/api/, '')}${parsed.search}`;
    } catch {
      return url;
    }
  };

  const createSession = async () => {
    if (!newSession || creating || createBlocked) return;
    /* لا نافذة مسبقة: في WebView لا تُفتح نافذة ثانية بموثوقية، وفتح المحضر
       يتم من زر داخل الصفحة (رابط عادي) فلا يحجبه مانع النوافذ. */
    setCreating(true);
    setCreated(null);
    try {
      const res = await newSession.create(draft);
      if (!res?.ok) return;
      setDraft({ session_date: today(), session_time: '', place: '' });
      if (res.url) setCreated({ url: res.url, label: res.label || 'المحضر جاهز للطباعة' });
    } finally {
      setCreating(false);
    }
  };

  const uploadDoc = async () => {
    if (!requiredDoc || !docFile || docBusy) return;
    setDocBusy(true);
    try {
      const done = await requiredDoc.upload(docFile);
      if (done) {
        setDocFile(undefined);
        if (docInput.current) docInput.current.value = '';
      }
    } finally {
      setDocBusy(false);
    }
  };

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
      /* رفع متوازٍ (ملفان) مع إعادة المحاولة من حيث توقفت الدفعة */
      const pending = files.map((_, i) => i).filter((i) => !done[i]);
      let cursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(2, pending.length) }, async () => {
          for (;;) {
            const index = cursor;
            cursor += 1;
            const i = pending[index];
            if (i === undefined) return;
            const file = files[i];
            const up = await upload(file, uploadFileKey(batchId, i));
            done[i] = {
              title: String(up?.name || file.name).replace(/\.[^.]+$/, '') || 'مستند',
              file_key: up.key,
              file_name: up?.name || file.name,
              mime: up.mime,
              size: up.size,
            };
            setUploaded({ ...done });
          }
        })
      );
      const items: DocumentItem[] = files.map((_, i) => done[i]).filter(Boolean);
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
      {requiredDoc && (
        <div className="arb-mobile-form">
          <h5>{requiredDoc.title}</h5>
          {requiredDoc.hint && <p className="muted small">{requiredDoc.hint}</p>}
          <p className={requiredDoc.uploaded ? 'ok small' : 'arb-warn small'}>
            {requiredDoc.uploaded
              ? `✓ مؤرشفة${requiredDoc.fileName ? `: ${requiredDoc.fileName}` : ''} — يمكن إنشاء الجلسات`
              : '🔒 لم تُرفع بعد — إنشاء الجلسة معطّل حتى ترفعها.'}
          </p>
          <label className="btn ghost small arb-camera">
            {requiredDoc.fileLabel || '📷 تصوير/اختيار الوثيقة (PDF أو صور)'}
            <input
              ref={docInput}
              type="file"
              accept="application/pdf,image/*"
              className="hidden-input"
              disabled={docBusy}
              onChange={(e) => setDocFile(e.target.files?.[0])}
            />
          </label>
          {docFile && <span className="small">✓ {docFile.name}</span>}
          <button className="btn primary small" disabled={docBusy || !docFile} onClick={uploadDoc}>
            {docBusy ? 'جارٍ الرفع…' : requiredDoc.uploadLabel || 'رفع الوثيقة وربطها بالملف'}
          </button>
        </div>
      )}
      {newSession && (
        <div className="arb-mobile-form">
          <h5>{newSession.title || 'إنشاء جلسة جديدة ومحضرها'}</h5>
          {newSession.hint && <p className="muted small">{newSession.hint}</p>}
          <div className="form-grid">
            <label>
              تاريخ الجلسة
              <input
                type="date"
                value={draft.session_date}
                disabled={creating || createBlocked}
                onChange={(e) => setDraft({ ...draft, session_date: e.target.value })}
              />
            </label>
            <label>
              الوقت
              <input
                type="time"
                value={draft.session_time}
                disabled={creating || createBlocked}
                onChange={(e) => setDraft({ ...draft, session_time: e.target.value })}
              />
            </label>
            <label className="span-2">
              مكان الانعقاد
              <input
                value={draft.place}
                disabled={creating || createBlocked}
                placeholder="مقر المكتب أو مكان الجلسة"
                onChange={(e) => setDraft({ ...draft, place: e.target.value })}
              />
            </label>
          </div>
          {newSession.blockedReason && <p className="arb-warn small">🔒 {newSession.blockedReason}</p>}
          <button className="btn primary small" disabled={creating || createBlocked} onClick={createSession}>
            {creating ? 'جارٍ إنشاء الجلسة…' : newSession.submitLabel || '＋ إنشاء الجلسة'}
          </button>
        </div>
      )}
      {created && (
        <div className="ok small arb-minute-link">
          <span>{created.label}</span>
          {created.url && (
            <button
              className="btn ghost small"
              onClick={() => setPreview({ path: apiPath(created.url!), title: created.label })}
            >
              🖨 فتح المحضر
            </button>
          )}
          <button className="btn ghost small" onClick={() => setCreated(null)}>إخفاء</button>
        </div>
      )}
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
        <MinuteLetterheadSelect value={letterhead} onChange={onLetterheadChange} />
      </div>
      {sessions.length === 0 && <p className="muted small">{emptyText}</p>}
      {sessions.map((s) => (
        <div key={s.id} className="arb-mobile-session">
          <div className="module-head">
            <div>
              <b dir="ltr">{s.minute_no}</b>
              <div className="muted small">{dateText(s)} — {s.place || '—'}</div>
            </div>
            <div className="row-actions">
              <span className={`pill ${s.status === 'archived_locked' ? 'ok' : 'warn'}`}>
                {s.status === 'archived_locked' ? 'مؤرشف' : 'بانتظار الرفع'}
              </span>
              {s.minutes_paper_only ? (
                <span className="pill" title="النسخة المرفوعة ورقة مكتوبة بخط اليد ومصوّرة بالسكانر، بلا بصمة QR مقروءة">
                  نسخة ورقية بلا بصمة
                </span>
              ) : null}
            </div>
          </div>
          {updateLetterhead && s.status !== 'archived_locked' && (
            <MinuteLetterheadSelect
              value={s.minute_letterhead || 'office'}
              onChange={(value) => updateLetterhead(s, value)}
              label="قالب طباعة المسودة"
            />
          )}
          {updateOfficialData &&
            s.status !== 'archived_locked' &&
            isOfficialMinuteLetterhead(s.minute_letterhead || letterhead) && (
              <OfficialMinuteFields session={s} onSave={(data) => updateOfficialData(s, data)} />
            )}
          <div className="row-actions">
            <button
              className="btn ghost small"
              onClick={() => setPreview({ path: apiPath(printHref(s)), title: `محضر الجلسة ${s.minute_no}` })}
            >
              🖨 طباعة المحضر ({pages} صفحات)
            </button>
            {s.minutes_file_key && (signedVisible?.(s) ?? true) && (
              <a className="btn ghost small" href={fileUrl(s.minutes_file_key)} target="_blank" rel="noreferrer">
                {signedLabel}
                {s.minutes_file_name ? <span className="muted small"> — {s.minutes_file_name}</span> : null}
              </a>
            )}
          </div>
          {renderSessionFooter?.(s)}
        </div>
      ))}

      {preview && (
        <MinutePrintPreview
          path={preview.path}
          title={preview.title}
          onClose={() => setPreview(null)}
        />
      )}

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

/** حقول الترويسة الرسمية على الجوال: المحكمة والقاضي والأعضاء تُحفظ مع المسودة */
function OfficialMinuteFields({
  session,
  onSave,
}: {
  session: MobileSessionRow;
  onSave: (data: { minute_court: string; minute_judge: string; minute_members: string }) => void | Promise<void>;
}) {
  const [court, setCourt] = useState(String(session.minute_court || ''));
  const [judge, setJudge] = useState(String(session.minute_judge || ''));
  const [members, setMembers] = useState(String(session.minute_members || ''));
  const [saving, setSaving] = useState(false);
  return (
    <div className="stack-sm" style={{ marginTop: 6 }}>
      <label className="small">
        المحكمة
        <input value={court} onChange={(e) => setCourt(e.target.value)} placeholder="محكمة استئناف ..." />
      </label>
      <label className="small">
        القاضي
        <input value={judge} onChange={(e) => setJudge(e.target.value)} />
      </label>
      <label className="small">
        الأعضاء
        <input value={members} onChange={(e) => setMembers(e.target.value)} />
      </label>
      <button
        className="btn ghost small"
        disabled={saving}
        onClick={async () => {
          setSaving(true);
          try {
            await onSave({ minute_court: court.trim(), minute_judge: judge.trim(), minute_members: members.trim() });
          } finally {
            setSaving(false);
          }
        }}
      >
        {saving ? 'جارٍ الحفظ…' : 'حفظ بيانات الترويسة الرسمية'}
      </button>
    </div>
  );
}
