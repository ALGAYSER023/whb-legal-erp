import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, apiUrl, fmtDate, isNetworkError } from '../lib/api';
import { enqueueRequest } from '../lib/offline-sync';
import { LAND_UNITS } from '../../shared/land-units.js';

/**
 * مساحة عمل الجوال للميدان — لا تُعرض إلا للدور المكلّف:
 *  surveyor  → تقرير المسح الميداني والحصر المساحي
 *  appraiser → تقرير التثمين العقاري
 *  divider   → الجرد والمسح الميداني الأولي
 * الملفات تصل من الخادم بعد عزلها بالتكليف (est_case_assignments)، ولا يوجد
 * هنا أي وصول إلى قضايا المكتب العامة أو التحكيم أو المحاسبة.
 */

const QUALITY = [
  'أرض سكنية على شارع تجاري',
  'أرض سكنية داخلية',
  'أرض زراعية سقوي بالآبار أو السيول',
  'أرض زراعية عثري على المطر',
  'عقار مبني',
];
const DIVISIBILITY = ['قابل للقسمة والفرز العيني', 'غير قابل للفرز ويلزم بيعه بالمزاد'];
const MATCH_STATUS = ['مطابقة تامة', 'مطابقة جزئية', 'اختلاف يحتاج معاينة', 'لم تُطابق بعد'];
const VALUATION_METHODS = ['أسلوب التكلفة', 'أسلوب المقارنة', 'أسلوب الدخل'];

const sqm = (qty: number, unit: string) => {
  const item = LAND_UNITS.find((u: any) => u.unit === unit) || LAND_UNITS[0];
  const n = Number(qty) || 0;
  return Number((n * Number(item.factor || 1)).toFixed(2));
};
const money = (v: any) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

function emptySurvey() {
  return {
    match: { status: MATCH_STATUS[0], notes: '' },
    area: { quantity: '', unit: 'متر مربع', sqm: 0 },
    encroachments: [] as any[],
    encroachment_notes: '',
    quality: QUALITY[0],
    divisibility: {
      verdict: DIVISIBILITY[0],
      alternatives: [{ text: '', share: '', amount: '' }],
      differences: [{ heir: '', amount: '', note: '' }],
    },
    maps: [] as any[],
    easements: { passages: '', floods: '', water: '', windows: '' },
    handover: { notes: '', confrontation: null as any, demarcation: null as any, delivery: null as any },
  };
}

function emptyValuation() {
  return {
    legal: { deed_no: '', license_no: '', plans: '', violations: '' },
    field: { land_area: '', building_area: '', structure: '', finishes: '', age: '', depreciation_pct: '' },
    market: { method: VALUATION_METHODS[0], comparables: '', notes: '' },
    methods: {
      cost: { rebuild_cost: '', depreciation: '', land_value: '', total: 0 },
      comparison: { adjusted: '' },
      income: { total: '' },
    },
    final_value: '',
    currency: 'ريال يمني',
    photos: [] as any[],
  };
}

export default function MobileFieldWorkspace({
  role,
  cases,
  flash,
}: {
  role: string;
  cases: any[];
  flash: (text: string) => void;
}) {
  const kind = role === 'appraiser' ? 'valuation' : 'field-survey';
  const reportKind = role === 'appraiser' ? 'valuation' : 'survey';
  const label =
    role === 'appraiser'
      ? 'تقرير التثمين العقاري'
      : role === 'divider'
        ? 'الجرد والمسح الميداني الأولي'
        : 'تقرير المسح الميداني والحصر المساحي';

  const [caseId, setCaseId] = useState(cases[0]?.id || '');
  const [report, setReport] = useState<any>(null);
  const [bundle, setBundle] = useState<any>(null);
  const [form, setForm] = useState<any>(() => (role === 'appraiser' ? emptyValuation() : emptySurvey()));
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [pdfCheck, setPdfCheck] = useState<any>(null);
  const [checkingPdf, setCheckingPdf] = useState(false);

  useEffect(() => {
    if (!caseId && cases[0]) setCaseId(cases[0].id);
  }, [cases, caseId]);

  const load = useCallback(async () => {
    if (!caseId) return;
    setBusy('load');
    try {
      const res = await api.get(`/est/cases/${caseId}/${kind}`);
      setReport(res.report || null);
      const saved = res.report?.data;
      const base = role === 'appraiser' ? emptyValuation() : emptySurvey();
      setForm(saved ? { ...base, ...saved } : base);
      if (role === 'divider') {
        const full = await api.get(`/est/cases/${caseId}`).catch(() => null);
        setBundle(full);
      } else {
        setBundle(null);
      }
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy('');
    }
  }, [caseId, kind, role, flash]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    if (!caseId) return flash('اختر ملف التركة المكلّف به أولًا');
    setBusy('save');
    setStatus('');
    let payload: any = null;
    try {
      payload = { ...form, status: 'مرفوع للمكتب' };
      if (role !== 'appraiser') {
        payload.area = { ...form.area, sqm: sqm(form.area?.quantity, form.area?.unit) };
      }
      if (role === 'appraiser') {
        const cost = form.methods?.cost || {};
        const total = Math.max(
          0,
          (Number(cost.rebuild_cost) || 0) - (Number(cost.depreciation) || 0) + (Number(cost.land_value) || 0)
        );
        payload.methods = { ...payload.methods, cost: { ...cost, total } };
      }
      await api.post(`/est/cases/${caseId}/${kind}`, { report: payload, status: 'مرفوع للمكتب' });
      setStatus('✓ حُفظ التقرير، ووُلّدت نسخة PDF وربطت بمستندات ملف التركة تلقائيًا.');
      await load();
    } catch (e: any) {
      if (isNetworkError(e) && payload) {
        // العمل الميداني دون إنترنت: يُحفظ محليًا ويُرسل تلقائيًا عند عودة الاتصال
        const queued = await enqueueRequest(
          `/est/cases/${caseId}/${kind}`,
          { report: payload, status: 'مرفوع للمكتب' },
          label
        ).catch(() => 0);
        setStatus(
          queued
            ? `✓ حُفظ التقرير على الجوال (${queued} بانتظار المزامنة). سيُرسل تلقائيًا عند عودة الاتصال بخادم المكتب.`
            : 'تعذر الوصول للخادم — أعد المحاولة عند عودة الاتصال.'
        );
      } else {
        flash(e.message);
      }
    } finally {
      setBusy('');
    }
  };

  const verifyPdf = async () => {
    if (!caseId) return;
    setCheckingPdf(true);
    setPdfCheck(null);
    try {
      setPdfCheck(await api.get(`/est/cases/${caseId}/${reportKind}/verify`));
    } catch (e: any) {
      flash(e?.message || 'تعذر التحقق من بصمة PDF');
    } finally {
      setCheckingPdf(false);
    }
  };

  const openPrint = () => {
    if (!caseId) return;
    /* المثمّن يطبع النسخة PDF المولّدة والمرتبطة بالملف نفسها */
    const href =
      role === 'appraiser'
        ? apiUrl(`/est/cases/${caseId}/valuation/pdf`)
        : `/api/est/cases/${caseId}/print/${reportKind}`;
    window.open(href, '_blank', 'noopener');
  };

  const current = useMemo(() => cases.find((c) => c.id === caseId), [cases, caseId]);
  const set = (path: string, value: any) =>
    setForm((f: any) => {
      const next = structuredClone(f);
      const parts = path.split('.');
      let node = next;
      for (const part of parts.slice(0, -1)) node = node[part] || (node[part] = {});
      node[parts[parts.length - 1]] = value;
      return next;
    });

  if (!cases.length) {
    return (
      <section className="card">
        <h3>{label}</h3>
        <p className="muted">لا ملفات تركة مكلّفًا بها حسابك بعد. يكلّفك مدير المكتب من شاشة المستخدمين والصلاحيات.</p>
      </section>
    );
  }

  return (
    <section className="card mobile-field-workspace">
      <header className="module-head">
        <div>
          <h3>{label}</h3>
          <p className="muted small">
            {current ? `${current.case_no} — ${current.subject}` : ''}
            {report?.status ? ` · ${report.status}` : ' · مسودة جديدة'}
          </p>
        </div>
        <span className="pill">{cases.length} ملف مكلّف</span>
      </header>

      <label>
        ملف التركة المكلّف به
        <select value={caseId} onChange={(e) => setCaseId(e.target.value)}>
          {cases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.case_no} — {c.subject} {c.duty === 'valuation' ? '(تثمين)' : ''}
            </option>
          ))}
        </select>
      </label>

      {busy === 'load' && <p className="muted">جارٍ تحميل التقرير…</p>}

      {role === 'appraiser' ? (
        <ValuationForm form={form} set={set} flash={flash} />
      ) : (
        <>
          <SurveyForm form={form} set={set} flash={flash} />
          {role === 'divider' && bundle && (
            <div className="staff-perms">
              <div className="staff-perms-head">
                <strong>جرد التركة في الملف</strong>
                <span className="pill">{bundle.assets?.length || 0} أصل</span>
              </div>
              <ul className="list">
                {(bundle.assets || []).map((a: any) => (
                  <li key={a.id}>
                    <div>
                      <strong>{a.title || a.kind}</strong>
                      <span className="muted small">
                        {' '}
                        {a.kind} · {a.area || 0} {a.unit || ''} · {money(a.value)} {a.currency || ''}
                      </span>
                    </div>
                    <span className="pill">{a.surveyed ? 'ممسوح' : 'بانتظار المسح'}</span>
                  </li>
                ))}
              </ul>
              <p className="muted small">
                الجرد الكامل والتقييم من شاشة المكتب؛ هنا تُدخل الحبالة والمساحة والمستندات الميدانية ثم تُرفع للمكتب.
              </p>
            </div>
          )}
        </>
      )}

      {status && <div className="ok">{status}</div>}
      {pdfCheck &&
        (pdfCheck.ok ? (
          <div className="ok small field-pdf-check">
            ✓ بصمة PDF مطابقة لسجل التقرير · نسخة {pdfCheck.pdf_version || '—'} ·{' '}
            <span dir="ltr">{String(pdfCheck.pdf_sha256 || '').slice(0, 16)}…</span>
            {pdfCheck.archive
              ? pdfCheck.archive.match
                ? ' · مطابق لوثيقة الأرشيف'
                : ' · ⚠ وثيقة الأرشيف مختلفة'
              : ' · غير مؤرشف بعد'}
          </div>
        ) : (
          <div className="alert small field-pdf-check">
            ✗ {pdfCheck.reason || 'الملف لا يطابق سجل التقرير'}
            {pdfCheck.actual_sha256 ? (
              <>
                {' '}— البصمة الحالية <span dir="ltr">{String(pdfCheck.actual_sha256).slice(0, 16)}…</span>
                {' '}والسجل يتوقع <span dir="ltr">{String(pdfCheck.pdf_sha256 || '').slice(0, 16)}…</span>
              </>
            ) : null}
          </div>
        ))}
      {report?.pdf_key && (
        <a
          className="btn success wide"
          href={apiUrl(`/est/cases/${caseId}/${reportKind}/pdf`)}
          target="_blank"
          rel="noreferrer"
        >
          ⤓ تنزيل نسخة PDF المرتبطة بالملف
        </a>
      )}
      <div className="row-actions">
        <button className="btn primary" onClick={save} disabled={busy === 'save'}>
          {busy === 'save' ? 'جارٍ الحفظ…' : 'حفظ التقرير في ملف التركة'}
        </button>
        <button className="btn ghost" onClick={verifyPdf} disabled={!report || checkingPdf}>
          {checkingPdf ? 'جارٍ التحقق…' : '🔎 تحقق من بصمة PDF'}
        </button>
        <button className="btn ghost" onClick={openPrint} disabled={!report}>
          🖨 طباعة / PDF
        </button>
      </div>
      {role === 'divider' && (
        <a className="btn ghost wide" href={`/api/est/cases/${caseId}/print/inventory`} target="_blank" rel="noreferrer">
          طباعة حصر الأصول
        </a>
      )}
      {current && <p className="muted small">فُتح الملف: {fmtDate(current.opened_at)}</p>}
    </section>
  );
}

/* ------------------------------- المسح الميداني ------------------------------- */
function SurveyForm({ form, set, flash }: { form: any; set: (p: string, v: any) => void; flash: (t: string) => void }) {
  const area = form.area || {};
  const alternatives = form.divisibility?.alternatives || [];
  const differences = form.divisibility?.differences || [];

  const setRow = (list: 'alternatives' | 'differences', index: number, key: string, value: string) => {
    const rows = [...(form.divisibility?.[list] || [])];
    rows[index] = { ...rows[index], [key]: value };
    set(`divisibility.${list}`, rows);
  };

  return (
    <>
      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>١) الحصر المساحي ومطابقة البصائر والفصول</strong>
        </div>
        <div className="form-grid">
          <label>
            حالة المطابقة
            <select value={form.match?.status || ''} onChange={(e) => set('match.status', e.target.value)}>
              {MATCH_STATUS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            المساحة
            <input
              type="number"
              inputMode="decimal"
              value={area.quantity ?? ''}
              onChange={(e) => set('area.quantity', e.target.value)}
              placeholder="مثال: 12.5"
            />
          </label>
          <label>
            وحدة القياس اليمنية
            <select value={area.unit || 'متر مربع'} onChange={(e) => set('area.unit', e.target.value)}>
              {LAND_UNITS.map((u: any) => (
                <option key={u.unit} value={u.unit}>
                  {u.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            التحويل التلقائي
            <output className="pill">≈ {money(sqm(area.quantity, area.unit))} م²</output>
          </label>
        </div>
        <p className="muted small">
          {(LAND_UNITS.find((u: any) => u.unit === (area.unit || 'متر مربع')) as any)?.note}
        </p>
        <label>
          ملاحظات المطابقة
          <textarea rows={2} value={form.match?.notes || ''} onChange={(e) => set('match.notes', e.target.value)} />
        </label>
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>إثبات التعديات والاختصاصات</strong>
        </div>
        <label>
          استحداثات أو مبانٍ أقامها أحد الورثة من ماله الخاص
          <textarea
            rows={3}
            value={form.encroachment_notes || ''}
            onChange={(e) => set('encroachment_notes', e.target.value)}
            placeholder="بيّن موقع التعدي ومساحته ومن أقامه وهل هو من مال التركة أم من مال الوارث"
          />
        </label>
        <UploadList label="صور التعديات" items={form.encroachments || []} onChange={(v) => set('encroachments', v)} flash={flash} />
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>٢) تصنيف جودة الأرض</strong>
        </div>
        <label>
          التصنيف
          <select value={form.quality || ''} onChange={(e) => set('quality', e.target.value)}>
            {QUALITY.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>٣) دراسة قابلية القسمة وبدائل التجنيب</strong>
        </div>
        <label>
          نتيجة الدراسة
          <select value={form.divisibility?.verdict || ''} onChange={(e) => set('divisibility.verdict', e.target.value)}>
            {DIVISIBILITY.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">بدائل القسمة (مقترحات التجنيب)</p>
        {alternatives.map((row: any, i: number) => (
          <div className="form-grid" key={`alt-${i}`}>
            <label>
              المقترح
              <input value={row.text} onChange={(e) => setRow('alternatives', i, 'text', e.target.value)} />
            </label>
            <label>
              نصيب/حصة
              <input value={row.share} onChange={(e) => setRow('alternatives', i, 'share', e.target.value)} />
            </label>
            <label>
              المبلغ
              <input inputMode="decimal" value={row.amount} onChange={(e) => setRow('alternatives', i, 'amount', e.target.value)} />
            </label>
          </div>
        ))}
        <button
          type="button"
          className="btn ghost small"
          onClick={() => set('divisibility.alternatives', [...alternatives, { text: '', share: '', amount: '' }])}
        >
          + إضافة بديل
        </button>
        <p className="muted small">الفروقات المالية (المعدّلات)</p>
        {differences.map((row: any, i: number) => (
          <div className="form-grid" key={`diff-${i}`}>
            <label>
              الوارث
              <input value={row.heir} onChange={(e) => setRow('differences', i, 'heir', e.target.value)} />
            </label>
            <label>
              فرق المعدّل
              <input inputMode="decimal" value={row.amount} onChange={(e) => setRow('differences', i, 'amount', e.target.value)} />
            </label>
            <label>
              البيان
              <input value={row.note} onChange={(e) => setRow('differences', i, 'note', e.target.value)} />
            </label>
          </div>
        ))}
        <button
          type="button"
          className="btn ghost small"
          onClick={() => set('divisibility.differences', [...differences, { heir: '', amount: '', note: '' }])}
        >
          + إضافة فرق
        </button>
        <UploadList label="الخرائط والكروكيات الهندسية (PDF/صور)" items={form.maps || []} onChange={(v) => set('maps', v)} flash={flash} accept="application/pdf,image/*" />
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>٤) الارتفاقات والمنافع المشتركة</strong>
        </div>
        <div className="form-grid">
          <label>
            ممرات الدخول (المساقط)
            <textarea rows={2} value={form.easements?.passages || ''} onChange={(e) => set('easements.passages', e.target.value)} />
          </label>
          <label>
            مجاري السيول ومياه الأمطار (المنازل)
            <textarea rows={2} value={form.easements?.floods || ''} onChange={(e) => set('easements.floods', e.target.value)} />
          </label>
          <label>
            حصص مياه الآبار أو الغيول (الشِرب)
            <textarea rows={2} value={form.easements?.water || ''} onChange={(e) => set('easements.water', e.target.value)} />
          </label>
          <label>
            المسافات القانونية للنوافذ (المطلات)
            <textarea rows={2} value={form.easements?.windows || ''} onChange={(e) => set('easements.windows', e.target.value)} />
          </label>
        </div>
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>٥) المواجهة والتسليم وغرس المعالم</strong>
        </div>
        <div className="form-grid">
          <UploadSingle label="محضر المواجهة بكشف المسح" value={form.handover?.confrontation} onChange={(v) => set('handover.confrontation', v)} flash={flash} />
          <UploadSingle label="محضر الإفراز وغرس المعالم (حدود حجرية/خرسانية)" value={form.handover?.demarcation} onChange={(v) => set('handover.demarcation', v)} flash={flash} />
          <UploadSingle label="محضر التسليم الموقّع" value={form.handover?.delivery} onChange={(v) => set('handover.delivery', v)} flash={flash} />
        </div>
        <label>
          ملاحظات التسليم
          <textarea rows={2} value={form.handover?.notes || ''} onChange={(e) => set('handover.notes', e.target.value)} />
        </label>
      </div>
    </>
  );
}

/* ------------------------------- التثمين العقاري ------------------------------- */
function ValuationForm({ form, set, flash }: { form: any; set: (p: string, v: any) => void; flash: (t: string) => void }) {
  const cost = form.methods?.cost || {};
  const total =
    Math.max(0, (Number(cost.rebuild_cost) || 0) - (Number(cost.depreciation) || 0) + (Number(cost.land_value) || 0));

  return (
    <>
      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>١) الفحص المستندي والقانوني</strong>
        </div>
        <div className="form-grid">
          <label>
            رقم الصك
            <input value={form.legal?.deed_no || ''} onChange={(e) => set('legal.deed_no', e.target.value)} />
          </label>
          <label>
            رخصة البناء
            <input value={form.legal?.license_no || ''} onChange={(e) => set('legal.license_no', e.target.value)} />
          </label>
          <label>
            المخططات
            <input value={form.legal?.plans || ''} onChange={(e) => set('legal.plans', e.target.value)} placeholder="أرقام المخططات ولوحاتها" />
          </label>
        </div>
        <label>
          المخالفات أو القيود التنظيمية (الارتدادات والارتفاعات)
          <textarea rows={3} value={form.legal?.violations || ''} onChange={(e) => set('legal.violations', e.target.value)} />
        </label>
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>٢) المعاينة الميدانية والفنية للمبنى</strong>
        </div>
        <div className="form-grid">
          <label>
            مساحة الأرض الفعلية (م²)
            <input inputMode="decimal" value={form.field?.land_area || ''} onChange={(e) => set('field.land_area', e.target.value)} />
          </label>
          <label>
            مساحة البناء الفعلية (م²)
            <input inputMode="decimal" value={form.field?.building_area || ''} onChange={(e) => set('field.building_area', e.target.value)} />
          </label>
          <label>
            العمر الافتراضي (سنة)
            <input inputMode="numeric" value={form.field?.age || ''} onChange={(e) => set('field.age', e.target.value)} />
          </label>
          <label>
            نسبة الإهلاك %
            <input inputMode="decimal" value={form.field?.depreciation_pct || ''} onChange={(e) => set('field.depreciation_pct', e.target.value)} />
          </label>
        </div>
        <label>
          الحالة الإنشائية (الهيكل، الأساسات، الجدران، الأسقف، التشققات والرطوبة والهبوط)
          <textarea rows={4} value={form.field?.structure || ''} onChange={(e) => set('field.structure', e.target.value)} />
        </label>
        <label>
          جودة التشطيبات والخدمات (الأرضيات، الواجهات، النجارة، السباكة، الكهرباء، التكييف والمصاعد)
          <textarea rows={4} value={form.field?.finishes || ''} onChange={(e) => set('field.finishes', e.target.value)} />
        </label>
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>٣) أسلوب التقييم المعتمد</strong>
        </div>
        <label>
          الأسلوب
          <select value={form.market?.method || ''} onChange={(e) => set('market.method', e.target.value)}>
            {VALUATION_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <div className="form-grid">
          <label>
            تكلفة إعادة البناء الحالية
            <input inputMode="decimal" value={cost.rebuild_cost || ''} onChange={(e) => set('methods.cost.rebuild_cost', e.target.value)} />
          </label>
          <label>
            الإهلاك
            <input inputMode="decimal" value={cost.depreciation || ''} onChange={(e) => set('methods.cost.depreciation', e.target.value)} />
          </label>
          <label>
            قيمة الأرض
            <input inputMode="decimal" value={cost.land_value || ''} onChange={(e) => set('methods.cost.land_value', e.target.value)} />
          </label>
          <label>
            إجمالي أسلوب التكلفة
            <output className="pill">{money(total)}</output>
          </label>
        </div>
        <label>
          أسلوب المقارنة — عقارات مشابهة بيعت مؤخرًا والتسويات
          <textarea rows={3} value={form.market?.comparables || ''} onChange={(e) => set('market.comparables', e.target.value)} />
        </label>
        <div className="form-grid">
          <label>
            القيمة بعد التسويات (المقارنة)
            <input inputMode="decimal" value={form.methods?.comparison?.adjusted || ''} onChange={(e) => set('methods.comparison.adjusted', e.target.value)} />
          </label>
          <label>
            القيمة بطريقة الدخل (العوائد والتدفقات)
            <input inputMode="decimal" value={form.methods?.income?.total || ''} onChange={(e) => set('methods.income.total', e.target.value)} />
          </label>
        </div>
        <label>
          خلاصة دراسة السوق
          <textarea rows={3} value={form.market?.notes || ''} onChange={(e) => set('market.notes', e.target.value)} />
        </label>
      </div>

      <div className="staff-perms">
        <div className="staff-perms-head">
          <strong>٤) القيمة السوقية النهائية والتقرير</strong>
        </div>
        <div className="form-grid">
          <label>
            القيمة السوقية المعتمدة
            <input inputMode="decimal" value={form.final_value || ''} onChange={(e) => set('final_value', e.target.value)} />
          </label>
          <label>
            العملة
            <select value={form.currency || 'ريال يمني'} onChange={(e) => set('currency', e.target.value)}>
              <option>ريال يمني</option>
              <option>دولار أمريكي</option>
              <option>ريال سعودي</option>
            </select>
          </label>
        </div>
        <UploadList label="صور المعاينة الفوتوغرافية" items={form.photos || []} onChange={(v) => set('photos', v)} flash={flash} accept="image/*" capture />
      </div>
    </>
  );
}

/* --------------------------------- المرفقات ---------------------------------- */
function UploadSingle({
  label,
  value,
  onChange,
  flash,
}: {
  label: string;
  value: any;
  onChange: (v: any) => void;
  flash: (t: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const pick = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const up = await api.upload(file);
      onChange({ file_key: up.key, file_name: file.name, mime: up.mime, size: up.size });
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <label>
      {label}
      <input
        type="file"
        accept="application/pdf,image/*"
        capture="environment"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {busy && <span className="muted small">جارٍ الرفع…</span>}
      {value?.file_name && <span className="pill">{value.file_name}</span>}
    </label>
  );
}

function UploadList({
  label,
  items,
  onChange,
  flash,
  accept = 'image/*',
  capture,
}: {
  label: string;
  items: any[];
  onChange: (v: any[]) => void;
  flash: (t: string) => void;
  accept?: string;
  capture?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const pick = async (files?: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const uploaded: any[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const up = await api.upload(file);
        uploaded.push({ file_key: up.key, file_name: file.name, mime: up.mime, size: up.size });
      }
      onChange([...(items || []), ...uploaded]);
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <p className="muted small">{label}</p>
      <input
        type="file"
        accept={accept}
        multiple
        {...(capture ? { capture: 'environment' as any } : {})}
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = '';
        }}
      />
      {busy && <span className="muted small">جارٍ الرفع…</span>}
      {(items || []).length > 0 && (
        <ul className="list">
          {items.map((item, i) => (
            <li key={`${item.file_key}-${i}`}>
              <span className="muted small">{item.file_name}</span>
              <button type="button" className="btn ghost small" onClick={() => onChange(items.filter((_, idx) => idx !== i))}>
                حذف
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
