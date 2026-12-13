import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, apiUrl, fileUrl, fmtDate, fmtMoney, printUrl } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { Field } from '../components/FormField';
import LegalAssistantPanel from '../components/LegalAssistantPanel';
import MultiFilePicker, { type PickedDoc } from '../components/MultiFilePicker';
import MinuteGeneratorDialog from '../components/MinuteGeneratorDialog';
import MinutePrintPreview from '../components/MinutePrintPreview';
import MinuteLetterheadSelect from '../components/MinuteLetterheadSelect';
import { MINUTE_PAGE_OPTIONS, minutePagesLabel } from '../../shared/minute-pages.js';
import { SIGNER_CAPACITIES } from '../../shared/signer-capacity.js';

/* ==================================================================== */
/* ثوابت مشتركة                                                          */
/* ==================================================================== */
const RELATIONS: [string, string][] = [
  ['son', 'ابن'],
  ['daughter', 'ابنة'],
  ['wife', 'زوجة'],
  ['husband', 'زوج'],
  ['father', 'أب'],
  ['mother', 'أم'],
  ['fullBrother', 'أخ شقيق'],
  ['fullSister', 'أخت شقيقة'],
  ['paternalBrother', 'أخ لأب'],
  ['paternalSister', 'أخت لأب'],
  ['maternalBrother', 'أخ لأم'],
  ['maternalSister', 'أخت لأم'],
  ['grandson', 'حفيد'],
  ['granddaughter', 'حفيدة'],
  ['paternalGrandfather', 'جد'],
  ['paternalGrandmother', 'جدة'],
  ['uncle', 'عم'],
  ['aunt', 'عمة'],
  ['nephew', 'ابن أخ'],
];
const REL_LABEL = Object.fromEntries(RELATIONS);
const REL_KEY = Object.fromEntries(RELATIONS.map(([k, v]) => [v, k]));

const SCHOOLS: [string, string][] = [
  ['shafii', 'الشافعي'],
  ['maliki', 'المالكي'],
  ['hanbali', 'الحنبلي'],
  ['hanafi', 'الحنفي'],
];
const UNITS = ['قصبة هادوي', 'قصبة عشاري', 'حبل', 'متر مربع', 'جزاف'];
/** معاملات الوحدات اليمنية — «حبل» مرادف للقصبة الهادوي، و«جزاف» بلا مساحة */
const UNIT_FACTOR: Record<string, number> = { 'قصبة هادوي': 29.16, 'قصبة عشاري': 20.25, 'حبل': 29.16, 'متر مربع': 1, 'جزاف': 0 };
const toSqm = (area: any, unit: string) => Number(((Number(area) || 0) * (UNIT_FACTOR[unit] ?? 1)).toFixed(2));
const ASSET_KINDS = ['عقار', 'منقول', 'رصيد بنكي', 'أسهم'];
const LIABILITY_KINDS = ['دين للورثة', 'دين للغير', 'مصاريف تجهيز', 'وصية نافذة', 'أتعاب قسامين', 'أتعاب عدول', 'أتعاب مهندس'];
const PROOF_TYPES = ['انحصار وراثة رسمي', 'قرار إحالة من المحكمة', 'اتفاق تحكيم وقسمة رضائي'];
const EXPERT_ROLES = ['قسّام', 'عدل', 'مهندس مساح', 'أمين سر', 'مسؤول مالي'];
const DOC_TYPES = ['بصيرة', 'صك', 'هوية', 'وكالة', 'تقرير مسح', 'كروكي', 'أخرى'];

type Tab = 'file' | 'heirs' | 'assets' | 'sessions' | 'exhibits' | 'distributions' | 'liabilities' | 'team';
type AnyRow = Record<string, any>;

const emptyHeir = (): AnyRow => ({
  name: '',
  gender: 'ذكر',
  relation: 'son',
  status: 'حي',
  birth_date: '',
  guardian: '',
  signer_capacity: '',
  capacity_basis: '',
  sub_heirs: [],
});
const emptyAsset = (): AnyRow => ({
  title: '',
  kind: 'عقار',
  origin: 'إرث',
  location: '',
  boundary_north: '',
  boundary_south: '',
  boundary_east: '',
  boundary_west: '',
  deed_no: '',
  plot_no: '',
  area: 0,
  unit: 'متر مربع',
  unit_price: 0,
  value: 0,
});
const emptyLiability = (): AnyRow => ({ kind: 'دين للغير', title: '', amount: 0, beneficiary: '', payment_method: 'على الورثة كلٌّ بقدر نصيبه' });
const emptyExpert = (role = 'قسّام'): AnyRow => ({
  role,
  name: '',
  selection_party: '',
  id_number: '',
  phone: '',
  mobile_access: false,
  username: '',
  password: '',
});

const parseSubHeirs = (value: string) =>
  value
    .split(/[،,]/)
    .map((part) => {
      const [name, label] = part.split(':').map((s) => s.trim());
      return { name, relation: REL_KEY[label] || 'son' };
    })
    .filter((h) => h.name);

const showSubHeirs = (list: AnyRow[] = []) =>
  list.map((h) => `${h.name}:${REL_LABEL[h.relation] || 'ابن'}`).join('، ');

/* ==================================================================== */
/* رفع ملف                                                              */
/* ==================================================================== */
function Upload({ label, value, onPicked }: { label: string; value?: AnyRow | null; onPicked: (file: AnyRow) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="attach-field span-2">
      <div className="attach-head">
        <strong>{label}</strong>
        <label className="btn ghost small">
          {busy ? 'جارٍ الرفع…' : '📎 رفع / تصوير'}
          <input
            type="file"
            accept="application/pdf,image/*"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (file.size > 25 * 1024 * 1024) {
                setErr('الحد الأقصى 25 ميجابايت');
                return;
              }
              setBusy(true);
              setErr('');
              try {
                const up = await api.upload(file);
                onPicked({ key: up.key, name: up.name, mime: up.mime, size: up.size });
              } catch (ex: any) {
                setErr(ex.message || 'تعذر رفع الملف');
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
      </div>
      {value?.key ? (
        <span className="muted small">
          ✓ {value.name || 'ملف مرفوع'} —{' '}
          <a href={fileUrl(value.key)} target="_blank" rel="noreferrer">
            عرض
          </a>
        </span>
      ) : (
        <span className="muted small">لم يُرفع ملف بعد</span>
      )}
      {err && <span className="small arb-danger">{err}</span>}
    </div>
  );
}

/* ==================================================================== */
/* العدّاد التنازلي                                                       */
/* ==================================================================== */
function clock(due?: string | null) {
  if (!due) return null;
  const target = new Date(`${String(due).slice(0, 10)}T23:59:59`).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - Date.now();
  const abs = Math.abs(diff);
  return {
    passed: diff < 0,
    days: Math.floor(abs / 864e5),
    hours: Math.floor((abs % 864e5) / 36e5),
    minutes: Math.floor((abs % 36e5) / 6e4),
  };
}

function Countdown({ due, label }: { due?: string | null; label: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((v) => v + 1), 60000);
    return () => window.clearInterval(t);
  }, []);
  const left = useMemo(() => clock(due), [due, tick]);
  if (!due) return null;
  return (
    <div className={`arb-countdown${left?.passed ? ' passed' : ''}`}>
      <span>{label}</span>
      <strong>
        {left?.passed ? 'تجاوزت ' : 'متبقٍ '}
        {left?.days} يوم — {left?.hours} ساعة
      </strong>
      <small className="muted">{fmtDate(due)}</small>
    </div>
  );
}

/* ==================================================================== */
/* الشاشة الرئيسية — ثلاثة أقسام                                          */
/* ==================================================================== */
export default function EstatesWorkspace() {
  const { perms } = useAuth();
  const { t } = useI18n();
  const canEdit = perms?.canEdit !== false;

  const [cases, setCases] = useState<AnyRow[]>([]);
  const [selected, setSelected] = useState<AnyRow | null>(null);
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<Tab>('file');
  const [query, setQuery] = useState('');
  const [wizard, setWizard] = useState(false);
  const [minuteOpen, setMinuteOpen] = useState(false);
  const [minutePreview, setMinutePreview] = useState<{ path: string; title: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [focusHeir, setFocusHeir] = useState<string>('');
  const [focusTick, setFocusTick] = useState(0);
  const [integrity, setIntegrity] = useState<any>(null);
  const [integrityBusy, setIntegrityBusy] = useState(false);

  const flash = (msg: string) => {
    setNotice(msg);
    setError('');
    window.setTimeout(() => setNotice(''), 5000);
  };

  const loadCases = useCallback(async () => {
    try {
      const res = await api.get('/est/cases');
      setCases(res.cases || []);
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCase = useCallback(async (id: string) => {
    try {
      const res = await api.get(`/est/cases/${id}`);
      setData(res);
      setError('');
      return res;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  }, []);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const open = async (c: AnyRow) => {
    setSelected(c);
    setData(null);
    setTab('file');
    setFocusHeir('');
    await loadCase(c.id);
  };

  const reload = async () => {
    if (!selected) return;
    await Promise.all([loadCases(), loadCase(selected.id)]);
  };

  const run = async (fn: () => Promise<any>, message = '') => {
    setError('');
    try {
      const res = await fn();
      if (res?.case) setData(res);
      else await reload();
      if (message) flash(message);
      return res;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  };

  const checkFieldIntegrity = async () => {
    setIntegrityBusy(true);
    setError('');
    try {
      setIntegrity(await api.get('/est/reports/integrity'));
    } catch (e: any) {
      setError(e?.message || 'تعذر فحص سلامة تقارير الميدان');
    } finally {
      setIntegrityBusy(false);
    }
  };

  const filtered = cases.filter((c) =>
    !query.trim() ? true : `${c.case_no} ${c.deceased_name} ${c.subject}`.includes(query.trim())
  );

  const heirs: AnyRow[] = data?.heirs || [];
  const exhibits: AnyRow[] = data?.exhibits || [];
  const assets: AnyRow[] = data?.assets || [];

  const heirExhibits = (heirId: string) => exhibits.filter((x) => x.heir_id === heirId);

  const openHeir = (heirId: string) => {
    setFocusHeir(heirId);
    setTab('exhibits');
    setFocusTick((n) => n + 1);
  };

  const tabs: [Tab, string][] = data
    ? [
        ['file', 'ملف التركة'],
        ['heirs', `الورثة والفروض (${heirs.length})`],
        ['assets', `الأصول والمسح (${assets.length})`],
        ['sessions', `الجلسات (${data.sessions?.length || 0})`],
        ['exhibits', `حوافظ الورثة (${exhibits.length})`],
        ['distributions', 'التراكيز والفروز'],
        ['liabilities', `الخصوم (${data.liabilities?.length || 0})`],
        ['team', `الهيئة (${data.experts?.length || 0})`],
      ]
    : [];

  return (
    <div className="stack">
      <section className="page-intro est-intro">
        <div>
          <h2>{t('قضايا تركات')}</h2>
          <p className="muted">
            {t('ملف تركة مستقل تمامًا: حصر الورثة، محرك الفروض، المسح الميداني بوحدات القسمة اليمنية، الجلسات المحمية بالقفل التسلسلي، تراكيز وفروز القسمة، وسجل التسليم — بترويسة المكتب الديناميكية.')}
          </p>
        </div>
        <div className="module-tools">
          <button
            className="btn ghost small"
            onClick={checkFieldIntegrity}
            disabled={integrityBusy}
            title="فحص بصمات كل ملفات PDF لتقارير الميدان مقابل سجلاتها — للقراءة فقط"
          >
            {integrityBusy ? 'جارٍ الفحص…' : '🔎 فحص سلامة تقارير الميدان'}
          </button>
          <Link className="btn ghost small" to="/estates/legacy">
            الأرشيف القديم
          </Link>
          {canEdit && (
            <button className="btn primary" onClick={() => setWizard(true)}>
              + قضية تركة جديدة
            </button>
          )}
        </div>
      </section>

      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}

      {integrity && (
        <div className="card est-integrity">
          <div className="est-integrity-head">
            <div>
              <h3>سلامة تقارير الميدان في ملفات التركة</h3>
              <p className="muted small">
                فحص للقراءة فقط يقارن بصمة SHA-256 وحجم كل ملف PDF بسجل تقريره. لا يعيد توليد أي نسخة ولا يعدّل أي ملف.
              </p>
            </div>
            <div className="est-integrity-head-actions">
              <span className={`est-integrity-verdict ${integrity.ok ? 'ok' : 'warn'}`}>
                {integrity.ok ? '✓ لا مشاكل' : `⚠ ${integrity.issues?.length || 0} مشكلة`}
              </span>
              <button className="btn ghost small" onClick={() => setIntegrity(null)}>
                إغلاق
              </button>
            </div>
          </div>

          <div className="est-integrity-stats">
            {[
              ['ملفات التركة', integrity.totals?.cases || 0],
              ['التقارير', integrity.totals?.reports || 0],
              ['ملفات PDF', integrity.totals?.with_pdf || 0],
              ['سليمة', integrity.totals?.ok || 0],
              ['مفقودة', integrity.totals?.missing || 0],
              ['مستبدلة', integrity.totals?.replaced || 0],
            ].map(([label, value]) => (
              <div key={String(label)}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>

          {integrity.issues?.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ملف التركة</th>
                    <th>التقرير</th>
                    <th>الحالة</th>
                    <th>البصمة المسجلة</th>
                    <th>البصمة الفعلية</th>
                    <th>السبب</th>
                  </tr>
                </thead>
                <tbody>
                  {integrity.issues.map((item: AnyRow) => (
                    <tr key={item.report_id}>
                      <td>
                        <strong dir="ltr">{item.case_no}</strong>
                        <div className="muted small" data-no-translate>{item.deceased_name}</div>
                      </td>
                      <td>
                        {item.title}
                        <div className="muted small">نسخة {item.pdf_version || '—'} · {item.report_status}</div>
                      </td>
                      <td>
                        <span className={`est-integrity-status ${item.status}`}>
                          {({
                            missing: 'مفقود',
                            replaced: 'مستبدل',
                            record_incomplete: 'سجل ناقص',
                            archive_mismatch: 'أرشيف مختلف',
                          } as Record<string, string>)[item.status] || item.status}
                        </span>
                      </td>
                      <td className="mono small" dir="ltr">
                        {item.recorded_sha256 ? `${String(item.recorded_sha256).slice(0, 16)}…` : '—'}
                      </td>
                      <td className="mono small" dir="ltr">
                        {item.actual_sha256 ? `${String(item.actual_sha256).slice(0, 16)}…` : 'لا يوجد ملف'}
                      </td>
                      <td className="small">{item.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="ok small">
              ✓ كل ملفات PDF الموجودة مطابقة لسجلات تقاريرها.{' '}
              {integrity.totals?.not_generated
                ? `ويوجد ${integrity.totals.not_generated} تقريرًا بلا نسخة PDF مولّدة بعد.`
                : ''}
            </p>
          )}

          <p className="muted small est-integrity-foot">
            آخر فحص: {integrity.checked_at ? fmtDate(integrity.checked_at) : '—'}
            {integrity.totals?.record_incomplete ? ` · سجلات ناقصة: ${integrity.totals.record_incomplete}` : ''}
            {integrity.totals?.archive_mismatch ? ` · أرشيف مختلف: ${integrity.totals.archive_mismatch}` : ''}
          </p>
        </div>
      )}

      <div className={`arb-workspace${selected ? ' has-case' : ''}`}>
        {/* ------------------------- الشجرة ------------------------- */}
        <aside className="arb-pane arb-tree">
          <div className="arb-pane-head">
            <h3>شجرة التركات</h3>
            <span className="pill">{cases.length}</span>
          </div>
          <input className="arb-search" placeholder="ابحث برقم الملف أو اسم المورث…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {loading && <p className="muted small">جارٍ تحميل الملفات…</p>}
          <ul className="arb-case-list">
            {filtered.map((c) => (
              <li key={c.id}>
                <button className={`arb-case-item${selected?.id === c.id ? ' active' : ''}`} onClick={() => open(c)}>
                  <span className="arb-case-no" dir="ltr">
                    {c.case_no}
                  </span>
                  <strong>{c.deceased_name}</strong>
                  <small>{c.subject}</small>
                  <small className="muted">
                    {c.heirs_count} وارثًا · {c.assets_count} أصلًا · {c.sessions_count} جلسة
                  </small>
                </button>
                {selected?.id === c.id && data?.case?.id === c.id && (
                  <div className="arb-doc-tree">
                    <button className="est-tree-folder" onClick={() => setTab('file')}>
                      📁 الوثائق الإثباتية وبصائر المورث
                      <span>{data.case.proof_file_key ? '✓' : '—'}</span>
                    </button>
                    <button className="est-tree-folder" onClick={() => setTab('assets')}>
                      📁 محاضر الجرد وبيانات المسح والكروكي
                      <span>{assets.filter((a) => a.survey?.report_file_key || a.survey?.map_file_key).length}</span>
                    </button>
                    <button className="est-tree-folder" onClick={() => setTab('team')}>
                      📁 القسامون والعدول والمهندس المساح
                      <span>{data.experts?.length || 0}</span>
                    </button>
                    <div className="est-tree-group">📁 حوافظ مستندات الورثة</div>
                    {heirs.map((h) => (
                      <button key={h.id} className={`est-tree-folder sub${focusHeir === h.id && tab === 'exhibits' ? ' active' : ''}`} onClick={() => openHeir(h.id)} title={`حوافظة ${h.name}`} data-no-translate>
                        <span data-no-translate>
                          H{h.heir_seq} — {h.name}
                        </span>
                        <span>{heirExhibits(h.id).length}</span>
                      </button>
                    ))}
                    <button className="est-tree-folder" onClick={() => setTab('distributions')}>
                      📁 التراكيز والفروز وسجل التسليم
                      <span>
                        {['tarkeaz', 'farz', 'delivery'].filter((k) => data.distributions?.[k]).length}/3
                      </span>
                    </button>
                  </div>
                )}
              </li>
            ))}
            {!loading && filtered.length === 0 && <li className="muted small">لا توجد ملفات تركة بعد.</li>}
          </ul>
        </aside>

        {/* ------------------------- مساحة العمل ------------------------- */}
        <section className="arb-pane arb-work">
          {!selected && (
            <div className="arb-empty">
              <div className="arb-empty-icon">🌳</div>
              <h3>اختر ملف تركة من الشجرة</h3>
              <p className="muted">
                أو افتح ملفًا جديدًا عبر سبعة تبويبات: البيانات الأساسية، الهيئة والصلاحيات الميدانية، المورث والورثة،
                الوثائق، الأصول والمسح، الخصوم، ومحاكي القسمة.
              </p>
            </div>
          )}
          {selected && !data && <p className="muted">جارٍ تحميل ملف التركة…</p>}
          {selected && data && (
            <>
              <div className="arb-case-head">
                <div>
                  <span className="pill">{data.case.status}</span>
                  <h3>
                    تركة {data.case.deceased_name} <span className="muted" dir="ltr">— {data.case.case_no}</span>
                  </h3>
                  <p className="muted small">
                    {data.case.subject} · وفاة {fmtDate(data.case.deceased_death_date)} · {data.case.commission_type}
                  </p>
                </div>
                <div className="module-tools">
                  <button
                    className="btn primary"
                    disabled={!canEdit}
                    onClick={() => setMinuteOpen(true)}
                    title="توليد محضر جلسة الفرز القادمة وطباعته بترويسة المكتب"
                  >
                    🖨 توليد محضر جلسة للطباعة
                  </button>
                  <button className="btn ghost small" onClick={reload}>
                    ↻ تحديث
                  </button>
                </div>
              </div>

              {minuteOpen && (
                <MinuteGeneratorDialog
                  open={minuteOpen}
                  kindLabel={`محضر جلسة فرز وقسمة — ${data.case.case_no}`}
                  nextSeq={data.rules.next_session_seq}
                  refLabel={`${data.case.case_no}-MIN-${data.rules.next_session_seq}`}
                  blockedReason={
                    data.case.final_locked
                      ? 'الملف مقفل نهائيًا — التعديل لمدير المكتب فقط.'
                      : !data.case.proof_file_key
                        ? 'وثيقة إثبات صفة الورثة غير مرفوعة — ارفعها أولًا من تبويب «ملف التركة».'
                        : !data.rules.last_session_archived
                          ? `أرشف وارفع المحضر الموقّع للجلسة ${data.sessions[data.sessions.length - 1]?.seq} قبل توليد محضر جديد.`
                          : ''
                  }
                  canEdit={canEdit}
                  defaultPlace={data.sessions[data.sessions.length - 1]?.place || ''}
                  onClose={() => setMinuteOpen(false)}
                  onSubmit={async ({ session_date, place, pages, letterhead, minute_court, minute_judge, minute_members }) => {
                    const res = await run(
                      () =>
                        api.post(`/est/cases/${selected.id}/sessions`, {
                          session_date,
                          place,
                          letterhead,
                          minute_court,
                          minute_judge,
                          minute_members,
                        }),
                      'أُنشئ المحضر — وقّعه حيًّا ثم ارفع النسخة الموقّعة لقفله.'
                    );
                    if (!res) return false;
                    const created = (res.sessions || [])[(res.sessions || []).length - 1];
                    /* المعاينة داخل النظام: صفحة الطباعة على خادم المكتب تحتاج
                       جلسة الجهاز، والمتصفح الخارجي لا يملكها. */
                    setMinutePreview({
                      path: `/est/cases/${selected.id}/print/minutes?session=${created?.id || ''}&pages=${pages}&letterhead=${letterhead}`,
                      title: `محضر الجلسة ${created?.minute_no || ''}`,
                    });
                    setMinuteOpen(false);
                    setTab('sessions');
                    return true;
                  }}
                />
              )}
              {minutePreview && (
                <MinutePrintPreview
                  path={minutePreview.path}
                  title={minutePreview.title}
                  onClose={() => setMinutePreview(null)}
                />
              )}

              <div className="tabs arb-tabbar">
                {tabs.map(([key, label]) => (
                  <button key={key} className={`tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>
                    {label}
                  </button>
                ))}
              </div>

              {tab === 'file' && <FileTab data={data} id={selected.id} canEdit={canEdit} run={run} />}
              {tab === 'heirs' && <HeirsTab data={data} id={selected.id} canEdit={canEdit} run={run} />}
              {tab === 'assets' && <AssetsTab data={data} id={selected.id} canEdit={canEdit} run={run} />}
              {tab === 'sessions' && <SessionsTab data={data} id={selected.id} canEdit={canEdit} run={run} />}
              {tab === 'exhibits' && (
                <ExhibitsTab data={data} id={selected.id} canEdit={canEdit} run={run} focusHeir={focusHeir} focusTick={focusTick} />
              )}
              {tab === 'distributions' && <DistributionsTab data={data} id={selected.id} canEdit={canEdit} run={run} />}
              {tab === 'liabilities' && <LiabilitiesTab data={data} id={selected.id} canEdit={canEdit} run={run} />}
              {tab === 'team' && <TeamTab data={data} id={selected.id} canEdit={canEdit} run={run} />}
            </>
          )}
        </section>

        {/* ------------------------- لوحة التحكم السريعة ------------------------- */}
        <aside className="arb-pane arb-quick">
          <div className="arb-pane-head">
            <h3>الطباعة والمهل</h3>
          </div>
          {selected && data ? (
            <>
              <div className="est-kpis">
                <div>
                  <span>صافي التركة</span>
                  <strong>{fmtMoney(data.inheritance.totals.net)}</strong>
                </div>
                <div>
                  <span>مجموع المساحة</span>
                  <strong>{data.inheritance.totals.area_sqm} م²</strong>
                </div>
                <div>
                  <span>اكتمال التوزيع</span>
                  <strong className={data.inheritance.valid ? 'ok-text' : 'arb-danger'}>
                    {data.inheritance.totalPercent}%
                  </strong>
                </div>
              </div>

              <h4 className="est-side-title">أدوات الطباعة</h4>
              <div className="est-print-list">
                {[
                  ['case', '📄 بيانات ملف التركة'],
                  ['inventory', '📋 وثيقة حصر الأصول'],
                  ['project', '🧾 تقرير مشروع قسمة'],
                  ['tarkeaz', '📑 تراكيز القسمة'],
                  ['farz', '📑 فروز القسمة'],
                  ['delivery', '✍ استمارة التسليم'],
                ].map(([kind, label]) => (
                  <a key={kind} className="btn ghost small" href={printUrl(`/est/cases/${selected.id}/print/${kind}`)} target="_blank" rel="noreferrer">
                    {label}
                  </a>
                ))}
              </div>

              <h4 className="est-side-title">المهل القانونية</h4>
              {(data.deadlines || []).length === 0 && <p className="muted small">لا مهل قريبة خلال النافذة الحالية.</p>}
              <div className="est-deadline-list">
                {(data.deadlines || []).map((d: AnyRow) => (
                  <div key={d.id} className={`est-deadline${d.passed ? ' passed' : ''}`}>
                    <strong>{d.label}</strong>
                    <span className="small">
                      {d.passed ? 'تجاوزت بـ ' : 'متبقٍ '}
                      {Math.abs(d.days_left)} يومًا
                    </span>
                    <small className="muted">{fmtDate(d.due)}</small>
                  </div>
                ))}
              </div>
              <Countdown due={data.deadlines?.[0]?.due} label="أقرب مهلة" />

              <div className="est-side-note muted small">
                المرجع الشرعي: {data.case.legal_ref || 'قانون الأحوال الشخصية اليمني'} · المذهب: {SCHOOLS.find(([k]) => k === data.inheritance.school)?.[1] || 'الشافعي'}
              </div>
            </>
          ) : (
            <p className="muted small">اختر ملفًا لعرض أدوات الطباعة والمهل.</p>
          )}
        </aside>
      </div>

      {wizard && (
        <NewEstateWizard
          onClose={() => setWizard(false)}
          onCreated={async (created: AnyRow) => {
            setWizard(false);
            await loadCases();
            if (created?.id) {
              setSelected(created);
              await loadCase(created.id);
              flash(`فُتح ملف التركة ${created.case_no}`);
            }
          }}
        />
      )}
    </div>
  );
}

/* ==================================================================== */
/* تبويب ملف التركة + كتل الصياغة                                         */
/* ==================================================================== */
function FileTab({ data, id, canEdit, run }: { data: any; id: string; canEdit: boolean; run: any }) {
  const [form, setForm] = useState<any>({});
  const [draft, setDraft] = useState<any>(data.draft || {});
  const [proof, setProof] = useState<any>({ key: data.case.proof_file_key || '', name: data.case.proof_file_name || '' });
  const [commission, setCommission] = useState<any>({ key: data.case.commission_file_key || '', name: data.case.commission_file_name || '' });

  useEffect(() => {
    setForm({
      request_date: data.case.request_date || '',
      subject: data.case.subject || '',
      legal_ref: data.case.legal_ref || '',
      commission_type: data.case.commission_type || 'رضائي',
      deceased_name: data.case.deceased_name || '',
      deceased_death_date: data.case.deceased_death_date || '',
      deceased_cert_no: data.case.deceased_cert_no || '',
      deceased_national_id: data.case.deceased_national_id || '',
      proof_type: data.case.proof_type || '',
      proof_date: data.case.proof_date || '',
      proof_source: data.case.proof_source || '',
      secretary: data.case.secretary || '',
      finance_officer: data.case.finance_officer || '',
      status: data.case.status || 'قيد الحصر',
      school: data.case.school || 'shafii',
      cluster: (JSON.parse(data.case.cluster_json || '[]') || []).join('، '),
    });
    setDraft(data.draft || {});
    setProof({ key: data.case.proof_file_key || '', name: data.case.proof_file_name || '' });
    setCommission({ key: data.case.commission_file_key || '', name: data.case.commission_file_name || '' });
  }, [data.case.id, data.case.updated_at]);

  const save = () =>
    run(
      () =>
        api.patch(`/est/cases/${id}`, {
          ...form,
          cluster: String(form.cluster || '').split(/[،,]/).map((s: string) => s.trim()).filter(Boolean),
          proof: {
            type: form.proof_type,
            date: form.proof_date,
            source: form.proof_source,
            file_key: proof.key,
            file_name: proof.name,
          },
          commission: { file_key: commission.key, file_name: commission.name },
        }),
      'حُفظت البيانات الأساسية.'
    );

  return (
    <div className="stack-sm">
      <div className="card arb-card">
        <h3>البيانات الأساسية للتركة</h3>
        <div className="grid-2">
          <Field label="رقم ملف التركة">
            <input value={data.case.case_no} readOnly dir="ltr" />
          </Field>
          <Field label="تاريخ تسجيل الطلب">
            <input type="date" value={form.request_date || ''} onChange={(e) => setForm({ ...form, request_date: e.target.value })} />
          </Field>
          <Field label="موضوع القسمة">
            <input value={form.subject || ''} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
          </Field>
          <Field label="نوع التكليف">
            <select value={form.commission_type} onChange={(e) => setForm({ ...form, commission_type: e.target.value })}>
              <option>قضائي</option>
              <option>رضائي</option>
            </select>
          </Field>
          <div className="span-2">
            <Field label="المرجع الشرعي والقانوني">
              <input value={form.legal_ref || ''} onChange={(e) => setForm({ ...form, legal_ref: e.target.value })} />
            </Field>
          </div>
          <div className="span-2">
            <Field label="الأرشفة العنقودية — قضايا فرعية مرتبطة (مفصولة بفاصلة)">
              <input value={form.cluster || ''} placeholder="إثبات وراثة، عزل وصي، قسمة إجبار" onChange={(e) => setForm({ ...form, cluster: e.target.value })} />
            </Field>
          </div>
          <Field label="المورث">
            <input value={form.deceased_name || ''} onChange={(e) => setForm({ ...form, deceased_name: e.target.value })} />
          </Field>
          <Field label="تاريخ الوفاة">
            <input type="date" value={form.deceased_death_date || ''} onChange={(e) => setForm({ ...form, deceased_death_date: e.target.value })} />
          </Field>
          <Field label="رقم شهادة الوفاة">
            <input value={form.deceased_cert_no || ''} onChange={(e) => setForm({ ...form, deceased_cert_no: e.target.value })} />
          </Field>
          <Field label="الرقم الوطني">
            <input value={form.deceased_national_id || ''} onChange={(e) => setForm({ ...form, deceased_national_id: e.target.value })} />
          </Field>
          <Field label="أمين السر">
            <input value={form.secretary || ''} onChange={(e) => setForm({ ...form, secretary: e.target.value })} />
          </Field>
          <Field label="المسؤول المالي">
            <input value={form.finance_officer || ''} onChange={(e) => setForm({ ...form, finance_officer: e.target.value })} />
          </Field>
          <Field label="المذهب المعتمد">
            <select value={form.school} onChange={(e) => setForm({ ...form, school: e.target.value })}>
              {SCHOOLS.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="حالة الملف">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {['قيد الحصر', 'قيد النظر', 'قيد القسمة', 'منتهي'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="module-tools" style={{ marginTop: 10 }}>
          <button className="btn success" disabled={!canEdit} onClick={save}>
            حفظ البيانات
          </button>
          <a className="btn gold small" href={printUrl(`/est/cases/${id}/print/case`)} target="_blank" rel="noreferrer">
            🖨 طباعة الغلاف
          </a>
        </div>
      </div>

      <div className="card arb-card">
        <h3>الوثائق الإثباتية (إلزامية لجلسات الفرز)</h3>
        <div className="grid-2">
          <Field label="نوع الوثيقة">
            <select value={form.proof_type || ''} onChange={(e) => setForm({ ...form, proof_type: e.target.value })}>
              <option value="">— اختر —</option>
              {PROOF_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="تاريخها">
            <input type="date" value={form.proof_date || ''} onChange={(e) => setForm({ ...form, proof_date: e.target.value })} />
          </Field>
          <Field label="مصدرها">
            <input value={form.proof_source || ''} onChange={(e) => setForm({ ...form, proof_source: e.target.value })} />
          </Field>
          <div className="span-2">
            <Upload label="نسخة وثيقة حصر الورثة (PDF / سكانر)" value={proof} onPicked={setProof} />
          </div>
          {form.commission_type === 'قضائي' && (
            <div className="span-2">
              <Upload label="صورة التكليف من المحكمة" value={commission} onPicked={setCommission} />
            </div>
          )}
        </div>
        <p className={data.case.proof_file_key ? 'ok small' : 'muted small'}>
          {data.case.proof_file_key ? '✓ وثيقة إثبات صفة الورثة مؤرشفة — يمكن جدولة جلسات الفرز.' : '⚠ لا تُجدول جلسة فرز قبل رفع وثيقة إثبات صفة الورثة.'}
        </p>
        <button className="btn success" disabled={!canEdit} onClick={save}>
          حفظ الوثائق
        </button>
      </div>

      <div className="card arb-card">
        <h3>محرر الصياغة — الكتل الإلزامية</h3>
        <div className="draft-editor">
          <div className="draft-editor-text">
            {[
              ['preamble', 'الديباجة وتأصيل المسألة الإرثية'],
              ['facts', 'الوقائع وبيان المسح وتقييم التركة والمخططات الهندسية'],
              ['concentration', 'تراكيز السهام'],
              ['distribution', 'الفروز'],
            ].map(([key, label]) => (
              <Field key={key} label={label}>
                <textarea rows={5} value={draft[key] || ''} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
              </Field>
            ))}
          </div>
          <LegalAssistantPanel
            context={`${draft.preamble || ''} ${draft.facts || ''} ${data?.case?.deceased_name || ''}`}
            onInsert={(t) => setDraft((d: AnyRow) => ({ ...d, preamble: d.preamble ? `${d.preamble}\n\n${t}` : t }))}
          />
        </div>
        <button
          className="btn success"
          disabled={!canEdit}
          onClick={() => run(() => api.put(`/est/cases/${id}/draft`, draft), 'حُفظت كتل الصياغة.')}
        >
          حفظ الصياغة
        </button>
      </div>
    </div>
  );
}

/* ==================================================================== */
/* تبويب الورثة والفروض                                                   */
/* ==================================================================== */
function HeirsTab({ data, id, canEdit, run }: { data: any; id: string; canEdit: boolean; run: any }) {
  const [rows, setRows] = useState<AnyRow[]>([]);
  useEffect(() => {
    setRows(
      (data.heirs || []).map((h: AnyRow) => ({
        ...h,
        sub_text: showSubHeirs(h.sub_heirs || []),
      }))
    );
  }, [data.case.id, data.case.updated_at]);

  const setAt = (i: number, patch: AnyRow) => setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const save = () =>
    run(
      () =>
        api.put(`/est/cases/${id}/heirs`, {
          items: rows.map((r) => ({
            ...r,
            sub_heirs: parseSubHeirs(r.sub_text || ''),
          })),
        }),
      'حُفظ الورثة وأُعيد حساب الفروض.'
    );

  return (
    <div className="stack-sm">
      <div className="card arb-card">
        <div className="module-head">
          <h3>جدول الورثة</h3>
          <button className="btn ghost small" disabled={!canEdit} onClick={() => setRows([...rows, emptyHeir()])}>
            + إضافة وارث
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>الاسم</th>
                <th>الجنس</th>
                <th>الصلة</th>
                <th>الحالة</th>
                <th>تاريخ الميلاد</th>
                <th>الولي/الوصي</th>
                <th>صفة الموقّع</th>
                <th>سند التمثيل</th>
                <th>ورثة الوارث المتوفى</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id || i}>
                  <td>{i + 1}</td>
                  <td>
                    <input value={r.name || ''} onChange={(e) => setAt(i, { name: e.target.value })} />
                  </td>
                  <td>
                    <select value={r.gender || 'ذكر'} onChange={(e) => setAt(i, { gender: e.target.value })}>
                      <option>ذكر</option>
                      <option>أنثى</option>
                    </select>
                  </td>
                  <td>
                    <select value={r.relation || 'son'} onChange={(e) => setAt(i, { relation: e.target.value })}>
                      {RELATIONS.map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select value={r.status || 'حي'} onChange={(e) => setAt(i, { status: e.target.value })}>
                      {['حي', 'متوفى', 'قاصر', 'مفقود'].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input type="date" value={r.birth_date || ''} onChange={(e) => setAt(i, { birth_date: e.target.value })} />
                  </td>
                  <td>
                    <input value={r.guardian || ''} placeholder="اسم الولي/الهاتف" onChange={(e) => setAt(i, { guardian: e.target.value })} />
                  </td>
                  <td>
                    <select
                      value={r.signer_capacity || ''}
                      onChange={(e) => setAt(i, { signer_capacity: e.target.value })}
                      title="صفة من سيوقّع على هذه الأكليشة"
                    >
                      <option value="">— لم تُحدَّد —</option>
                      {SIGNER_CAPACITIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      value={r.capacity_basis || ''}
                      placeholder="رقم الوكالة/الوصاية وتاريخها"
                      disabled={!r.signer_capacity || r.signer_capacity === 'حاضر شخصيًا'}
                      onChange={(e) => setAt(i, { capacity_basis: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      value={r.sub_text || ''}
                      placeholder="اسم:ابن، اسم:بنت"
                      disabled={r.status !== 'متوفى'}
                      onChange={(e) => setAt(i, { sub_text: e.target.value })}
                      title="لمناسخة نصيب الوارث المتوفى إلى ورثته"
                    />
                  </td>
                  <td>
                    <button className="btn ghost small" disabled={!canEdit} onClick={() => setRows(rows.filter((_, idx) => idx !== i))}>
                      حذف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          يُمنع الحفظ إذا لم يكتمل التوزيع 100% (فروض + عصبات + عول/رد + مناسخات).
          <br />
          ولا تُقفل الأكليشة إذا حضر وارث بلا صفة موقّع، أو وكيل/وصي بلا سند تمثيل — «حاضر شخصيًا» لا يحتاج سندًا.
        </p>
        <button className="btn primary" disabled={!canEdit} onClick={save}>
          حفظ الورثة
        </button>
      </div>

      <div className="card arb-card">
        <div className="module-head">
          <h3>محاكي القسمة الشرعية</h3>
          <span className={`pill ${data.inheritance.valid ? '' : 'warn'}`}>{data.inheritance.status || data.inheritance.totalPercent + '%'}</span>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>الوارث</th>
                <th>السهم</th>
                <th>النسبة</th>
                <th>الصافي المالي</th>
                <th>المساحة (م²)</th>
                <th>الأساس</th>
              </tr>
            </thead>
            <tbody>
              {(data.inheritance.rows || []).map((r: AnyRow, i: number) => (
                <tr key={`${r.name}-${i}`} className={r.percent ? '' : 'muted'}>
                  <td>
                    {r.name} {r.via ? <small className="muted">({r.via})</small> : null}
                  </td>
                  <td dir="ltr">{r.fraction}</td>
                  <td>{r.percent}%</td>
                  <td>{fmtMoney(r.amount)}</td>
                  <td>{r.area_sqm}</td>
                  <td className="small">{r.basis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.inheritance.warnings?.length > 0 && (
          <ul className="est-warnings">
            {data.inheritance.warnings.map((w: string, i: number) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        )}
        {data.inheritance.notes?.length > 0 && (
          <details>
            <summary>ملاحظات المذهب والحجب ({data.inheritance.notes.length})</summary>
            <ul>
              {data.inheritance.notes.map((n: string, i: number) => (
                <li key={i} className="small muted">
                  {n}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

/* ==================================================================== */
/* تبويب الأصول والمسح                                                    */
/* ==================================================================== */
function AssetsTab({ data, id, canEdit, run }: { data: any; id: string; canEdit: boolean; run: any }) {
  const [rows, setRows] = useState<AnyRow[]>([]);
  const [survey, setSurvey] = useState<AnyRow>({});
  const [report, setReport] = useState<any>(null);
  const [map, setMap] = useState<any>(null);

  useEffect(() => {
    setRows((data.assets || []).map((a: AnyRow) => ({ ...a })));
    setSurvey({});
    setReport(null);
    setMap(null);
  }, [data.case.id, data.case.updated_at]);

  const setAt = (i: number, patch: AnyRow) => setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const current = survey.asset_id ? rows.find((r) => r.id === survey.asset_id) : null;

  const saveAssets = () =>
    run(
      () =>
        api.put(`/est/cases/${id}/assets`, {
          items: rows.map((r) => ({ ...r, photos: [] })),
        }),
      'حُفظ حصر الأصول وأُعيد حساب الأنصبة المساحية.'
    );

  const saveSurvey = () => {
    const asset = survey.asset_id ? rows.find((r) => r.id === survey.asset_id) : null;
    if (!asset) return;
    return run(
      () =>
        api.put(`/est/cases/${id}/survey/${asset.id}`, {
          method: survey.method || 'رقمي',
          area: survey.area ?? asset.area,
          unit: survey.unit || asset.unit,
          value: survey.value ?? asset.value,
          surveyor: survey.surveyor || '',
          survey_date: survey.survey_date || '',
          report_file_key: report?.key || asset.survey?.report_file_key || '',
          report_file_name: report?.name || asset.survey?.report_file_name || '',
          map_file_key: map?.key || asset.survey?.map_file_key || '',
          map_file_name: map?.name || asset.survey?.map_file_name || '',
          notes: survey.notes || '',
        }),
      'حُفظت بيانات المسح وربطت بحاسبة التركات.'
    );
  };

  const objections = (data.survey || []).filter((s: AnyRow) => s.objection_status !== 'filed');

  return (
    <div className="stack-sm">
      <div className="card arb-card">
        <div className="module-head">
          <h3>حصر الأصول والأراضي</h3>
          <div className="module-tools">
            <button className="btn ghost small" disabled={!canEdit} onClick={() => setRows([...rows, emptyAsset()])}>
              + إضافة أصل
            </button>
            <a className="btn ghost small" href={printUrl(`/est/cases/${id}/print/inventory`)} target="_blank" rel="noreferrer">
              🖨 توليد وثيقة حصر الأصول
            </a>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>الأصل</th>
                <th>النوع</th>
                <th>الملكية</th>
                <th>الموضع</th>
                <th>المساحة</th>
                <th>الوحدة</th>
                <th>م²</th>
                <th>سعر الوحدة</th>
                <th>القطعة</th>
                <th>التقييم</th>
                <th>البصيرة</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id || i}>
                  <td>{i + 1}</td>
                  <td>
                    <input value={r.title || ''} onChange={(e) => setAt(i, { title: e.target.value })} />
                  </td>
                  <td>
                    <select value={r.kind || 'عقار'} onChange={(e) => setAt(i, { kind: e.target.value })}>
                      {ASSET_KINDS.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select value={r.origin || 'إرث'} onChange={(e) => setAt(i, { origin: e.target.value })}>
                      <option>إرث</option>
                      <option>شراء خاص بالمورث</option>
                    </select>
                  </td>
                  <td>
                    <input value={r.location || ''} onChange={(e) => setAt(i, { location: e.target.value })} />
                  </td>
                  <td>
                    <input type="number" min={0} step="0.01" value={r.area ?? 0} onChange={(e) => setAt(i, { area: Number(e.target.value) })} />
                  </td>
                  <td>
                    <select value={r.unit || 'متر مربع'} onChange={(e) => setAt(i, { unit: e.target.value })}>
                      {UNITS.map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                  </td>
                  <td>{r.unit === 'جزاف' ? '—' : toSqm(r.area, r.unit).toFixed(2)}</td>
                  <td>
                    <input type="number" min={0} value={r.unit_price ?? 0} onChange={(e) => setAt(i, { unit_price: Number(e.target.value) })} />
                  </td>
                  <td>
                    <input value={r.plot_no || ''} onChange={(e) => setAt(i, { plot_no: e.target.value })} />
                  </td>
                  <td>
                    <input type="number" min={0} value={r.value ?? 0} onChange={(e) => setAt(i, { value: Number(e.target.value) })} />
                  </td>
                  <td>
                    <input value={r.deed_no || ''} onChange={(e) => setAt(i, { deed_no: e.target.value })} />
                  </td>
                  <td>
                    <button className="btn ghost small" disabled={!canEdit} onClick={() => setRows(rows.filter((_, idx) => idx !== i))}>
                      حذف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button className="btn primary" disabled={!canEdit} onClick={saveAssets}>
          حفظ الأصول
        </button>
      </div>

      <div className="card arb-card">
        <h3>بيانات المسح الهندسي والكروكي</h3>
        <div className="grid-2">
          <Field label="الأصل">
            <select value={survey.asset_id || ''} onChange={(e) => setSurvey({ ...survey, asset_id: e.target.value })}>
              <option value="">— اختر أصلًا —</option>
              {rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="طريقة الإدخال">
            <select value={survey.method || 'رقمي'} onChange={(e) => setSurvey({ ...survey, method: e.target.value })}>
              <option>رقمي</option>
              <option>مستندي</option>
            </select>
          </Field>
          {current && (
            <>
              <Field label="المساحة">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={survey.area ?? current.area ?? 0}
                  onChange={(e) => setSurvey({ ...survey, area: Number(e.target.value) })}
                />
              </Field>
              <Field label="الوحدة اليمنية">
                <select value={survey.unit || current.unit || 'متر مربع'} onChange={(e) => setSurvey({ ...survey, unit: e.target.value })}>
                  {UNITS.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </Field>
              <Field label="التقييم المالي">
                <input
                  type="number"
                  min={0}
                  value={survey.value ?? current.value ?? 0}
                  onChange={(e) => setSurvey({ ...survey, value: Number(e.target.value) })}
                />
              </Field>
              <Field label="المهندس المساح">
                <input value={survey.surveyor || current.survey?.surveyor || ''} onChange={(e) => setSurvey({ ...survey, surveyor: e.target.value })} />
              </Field>
              <Field label="تاريخ المسح">
                <input type="date" value={survey.survey_date || current.survey?.survey_date || ''} onChange={(e) => setSurvey({ ...survey, survey_date: e.target.value })} />
              </Field>
              <Field label="ملاحظات المسح">
                <input value={survey.notes || current.survey?.notes || ''} onChange={(e) => setSurvey({ ...survey, notes: e.target.value })} />
              </Field>
              <Upload label="تقرير المسح (PDF / صور)" value={report || (current.survey?.report_file_key ? { key: current.survey.report_file_key, name: current.survey.report_file_name } : null)} onPicked={setReport} />
              <Upload label="الكروكي الهندسي / المخطط" value={map || (current.survey?.map_file_key ? { key: current.survey.map_file_key, name: current.survey.map_file_name } : null)} onPicked={setMap} />
              {current.survey?.area_sqm != null && (
                <p className="span-2 muted small">
                  المساحة المحسوبة: {current.survey.area_sqm} م² — نصيب الوارث يُحدَّث فور الحفظ في محاكي القسمة.
                </p>
              )}
            </>
          )}
        </div>
        <div className="module-tools">
          <button className="btn primary" disabled={!canEdit || !current} onClick={saveSurvey}>
            حفظ بيانات المسح
          </button>
          {current?.survey?.map_file_key && (
            <a className="btn ghost small" href={fileUrl(current.survey.map_file_key)} target="_blank" rel="noreferrer">
              🔍 معاينة الكروكي
            </a>
          )}
          {objections.length > 0 && (
            <button className="btn ghost small" disabled={!canEdit} onClick={() => run(() => api.post(`/est/cases/${id}/objection`, {}), 'سُجّل الاعتراض وأُوقف تنبيه المهلة.')}>
              تسجيل اعتراض على تقرير المسح
            </button>
          )}
        </div>
        {current?.survey?.map_file_key && <KrookiPreview key={current.survey.map_file_key} fileKey={current.survey.map_file_key} name={current.survey.map_file_name} />}
      </div>
    </div>
  );
}

/** معاينة الكروكي الهندسي داخل الواجهة مع تكبير/تصغير */
function KrookiPreview({ fileKey, name }: { fileKey: string; name?: string }) {
  const [zoom, setZoom] = useState(1);
  const isImage = /^image\//i.test(String(name || '')) || /\.(png|jpe?g|webp|gif)$/i.test(String(name || '')) || !/\.pdf$/i.test(String(name || ''));
  return (
    <div className="est-map-preview">
      <div className="module-head">
        <h4>معاينة الكروكي الهندسي</h4>
        <div className="module-tools">
          <button className="btn ghost small" type="button" onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}>
            − تصغير
          </button>
          <span className="small muted">{Math.round(zoom * 100)}%</span>
          <button className="btn ghost small" type="button" onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}>
            + تكبير
          </button>
          <a className="btn ghost small" href={fileUrl(fileKey)} target="_blank" rel="noreferrer">
            فتح الأصل
          </a>
        </div>
      </div>
      <div className="est-map-canvas">
        {isImage ? (
          <img src={fileUrl(fileKey)} alt={name || 'الكروكي الهندسي'} style={{ transform: `scale(${zoom})` }} data-no-translate />
        ) : (
          <iframe title={name || 'الكروكي الهندسي'} src={fileUrl(fileKey)} style={{ width: `${100 * zoom}%`, height: 420 }} data-no-translate />
        )}
      </div>
    </div>
  );
}

/* ==================================================================== */
/* تبويب الجلسات                                                         */
/* ==================================================================== */
function SessionsTab({ data, id, canEdit, run }: { data: any; id: string; canEdit: boolean; run: any }) {
  const [form, setForm] = useState<any>({ session_date: '', session_time: '', place: '', attendees: '' });
  const [archive, setArchive] = useState<Record<string, any>>({});
  const [pages, setPages] = useState(3);
  const [letterhead, setLetterhead] = useState('office');

  const add = async () => {
    await run(
      () =>
        api.post(`/est/cases/${id}/sessions`, {
          ...form,
          decisions: '',
          next_date: '',
          letterhead,
        }),
      'أُنشئت جلسة الفرز — اطبع النموذج ووقّعه حيًّا ثم أرشفه.'
    );
    setForm({ session_date: '', session_time: '', place: '', attendees: '' });
  };

  return (
    <div className="stack-sm">
      <div className="card arb-card">
        <h3>جلسات الفرز الميداني</h3>
        <p className="muted small">
          {data.rules.can_schedule
            ? 'وثيقة إثبات صفة الورثة مؤرشفة — يمكن جدولة الجلسات.'
            : '⚠ يجب رفع وثيقة إثبات صفة الورثة أولًا (تبويب ملف التركة).'}
        </p>
        <label className="small" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          عدد صفحات المحضر المطبوع
          <select value={pages} onChange={(e) => setPages(Number(e.target.value))}>
            {MINUTE_PAGE_OPTIONS.map((n: number) => (
                <option key={n} value={n}>
                  {minutePagesLabel(n)}
                </option>
              ))}
          </select>
        </label>{' '}
        <MinuteLetterheadSelect value={letterhead} onChange={setLetterhead} label="ترويسة المحضر المطبوع" />
        {canEdit && data.rules.can_schedule && (
          <div className="grid-2">
            <Field label="تاريخ الجلسة">
              <input type="date" value={form.session_date} onChange={(e) => setForm({ ...form, session_date: e.target.value })} />
            </Field>
            <Field label="الوقت">
              <input type="time" value={form.session_time} onChange={(e) => setForm({ ...form, session_time: e.target.value })} />
            </Field>
            <Field label="المكان">
              <input value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })} />
            </Field>
            <Field label="الحاضرون">
              <input value={form.attendees} onChange={(e) => setForm({ ...form, attendees: e.target.value })} />
            </Field>
            <div className="span-2">
              <button className="btn primary" onClick={add}>
                + إنشاء جلسة {data.rules.next_session_seq}
              </button>
            </div>
          </div>
        )}
      </div>

      {(data.sessions || []).map((s: AnyRow) => (
        <div key={s.id} className="card arb-card">
          <div className="module-head">
            <div>
              <strong dir="ltr">{s.minute_no}</strong>
              <span className="pill" style={{ marginInlineStart: 8 }}>
                {s.status === 'archived_locked' ? 'مؤرشف ومقفل' : 'مسودة'}
              </span>
              {s.status === 'archived_locked' && s.minutes_paper_only ? (
                <span
                  className="pill"
                  style={{ marginInlineStart: 6 }}
                  title="النسخة المرفوعة ورقة مكتوبة بخط اليد ومصوّرة بالسكانر — لا تحمل بصمة QR مقروءة"
                >
                  نسخة ورقية بلا بصمة
                </span>
              ) : null}
              <p className="muted small">
                {fmtDate(s.session_date)} {s.session_time || ''} — {s.place || 'بلا مكان'}
              </p>
            </div>
            <div className="module-tools">
              <a
                className="btn ghost small"
                href={printUrl(`/est/cases/${id}/print/minutes?session=${s.id}&pages=${pages}&letterhead=${s.minute_letterhead || letterhead}`)}
                target="_blank"
                rel="noreferrer"
              >
                🖨 طباعة المحضر ({minutePagesLabel(pages)})
              </a>
              {s.minutes_file_key && (
                <a className="btn ghost small" href={fileUrl(s.minutes_file_key)} target="_blank" rel="noreferrer">
                  عرض الموقّع
                </a>
              )}
            </div>
            {s.status === 'archived_locked' && s.archived_by && (
              <p className="small muted">رُفع بواسطة: {s.archived_by}{s.archived_at ? ` — ${fmtDate(s.archived_at)}` : ''}</p>
            )}
          </div>
          {s.status !== 'archived_locked' && canEdit && (
            <div className="row-actions" style={{ marginBottom: 8 }}>
              <MinuteLetterheadSelect
                value={s.minute_letterhead || 'office'}
                onChange={(value) =>
                  run(
                    () => api.patch(`/est/cases/${id}/sessions/${s.id}`, { letterhead: value }),
                    'حُفظت ترويسة المحضر'
                  )
                }
                label="ترويسة طباعة المسودة"
              />
            </div>
          )}
          {s.attendees && <p className="small">الحاضرون: {s.attendees}</p>}
          {s.decisions && <p className="small">قرارات: {s.decisions}</p>}
          {s.status !== 'archived_locked' && canEdit && (
            <div className="est-archive-row">
              <Upload
                label="رفع المحضر الموقّع (سكانر/كاميرا) — يُقفل بعد الأرشفة"
                value={archive[s.id] || null}
                onPicked={(file) => setArchive({ ...archive, [s.id]: file })}
              />
              <button
                className="btn primary"
                disabled={!archive[s.id]?.key}
                onClick={() =>
                  run(
                    () =>
                      api.post(`/est/cases/${id}/sessions/${s.id}/archive`, {
                        file_key: archive[s.id].key,
                        file_name: archive[s.id].name,
                      }),
                    'أُرشف المحضر وقُفل للقراءة فقط.'
                  )
                }
              >
                🔒 أرشفة وقفل
              </button>
              <button className="btn ghost small" onClick={() => run(() => api.del(`/est/cases/${id}/sessions/${s.id}`), 'حُذفت المسودة ودُقّق الحذف.')}>
                حذف المسودة
              </button>
            </div>
          )}
        </div>
      ))}
      {(data.sessions || []).length === 0 && <p className="muted">لا جلسات بعد — تُنشأ الجلسة الأولى بعد رفع وثيقة الورثة.</p>}
    </div>
  );
}

/* ==================================================================== */
/* تبويب حوافظ الورثة                                                     */
/* ==================================================================== */
function ExhibitsTab({
  data,
  id,
  canEdit,
  run,
  focusHeir,
  focusTick,
}: {
  data: any;
  id: string;
  canEdit: boolean;
  run: any;
  focusHeir: string;
  focusTick: number;
}) {
  const [form, setForm] = useState<any>({
    session_id: '',
    heir_id: '',
    presented_by: 'الطرف الأول',
    doc_type: 'بصيرة',
    minute_page: '',
  });
  const [docs, setDocs] = useState<PickedDoc[]>([]);
  const [checks, setChecks] = useState<Record<string, any>>({});
  const [checking, setChecking] = useState('');

  const verifyPdf = async (kind: string) => {
    setChecking(kind);
    try {
      const res = await api.get(`/est/cases/${id}/${kind}/verify`);
      setChecks((c) => ({ ...c, [kind]: res }));
    } catch (e: any) {
      setChecks((c) => ({ ...c, [kind]: { ok: false, reason: e?.message || 'تعذر التحقق' } }));
    } finally {
      setChecking('');
    }
  };

  useEffect(() => {
    if (!focusHeir) return;
    setForm((f: AnyRow) => ({ ...f, heir_id: focusHeir }));
    const el = document.getElementById(`est-heir-folder-${focusHeir}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focusHeir, focusTick]);

  const add = async () => {
    const res = await run(
      () =>
        api.post(`/est/cases/${id}/exhibits`, {
          session_id: form.session_id,
          heir_id: form.heir_id,
          presented_by: form.presented_by,
          doc_type: form.doc_type,
          minute_page: form.minute_page,
          items: docs.map((d) => ({
            title: d.title,
            file_key: d.key,
            file_name: d.name,
            mime: d.mime,
            size: d.size,
            minute_page: form.minute_page,
          })),
        }),
      docs.length > 1 ? `أُرشف ${docs.length} مستندات بالتسلسل وربطت بالجلسة` : 'أُضيف المستند إلى حوافظة الوارث بالكود المرجعي.'
    );
    if (res) {
      setForm({ session_id: '', heir_id: '', presented_by: 'الطرف الأول', doc_type: 'بصيرة', minute_page: '' });
      setDocs([]);
    }
  };

  const openSessions = (data.sessions || []).filter((s: AnyRow) => s.status !== 'archived_locked');

  return (
    <div className="stack-sm">
      <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
        <a
          className="btn gold small"
          href={printUrl(`/est/cases/${id}/print/exhibits`)}
          target="_blank"
          rel="noreferrer"
        >
          🖨 كشف محتويات حوافظ المستندات
        </a>
      </div>
      {canEdit && openSessions.length > 0 && (
        <div className="card arb-card">
          <h3>إضافة مستند إلى حوافظة وارث</h3>
          <div className="grid-2">
            <Field label="الجلسة">
              <select value={form.session_id} onChange={(e) => setForm({ ...form, session_id: e.target.value })}>
                <option value="">— اختر —</option>
                {openSessions.map((s: AnyRow) => (
                  <option key={s.id} value={s.id}>
                    {s.minute_no}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="الطرف المقدِّم للمستند">
              <select value={form.presented_by} onChange={(e) => setForm({ ...form, presented_by: e.target.value })}>
                <option value="الطرف الأول">الطرف الأول</option>
                <option value="الطرف الثاني">الطرف الثاني</option>
                <option value="أحد الورثة">أحد الورثة</option>
              </select>
            </Field>
            <Field label={form.presented_by === 'أحد الورثة' ? 'الوارث المقدِّم' : 'الوارث (حوافظة اختيارية)'}>
              <select value={form.heir_id} onChange={(e) => setForm({ ...form, heir_id: e.target.value })}>
                <option value="">— بدون وارث —</option>
                {(data.heirs || []).map((h: AnyRow) => (
                  <option data-no-translate key={h.id} value={h.id}>
                    H{h.heir_seq} — {h.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="نوع المستند">
              <select value={form.doc_type} onChange={(e) => setForm({ ...form, doc_type: e.target.value })}>
                {DOC_TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="رقم ورقة المحضر اليدوي">
              <input value={form.minute_page} onChange={(e) => setForm({ ...form, minute_page: e.target.value })} />
            </Field>
            <div className="span-2">
              <MultiFilePicker
                files={docs}
                onChange={setDocs}
                label="رفع مستندات الجلسة (عدة ملفات: سكانر / PDF / صور)"
              />
            </div>
          </div>
          <button
            className="btn primary"
            disabled={
              !form.session_id ||
              docs.length === 0 ||
              docs.some((d) => !d.title.trim()) ||
              (form.presented_by === 'أحد الورثة' && !form.heir_id)
            }
            onClick={add}
          >
            ＋ أرشفة {docs.length > 1 ? `${docs.length} مستندات` : 'المستند'} وتكويدها
          </button>
        </div>
      )}

      {(() => {
        const reports = [data.field_reports?.valuation, data.field_reports?.survey].filter(
          (r: AnyRow | undefined) => r && r.pdf_key
        ) as AnyRow[];
        if (!reports.length) return null;
        return (
          <div className="card arb-card est-report-pdfs">
            <h3>تقارير الميدان المولّدة PDF (مرتبطة بالملف تلقائيًا)</h3>
            <ul className="est-doc-list">
              {reports.map((r: AnyRow) => (
                <li key={r.id}>
                  <a
                    className="est-doc-node"
                    href={apiUrl(`/est/cases/${id}/${r.kind}/pdf`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span className="arb-doc-ref" dir="ltr">PDF</span>
                    <span className="arb-doc-title">
                      {r.kind === 'valuation' ? 'تقرير التثمين العقاري' : 'تقرير المسح الميداني والحصر المساحي'}
                    </span>
                    <span className="arb-doc-meta">
                      نسخة {r.pdf_version || 1} · {r.status} ·{' '}
                      {r.pdf_generated_at ? fmtDate(r.pdf_generated_at) : '—'}
                    </span>
                  </a>
                  <button
                    className="btn ghost small"
                    onClick={() => verifyPdf(r.kind)}
                    disabled={checking === r.kind}
                  >
                    {checking === r.kind ? 'جارٍ التحقق…' : 'تحقق من البصمة'}
                  </button>
                  {r.archive_doc_id && (
                    <a
                      className="btn ghost small"
                      href={printUrl(`/arc/docs/${r.archive_doc_id}/print`)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      فتح من الأرشيف
                    </a>
                  )}
                  {canEdit && (
                    <button
                      className="btn ghost small"
                      onClick={() =>
                        run(
                          () => api.post(`/est/cases/${id}/${r.kind}/pdf`),
                          'أُعيد توليد نسخة PDF وربطها بالملف.'
                        )
                      }
                    >
                      إعادة توليد
                    </button>
                  )}
                  {checks[r.kind] &&
                    (!checks[r.kind].pdf_sha256 || checks[r.kind].pdf_sha256 === r.pdf_sha256) &&
                    (checks[r.kind].ok ? (
                      <p className="ok small est-pdf-check">
                        ✓ مطابق لسجل التقرير · نسخة {checks[r.kind].pdf_version} ·{' '}
                        <span dir="ltr">{String(checks[r.kind].pdf_sha256 || '').slice(0, 16)}…</span>
                        {' · '}
                        {!checks[r.kind].archive
                          ? 'غير مؤرشف بعد'
                          : checks[r.kind].archive.match
                            ? 'مطابق لوثيقة الأرشيف'
                            : '⚠ وثيقة الأرشيف مختلفة'}
                      </p>
                    ) : (
                      <p className="warn small est-pdf-check">
                        ✗ {checks[r.kind].reason || 'الملف لا يطابق سجل التقرير'}
                        {checks[r.kind].actual_sha256 ? (
                          <>
                            {' '}
                            — البصمة الحالية <span dir="ltr">{String(checks[r.kind].actual_sha256).slice(0, 16)}…</span>{' '}
                            والسجل يتوقع <span dir="ltr">{String(checks[r.kind].pdf_sha256 || '').slice(0, 16)}…</span>
                          </>
                        ) : null}
                      </p>
                    ))}
                </li>
              ))}
            </ul>
          </div>
        );
      })()}

      <div className="card arb-card">
        <h3>مستندات الجلسات المرتبة بالتسلسل</h3>
        {(data.exhibits || []).length === 0 ? (
          <p className="muted small">لا مستندات مقدَّمة في الجلسات بعد.</p>
        ) : (
          <ul className="est-doc-list">
            {(data.exhibits || [])
              .slice()
              .sort((a: AnyRow, b: AnyRow) => (a.session_seq - b.session_seq) || String(a.ref_code).localeCompare(String(b.ref_code)))
              .map((x: AnyRow) => (
                <li key={`all-${x.id}`}>
                  <button
                    className="est-doc-node"
                    onClick={() => x.file_key && window.open(fileUrl(x.file_key), '_blank', 'noopener,noreferrer')}
                    title={x.file_key ? 'فتح الملف المرفق' : 'لا ملف مرفق'}
                  >
                    <span className="arb-doc-ref" dir="ltr">{x.ref_code}</span>
                    <span className="arb-doc-title">{x.title}</span>
                    <span className="arb-doc-meta">
                      جلسة {x.session_seq} · {x.presented_by || x.doc_type} · ورقة {x.minute_page || '—'} ·{' '}
                      {x.submitted_at ? fmtDate(x.submitted_at) : '—'} {x.locked ? ' · 🔒' : ''}
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        )}
      </div>

      {(data.heirs || []).map((h: AnyRow) => {
        const docs = (data.exhibits || []).filter((x: AnyRow) => x.heir_id === h.id);
        return (
          <div key={h.id} id={`est-heir-folder-${h.id}`} className={`card arb-card est-heir-folder${focusHeir === h.id ? ' focus' : ''}`}>
            <div className="module-head">
              <h3>
                📁 <span data-no-translate>H{h.heir_seq} — {h.name}</span>
              </h3>
              <div className="row-actions">
                <span className="pill">{docs.length} مستندًا</span>
                <a
                  className="btn ghost small"
                  href={printUrl(`/est/cases/${id}/print/exhibits?heir=${encodeURIComponent(h.id)}`)}
                  target="_blank"
                  rel="noreferrer"
                >
                  🖨 كشف الحافظة
                </a>
              </div>
            </div>
            {docs.length === 0 && <p className="muted small">لا مستندات في حوافظة هذا الوارث بعد.</p>}
            <ul className="est-doc-list">
              {docs.map((x: AnyRow) => (
                <li key={x.id}>
                  <button
                    className="est-doc-node"
                    onClick={() => x.file_key && window.open(fileUrl(x.file_key), '_blank', 'noopener,noreferrer')}
                    title={x.file_key ? 'فتح الملف المرفق' : 'لا ملف مرفق'}
                  >
                    <span className="arb-doc-ref">
                      مستند {x.folder_seq || x.doc_seq}
                    </span>{' '}
                    <span className="muted small" dir="ltr">{x.ref_code}</span>
                    <span className="arb-doc-title">{x.title}</span>
                    <span className="arb-doc-meta">
                      {x.presented_by || x.doc_type} · جلسة {x.session_seq} · ورقة {x.minute_page || '—'} ·{' '}
                      {x.submitted_at ? fmtDate(x.submitted_at) : '—'} {x.locked ? ' · 🔒' : ''}
                    </span>
                  </button>
                  {canEdit && !x.locked && (
                    <button className="btn ghost small" onClick={() => run(() => api.del(`/est/cases/${id}/exhibits/${x.id}`), 'حُذف المستند.')}>
                      حذف
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/* ==================================================================== */
/* تبويب التراكيز والفروز والتسليم                                         */
/* ==================================================================== */
function DistributionsTab({ data, id, canEdit, run }: { data: any; id: string; canEdit: boolean; run: any }) {
  const [court, setCourt] = useState({ court_name: data.distributions?.farz?.court_name || '', court_reg_no: data.distributions?.farz?.court_reg_no || '' });
  const [signed, setSigned] = useState<Record<string, any>>({});
  const [delivery, setDelivery] = useState<any>({ name: '', delivered_at: '', file: null });
  const [farzHeir, setFarzHeir] = useState('');
  const heirsWithShare = (data.inheritance?.rows || []).filter((r: AnyRow) => r.percent > 0);
  const sharesTotal = data.inheritance?.totals?.shares_total;

  /* شرط القفل يُحسب في الخادم ويصل مع بيانات القضية، فلا تتكرر القواعد هنا */
  const capacityGap = (data.capacity_gap || { missing: [], withoutBasis: [], blocked: false }) as {
    missing: string[];
    withoutBasis: string[];
    blocked: boolean;
  };

  const kinds: [string, string, boolean][] = [
    ['tarkeaz', 'تراكيز القسمة', true],
    ['farz', 'فروز القسمة', Boolean(data.distribution_locks?.tarkeaz)],
    ['delivery', 'استمارة تسليم الفروز', Boolean(data.distribution_locks?.farz)],
  ];

  return (
    <div className="stack-sm">
      {capacityGap.blocked && (
        <div className="card arb-card" style={{ borderColor: '#b5892f' }}>
          <div className="module-head">
            <h3>⚠ لا يمكن قفل الأكليشة بعد</h3>
            <span className="pill warn">صفة ناقصة</span>
          </div>
          {capacityGap.missing.length > 0 && (
            <p className="small">
              حاضرون بنصيب فعلي بلا <b>صفة موقّع</b>: <b>{capacityGap.missing.join('، ')}</b>.
            </p>
          )}
          {capacityGap.withoutBasis.length > 0 && (
            <p className="small">
              يحضرون بوكالة أو وصاية بلا <b>سند تمثيل</b>: <b>{capacityGap.withoutBasis.join('، ')}</b>.
            </p>
          )}
          <p className="muted small">
            استكمل «صفة الموقّع» و«سند التمثيل» في تبويب <b>الورثة</b> ثم احفظ — القسمة بلا سند تمثيل معرّضة للإبطال،
            والخادم يرفض القفل بهذه الحالة.
          </p>
        </div>
      )}
      {kinds.map(([kind, label, enabled]) => {
        const doc = data.distributions?.[kind];
        return (
          <div key={kind} className="card arb-card">
            <div className="module-head">
              <h3>
                {label} {doc?.locked ? '🔒' : ''}
              </h3>
              <span className="pill">{doc?.locked ? 'موقّعة ومقفلة' : doc ? 'مسودة مولّدة' : 'لم تُولّد'}</span>
            </div>
            <p className="muted small">
              {kind === 'tarkeaz'
                ? 'ديباجة التركيز وتخصيص نصيب كل وارث في الأعيان، تُطبع على ترويسة المكتب للتوقيع الحي ثم تُرفع وتُقفل.'
                : kind === 'farz'
                  ? 'فرز ما آل إلى كل وارث مع خانة رقم قيد الفروز بالمحكمة، ويشترط قفل التراكيز أولًا.'
                  : 'سجل استلام كل وارث لفرزته مع صورة توقيعه، ويشترط قفل الفروز أولًا.'}
            </p>
            {kind !== 'delivery' && sharesTotal ? (
              <p className="muted small">
                صحة المسألة من {sharesTotal} سهماً
                {data.inheritance.totals.shares_corrected
                  ? ` بالتصحيح الجامع (أصلها ${data.inheritance.totals.shares_original})`
                  : ''}{' '}
                — قيمة السهم {fmtMoney(data.inheritance.totals.share_value)} ريال.
              </p>
            ) : null}
            {kind === 'farz' && (
              <div className="grid-2">
                <Field label="اسم المحكمة">
                  <input value={court.court_name} onChange={(e) => setCourt({ ...court, court_name: e.target.value })} />
                </Field>
                <Field label="رقم قيد الفروز">
                  <input value={court.court_reg_no} onChange={(e) => setCourt({ ...court, court_reg_no: e.target.value })} />
                </Field>
              </div>
            )}
            <div className="module-tools">
              <button
                className="btn primary"
                disabled={!canEdit || !enabled || Boolean(doc?.locked)}
                onClick={() => run(() => api.post(`/est/cases/${id}/distributions/generate`, { kind, ...court }), `وُلّدت ${label}.`)}
              >
                {doc ? 'إعادة التوليد' : 'توليد'}
              </button>
              {kind === 'farz' ? (
                <>
                  <select value={farzHeir} onChange={(e) => setFarzHeir(e.target.value)} title="اطبع فرز وارث واحد أو الجميع">
                    <option value="">كل الورثة</option>
                    {heirsWithShare.map((r: AnyRow) => (
                      <option key={r.name} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <a
                    className="btn ghost small"
                    href={printUrl(`/est/cases/${id}/print/farz${farzHeir ? `?heir=${encodeURIComponent(farzHeir)}` : ''}`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    🖨 طباعة {farzHeir ? 'فرز الوارث' : 'كل الفروز'}
                  </a>
                </>
              ) : (
                <a className="btn gold small" href={printUrl(`/est/cases/${id}/print/${kind}`)} target="_blank" rel="noreferrer">
                  🖨 طباعة
                </a>
              )}
              {doc && (
                <a
                  className="btn ghost small"
                  href={printUrl(
                    `/est/cases/${id}/pdf/${kind}${
                      kind === 'farz' && farzHeir ? `?heir=${encodeURIComponent(farzHeir)}` : ''
                    }`
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  ⬇ PDF مؤرشف
                </a>
              )}
              {doc?.signed_file_key && (
                <a className="btn ghost small" href={fileUrl(doc.signed_file_key)} target="_blank" rel="noreferrer">
                  عرض الموقّع
                </a>
              )}
            </div>
            {doc && !doc.locked && canEdit && (
              <div className="est-archive-row">
                <Upload
                  label="رفع النسخة الموقّعة (سكانر/كاميرا)"
                  value={signed[kind] || null}
                  onPicked={(file) => setSigned({ ...signed, [kind]: file })}
                />
                <button
                  className="btn primary"
                  disabled={!signed[kind]?.key || capacityGap.blocked}
                  title={capacityGap.blocked ? 'استكمل صفة الموقّع وسند التمثيل أولًا' : undefined}
                  onClick={() =>
                    run(
                      () =>
                        api.post(`/est/cases/${id}/distributions/sign`, {
                          kind,
                          file_key: signed[kind].key,
                          file_name: signed[kind].name,
                        }),
                      `قُفلت ${label} للقراءة فقط.`
                    )
                  }
                >
                  🔒 أرشفة وقفل
                </button>
              </div>
            )}
            {doc?.pdf_sha256 && (
              <p className="muted small">
                نسخة PDF: v{doc.pdf_version} · بصمة {String(doc.pdf_sha256).slice(0, 12)}… ·{' '}
                {Math.round(Number(doc.pdf_size || 0) / 1024)} ك.ب
                {doc.pdf_heir ? ` · فرز ${doc.pdf_heir}` : ''}
                {doc.signed_pdf_sha256 && doc.signed_pdf_sha256 !== doc.pdf_sha256
                  ? ' — ⚠ أُعيد توليد الملف بعد التوقيع فلا تطابق النسخة الموقّعة'
                  : doc.signed_pdf_sha256
                    ? ' — مطابقة للنسخة الموقّعة'
                    : ''}
              </p>
            )}
            {kind === 'delivery' && doc && (
              <div className="est-archive-row">
                <Field label="الوارث">
                  <select value={delivery.name} onChange={(e) => setDelivery({ ...delivery, name: e.target.value })}>
                    <option value="">— اختر —</option>
                    {(doc.payload?.allocations || []).map((a: AnyRow) => (
                      <option key={a.name}>{a.name}</option>
                    ))}
                  </select>
                </Field>
                <Field label="تاريخ الاستلام">
                  <input type="date" value={delivery.delivered_at} onChange={(e) => setDelivery({ ...delivery, delivered_at: e.target.value })} />
                </Field>
                <Upload label="صورة توقيع الوارث بالاستلام" value={delivery.file} onPicked={(file) => setDelivery({ ...delivery, file })} />
                <button
                  className="btn primary"
                  disabled={!canEdit || !delivery.name || !delivery.delivered_at}
                  onClick={async () => {
                    await run(
                      () =>
                        api.post(`/est/cases/${id}/distributions/delivery`, {
                          name: delivery.name,
                          delivered_at: delivery.delivered_at,
                          file_key: delivery.file?.key || '',
                          file_name: delivery.file?.name || '',
                        }),
                      'سُجّل استلام الوارث.'
                    );
                    setDelivery({ name: '', delivered_at: '', file: null });
                  }}
                >
                  تسجيل الاستلام
                </button>
              </div>
            )}
            {kind === 'delivery' && doc?.payload?.allocations && (
              <ul className="list">
                {doc.payload.allocations.map((a: AnyRow) => (
                  <li key={a.name}>
                    <span>{a.name}</span>
                    <span className={a.delivered_at ? 'ok small' : 'muted small'}>
                      {a.delivered_at ? `استلم في ${fmtDate(a.delivered_at)}` : 'لم يستلم بعد'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ==================================================================== */
/* تبويب الخصوم                                                          */
/* ==================================================================== */
function LiabilitiesTab({ data, id, canEdit, run }: { data: any; id: string; canEdit: boolean; run: any }) {
  const [rows, setRows] = useState<AnyRow[]>([]);
  const [receipts, setReceipts] = useState<Record<string, any>>({});
  const [receiptNo, setReceiptNo] = useState<Record<string, string>>({});

  useEffect(() => {
    setRows((data.liabilities || []).map((l: AnyRow) => ({ ...l })));
  }, [data.case.id, data.case.updated_at]);

  const setAt = (i: number, patch: AnyRow) => setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const total = rows.reduce((s, r) => s + Number(r.amount || 0), 0);

  return (
    <div className="stack-sm">
      <div className="card arb-card">
        <div className="module-head">
          <h3>الخصوم والديون ونفقات القسمة</h3>
          <button className="btn ghost small" disabled={!canEdit} onClick={() => setRows([...rows, emptyLiability()])}>
            + إضافة بند
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>النوع</th>
                <th>البيان</th>
                <th>المبلغ</th>
                <th>المستفيد</th>
                <th>طريقة السداد</th>
                <th>السند</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id || i}>
                  <td>
                    <select value={r.kind} onChange={(e) => setAt(i, { kind: e.target.value })}>
                      {LIABILITY_KINDS.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input value={r.title || ''} onChange={(e) => setAt(i, { title: e.target.value })} />
                  </td>
                  <td>
                    <input type="number" min={0} value={r.amount ?? 0} onChange={(e) => setAt(i, { amount: Number(e.target.value) })} />
                  </td>
                  <td>
                    <input value={r.beneficiary || ''} onChange={(e) => setAt(i, { beneficiary: e.target.value })} />
                  </td>
                  <td>
                    <select value={r.payment_method} onChange={(e) => setAt(i, { payment_method: e.target.value })}>
                      <option>على الورثة كلٌّ بقدر نصيبه</option>
                      <option>منزوع قسمة من رأس التركة</option>
                    </select>
                  </td>
                  <td>
                    {r.id ? (
                      <div className="est-receipt">
                        <a href={printUrl(`/est/cases/${id}/print/receipt?id=${r.id}`)} target="_blank" rel="noreferrer" className="small">
                          🖨 سند
                        </a>
                        {r.receipt_file_key ? (
                          <a href={fileUrl(r.receipt_file_key)} target="_blank" rel="noreferrer" className="small">
                            ✓ موقّع
                          </a>
                        ) : (
                          <Upload
                            label=""
                            value={receipts[r.id] || null}
                            onPicked={(file) => setReceipts({ ...receipts, [r.id]: file })}
                          />
                        )}
                        {receipts[r.id]?.key && (
                          <button
                            className="btn ghost small"
                            onClick={() =>
                              run(
                                () =>
                                  api.post(`/est/cases/${id}/liabilities/${r.id}/receipt`, {
                                    receipt_no: receiptNo[r.id] || '',
                                    file_key: receipts[r.id].key,
                                    file_name: receipts[r.id].name,
                                  }),
                                'أُرشف سند الاستلام.'
                              )
                            }
                          >
                            أرشفة
                          </button>
                        )}
                        <input
                          placeholder="رقم السند"
                          value={receiptNo[r.id] || ''}
                          onChange={(e) => setReceiptNo({ ...receiptNo, [r.id]: e.target.value })}
                        />
                      </div>
                    ) : (
                      <span className="muted small">بعد الحفظ</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small">
          <b>مجموع الخصوم:</b> {fmtMoney(total)} — <b>الصافي المحسوب:</b>{' '}
          {fmtMoney(Math.max(0, Number(data.inheritance.totals.gross) - total))}
        </p>
        <button className="btn primary" disabled={!canEdit} onClick={() => run(() => api.put(`/est/cases/${id}/liabilities`, { items: rows }), 'حُفظت الخصوم.')}>
          حفظ الخصوم
        </button>
      </div>
    </div>
  );
}

/* ==================================================================== */
/* تبويب الهيئة والصلاحيات الميدانية                                       */
/* ==================================================================== */
function TeamTab({ data, id, canEdit, run }: { data: any; id: string; canEdit: boolean; run: any }) {
  const [rows, setRows] = useState<AnyRow[]>([]);
  useEffect(() => {
    setRows((data.experts || []).map((e: AnyRow) => ({ ...e, password: '', mobile_access: Boolean(e.mobile_access) })));
  }, [data.case.id, data.case.updated_at]);

  const setAt = (i: number, patch: AnyRow) => setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  return (
    <div className="stack-sm">
      <div className="card arb-card">
        <div className="module-head">
          <h3>هيئة القسمة والخبراء</h3>
          <button className="btn ghost small" disabled={!canEdit} onClick={() => setRows([...rows, emptyExpert()])}>
            + إضافة عضو
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>الصفة</th>
                <th>الاسم الرباعي</th>
                <th>جهة الاختيار</th>
                <th>الهوية</th>
                <th>الهاتف</th>
                <th>دخول الجوال</th>
                <th>اسم المستخدم</th>
                <th>كلمة المرور</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id || i}>
                  <td>
                    <select value={r.role} onChange={(e) => setAt(i, { role: e.target.value })}>
                      {EXPERT_ROLES.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input value={r.name || ''} onChange={(e) => setAt(i, { name: e.target.value })} />
                  </td>
                  <td>
                    <input value={r.selection_party || ''} onChange={(e) => setAt(i, { selection_party: e.target.value })} />
                  </td>
                  <td>
                    <input value={r.id_number || ''} onChange={(e) => setAt(i, { id_number: e.target.value })} />
                  </td>
                  <td>
                    <input value={r.phone || ''} onChange={(e) => setAt(i, { phone: e.target.value })} />
                  </td>
                  <td>
                    <input type="checkbox" checked={Boolean(r.mobile_access)} onChange={(e) => setAt(i, { mobile_access: e.target.checked })} />
                  </td>
                  <td>
                    <input
                      value={r.username || ''}
                      disabled={!r.mobile_access}
                      dir="ltr"
                      placeholder="surveyor1"
                      onChange={(e) => setAt(i, { username: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="password"
                      value={r.password || ''}
                      disabled={!r.mobile_access}
                      placeholder={r.id ? 'إعادة التعيين' : 'كلمة المرور'}
                      onChange={(e) => setAt(i, { password: e.target.value })}
                    />
                  </td>
                  <td>
                    <button className="btn ghost small" disabled={!canEdit} onClick={() => setRows(rows.filter((_, idx) => idx !== i))}>
                      حذف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          منح «دخول الجوال» يولّد حسابًا ميدانيًا محدودًا بهذا الملف فقط: يرى العدل أو المهندس المساح تركة واحدة، يدخل
          المساحات والتقييمات ويرفع الكروكي والمحاضر الموقّعة من الموقع.
        </p>
        <button className="btn primary" disabled={!canEdit} onClick={() => run(() => api.put(`/est/cases/${id}/experts`, { items: rows }), 'حُفظت الهيئة والصلاحيات.')}>
          حفظ الهيئة
        </button>
      </div>
    </div>
  );
}

/* ==================================================================== */
/* شاشة فتح ملف تركة — سبعة تبويبات                                        */
/* ==================================================================== */
const STEPS = [
  'البيانات الأساسية',
  'هيئة القسمة والخبراء',
  'المورث والورثة',
  'وثائق حصر الورثة',
  'الأصول والمسح',
  'الخصوم والديون',
  'محاكي القسمة',
];

function NewEstateWizard({ onClose, onCreated }: { onClose: () => void; onCreated: (created: AnyRow) => void }) {
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [proof, setProof] = useState<any>(null);
  const [commission, setCommission] = useState<any>(null);

  const [w, setW] = useState<any>({
    request_date: new Date().toISOString().slice(0, 10),
    subject: '',
    legal_ref: 'قانون الأحوال الشخصية اليمني — أحكام الشريعة الإسلامية',
    commission_type: 'رضائي',
    cluster: '',
    secretary: '',
    finance_officer: '',
    school: 'shafii',
    deceased_name: '',
    deceased_death_date: '',
    deceased_cert_no: '',
    deceased_national_id: '',
    proof_type: PROOF_TYPES[0],
    proof_date: '',
    proof_source: '',
    heirs: [emptyHeir(), emptyHeir(), emptyHeir()],
    experts: [emptyExpert('قسّام'), { ...emptyExpert('مهندس مساح'), mobile_access: true }],
    assets: [emptyAsset()],
    liabilities: [],
  });
  const set = (patch: AnyRow) => setW({ ...w, ...patch });
  const setHeir = (i: number, patch: AnyRow) =>
    setW({ ...w, heirs: w.heirs.map((h: AnyRow, idx: number) => (idx === i ? { ...h, ...patch } : h)) });
  const setExpert = (i: number, patch: AnyRow) =>
    setW({ ...w, experts: w.experts.map((h: AnyRow, idx: number) => (idx === i ? { ...h, ...patch } : h)) });
  const setAsset = (i: number, patch: AnyRow) =>
    setW({ ...w, assets: w.assets.map((h: AnyRow, idx: number) => (idx === i ? { ...h, ...patch } : h)) });
  const setLiability = (i: number, patch: AnyRow) =>
    setW({ ...w, liabilities: w.liabilities.map((h: AnyRow, idx: number) => (idx === i ? { ...h, ...patch } : h)) });

  const payload = () => ({
    ...w,
    commission: { file_key: commission?.key || '', file_name: commission?.name || '' },
    proof: {
      type: w.proof_type,
      date: w.proof_date,
      source: w.proof_source,
      file_key: proof?.key || '',
      file_name: proof?.name || '',
    },
    cluster: String(w.cluster || '').split(/[،,]/).map((s: string) => s.trim()).filter(Boolean),
    heirs: w.heirs.filter((h: AnyRow) => h.name && h.relation),
    experts: w.experts.filter((e: AnyRow) => e.name),
    assets: w.assets.filter((a: AnyRow) => a.title),
  });

  const calculate = async () => {
    setBusy(true);
    setError('');
    try {
      setPreview(await api.post('/est/preview', payload()));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const created = await api.post('/est/cases', payload());
      onCreated(created.case);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const stepValid = () => {
    if (step === 0) return Boolean(w.subject.trim());
    if (step === 2) return Boolean(w.deceased_name.trim() && w.deceased_death_date);
    return true;
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal est-wizard" onClick={(e) => e.stopPropagation()}>
        <div className="est-wizard-head">
          <h3>فتح ملف قضية قسمة وتركة جديدة</h3>
          <button className="btn ghost small" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="est-steps">
          {STEPS.map((label, i) => (
            <button key={label} className={`est-step${i === step ? ' active' : i < step ? ' done' : ''}`} onClick={() => setStep(i)}>
              <span>{i + 1}</span>
              {label}
            </button>
          ))}
        </div>

        <div className="est-wizard-body">
          {step === 0 && (
            <div className="grid-2">
              <Field label="تاريخ تسجيل الطلب">
                <input type="date" value={w.request_date} onChange={(e) => set({ request_date: e.target.value })} />
              </Field>
              <Field label="نوع التكليف">
                <select value={w.commission_type} onChange={(e) => set({ commission_type: e.target.value })}>
                  <option>قضائي</option>
                  <option>رضائي</option>
                </select>
              </Field>
              <div className="span-2">
                <Field label="موضوع القسمة باختصار">
                  <input value={w.subject} onChange={(e) => set({ subject: e.target.value })} placeholder="قسمة تركة المرحوم…" />
                </Field>
              </div>
              <div className="span-2">
                <Field label="المرجع الشرعي والقانوني">
                  <input value={w.legal_ref} onChange={(e) => set({ legal_ref: e.target.value })} />
                </Field>
              </div>
              <div className="span-2">
                <Field label="قضايا فرعية مرتبطة (أرشفة عنقودية — مفصولة بفاصلة)">
                  <input value={w.cluster} onChange={(e) => set({ cluster: e.target.value })} placeholder="إثبات وراثة، عزل وصي، قسمة إجبار" />
                </Field>
              </div>
              <Field label="أمين السر">
                <input value={w.secretary} onChange={(e) => set({ secretary: e.target.value })} />
              </Field>
              <Field label="المسؤول المالي">
                <input value={w.finance_officer} onChange={(e) => set({ finance_officer: e.target.value })} />
              </Field>
              <p className="span-2 muted small">رقم الملف يُولَّد تلقائيًا بصيغة EST-YYYY-001 عند الحفظ.</p>
            </div>
          )}

          {step === 1 && (
            <div className="stack-sm">
              <div className="module-head">
                <h4>القسامون والعدول والمهندس المساحي</h4>
                <button className="btn ghost small" onClick={() => set({ experts: [...w.experts, emptyExpert()] })}>
                  + إضافة عضو
                </button>
              </div>
              {w.experts.map((e: AnyRow, i: number) => (
                <div key={i} className="est-expert-row">
                  <select value={e.role} onChange={(ev) => setExpert(i, { role: ev.target.value })}>
                    {EXPERT_ROLES.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                  <input placeholder="الاسم الرباعي" value={e.name} onChange={(ev) => setExpert(i, { name: ev.target.value })} />
                  <input placeholder="جهة الاختيار" value={e.selection_party} onChange={(ev) => setExpert(i, { selection_party: ev.target.value })} />
                  <input placeholder="الهوية" value={e.id_number} onChange={(ev) => setExpert(i, { id_number: ev.target.value })} />
                  <input placeholder="الهاتف" value={e.phone} onChange={(ev) => setExpert(i, { phone: ev.target.value })} />
                  <label className="checkbox-line">
                    <input type="checkbox" checked={Boolean(e.mobile_access)} onChange={(ev) => setExpert(i, { mobile_access: ev.target.checked })} />
                    دخول الجوال
                  </label>
                  {e.mobile_access && (
                    <>
                      <input dir="ltr" placeholder="اسم المستخدم" value={e.username} onChange={(ev) => setExpert(i, { username: ev.target.value })} />
                      <input dir="ltr" type="password" placeholder="كلمة المرور" value={e.password} onChange={(ev) => setExpert(i, { password: ev.target.value })} />
                    </>
                  )}
                  <button className="btn ghost small" onClick={() => set({ experts: w.experts.filter((_: AnyRow, idx: number) => idx !== i) })}>
                    حذف
                  </button>
                </div>
              ))}
              {w.commission_type === 'قضائي' && <Upload label="صورة التكليف من المحكمة (PDF/سكانر)" value={commission} onPicked={setCommission} />}
            </div>
          )}

          {step === 2 && (
            <div className="stack-sm">
              <div className="grid-2">
                <Field label="اسم المورث">
                  <input value={w.deceased_name} onChange={(e) => set({ deceased_name: e.target.value })} />
                </Field>
                <Field label="تاريخ الوفاة">
                  <input type="date" value={w.deceased_death_date} onChange={(e) => set({ deceased_death_date: e.target.value })} />
                </Field>
                <Field label="رقم شهادة الوفاة">
                  <input value={w.deceased_cert_no} onChange={(e) => set({ deceased_cert_no: e.target.value })} />
                </Field>
                <Field label="الرقم الوطني">
                  <input value={w.deceased_national_id} onChange={(e) => set({ deceased_national_id: e.target.value })} />
                </Field>
                <Field label="المذهب">
                  <select value={w.school} onChange={(e) => set({ school: e.target.value })}>
                    {SCHOOLS.map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="module-head">
                <h4>جدول الورثة</h4>
                <button className="btn ghost small" onClick={() => set({ heirs: [...w.heirs, emptyHeir()] })}>
                  + إضافة وارث
                </button>
              </div>
              {w.heirs.map((h: AnyRow, i: number) => (
                <div key={i} className="est-heir-row">
                  <input placeholder="اسم الوارث" value={h.name} onChange={(e) => setHeir(i, { name: e.target.value })} />
                  <select value={h.gender} onChange={(e) => setHeir(i, { gender: e.target.value })}>
                    <option>ذكر</option>
                    <option>أنثى</option>
                  </select>
                  <select value={h.relation} onChange={(e) => setHeir(i, { relation: e.target.value })}>
                    {RELATIONS.map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <select value={h.status} onChange={(e) => setHeir(i, { status: e.target.value })}>
                    {['حي', 'متوفى', 'قاصر', 'مفقود'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                  <input type="date" title="تاريخ الميلاد (لبلوغ القصر)" value={h.birth_date || ''} onChange={(e) => setHeir(i, { birth_date: e.target.value })} />
                  <input placeholder="الولي/الوصي" value={h.guardian || ''} onChange={(e) => setHeir(i, { guardian: e.target.value })} />
                  <button className="btn ghost small" onClick={() => set({ heirs: w.heirs.filter((_: AnyRow, idx: number) => idx !== i) })}>
                    حذف
                  </button>
                </div>
              ))}
              <p className="muted small">تُحسب الفروض والعصبات والعول والرد والمناسخات آليًا، ويُمنع الحفظ دون اكتمال 100%.</p>
            </div>
          )}

          {step === 3 && (
            <div className="grid-2">
              <Field label="نوع الوثيقة (إلزامية)">
                <select value={w.proof_type} onChange={(e) => set({ proof_type: e.target.value })}>
                  {PROOF_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Field>
              <Field label="تاريخ الوثيقة">
                <input type="date" value={w.proof_date} onChange={(e) => set({ proof_date: e.target.value })} />
              </Field>
              <Field label="مصدر الوثيقة">
                <input value={w.proof_source} onChange={(e) => set({ proof_source: e.target.value })} />
              </Field>
              <div className="span-2">
                <Upload label="نسخة ضوئية من وثيقة حصر الورثة" value={proof} onPicked={setProof} />
              </div>
              <p className="span-2 muted small">لا تُجدول أي جلسة فرز قبل أرشفة هذه الوثيقة (يمكن إضافتها لاحقًا من ملف التركة).</p>
            </div>
          )}

          {step === 4 && (
            <div className="stack-sm">
              <div className="module-head">
                <h4>حصر الأصول وبيانات المسح</h4>
                <button className="btn ghost small" onClick={() => set({ assets: [...w.assets, emptyAsset()] })}>
                  + إضافة أصل
                </button>
              </div>
              {w.assets.map((a: AnyRow, i: number) => (
                <div key={i} className="est-asset-row">
                  <input placeholder="اسم الأصل/الموضع" value={a.title} onChange={(e) => setAsset(i, { title: e.target.value })} />
                  <select value={a.kind} onChange={(e) => setAsset(i, { kind: e.target.value })}>
                    {ASSET_KINDS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  <select value={a.origin} onChange={(e) => setAsset(i, { origin: e.target.value })}>
                    <option>إرث</option>
                    <option>شراء خاص بالمورث</option>
                  </select>
                  <input placeholder="الموضع" value={a.location} onChange={(e) => setAsset(i, { location: e.target.value })} />
                  <input type="number" placeholder="المساحة" value={a.area} onChange={(e) => setAsset(i, { area: Number(e.target.value) })} />
                  <select value={a.unit} onChange={(e) => setAsset(i, { unit: e.target.value })}>
                    {UNITS.map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                  <input type="number" placeholder="سعر الوحدة" value={a.unit_price ?? 0} onChange={(e) => setAsset(i, { unit_price: Number(e.target.value) })} />
                  <input type="number" placeholder="التقييم" value={a.value} onChange={(e) => setAsset(i, { value: Number(e.target.value) })} />
                  <input placeholder="رقم القطعة بالمخطط" value={a.plot_no || ''} onChange={(e) => setAsset(i, { plot_no: e.target.value })} />
                  <input placeholder="البصيرة" value={a.deed_no} onChange={(e) => setAsset(i, { deed_no: e.target.value })} />
                  <button className="btn ghost small" onClick={() => set({ assets: w.assets.filter((_: AnyRow, idx: number) => idx !== i) })}>
                    حذف
                  </button>
                </div>
              ))}
              <p className="muted small">يرفع السكرتير أو المهندس المساح تقرير المسح والكروكي من ملف التركة أو من تطبيق الجوال الميداني.</p>
            </div>
          )}

          {step === 5 && (
            <div className="stack-sm">
              <div className="module-head">
                <h4>الخصوم ونفقات القسمة</h4>
                <button className="btn ghost small" onClick={() => set({ liabilities: [...w.liabilities, emptyLiability()] })}>
                  + إضافة بند
                </button>
              </div>
              {w.liabilities.map((l: AnyRow, i: number) => (
                <div key={i} className="est-asset-row">
                  <select value={l.kind} onChange={(e) => setLiability(i, { kind: e.target.value })}>
                    {LIABILITY_KINDS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  <input placeholder="البيان" value={l.title} onChange={(e) => setLiability(i, { title: e.target.value })} />
                  <input type="number" placeholder="المبلغ" value={l.amount} onChange={(e) => setLiability(i, { amount: Number(e.target.value) })} />
                  <input placeholder="المستفيد" value={l.beneficiary} onChange={(e) => setLiability(i, { beneficiary: e.target.value })} />
                  <select value={l.payment_method} onChange={(e) => setLiability(i, { payment_method: e.target.value })}>
                    <option>على الورثة كلٌّ بقدر نصيبه</option>
                    <option>منزوع قسمة من رأس التركة</option>
                  </select>
                  <button className="btn ghost small" onClick={() => set({ liabilities: w.liabilities.filter((_: AnyRow, idx: number) => idx !== i) })}>
                    حذف
                  </button>
                </div>
              ))}
            </div>
          )}

          {step === 6 && (
            <div className="stack-sm">
              <div className="module-head">
                <h4>محاكي القسمة الشرعية والتوزيع المالي والمساحي</h4>
                <button className="btn primary" disabled={busy} onClick={calculate}>
                  احتساب الأنصبة
                </button>
              </div>
              {!preview && <p className="muted small">اضغط «احتساب الأنصبة» لعرض الفريضة والسهم والنصيب المالي والمساحي لكل وارث.</p>}
              {preview && (
                <>
                  <p className="small">
                    صافي التركة: <b>{fmtMoney(preview.totals.net)}</b> — المساحة: <b>{preview.totals.area_sqm} م²</b> —{' '}
                    اكتمال: <b className={preview.valid ? 'ok-text' : 'arb-danger'}>{preview.totalPercent}%</b>
                  </p>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>الوارث</th>
                          <th>السهم</th>
                          <th>النسبة</th>
                          <th>الصافي</th>
                          <th>المساحة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((r: AnyRow, i: number) => (
                          <tr key={i}>
                            <td data-no-translate>{r.name}</td>
                            <td dir="ltr">{r.fraction}</td>
                            <td>{r.percent}%</td>
                            <td>{fmtMoney(r.amount)}</td>
                            <td>{r.area_sqm} م²</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!preview.valid && <p className="arb-danger small">التوزيع غير مكتمل — صحّح الورثة قبل الحفظ.</p>}
                </>
              )}
            </div>
          )}
        </div>

        {error && <div className="alert">{error}</div>}
        <div className="modal-foot est-wizard-foot">
          <button className="btn ghost" onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0}>
            السابق
          </button>
          <span className="muted small">
            الخطوة {step + 1} من {STEPS.length}
          </span>
          {step < STEPS.length - 1 ? (
            <button className="btn primary" disabled={!stepValid()} onClick={() => setStep(step + 1)}>
              التالي
            </button>
          ) : (
            <button className="btn primary" disabled={busy || (preview && !preview.valid)} onClick={submit}>
              {busy ? 'جارٍ الحفظ…' : 'حفظ وفتح الملف'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
