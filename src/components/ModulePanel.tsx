import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, fileUrl, fmtDate, uiLocale } from '../lib/api';
import { MODULES } from '../../shared/modules.js';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import FilePreview, { previewKind } from './FilePreview';
import { AttachmentField, AttachmentsDialog, type PickedFile } from './AttachmentField';
import CaseForm from './CaseForm';
import CaseFeesDialog from './CaseFeesDialog';
import ClientForm from './ClientForm';

const STAFF_ROLE: Record<string, string> = {
  admin: 'مدير المكتب',
  lawyer: 'محامٍ',
  trainee: 'متدرب',
  clerk: 'أمين سر',
  accountant: 'محاسب',
  divider: 'عدل قسمة',
  surveyor: 'مهندس مساح',
  appraiser: 'مهندس مثمّن',
};

type Props = {
  moduleKey: string;
  title?: string;
  fixed?: Record<string, string>;
  compact?: boolean;
  onChanged?: () => void;
  /** فتح ملف تفصيلي للسجل — يُظهر زر «فتح الملف» في كل صف */
  onOpen?: (row: any) => void;
  openLabel?: string;
};

/** حقول طويلة لا تُعرض داخل الجدول المختصر */
const HIDDEN_IN_TABLE = new Set([
  'notes',
  'address',
  'summary',
  'outcome',
  'next_action',
  'file_key',
  'file_name',
  'mime',
  'tags',
  'description',
  'judgment_summary',
  'required_action',
  'prev_decision',
  'office_commitments',
  'opponent_commitments',
  'manager_instructions',
  'urgent_note',
  'text',
  'guardian_phone',
  'prior_actions',
  'police_report_no',
  'prosecution_case_no',
  'poa_file_key',
  'poa_file_name',
  'poa_file_mime',
  'poa_file_size',
]);

/** نماذج تحتاج رفع أوليات ومستندات مباشرة مع الحفظ */
const ATTACH: Record<string, { label: string; hint: string; categories: string[] }> = {
  cases: {
    label: 'أوليات ومستندات القضية',
    hint: 'ارفع عريضة الدعوى، الوكالة، المستندات المؤيدة والصور — تُحفظ في المخزن وتُربط بالقضية والأرشيف تلقائيًا',
    categories: ['أوليات', 'لائحة', 'مذكرة', 'عقد', 'حكم', 'محضر', 'وكالة', 'إثبات', 'صورة', 'مراسلة', 'أخرى'],
  },
  clients: {
    label: 'صورة الوكالة والهوية وأوليات الموكل',
    hint: 'ارفع صورة الوكالة، الهوية/السجل، وأوليات الموكل — تُحفظ في المخزن وتُربط بملف الموكل',
    categories: ['وكالة', 'هوية', 'أوليات', 'عقد', 'توكيل', 'أخرى'],
  },
};

/** حقول الأتعاب لا تُعرض لغير المدير/المحاسب */
const CASE_FEE_FIELDS = new Set(['fee_total', 'fee_paid', 'fee_mode', 'fee_stage', 'fee_currency', 'session_fee']);

const optValue = (o: any) => (Array.isArray(o) ? o[0] : o);
const optText = (o: any) => (Array.isArray(o) ? o[1] : o);

export function optionText(extra: any, value: any) {
  if (!Array.isArray(extra)) return value ?? '—';
  for (const o of extra) {
    if (String(optValue(o)) === String(value)) return optText(o);
  }
  return value ?? '—';
}

export function refLabel(r: any) {
  if (!r) return '—';
  return (
    r.name ||
    r.full_name ||
    r.subject ||
    r.case_number ||
    r.deceased_name ||
    r.ref ||
    r.title ||
    r.username ||
    r.id
  );
}

export default function ModulePanel({ moduleKey, title, fixed = {}, compact, onChanged, onOpen, openLabel }: Props) {
  const def: any = (MODULES as any)[moduleKey];
  const { perms } = useAuth();
  const { language, t } = useI18n();
  const recordCount = (n: number) =>
    language === 'en' ? `${n} ${n === 1 ? 'record' : 'records'}` : `${n} سجل`;
  // التعديل النهائي منفصل عن الحذف؛ المتدرب يضيف مسودات فقط
  const canEdit = perms?.canEdit !== false;
  const canCreate = canEdit || moduleKey === 'documents';
  const showFinance = Boolean(perms?.modules?.includes('finance'));
  const visibleFields = useMemo(
    () =>
      Object.entries(def.fields).filter(
        ([key]) => !(moduleKey === 'cases' && !showFinance && CASE_FEE_FIELDS.has(key))
      ),
    [def, moduleKey, showFinance]
  );
  const [items, setItems] = useState<any[]>([]);
  const [refs, setRefs] = useState<Record<string, any[]>>({});
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const PAGE_SIZE = 50;
  const [editing, setEditing] = useState<any | null>(null);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  /* فتح قضية جديدة تلقائيًا بعد حفظ موكل: /cases?new=1&client=… */
  useEffect(() => {
    if (moduleKey !== 'cases') return;
    if (searchParams.get('new') !== '1') return;
    setEditing({ client_id: searchParams.get('client') || '' });
    navigate('/cases', { replace: true });
  }, [moduleKey, searchParams, navigate]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<any | null>(null);
  const [docsFor, setDocsFor] = useState<any | null>(null);
  const [draftFor, setDraftFor] = useState<any | null>(null);
  const [feesFor, setFeesFor] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      params.set('page', String(page));
      params.set('limit', String(PAGE_SIZE));
      const res = await api.get(`/${moduleKey}?${params.toString()}`);
      setItems(res.items || []);
      setTotal(Number(res.total) || 0);
      setPages(Number(res.pages) || 1);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, [moduleKey, q, page]);

  useEffect(() => {
    setPage(1);
  }, [q, moduleKey]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const refModules: string[] = Object.values(def.fields)
      .filter((f: any) => f[0] === 'ref')
      .map((f: any) => f[2]);
    for (const m of Array.from(new Set(refModules))) {
      const path = m === 'staff' ? '/staff-list' : `/${m}?limit=100`;
      api
        .get(path)
        .then((res) => setRefs((r) => ({ ...r, [m]: res.items || [] })))
        .catch(() => {});
    }
  }, [def]);

  const columns = useMemo(
    () =>
      visibleFields
        .filter(([k]: any) => !HIDDEN_IN_TABLE.has(k) && (def.fields as any)[k][0] !== 'password')
        .slice(0, 7),
    [visibleFields, def]
  );

  const label = (m: string, id: string | null) => {
    if (!id) return '—';
    const list = refs[m] || [];
    return refLabel(list.find((x: any) => x.id === id));
  };

  const save = async (values: Record<string, any>, attachments: PickedFile[] = []) => {
    setBusy(true);
    setError('');
    try {
      const body = { ...fixed, ...values };
      let recordId: string | null = editing?.id || null;
      if (recordId) await api.patch(`/${moduleKey}/${recordId}`, body);
      else {
        const created = await api.post(`/${moduleKey}`, body);
        recordId = created?.item?.id || null;
      }
      if (recordId && attachments.length) {
        await api.post(`/${moduleKey}/${recordId}/attachments`, { files: attachments });
      }
      setEditing(null);
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  /* رفع محضر الجلسة من اللابتوب أو الجوال — للمحامي والمتدرب والسكرتير */
  const uploadHearingMinutes = async (row: any, file: File) => {
    if (file.size > 25 * 1024 * 1024) {
      setError('الحد الأقصى للمحضر 25 ميجابايت — اضغط الملف أو صوّر صفحاته.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      await api.postForm(`/hearings/${row.id}/minutes`, form);
      await load();
    } catch (e: any) {
      setError(e?.message || 'تعذر رفع المحضر');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm('تأكيد حذف السجل نهائيًا؟')) return;
    try {
      await api.del(`/${moduleKey}/${id}`);
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <section className={`card module${compact ? ' compact' : ''}`}>
      <header className="module-head">
        <h3>
          {title || t(def.label)} <span className="muted small">({recordCount(total)})</span>
        </h3>
        <div className="module-tools">
          <input className="search" placeholder="بحث…" value={q} onChange={(e) => setQ(e.target.value)} />
          {canCreate && (
            <button className="btn primary small" onClick={() => setEditing({})}>
              + {def.singular}
            </button>
          )}
        </div>
      </header>

      {error && <div className="alert">{error}</div>}

      {total > PAGE_SIZE && (
        <div className="pager">
          <button className="btn ghost small" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            السابق
          </button>
          <span className="muted small">
            {language === 'en' ? `Page ${page} of ${pages} · ${recordCount(total)}` : `صفحة ${page} من ${pages} · ${total} سجل`}
          </span>
          <button
            className="btn ghost small"
            disabled={page >= pages}
            onClick={() => setPage((p) => Math.min(pages, p + 1))}
          >
            التالي
          </button>
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map(([k, f]: any) => (
                <th key={k}>{f[1]}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="muted center">
                  لا توجد سجلات بعد.
                </td>
              </tr>
            )}
            {items.map((row) => (
              <tr key={row.id}>
                {columns.map(([k, f]: any) => (
                  <td key={k} data-no-translate={f[0] !== 'select' ? true : undefined}>
                    {f[0] === 'ref'
                      ? label(f[2], row[k])
                      : f[0] === 'date'
                        ? fmtDate(row[k])
                        : f[0] === 'number'
                          ? new Intl.NumberFormat(uiLocale()).format(Number(row[k] || 0))
                          : f[0] === 'select'
                            ? optionText(f[2], row[k])
                            : (row[k] ?? '—')}
                  </td>
                ))}
                <td className="actions">
                  {onOpen && (
                    <button className="btn primary small" onClick={() => onOpen(row)}>
                      {openLabel || 'فتح الملف'}
                    </button>
                  )}
                  {moduleKey === 'cases' && !canEdit && (
                    <button className="btn ghost small" onClick={() => setDraftFor(row)}>
                      رفع مسودة
                    </button>
                  )}
                  {moduleKey === 'cases' && showFinance && (
                    <button className="btn ghost small" onClick={() => setFeesFor(row)}>
                      الأتعاب
                    </button>
                  )}
                  {ATTACH[moduleKey] && (
                    <button className="btn ghost small" onClick={() => setDocsFor(row)}>
                      مستندات
                    </button>
                  )}
                  {moduleKey === 'hearings' && (
                    <>
                      {row.minutes_key && (
                        <span
                          className="pill"
                          title={
                            row.minutes_uploader_name
                              ? `رُفع بواسطة: ${row.minutes_uploader_name}${row.minutes_uploader_role ? ` — ${STAFF_ROLE[row.minutes_uploader_role] || row.minutes_uploader_role}` : ''} — ${row.minutes_uploaded_at || ''}`
                              : 'محضر مرفوع'
                          }
                        >
                          محضر ✓
                        </span>
                      )}
                      <label className="btn ghost small poa-camera-btn" title="صوّر المحضر أو ارفع ملفه">
                        {row.minutes_key ? 'استبدال المحضر' : 'رفع المحضر'}
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          capture="environment"
                          className="hidden-input"
                          disabled={busy}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) uploadHearingMinutes(row, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {row.minutes_key && (
                        <a className="link small" href={fileUrl(row.minutes_key)} target="_blank" rel="noreferrer">
                          المحضر
                        </a>
                      )}
                    </>
                  )}
                  {row.file_key && (
                    <button className="btn ghost small" onClick={() => setPreview(row)}>
                      {previewKind(row.mime || row.file_mime, row.file_name) === 'image' ? 'معاينة' : 'عرض'}
                    </button>
                  )}
                  {canEdit && (
                    <button className="btn ghost small" onClick={() => setEditing(row)}>
                      تعديل
                    </button>
                  )}
                  {perms?.canDelete && (
                    <button className="btn danger small" onClick={() => remove(row.id)}>
                      حذف
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview && preview.file_key && (
        <FilePreview
          fileKey={preview.file_key}
          fileName={preview.file_name || preview.title}
          mime={preview.mime || preview.file_mime}
          title={preview.title || preview.file_name}
          onClose={() => setPreview(null)}
        />
      )}

      {feesFor && (
        <CaseFeesDialog caseRow={feesFor} onClose={() => setFeesFor(null)} onChanged={() => load()} />
      )}

      {docsFor && ATTACH[moduleKey] && (
        <AttachmentsDialog
          title={`${ATTACH[moduleKey].label} — ${refLabel(docsFor)}`}
          endpoint={`/${moduleKey}/${docsFor.id}/attachments`}
          onClose={() => setDocsFor(null)}
        />
      )}

      {draftFor && (
        <DraftUploadDialog
          caseRow={draftFor}
          onClose={() => setDraftFor(null)}
          onDone={() => {
            setDraftFor(null);
            load();
            onChanged?.();
          }}
        />
      )}

      {editing && moduleKey === 'cases' && (
        <CaseForm
          initial={editing}
          def={def}
          fields={Object.fromEntries(visibleFields) as any}
          showFinance={showFinance}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
            onChanged?.();
          }}
        />
      )}

      {editing && moduleKey === 'clients' && (
        <ClientForm
          initial={editing}
          fields={Object.fromEntries(visibleFields) as any}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
            onChanged?.();
          }}
        />
      )}

      {editing && moduleKey !== 'cases' && moduleKey !== 'clients' && (
        <FormDialog
          moduleKey={moduleKey}
          def={def}
          fields={Object.fromEntries(visibleFields) as any}
          refs={refs}
          initial={editing}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={save}
        />
      )}
    </section>
  );
}

/** رفع مسودة مرفق مستقلة للمتدرب — لا تفتح نموذج التعديل النهائي */
function DraftUploadDialog({
  caseRow,
  onClose,
  onDone,
}: {
  caseRow: any;
  onClose: () => void;
  onDone: () => void;
}) {
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!files.length) {
      setError('اختر ملفًا واحدًا على الأقل لرفعه كمسودة');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post(`/cases/${caseRow.id}/attachments`, { files });
      onDone();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>رفع مسودة مرفق — {refLabel(caseRow)}</h3>
        <p className="muted small">
          تُحفظ المسودة في ملف القضية والأرشيف بحالة «قيد المراجعة» حتى يعتمدها المحامي المسؤول.
        </p>
        {error && <div className="alert">{error}</div>}
        <AttachmentField
          label={ATTACH.cases.label}
          hint="PDF أو صور — حتى 20 ملفًا، والحد 25 ميجابايت للملف"
          categories={ATTACH.cases.categories}
          files={files}
          onChange={setFiles}
        />
        <footer className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn primary" disabled={busy || files.length === 0}>
            {busy ? 'جارٍ رفع المسودة…' : 'رفع المسودة'}
          </button>
        </footer>
      </form>
    </div>
  );
}

function FormDialog({
  moduleKey,
  def,
  fields,
  refs,
  initial,
  busy,
  onCancel,
  onSave,
}: {
  moduleKey: string;
  def: any;
  fields: Record<string, any>;
  refs: Record<string, any[]>;
  initial: any;
  busy: boolean;
  onCancel: () => void;
  onSave: (v: Record<string, any>, files: PickedFile[]) => void;
}) {
  const [values, setValues] = useState<Record<string, any>>(() => {
    const v: Record<string, any> = {};
    for (const k of Object.keys(fields)) v[k] = initial[k] ?? '';
    return v;
  });
  const [attachments, setAttachments] = useState<PickedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [autoNumber, setAutoNumber] = useState<{ archive_no: string; barcode: string } | null>(null);

  // رقم الأرشيف يُولَّد في الخادم بتسلسل سنوي — نعرضه هنا ونملأ الحقلين قبل الحفظ
  useEffect(() => {
    if (moduleKey !== 'archive' || initial.id) {
      setAutoNumber(null);
      return;
    }
    let active = true;
    api
      .get('/archive/number-preview')
      .then((res) => {
        if (!active) return;
        setAutoNumber(res);
        setValues((s) => ({
          ...s,
          archive_no: s.archive_no || res.archive_no || '',
          barcode: s.barcode || res.barcode || '',
        }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [moduleKey, initial.id]);
  const [error, setError] = useState('');
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [conflictChecked, setConflictChecked] = useState(false);
  const [conflictError, setConflictError] = useState('');
  const [conflictRetry, setConflictRetry] = useState(0);

  const set = (k: string, v: any) => setValues((s) => ({ ...s, [k]: v }));

  /* فحص تعارض المصالح: الخصم موكل حالي/سابق، أو الموكل خصم في قضية سابقة */
  useEffect(() => {
    if (moduleKey !== 'cases') return;
    const name = String(values.opponent_name || '').trim();
    const clientId = String(values.client_id || '');
    if (name.length < 3 && !clientId) {
      setConflicts([]);
      setConflictChecked(false);
      setConflictError('');
      return;
    }
    setConflictError('');
    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (name.length >= 3) params.set('name', name);
      if (clientId) params.set('client_id', clientId);
      api
        .get(`/conflicts?${params.toString()}`)
        .then((res) => {
          setConflicts(res.matches || []);
          setConflictChecked(Boolean(res.checked));
        })
        .catch((e: any) => {
          // فشل الفحص لا يجب أن يمرّ صامتًا — يُعرض تنبيه واضح مع إعادة المحاولة
          setConflicts([]);
          setConflictChecked(false);
          setConflictError(
            e?.message
              ? `تعذر فحص تعارض المصالح: ${e.message}`
              : 'تعذر فحص تعارض المصالح — تحقق من اتصال الخادم المحلي ثم أعد المحاولة.'
          );
        });
    }, 450);
    return () => clearTimeout(timer);
  }, [moduleKey, values.opponent_name, values.client_id, conflictRetry]);

  const upload = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      const res = await api.upload(file);
      setValues((s) => ({
        ...s,
        file_key: res.key,
        file_name: res.name,
        mime: res.mime,
        size: res.size,
        title: s.title || res.name.replace(/\.[^.]+$/, ''),
      }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="modal-back" onClick={onCancel}>
      <form
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSave(values, attachments);
        }}
      >
        <h3>{initial.id ? `تعديل ${def.singular}` : `إضافة ${def.singular}`}</h3>
        {moduleKey === 'archive' && !initial.id && (
          <div className="ok small">
            {autoNumber ? (
              <>
                رقم الأرشيف التالي: <strong dir="ltr">{autoNumber.archive_no}</strong> — الباركود{' '}
                <span dir="ltr">{autoNumber.barcode}</span> (يُحفظ تلقائيًا، ويمكن تعديله قبل الحفظ)
              </>
            ) : (
              'جارٍ توليد رقم الأرشيف…'
            )}
          </div>
        )}
        {error && <div className="alert">{error}</div>}
        {moduleKey === 'cases' && conflicts.length > 0 && (
          <div className="conflict-box">
            <strong>⚠ فحص تعارض المصالح</strong>
            <ul>
              {conflicts.map((c, i) => (
                <li key={`${c.type}-${c.id}-${i}`}>
                  <span>{c.title}</span> — <b>{c.name}</b>
                  <span className="muted small"> ({c.ref}) {c.detail}</span>
                </li>
              ))}
            </ul>
            <small className="muted">راجع الملف قبل قبول التوكيل — يمكنك المتابعة لكن سيُسجَّل التنبيه.</small>
          </div>
        )}
        {moduleKey === 'cases' && conflictChecked && conflicts.length === 0 && (
          <div className="ok small">✓ لا تعارض مصالح ظاهر لهذا الاسم في سجلات المكتب.</div>
        )}
        {moduleKey === 'cases' && conflictError && (
          <div className="alert small">
            <div>⚠ {conflictError}</div>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setConflictRetry((n) => n + 1)}
            >
              إعادة المحاولة
            </button>
          </div>
        )}
        <div className="form-grid">
          {Object.entries(fields).map(([k, f]: any) => {
            const type = f[0];
            const value = values[k] ?? '';
            if (type === 'select') {
              const options: any[] = f[2] || [];
              return (
                <label key={k}>
                  {f[1]}
                  <select value={value} onChange={(e) => set(k, e.target.value)}>
                    <option value="">—</option>
                    {options.map((o: any) => (
                      <option key={String(optValue(o))} value={String(optValue(o))}>
                        {String(optText(o))}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            if (type === 'ref') {
              const list = refs[f[2]] || [];
              const human = (r: any) => (f[2] === 'staff' ? r.name || r.full_name : refLabel(r));
              return (
                <label key={k}>
                  {f[1]}
                  <select value={value} onChange={(e) => set(k, e.target.value)}>
                    <option value="">—</option>
                    {list.map((r: any) => (
                      <option data-no-translate key={r.id} value={r.id}>
                        {human(r)}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            if (type === 'textarea') {
              return (
                <label key={k} className="span-2">
                  {f[1]}
                  <textarea rows={3} value={value} onChange={(e) => set(k, e.target.value)} />
                </label>
              );
            }
            return (
              <label key={k}>
                {f[1]}
                <input
                  type={type === 'number' ? 'number' : type === 'date' ? 'date' : type === 'password' ? 'password' : 'text'}
                  step={type === 'number' ? 'any' : undefined}
                  value={value}
                  autoComplete={type === 'password' ? 'new-password' : undefined}
                  onChange={(e) => set(k, e.target.value)}
                />
              </label>
            );
          })}
          {ATTACH[moduleKey] && (
            <AttachmentField
              label={ATTACH[moduleKey].label}
              hint={ATTACH[moduleKey].hint}
              categories={ATTACH[moduleKey].categories}
              files={attachments}
              onChange={setAttachments}
            />
          )}
          {'file_key' in def.fields && (
            <label className="span-2">
              ملف مرفق
              <input
                type="file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f);
                }}
              />
              {uploading && <span className="muted">جارٍ الرفع…</span>}
              {values.file_key && (
                <a className="link" href={fileUrl(String(values.file_key))} target="_blank" rel="noreferrer">
                  فتح الملف المرفق
                </a>
              )}
            </label>
          )}
        </div>
        {moduleKey === 'hearings' && values.case_id && (() => {
          const linked = (refs.cases || []).find((r: any) => r.id === values.case_id);
          if (!linked) return null;
          const venue = [linked.venue_entity || linked.court, linked.venue_branch, linked.court_section]
            .filter(Boolean)
            .join(' — ');
          return venue ? <p className="ok small">مكان نظر القضية حسب دليل الجهات: <b>{venue}</b></p> : null;
        })()}
        <footer className="modal-foot">
          <button type="button" className="btn ghost" onClick={onCancel}>
            إلغاء
          </button>
          <button className="btn primary" disabled={busy || uploading}>
            {busy ? 'جارٍ الحفظ…' : 'حفظ'}
          </button>
        </footer>
      </form>
    </div>
  );
}
