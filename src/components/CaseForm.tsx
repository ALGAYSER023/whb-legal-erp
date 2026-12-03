import { useEffect, useMemo, useState } from 'react';
import { api, fileUrl, uiLocale } from '../lib/api';
import { AttachmentField, type PickedFile } from './AttachmentField';

/**
 * نموذج إضافة/تعديل القضية وفق الواقع الإجرائي اليمني:
 * بيانات أساسية، إجراءات سابقة، جهة النظر الهرمية من الدليل المحلي،
 * الوكالة (رقم تلقائي + تاريخ + صورة)، وخطة الأتعاب (عقد مقاولة بأقساط أو بالجلسة).
 */

type Directory = {
  items: { id: string; governorate: string; kind: string; name: string }[];
  governorates: { id: string; name: string }[];
  first_sections: string[];
  first_specialized: string[];
  appeal_divisions: string[];
  supreme_circuits: string[];
  supreme_panels: string[];
  police_units: string[];
  prosecution_degrees: string[];
};

type Props = {
  initial: any;
  def: any;
  fields: Record<string, any>;
  showFinance: boolean;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
};

const TYPES = ['مدني', 'جزائي', 'تجاري', 'أحوال شخصية', 'إداري', 'عمالي', 'عقاري', 'تحكيم'];
const STATUSES = ['قيد النظر', 'مؤجلة', 'مستأنفة', 'منتهية', 'مؤرشفة'];
const VENUES = [
  ['police', 'الأمن / الشرطة'],
  ['prosecution', 'النيابة العامة'],
  ['first', 'المحكمة الابتدائية'],
  ['appeal', 'محكمة الاستئناف'],
  ['supreme', 'المحكمة العليا'],
];

const emptyInstallment = (i: number) => ({
  label: i === 0 ? 'المقدم' : i === 1 ? 'القسط الثاني' : i === 2 ? 'القسط الثالث' : `القسط ${i + 1}`,
  amount: '',
  due_date: '',
  condition: '',
});

export default function CaseForm({ initial, def, fields, showFinance, busy, onCancel, onSaved }: Props) {
  const editing = Boolean(initial?.id);
  const [values, setValues] = useState<Record<string, any>>(() => {
    const v: Record<string, any> = {};
    for (const k of Object.keys(fields)) v[k] = initial?.[k] ?? '';
    if (!v.type) v.type = TYPES[0];
    if (!v.status) v.status = STATUSES[0];
    if (!v.fee_mode) v.fee_mode = 'عقد مقاولة';
    if (!v.fee_currency) v.fee_currency = 'YER';
    if (!v.venue_type) v.venue_type = 'first';
    if (!v.court_type) v.court_type = 'عادية';
    return v;
  });
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [clients, setClients] = useState<any[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [installments, setInstallments] = useState<any[]>([]);
  const [attachments, setAttachments] = useState<PickedFile[]>([]);
  const [priors, setPriors] = useState<any[]>([]);
  const [removedPriors, setRemovedPriors] = useState<string[]>([]);
  const [priorBusy, setPriorBusy] = useState('');
  const [uploadingPoa, setUploadingPoa] = useState(false);
  const [busyLocal, setBusyLocal] = useState(false);
  const [error, setError] = useState('');
  const [conflicts, setConflicts] = useState<any[]>([]);

  const set = (k: string, v: any) => setValues((s) => ({ ...s, [k]: v }));

  useEffect(() => {
    api.get('/courts-directory').then(setDirectory).catch(() => {});
    api.get('/clients?limit=100').then((r) => setClients(r.items || [])).catch(() => {});
    api.get('/staff-list').then((r) => setStaff(r.items || [])).catch(() => {});
  }, []);

  // أرقام تسلسلية للمستند الجديد فقط — تُحفظ كما هي حتى لو بقيت تلقائية
  useEffect(() => {
    if (editing) return;
    api.get('/cases/number-preview').then((r) => setValues((s) => (s.case_number ? s : { ...s, case_number: r.case_number || '' }))).catch(() => {});
    api.get('/cases/poa-number-preview').then((r) => setValues((s) => (s.poa_number ? s : { ...s, poa_number: r.poa_number || '' }))).catch(() => {});
  }, [editing]);

  // خطة الأتعاب المحفوظة عند التعديل
  useEffect(() => {
    if (!editing || !showFinance) return;
    api
      .get(`/cases/${initial.id}/fees`)
      .then((r) => {
        setInstallments(
          (r.installments || []).map((x: any) => ({
            id: x.id,
            label: x.label,
            amount: x.amount,
            due_date: x.due_date || '',
            condition: x.condition || '',
            paid: Number(x.paid),
          }))
        );
      })
      .catch(() => {});
  }, [editing, initial.id, showFinance]);

  // سجل الأوليات المحفوظ عند التعديل
  useEffect(() => {
    if (!editing) return;
    api
      .get(`/cases/${initial.id}/prior-actions`)
      .then((r) => setPriors(r.items || []))
      .catch(() => {});
  }, [editing, initial.id]);

  useEffect(() => {
    const name = String(values.opponent_name || '').trim();
    if (name.length < 3) {
      setConflicts([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .get(`/conflicts?name=${encodeURIComponent(name)}`)
        .then((r) => setConflicts(r.matches || []))
        .catch(() => setConflicts([]));
    }, 450);
    return () => clearTimeout(timer);
  }, [values.opponent_name]);

  const courtOptions = useMemo(() => {
    if (!directory) return [];
    const kind =
      values.venue_type === 'police'
        ? 'prosecution'
        : values.venue_type === 'supreme'
          ? ''
          : values.venue_type;
    if (!kind) return [];
    return directory.items.filter((c) => c.kind === kind && c.governorate === values.venue_governorate);
  }, [directory, values.venue_type, values.venue_governorate]);

  const isFirst = values.venue_type === 'first';
  const isAppeal = values.venue_type === 'appeal';
  const isProsecution = values.venue_type === 'prosecution';
  const isPolice = values.venue_type === 'police';
  const isSupreme = values.venue_type === 'supreme';

  const uploadPoa = async (file: File) => {
    setUploadingPoa(true);
    setError('');
    try {
      const res = await api.upload(file);
      setValues((s) => ({
        ...s,
        poa_file_key: res.key,
        poa_file_name: file.name,
        poa_file_mime: res.mime,
        poa_file_size: res.size,
      }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploadingPoa(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!String(values.subject || '').trim()) return setError('موضوع الدعوى مطلوب');
    if (!values.client_id) return setError('اختر الموكل');
    if (!values.venue_type) return setError('اختر الجهة المنظورة أمامها القضية');
    setBusyLocal(true);
    setError('');
    try {
      const payload: Record<string, any> = {};
      for (const k of Object.keys(fields)) payload[k] = values[k] ?? '';
      // الحقول التي لا تُرسل ضمن خطة الأتعاب العامة
      const body = { ...payload };
      let caseId = initial?.id as string | undefined;
      if (editing) await api.patch(`/cases/${caseId}`, body);
      else {
        const created = await api.post('/cases', body);
        caseId = created?.item?.id;
      }
      if (caseId && attachments.length) await api.post(`/cases/${caseId}/attachments`, { files: attachments });
      if (caseId) {
        for (const priorId of removedPriors) {
          await api.del(`/cases/${caseId}/prior-actions/${priorId}`);
        }
        for (const prior of priors.filter((p) => !p.id)) {
          if (!String(prior.entity || '').trim()) continue;
          await api.post(`/cases/${caseId}/prior-actions`, prior);
        }
      }
      if (caseId && showFinance) {
        await api.put(`/cases/${caseId}/fees`, {
          fee_mode: values.fee_mode,
          fee_stage: values.fee_stage,
          currency: values.fee_currency,
          fee_total: Number(values.fee_total) || 0,
          session_fee: Number(values.session_fee) || 0,
          installments:
            values.fee_mode === 'عقد مقاولة'
              ? installments.filter((r) => Number(r.amount) > 0 || r.due_date || r.condition)
              : [],
        });
      }
      onSaved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyLocal(false);
    }
  };

  return (
    <div className="modal-back" onClick={onCancel}>
      <form className="modal case-form" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>{editing ? `تعديل قضية — ${initial.case_number || ''}` : 'إضافة قضية'}</h3>
        {error && <div className="alert">{error}</div>}

        <h4 className="form-section">البيانات الأساسية</h4>
        <div className="form-grid">
          <label>
            رقم القضية
            <input value={values.case_number || ''} onChange={(e) => set('case_number', e.target.value)} placeholder="يُولَّد تلقائيًا" />
            <span className="muted small">تسلسل من أعلى رقم في القضايا والأرشيف القديم</span>
          </label>
          <label>
            نوع القضية
            <select value={values.type} onChange={(e) => set('type', e.target.value)}>
              {TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            موضوع الدعوى
            <input value={values.subject || ''} onChange={(e) => set('subject', e.target.value)} required />
          </label>
          <label>
            الموكل
            <select value={values.client_id || ''} onChange={(e) => set('client_id', e.target.value)} required>
              <option value="">—</option>
              {clients.map((c) => (
                <option data-no-translate key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <label>
            مركز الموكل في القضية
            <select value={values.client_capacity || ''} onChange={(e) => set('client_capacity', e.target.value)}>
              <option value="">—</option>
              {['مدعي', 'مدعى عليه', 'مستأنف', 'مستأنف ضده', 'طاعن', 'مطعون ضده'].map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            اسم الخصم
            <input value={values.opponent_name || ''} onChange={(e) => set('opponent_name', e.target.value)} />
          </label>
          <label>
            صفة الخصم
            <input value={values.opponent_capacity || ''} onChange={(e) => set('opponent_capacity', e.target.value)} />
          </label>
          <label>
            الحالة
            <select value={values.status} onChange={(e) => set('status', e.target.value)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            المحامي المسؤول
            <select value={values.assigned_lawyer_id || ''} onChange={(e) => set('assigned_lawyer_id', e.target.value)}>
              <option value="">—</option>
              {staff.map((s) => (
                <option data-no-translate key={s.id} value={s.id}>{s.name || s.full_name}</option>
              ))}
            </select>
          </label>
          <label>
            تاريخ فتح القضية
            <input type="date" value={values.opened_at || ''} onChange={(e) => set('opened_at', e.target.value)} />
          </label>
          <label>
            الجلسة القادمة
            <input type="date" value={values.next_hearing || ''} onChange={(e) => set('next_hearing', e.target.value)} />
          </label>
        </div>
        {conflicts.length > 0 && (
          <div className="conflict-box">
            <strong>⚠ فحص تعارض المصالح</strong>
            <ul>
              {conflicts.map((c, i) => (
                <li key={`${c.type}-${c.id}-${i}`}>
                  <b>{c.name}</b> <span className="muted small">({c.ref}) {c.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <h4 className="form-section">الإجراءات السابقة</h4>
        <div className="form-grid">
          <label className="span-2">
            ما تم في القضية سابقًا
            <textarea
              rows={3}
              value={values.prior_actions || ''}
              onChange={(e) => set('prior_actions', e.target.value)}
              placeholder="مثال: محضر جمع استدلالات بالشرطة، تحقيق بالنيابة، حكم ابتدائي…"
            />
          </label>
        </div>

        <h4 className="form-section">سجل الأوليات والإجراءات السابقة المتعددة</h4>
        <datalist id="prior-entities">
          {['قسم شرطة', 'البحث الجنائي', 'نيابة', 'محكمة', 'لجنة عرفية', 'جهة أخرى'].map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        {priors.length === 0 && <p className="muted small">أضف كل إجراء سابق بأوليّته ومرفقه — محضر، تحقيق، حكم، إلخ.</p>}
        {priors.map((prior, i) => (
          <div className="prior-row" key={prior.id || `new-${i}`}>
            <input
              list="prior-entities"
              aria-label="جهة الأولية"
              placeholder="الجهة (قسم شرطة / نيابة / لجنة عرفية…)"
              value={prior.entity || ''}
              onChange={(e) => setPriors((rows) => rows.map((r, j) => (j === i ? { ...r, entity: e.target.value } : r)))}
            />
            <input
              type="date"
              aria-label="تاريخ الأولية"
              value={prior.action_date || ''}
              onChange={(e) => setPriors((rows) => rows.map((r, j) => (j === i ? { ...r, action_date: e.target.value } : r)))}
            />
            <input
              aria-label="ملخص الأولية"
              placeholder="المضمون / الملخص"
              value={prior.summary || ''}
              onChange={(e) => setPriors((rows) => rows.map((r, j) => (j === i ? { ...r, summary: e.target.value } : r)))}
            />
            <label className="prior-file">
              {prior.file_key ? (
                <a href={fileUrl(String(prior.file_key))} target="_blank" rel="noreferrer" className="link small">
                  مرفق الأولية
                </a>
              ) : (
                <span className="muted small">إرفاق سكانر / PDF</span>
              )}
              <input
                type="file"
                accept="application/pdf,image/*"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setPriorBusy(String(i));
                  try {
                    const res = await api.upload(file);
                    setPriors((rows) =>
                      rows.map((r, j) =>
                        j === i
                          ? { ...r, file_key: res.key, file_name: file.name, file_mime: res.mime, file_size: res.size }
                          : r
                      )
                    );
                  } catch (err: any) {
                    setError(err.message);
                  } finally {
                    setPriorBusy('');
                  }
                  e.target.value = '';
                }}
              />
              {priorBusy === String(i) && <span className="muted small">جارٍ الرفع…</span>}
            </label>
            <button
              type="button"
              className="btn danger small"
              onClick={() => {
                if (prior.id) setRemovedPriors((ids) => [...ids, prior.id]);
                setPriors((rows) => rows.filter((_, j) => j !== i));
              }}
            >
              حذف
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn ghost small"
          onClick={() =>
            setPriors((rows) => [
              ...rows,
              { entity: 'قسم شرطة', action_date: '', summary: '', file_key: '', file_name: '', file_mime: '', file_size: 0 },
            ])
          }
        >
          + إضافة أولية
        </button>

        <h4 className="form-section">الجهة المنظورة أمامها القضية</h4>
        <div className="form-grid">
          <label>
            الجهة
            <select value={values.venue_type} onChange={(e) => { set('venue_type', e.target.value); set('venue_entity', ''); }}>
              {VENUES.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            المحافظة
            <select value={values.venue_governorate || ''} onChange={(e) => { set('venue_governorate', e.target.value); set('venue_entity', ''); }}>
              <option value="">—</option>
              {(directory?.governorates || []).map((g) => (
                <option data-no-translate key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </label>
          {isPolice && (
            <>
              <label>
                القسم / الوحدة
                <select value={values.venue_branch || ''} onChange={(e) => set('venue_branch', e.target.value)}>
                  <option value="">—</option>
                  {(directory?.police_units || []).map((u) => (
                    <option data-no-translate key={u} value={u}>{u}</option>
                  ))}
                </select>
              </label>
              <label>
                رقم المحضر
                <input value={values.police_report_no || ''} onChange={(e) => set('police_report_no', e.target.value)} />
              </label>
              <label>
                تاريخ المحضر
                <input type="date" value={values.police_report_at || ''} onChange={(e) => set('police_report_at', e.target.value)} />
              </label>
            </>
          )}
          {isProsecution && (
            <>
              <label>
                درجة النيابة
                <select value={values.prosecution_degree || ''} onChange={(e) => set('prosecution_degree', e.target.value)}>
                  <option value="">—</option>
                  {(directory?.prosecution_degrees || []).map((d) => (
                    <option data-no-translate key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>
              <label>
                اسم النيابة
                <select value={values.venue_entity || ''} onChange={(e) => set('venue_entity', e.target.value)}>
                  <option value="">—</option>
                  {courtOptions.map((c) => (
                    <option data-no-translate key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label>
                رقم القضية بالنيابة
                <input value={values.prosecution_case_no || ''} onChange={(e) => set('prosecution_case_no', e.target.value)} />
              </label>
            </>
          )}
          {(isFirst || isAppeal) && (
            <>
              <label>
                {isFirst ? 'المحكمة الابتدائية' : 'محكمة الاستئناف'}
                <select value={values.venue_entity || ''} onChange={(e) => set('venue_entity', e.target.value)}>
                  <option value="">—</option>
                  {courtOptions.map((c) => (
                    <option data-no-translate key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </label>
              {isFirst && (
                <label>
                  نوع المحكمة
                  <select value={values.court_type || 'عادية'} onChange={(e) => set('court_type', e.target.value)}>
                    <option value="عادية">محكمة ابتدائية عادية</option>
                    <option value="متخصصة">محكمة ابتدائية متخصصة</option>
                  </select>
                </label>
              )}
              {isFirst && values.court_type !== 'متخصصة' && (
                <label>
                  القسم المختص
                  <select value={values.court_section || ''} onChange={(e) => set('court_section', e.target.value)}>
                    <option value="">—</option>
                    {(directory?.first_sections || []).map((s) => (
                      <option data-no-translate key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
              {isFirst && values.court_type === 'متخصصة' && (
                <label>
                  المحكمة المتخصصة
                  <select value={values.court_specialized || ''} onChange={(e) => set('court_specialized', e.target.value)}>
                    <option value="">—</option>
                    {(directory?.first_specialized || []).map((s) => (
                      <option data-no-translate key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
              {isAppeal && (
                <label>
                  الشعبة الاستئنافية
                  <select value={values.venue_branch || ''} onChange={(e) => set('venue_branch', e.target.value)}>
                    <option value="">—</option>
                    {(directory?.appeal_divisions || []).map((s) => (
                      <option data-no-translate key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          {isSupreme && (
            <>
              <label>
                دائرة المحكمة العليا
                <select value={values.supreme_circuit || ''} onChange={(e) => set('supreme_circuit', e.target.value)}>
                  <option value="">—</option>
                  {(directory?.supreme_circuits || []).map((s) => (
                    <option data-no-translate key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              {['الدائرة المدنية', 'المدنية'].includes(String(values.supreme_circuit)) && (
                <label>
                  هيئة الدائرة المدنية
                  <select value={values.supreme_panel || ''} onChange={(e) => set('supreme_panel', e.target.value)}>
                    <option value="">—</option>
                    {(directory?.supreme_panels || ['أ', 'ب', 'ج', 'د']).map((s) => (
                      <option data-no-translate key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </div>

        <h4 className="form-section">الوكالة</h4>
        <div className="form-grid">
          <label>
            رقم الوكالة
            <input value={values.poa_number || ''} onChange={(e) => set('poa_number', e.target.value)} placeholder="يُولَّد تلقائيًا" />
          </label>
          <label>
            تاريخ الوكالة
            <input type="date" value={values.poa_issued_at || ''} onChange={(e) => set('poa_issued_at', e.target.value)} />
          </label>
          <label className="span-2">
            صورة الوكالة (PDF أو سكانر)
            <input
              type="file"
              accept="application/pdf,image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadPoa(f);
              }}
            />
            {uploadingPoa && <span className="muted small">جارٍ الرفع…</span>}
            {values.poa_file_key && (
              <a className="link" href={fileUrl(String(values.poa_file_key))} target="_blank" rel="noreferrer">
                فتح ملف الوكالة المرفوع
              </a>
            )}
          </label>
        </div>

        {showFinance && (
          <>
            <h4 className="form-section">الأتعاب</h4>
            <div className="form-grid">
              <label>
                نوع الاتفاق المالي
                <select value={values.fee_mode} onChange={(e) => set('fee_mode', e.target.value)}>
                  <option value="عقد مقاولة">عقد مقاولة (مقطوعية)</option>
                  <option value="أتعاب بالجلسة">أتعاب بالجلسة</option>
                </select>
              </label>
              {values.fee_mode === 'عقد مقاولة' ? (
                <>
                  <label>
                    المرحلة المشمولة
                    <select value={values.fee_stage || ''} onChange={(e) => set('fee_stage', e.target.value)}>
                      <option value="">—</option>
                      {['ابتدائي', 'استئناف', 'عليا', 'تنفيذ', 'كافة المراحل'].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    العملة
                    <select value={values.fee_currency} onChange={(e) => set('fee_currency', e.target.value)}>
                      <option value="YER">ريال يمني</option>
                      <option value="SAR">ريال سعودي</option>
                      <option value="USD">دولار أمريكي</option>
                    </select>
                  </label>
                  <label>
                    إجمالي قيمة الاتفاق
                    <input
                      type="number"
                      min="0"
                      value={values.fee_total || ''}
                      onChange={(e) => set('fee_total', e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <label>
                  قيمة الجلسة الواحدة
                  <input
                    type="number"
                    min="0"
                    value={values.session_fee || ''}
                    onChange={(e) => set('session_fee', e.target.value)}
                  />
                </label>
              )}
            </div>

            {values.fee_mode === 'عقد مقاولة' && (
              <div className="span-2">
                <div className="module-head">
                  <strong>جدول الأقساط</strong>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => setInstallments((rows) => [...rows, { ...emptyInstallment(rows.length) }])}
                  >
                    + إضافة قسط
                  </button>
                </div>
                {installments.length === 0 && <p className="muted small">المقدم والقسط الثاني والثالث… أضف ما تحتاجه من أقساط.</p>}
                {installments.map((row, i) => (
                  <div className="installment-row" key={row.id || i}>
                    <input
                      aria-label="اسم القسط"
                      value={row.label}
                      onChange={(e) => setInstallments((rows) => rows.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))}
                    />
                    <input
                      aria-label="قيمة القسط"
                      type="number"
                      min="0"
                      placeholder="القيمة"
                      value={row.amount}
                      onChange={(e) => setInstallments((rows) => rows.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r)))}
                    />
                    <input
                      aria-label="تاريخ الاستحقاق"
                      type="date"
                      value={row.due_date || ''}
                      onChange={(e) => setInstallments((rows) => rows.map((r, j) => (j === i ? { ...r, due_date: e.target.value } : r)))}
                    />
                    <input
                      aria-label="شرط الاستحقاق"
                      placeholder="شرط الاستحقاق (اختياري)"
                      value={row.condition || ''}
                      onChange={(e) => setInstallments((rows) => rows.map((r, j) => (j === i ? { ...r, condition: e.target.value } : r)))}
                    />
                    <button
                      type="button"
                      className="btn danger small"
                      disabled={Boolean(row.paid)}
                      onClick={() => setInstallments((rows) => rows.filter((_, j) => j !== i))}
                    >
                      حذف
                    </button>
                  </div>
                ))}
                {installments.length > 0 && (
                  <p className="muted small">
                    المتبقي غير المسدّد:{' '}
                    <strong>
                      {new Intl.NumberFormat(uiLocale()).format(
                        installments.reduce((s, r) => s + (Number(r.amount) || 0), 0) -
                          installments.filter((r) => Number(r.paid)).reduce((s, r) => s + (Number(r.amount) || 0), 0)
                      )}
                    </strong>
                  </p>
                )}
              </div>
            )}
          </>
        )}

        <AttachmentField
          label="أوليات ومستندات القضية"
          hint="عريضة الدعوى، المستندات المؤيدة والصور — تُحفظ وترتبط بالقضية والأرشيف تلقائيًا"
          categories={['أوليات', 'لائحة', 'مذكرة', 'عقد', 'حكم', 'محضر', 'وكالة', 'إثبات', 'صورة', 'مراسلة', 'أخرى']}
          files={attachments}
          onChange={setAttachments}
          withMeta
        />

        <footer className="modal-foot">
          <button type="button" className="btn ghost" onClick={onCancel}>إلغاء</button>
          <button className="btn primary" disabled={busy || busyLocal || uploadingPoa}>
            {busy || busyLocal ? 'جارٍ الحفظ…' : 'حفظ'}
          </button>
        </footer>
      </form>
    </div>
  );
}
