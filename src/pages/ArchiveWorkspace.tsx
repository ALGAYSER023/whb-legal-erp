import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, fileUrl, fmtDate, printUrl } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import {
  ARCHIVE_KIND_LABELS,
  CASE_CATEGORIES,
  CASE_STATES,
  CLIENT_ROLES,
  DOC_KINDS,
  STAGES,
  isImageDoc,
  isOcrDoc,
  isPdfDoc,
} from '../../shared/archive.js';

/**
 * الأرشيف الذكي والبحث النصي الفائق والربط بالسوابق.
 * أربعة تبويبات لقيد الأرشفة + شاشة تدقيق OCR + غلاف بالباركود + طباعة مائية،
 * ولوحة «سوابق ومذكرات مشابهة» تُدرج السند في المذكرة بضغطة.
 */

type AnyRow = Record<string, any>;

/* القوائم تأتي من ملف مشترك واحد مع المحرك — لا نسخة ثانية هنا */
const KINDS: [string, string][] = Object.entries(ARCHIVE_KIND_LABELS) as [string, string][];
const CATEGORIES = CASE_CATEGORIES;
const STATES = CASE_STATES;

const blank = (): AnyRow => ({
  id: '',
  archive_kind: 'ساري',
  court_case_no: '',
  title: '',
  subject: '',
  category: '',
  open_year: new Date().getFullYear(),
  client_name: '',
  client_role: 'مدعي',
  client_phone: '',
  client_id_no: '',
  lawyer_name: '',
  court: '',
  bench: '',
  experts: '',
  stage: 'ابتدائية',
  status: 'سارية قيد النظر والمرافعة',
  judgment_date: '',
  summary: '',
  tags: '',
  opponents: [{ name: '', role: 'مدعى عليه' }],
});

const TABS = [
  ['1', 'البيانات الأساسية'],
  ['2', 'الأطراف والفريق'],
  ['3', 'الحالة والإجراءات'],
  ['4', 'المستندات والـOCR'],
];

export default function ArchiveWorkspace() {
  const { user, perms } = useAuth();
  const { t } = useI18n();
  const canEdit = Boolean(perms?.modules?.includes('archive')) && perms?.canEdit !== false;
  const isAdmin = user?.role === 'admin';
  const [params, setParams] = useSearchParams();

  const [list, setList] = useState<AnyRow[]>([]);
  const [summary, setSummary] = useState<AnyRow | null>(null);
  const [form, setForm] = useState<AnyRow>(blank());
  const [docs, setDocs] = useState<AnyRow[]>([]);
  const [pending, setPending] = useState<AnyRow[]>([]);
  const [tab, setTab] = useState('1');
  const [query, setQuery] = useState(params.get('q') || '');
  const [found, setFound] = useState<AnyRow | null>(null);
  const [similar, setSimilar] = useState<AnyRow[]>([]);
  const [memo, setMemo] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [syncCase, setSyncCase] = useState('');

  const flash = (text: string) => {
    setMessage(text);
    setError('');
    window.setTimeout(() => setMessage(''), 4000);
  };
  const warn = (e: any) => setError(String(e?.message || e));

  const reload = useCallback(() => {
    api
      .get('/arc/summary')
      .then(setSummary)
      .catch(() => {});
    api
      .get('/arc/cases')
      .then(setList)
      .catch((e) => warn(e));
  }, []);

  useEffect(reload, [reload]);

  const openCase = useCallback(
    (id: string) => {
      api
        .get(`/arc/cases/${id}`)
        .then((d) => {
          setForm({ ...blank(), ...d, opponents: d.opponents?.length ? d.opponents : [{ name: '', role: 'مدعى عليه' }] });
          setDocs(d.documents || []);
          setPending([]);
          setTab('1');
          setParams((p) => {
            p.set('arc', id);
            return p;
          });
          api
            .get(`/arc/similar?arc=${id}`)
            .then((r) => setSimilar(r.items || []))
            .catch(() => {});
        })
        .catch(warn);
    },
    [setParams]
  );

  useEffect(() => {
    const arc = params.get('arc');
    if (arc) openCase(arc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* البحث الفائق: أقل من 0.5 ثانية، مع تمييز الكلمة ورقم الصفحة */
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setFound(null);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .get(`/arc/search?q=${encodeURIComponent(q)}&limit=20`)
        .then(setFound)
        .catch(() => setFound(null));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query]);

  const similarSeed = useMemo(
    () => [form.title, form.subject, form.summary, form.tags].filter(Boolean).join(' '),
    [form.title, form.subject, form.summary, form.tags]
  );
  useEffect(() => {
    if (!similarSeed || similarSeed.trim().length < 6) return;
    const timer = window.setTimeout(() => {
      api
        .get(`/arc/similar?q=${encodeURIComponent(similarSeed)}&limit=6`)
        .then((r) => setSimilar(r.items || []))
        .catch(() => {});
    }, 500);
    return () => window.clearTimeout(timer);
  }, [similarSeed]);

  const set = (patch: AnyRow) => setForm((f) => ({ ...f, ...patch }));
  const setOpponent = (i: number, patch: AnyRow) =>
    setForm((f) => ({ ...f, opponents: f.opponents.map((o: AnyRow, idx: number) => (idx === i ? { ...o, ...patch } : o)) }));

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy('upload');
    try {
      const uploaded = await api.upload(file);
      setPending((rows) => [
        ...rows,
        {
          file_key: uploaded.key,
          file_name: uploaded.name,
          mime: uploaded.mime,
          size: uploaded.size,
          doc_kind: 'ملف القضية الكلي',
          title: uploaded.name,
          tags: '',
          ocr_text: '',
          isImage: String(uploaded.mime).startsWith('image/'),
        },
      ]);
      flash('رُفع الملف مشفرًا — أدخل النص المدقق ثم احفظ وأرشف.');
    } catch (e) {
      warn(e);
    } finally {
      setBusy('');
    }
  };

  const payload = () => ({
    ...form,
    open_year: Number(form.open_year) || new Date().getFullYear(),
    opponents: (form.opponents || []).filter((o: AnyRow) => String(o.name || '').trim()),
    files: pending.map((p) => ({
      file_key: p.file_key,
      doc_kind: p.doc_kind,
      title: p.title,
      file_name: p.file_name,
      mime: p.mime,
      size: p.size,
      tags: p.tags,
      ocr_text: p.ocr_text,
      upload_source: 'web',
    })),
  });

  const save = async (withCover = false) => {
    setBusy('save');
    try {
      const saved = await api.post('/arc/cases', payload());
      setForm({ ...saved, opponents: saved.opponents || [] });
      setDocs(saved.documents || []);
      setPending([]);
      setParams((p) => {
        p.set('arc', saved.id);
        return p;
      });
      reload();
      flash(`أُرشف الملف برقم ${saved.archive_no} وبصمة محتوى موثقة.`);
      if (withCover) window.open(printUrl(`/arc/cases/${saved.id}/cover`), '_blank');
      return saved;
    } catch (e) {
      warn(e);
      return null;
    } finally {
      setBusy('');
    }
  };

  const verify = async (docId: string) => {
    try {
      const res = await api.get(`/arc/docs/${docId}/verify`);
      flash(res.intact ? 'البصمة مطابقة — الملف سليم لم يُعدَّل.' : '⚠ البصمة لا تطابق — الملف تغيّر بعد الأرشفة!');
    } catch (e) {
      warn(e);
    }
  };

  const runOcr = async (docId: string) => {
    setBusy(`ocr-${docId}`);
    try {
      const res = await api.post(`/arc/docs/${docId}/ocr`);
      const cut = res?.truncated ? ` (حُوّلت ${res.rendered_pages} من ${res.pdf_pages} صفحة — حدّ القراءة قابل للرفع)` : '';
      flash(`تمت القراءة الضوئية: ${res.chars} حرفًا في ${res.pages} صفحة.${cut}`);
      reload();
      if (form.id) openCase(form.id);
    } catch (e) {
      warn(e);
    } finally {
      setBusy('');
    }
  };

  const removeDoc = async (docId: string) => {
    try {
      await api.del(`/arc/docs/${docId}`);
      flash('حُذف المستند بقرار من مدير المكتب.');
      reload();
      if (form.id) openCase(form.id);
    } catch (e) {
      warn(e);
    }
  };

  const saveReviewed = async (docId: string, ocrText: string, tags: string) => {
    try {
      await api.patch(`/arc/docs/${docId}`, { ocr_text: ocrText, tags });
      flash('حُفظ النص المدقق وفُهرس للبحث.');
      reload();
      if (form.id) openCase(form.id);
    } catch (e) {
      warn(e);
    }
  };

  const syncExisting = async () => {
    if (!syncCase.trim()) return;
    setBusy('sync');
    try {
      const res = await api.post(`/arc/sync/case/${syncCase.trim()}`);
      flash(`أُنشئ مجلد أرشيف ${res.archive_no} ورُبط به ${res.linked} مستندًا.`);
      setSyncCase('');
      reload();
      openCase(res.arc_id);
    } catch (e) {
      warn(e);
    } finally {
      setBusy('');
    }
  };

  const insertCitation = (text: string) => {
    setMemo((m) => `${m}${m ? '\n\n' : ''}${text}`);
    flash('أُدرج السند في مسودة المذكرة.');
  };

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{t('الأرشيف')}</h2>
        <p className="muted">
          {t('أرشفة موثقة مشفّرة AES-256-GCM ببصمة SHA-256 وقفل ضد التعديل، بحث فوري داخل آلاف الصفحات، وربط آلي بالسوابق والمذكرات.')}
        </p>
      </section>

      {error && <div className="alert">{error}</div>}
      {message && <div className="ok">{message}</div>}

      {summary && (
        <section className="kpis three">
          <div className="kpi">
            <span>ملفات مؤرشفة</span>
            <strong>{summary.cases}</strong>
            <small>تاريخي وساري ومرجعي</small>
          </div>
          <div className="kpi">
            <span>مستندات موثقة</span>
            <strong>{summary.documents}</strong>
            <small>ببصمة SHA-256 لكل ملف</small>
          </div>
          <div className="kpi">
            <span>صفحات مفهرسة</span>
            <strong>{summary.pages}</strong>
            <small>بحث نصي فائق</small>
          </div>
        </section>
      )}

      <section className="card arb-card">
        <div className="module-head">
          <h3>بحث شامل</h3>
          {found && (
            <span className={`pill ${found.ms > 500 ? 'warn' : ''}`}>
              {found.total} نتيجة · {found.ms} مللي ثانية
            </span>
          )}
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="اسم موكل أو خصم، رقم أرشيف أو قضية، وسم، أو نص داخل الوثائق الممسوحة…"
        />
        {found && (
          <div className="arc-results">
            {found.results.length === 0 && <p className="muted">لا نتائج مطابقة.</p>}
            {found.results.map((r: AnyRow, i: number) => (
              <button key={`${r.arc_id}-${r.doc_id}-${r.page_no}-${i}`} className="arc-result" onClick={() => openCase(r.arc_id)}>
                <div className="arc-result-head">
                  <strong>{r.archive_no}</strong>
                  <span data-no-translate>{r.title}</span>
                  <span className="pill" data-no-translate>{r.category}</span>
                  {r.page_no > 0 && <span className="muted small">صفحة {r.page_no}</span>}
                </div>
                <div className="arc-snippet" data-no-translate dangerouslySetInnerHTML={{ __html: r.snippet }} />
                <div className="muted small">
                  <span data-no-translate>{r.doc_kind}</span>{' '}
                  {r.doc_title ? <span data-no-translate>· {r.doc_title}</span> : ''} · مطابقة في {r.match_field}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="arc-grid">
        <aside className="arc-left">
          <section className="card arb-card">
            <h3>سوابق ومذكرات مشابهة</h3>
            <p className="muted small">من أرشيف المكتب منذ 1990م — مرتبة بحسب التشابه مع موضوع القضية.</p>
            {similar.length === 0 && <p className="muted small">اكتب عنوان القضية أو موضوعها ليظهر الاقتراح.</p>}
            {similar.map((s: AnyRow) => (
              <div key={`${s.arc_id}-${s.doc_id}-${s.page_no}`} className="arc-similar">
                <div className="arc-result-head">
                  <strong>{s.archive_no}</strong>
                  <span className="muted small">{s.year || ''}</span>
                </div>
                <div className="small" data-no-translate>{s.title}</div>
                <div className="arc-snippet small" data-no-translate dangerouslySetInnerHTML={{ __html: s.snippet }} />
                <div className="arc-similar-actions">
                  <button className="btn ghost small" onClick={() => openCase(s.arc_id)}>
                    فتح
                  </button>
                  <button className="btn primary small" onClick={() => insertCitation(s.insert_text)}>
                    اقتباس وإدراج السند
                  </button>
                </div>
              </div>
            ))}
            <label className="stack-sm">
              مسودة المذكرة
              <textarea rows={5} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="تُدرج هنا السندات المقتبسة…" />
            </label>
          </section>

          <section className="card arb-card">
            <h3>ربط قضية قائمة</h3>
            <p className="muted small">ينشئ مجلد أرشيف تلقائيًا ويربط مستندات القضية ومحاضر جلساتها.</p>
            <input value={syncCase} onChange={(e) => setSyncCase(e.target.value)} placeholder="معرّف القضية في النظام" />
            <button className="btn ghost small" disabled={busy === 'sync' || !syncCase.trim()} onClick={syncExisting}>
              مزامنة القضية
            </button>
          </section>
        </aside>

        <main className="arc-main">
          <section className="card arb-card">
            <div className="module-head">
              <h3>{form.id ? `قيد أرشفة ${form.archive_no}` : 'قيد أرشفة جديد'}</h3>
              <span className="pill">{form.id ? (form.locked ? 'مقفل للقراءة فقط' : 'مسودة محفوظة') : 'لم يُحفظ'}</span>
            </div>
            <div className="arc-tabs">
              {TABS.map(([id, label]) => (
                <button key={id} className={`arc-tab${tab === id ? ' active' : ''}`} onClick={() => setTab(id)}>
                  {id}. {label}
                </button>
              ))}
            </div>

            {tab === '1' && (
              <div className="form-grid">
                <label>
                  نوع الأرشيف
                  <select value={form.archive_kind} onChange={(e) => set({ archive_kind: e.target.value })}>
                    {KINDS.map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  رقم الأرشيف
                  <input value={form.archive_no || 'يُولّد تلقائيًا عند الحفظ'} readOnly />
                </label>
                <label>
                  رقم القضية بالمحكمة/التحكيم
                  <input value={form.court_case_no || ''} onChange={(e) => set({ court_case_no: e.target.value })} />
                </label>
                <label>
                  سنة الفتح
                  <input
                    type="number"
                    min={1990}
                    max={2100}
                    value={form.open_year || ''}
                    onChange={(e) => set({ open_year: e.target.value })}
                  />
                </label>
                <label className="span2">
                  عنوان القضية
                  <input value={form.title || ''} onChange={(e) => set({ title: e.target.value })} />
                </label>
                <label className="span2">
                  موضوع القضية باختصار
                  <input value={form.subject || ''} onChange={(e) => set({ subject: e.target.value })} />
                </label>
                <label>
                  تصنيف القضية
                  <select value={form.category || ''} onChange={(e) => set({ category: e.target.value })}>
                    <option value="">— اختر —</option>
                    {CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  المحامي المسؤول/القسّام
                  <input value={form.lawyer_name || ''} onChange={(e) => set({ lawyer_name: e.target.value })} />
                </label>
                <label className="span2">
                  وسوم الكلمات المفتاحية
                  <input
                    value={form.tags || ''}
                    onChange={(e) => set({ tags: e.target.value })}
                    placeholder="#بصيرة_شراء, #بطلان_قسمة, #محجر"
                  />
                </label>
              </div>
            )}

            {tab === '2' && (
              <div className="form-grid">
                <label>
                  اسم الموكل الكامل
                  <input value={form.client_name || ''} onChange={(e) => set({ client_name: e.target.value })} />
                </label>
                <label>
                  صفة الموكل
                  <select value={form.client_role || ''} onChange={(e) => set({ client_role: e.target.value })}>
                    {CLIENT_ROLES.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </label>
                <label>
                  هاتف الموكل
                  <input value={form.client_phone || ''} onChange={(e) => set({ client_phone: e.target.value })} />
                </label>
                <label>
                  رقم الهوية
                  <input value={form.client_id_no || ''} onChange={(e) => set({ client_id_no: e.target.value })} />
                </label>
                <label className="span2">
                  الخصم والأطراف الأخرى
                  {(form.opponents || []).map((o: AnyRow, i: number) => (
                    <div key={i} className="arc-opponent">
                      <input value={o.name || ''} placeholder="الاسم الكامل" onChange={(e) => setOpponent(i, { name: e.target.value })} />
                      <input value={o.role || ''} placeholder="الصفة القانونية" onChange={(e) => setOpponent(i, { role: e.target.value })} />
                      <button
                        className="btn ghost small"
                        onClick={() => setForm((f) => ({ ...f, opponents: f.opponents.filter((_: AnyRow, idx: number) => idx !== i) }))}
                      >
                        حذف
                      </button>
                    </div>
                  ))}
                  <button
                    className="btn ghost small"
                    onClick={() => setForm((f) => ({ ...f, opponents: [...(f.opponents || []), { name: '', role: '' }] }))}
                  >
                    + إضافة طرف
                  </button>
                </label>
                <label>
                  القاضي / المحكمة
                  <input value={form.court || ''} onChange={(e) => set({ court: e.target.value })} />
                </label>
                <label>
                  هيئة التحكيم / العدول
                  <input value={form.bench || ''} onChange={(e) => set({ bench: e.target.value })} />
                </label>
                <label className="span2">
                  الخبراء
                  <input value={form.experts || ''} onChange={(e) => set({ experts: e.target.value })} />
                </label>
              </div>
            )}

            {tab === '3' && (
              <div className="form-grid">
                <label>
                  درجة التقاضي / جهة النظر
                  <select value={form.stage || ''} onChange={(e) => set({ stage: e.target.value })}>
                    {STAGES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  حالة القضية
                  <select value={form.status || ''} onChange={(e) => set({ status: e.target.value })}>
                    {STATES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  تاريخ الحكم / المنتهى
                  <input type="date" value={form.judgment_date || ''} onChange={(e) => set({ judgment_date: e.target.value })} />
                </label>
                <label className="span2">
                  ملخص منطوق الحكم أو نتيجة القسمة (3 أسطر)
                  <textarea rows={3} value={form.summary || ''} onChange={(e) => set({ summary: e.target.value })} />
                </label>
              </div>
            )}

            {tab === '4' && (
              <div className="stack-sm">
                <label className="arc-drop">
                  <span>إرفاق PDF كبير أو صور السكانر (دفعة واحدة)</span>
                  <input
                    type="file"
                    multiple
                    accept="application/pdf,image/*"
                    onChange={(e) => Array.from(e.target.files || []).forEach((f) => pickFile(f))}
                  />
                </label>
                <p className="muted small">
                  يُشفّر كل ملف AES-256-GCM فور الرفع وتُحسب بصمته SHA-256 ويُقفل للقراءة فقط.
                </p>

                {pending.map((p, i) => (
                  <div key={p.file_key} className="arc-doc arc-pending">
                    <div className="arc-result-head">
                      <strong>{p.file_name}</strong>
                      <span className="pill">بانتظار الحفظ</span>
                    </div>
                    <div className="form-grid">
                      <label>
                        نوع المستند
                        <select
                          value={p.doc_kind}
                          onChange={(e) => setPending((rows) => rows.map((r, idx) => (idx === i ? { ...r, doc_kind: e.target.value } : r)))}
                        >
                          {DOC_KINDS.map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        العنوان
                        <input
                          value={p.title}
                          onChange={(e) => setPending((rows) => rows.map((r, idx) => (idx === i ? { ...r, title: e.target.value } : r)))}
                        />
                      </label>
                      <label className="span2">
                        شاشة التدقيق — النص المستخرج (يمكن تصحيح كلمات خط اليد القديم)
                        <textarea
                          rows={5}
                          value={p.ocr_text}
                          placeholder="ألصق أو صحّح النص هنا — تُفهرس كل صفحة على حدة بفاصل (---) بين الصفحات"
                          onChange={(e) => setPending((rows) => rows.map((r, idx) => (idx === i ? { ...r, ocr_text: e.target.value } : r)))}
                        />
                      </label>
                      <label className="span2">
                        وسوم المستند
                        <input
                          value={p.tags}
                          onChange={(e) => setPending((rows) => rows.map((r, idx) => (idx === i ? { ...r, tags: e.target.value } : r)))}
                        />
                      </label>
                    </div>
                  </div>
                ))}

                {docs.map((d) => (
                  <DocumentRow
                    key={d.id}
                    doc={d}
                    busy={busy}
                    onVerify={() => verify(d.id)}
                    onOcr={() => runOcr(d.id)}
                    onSave={(text, tags) => saveReviewed(d.id, text, tags)}
                    onDelete={() => removeDoc(d.id)}
                    isAdmin={isAdmin}
                  />
                ))}
                {!pending.length && !docs.length && <p className="muted">لم يُرفع مستند بعد — لا يمكن حفظ قيد الأرشفة قبل ملف.</p>}
              </div>
            )}

            <div className="arc-actions">
              <button className="btn primary" disabled={!canEdit || busy === 'save'} onClick={() => save(false)}>
                🗄️ حفظ وأرشفة موثقة
              </button>
              <button className="btn ghost" disabled={!canEdit || busy === 'save'} onClick={() => save(true)}>
                🖨️ حفظ وطباعة غلاف الملف
              </button>
              {form.id && docs[0] && (
                <a className="btn ghost" href={printUrl(`/arc/docs/${docs[0].id}/print`)} target="_blank" rel="noreferrer">
                  💧 طباعة مائية سريعة
                </a>
              )}
              {form.id && isAdmin && !form.locked && (
                <button
                  className="btn ghost"
                  onClick={() =>
                    api
                      .post(`/arc/cases/${form.id}/lock`)
                      .then((d) => {
                        setForm({ ...form, locked: d.locked });
                        flash('أُقفل الملف للقراءة فقط.');
                      })
                      .catch(warn)
                  }
                >
                  🔒 قفل الملف
                </button>
              )}
            </div>
          </section>
        </main>
      </div>

      <section className="card arb-card">
        <h3>آخر الملفات المؤرشفة</h3>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>رقم الأرشيف</th>
                <th>العنوان</th>
                <th>التصنيف</th>
                <th>النوع</th>
                <th>السنة</th>
                <th>مستندات</th>
                <th>آخر تحديث</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} onClick={() => openCase(r.id)} className="clickable">
                  <td dir="ltr" data-no-translate>{r.archive_no}</td>
                  <td data-no-translate>{r.title}</td>
                  <td data-no-translate>{r.category}</td>
                  <td data-no-translate>{r.archive_kind}</td>
                  <td>{r.open_year}</td>
                  <td>{r.documents}</td>
                  <td>{fmtDate(r.updated_at)}</td>
                </tr>
              ))}
              {!list.length && (
                <tr>
                  <td colSpan={7} className="muted">
                    لا ملفات بعد — ابدأ بقيد أرشفة جديد.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function DocumentRow({
  doc,
  busy,
  onVerify,
  onOcr,
  onSave,
  onDelete,
  isAdmin,
}: {
  doc: AnyRow;
  busy: string;
  onVerify: () => void;
  onOcr: () => void;
  onSave: (text: string, tags: string) => void;
  onDelete: () => void;
  isAdmin: boolean;
}) {
  const [text, setText] = useState(doc.ocr_text || '');
  const [tags, setTags] = useState((doc.tags || []).join('، '));
  const isImage = isImageDoc(doc.mime);
  const isPdf = isPdfDoc(doc.mime, doc.file_name);
  return (
    <div className="arc-doc">
      <div className="arc-result-head">
        <strong data-no-translate>{doc.doc_kind}</strong>
        <span data-no-translate>{doc.title || doc.file_name}</span>
        <span className="pill">
          {doc.ocr_status === 'reviewed'
            ? 'نص مدقق'
            : doc.ocr_status === 'ocr'
              ? 'OCR آلي'
              : doc.ocr_status === 'failed'
                ? 'تعذّر النص الآلي — أدخله يدويًا'
                : 'بانتظار النص'}
        </span>
        <span className="muted small">{doc.pages || 0} صفحة</span>
        <span className="muted small" dir="ltr">
          SHA-256 {String(doc.sha256 || '').slice(0, 12)}…
        </span>
      </div>
      <div className="arc-doc-body">
        <div className="arc-doc-preview">
          {isImage ? (
            <img src={fileUrl(doc.file_key)} alt={doc.title || doc.file_name} data-no-translate />
          ) : (
            <a href={fileUrl(doc.file_key)} target="_blank" rel="noreferrer" className="btn ghost small">
              عرض الملف الأصلي (PDF)
            </a>
          )}
        </div>
        <label className="arc-doc-text">
          شاشة التدقيق — النص المستخرج
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </div>
      <label className="small">
        وسوم المستند
        <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#بصيرة_شراء, #محجر" />
      </label>
      <div className="arc-doc-actions">
        <button className="btn primary small" onClick={() => onSave(text, tags)}>
          حفظ النص المدقق
        </button>
        {isOcrDoc(doc.mime, doc.file_name) && (
          <button className="btn ghost small" disabled={busy === `ocr-${doc.id}`} onClick={onOcr}>
            {busy === `ocr-${doc.id}` ? 'جارٍ القراءة…' : isPdf ? 'تشغيل OCR على صفحات PDF' : 'تشغيل OCR المحلي'}
          </button>
        )}
        <button className="btn ghost small" onClick={onVerify}>
          التحقق من البصمة
        </button>
        <a className="btn ghost small" href={printUrl(`/arc/docs/${doc.id}/print`)} target="_blank" rel="noreferrer">
          طباعة مائية
        </a>
        {isAdmin && (
          <button className="btn ghost small" onClick={onDelete}>
            حذف
          </button>
        )}
      </div>
    </div>
  );
}
