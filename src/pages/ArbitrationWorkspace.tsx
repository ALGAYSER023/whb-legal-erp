import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fileUrl, fmtDate, printUrl } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import LegalAssistantPanel from '../components/LegalAssistantPanel';
import MultiFilePicker, { type PickedDoc } from '../components/MultiFilePicker';
import MinuteGeneratorDialog from '../components/MinuteGeneratorDialog';
import MinutePrintPreview from '../components/MinutePrintPreview';
import MinuteLetterheadSelect from '../components/MinuteLetterheadSelect';
import { MINUTE_PAGE_OPTIONS, minutePagesLabel } from '../../shared/minute-pages.js';

/* ==================================================================== */
/* أدوات مساعدة                                                          */
/* ==================================================================== */
type AnyRow = Record<string, any>;

const STATUS_ICON: Record<string, string> = {
  'قيد التداول': '⏳',
  'محجوز للحكم': '⚖️',
  'حكم قطعي صادر': '✅',
  'مودع بالمحكمة': '🏛️',
};

const SIDE_LABEL: Record<string, string> = {
  CL: 'الطرف الأول (المحتكم)',
  RE: 'الطرف الثاني (المحتكم ضده)',
};

const TRIBUNAL_TYPES = ['محكم فرد', 'محكمين اثنين', 'هيئة ثلاثية'];
const APPLICABLE_LAWS = ['القانون اليمني', 'قواعد مركز تحكيم'];
const EXHIBIT_TYPES = ['مذكرة', 'سند رسمي', 'تقرير فني', 'أخرى'];

/* حوافظ المستندات الثلاث داخل كل قضية — ترقيم ثابت قبل الأرشفة */
const EXHIBIT_FOLDERS = [
  { side: 'CL', no: 1, label: 'المدعي / الطرف الأول' },
  { side: 'RE', no: 2, label: 'المدعى عليه / الطرف الثاني' },
  { side: 'CO', no: 3, label: 'المحكمة' },
];

function useCountdown(due?: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!due) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [due]);
  return useMemo(() => {
    if (!due) return null;
    const target = new Date(`${String(due).slice(0, 10)}T23:59:59`).getTime();
    if (Number.isNaN(target)) return null;
    const diff = target - now;
    const abs = Math.abs(diff);
    return {
      passed: diff < 0,
      days: Math.floor(abs / 864e5),
      hours: Math.floor((abs % 864e5) / 36e5),
      minutes: Math.floor((abs % 36e5) / 6e4),
      seconds: Math.floor((abs % 6e4) / 1000),
      total_ms: diff,
    };
  }, [due, now]);
}

function Countdown({ due, label, compact = false }: { due?: string | null; label: string; compact?: boolean }) {
  const t = useCountdown(due);
  if (!t) return <div className="arb-clock muted">لا توجد مدة محددة</div>;
  return (
    <div className={`arb-clock${t.passed ? ' danger' : t.days <= 14 ? ' warn' : ''}${compact ? ' compact' : ''}`}>
      <span className="arb-clock-label">{label}</span>
      <div className="arb-clock-digits" dir="ltr">
        <span>
          {t.days}
          <small>يوم</small>
        </span>
        <span>
          {String(t.hours).padStart(2, '0')}
          <small>ساعة</small>
        </span>
        <span>
          {String(t.minutes).padStart(2, '0')}
          <small>دقيقة</small>
        </span>
        <span>
          {String(t.seconds).padStart(2, '0')}
          <small>ثانية</small>
        </span>
      </div>
      <span className="arb-clock-note">
        {t.passed ? `تجاوزت المدة بتاريخ ${due}` : `تنتهي ${due}`}
      </span>
    </div>
  );
}

/** حقل رفع ملف: يرفع فورًا ويعيد {key,size,mime,name} */
function UploadField({
  value,
  onChange,
  label = 'رفع الملف (PDF / صورة سكانر)',
  accept = 'application/pdf,image/*',
  capture,
  disabled,
}: {
  value?: { key?: string; name?: string } | null;
  onChange: (file: { key: string; size: number; mime: string; name: string } | null) => void;
  label?: string;
  accept?: string;
  capture?: boolean;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="arb-upload">
      <div className="row-actions">
        <button
          type="button"
          className="btn ghost small"
          disabled={disabled || busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? 'جارٍ الرفع…' : value?.key ? 'استبدال الملف' : `📎 ${label}`}
        </button>
        {value?.key && (
          <>
            <a className="small" href={fileUrl(value.key)} target="_blank" rel="noreferrer">
              عرض الملف المرفوع
            </a>
            <button type="button" className="btn ghost small" disabled={disabled || busy} onClick={() => onChange(null)}>
              إزالة
            </button>
          </>
        )}
      </div>
      <input
        ref={inputRef}
        className="hidden-input"
        type="file"
        accept={accept}
        {...(capture ? { capture: 'environment' as any } : {})}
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
            onChange({ ...up });
          } catch (ex: any) {
            setErr(ex.message || 'تعذر رفع الملف');
          } finally {
            setBusy(false);
          }
        }}
      />
      {value?.key ? <span className="muted small">✓ {value.name || 'ملف مرفوع'}</span> : null}
      {err && <span className="small arb-danger">{err}</span>}
    </div>
  );
}

/* ==================================================================== */
/* الشاشة الرئيسية — ثلاثة أقسام                                        */
/* ==================================================================== */
type Tab = 'file' | 'sessions' | 'exhibits' | 'award' | 'post';

export default function ArbitrationWorkspace() {
  const { perms, user } = useAuth();
  const { t } = useI18n();
  const canEdit = perms?.canEdit !== false;
  const isAdmin = user?.role === 'admin';
  /* أمين السر يرى جلساته المكلّف بها فقط؛ إنشاء الجلسات والمحاضر من عمل المكتب */
  const isClerk = user?.role === 'clerk';

  const [cases, setCases] = useState<AnyRow[]>([]);
  const [selected, setSelected] = useState<AnyRow | null>(null);
  const [data, setData] = useState<AnyRow | null>(null);
  const [tab, setTab] = useState<Tab>('file');
  const [focusExhibit, setFocusExhibit] = useState<{ id: string; at: number } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [wizard, setWizard] = useState(false);
  const [minuteOpen, setMinuteOpen] = useState(false);
  const [minutePreview, setMinutePreview] = useState<{ path: string; title: string } | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  const flash = (msg: string) => {
    setNotice(msg);
    setError('');
    window.setTimeout(() => setNotice(''), 5000);
  };

  const loadCases = useCallback(async () => {
    try {
      const res = await api.get('/arb/cases');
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
      const res = await api.get(`/arb/cases/${id}`);
      setData(res);
      setError('');
      return res;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  }, []);

  const select = async (row: AnyRow) => {
    setSelected(row);
    setTab('file');
    setData(null);
    await loadCase(row.id);
  };

  const refresh = async () => {
    await loadCases();
    if (selected) {
      const fresh = await loadCase(selected.id);
      if (fresh) setSelected((prev) => (prev ? { ...prev, ...fresh.case } : prev));
    }
  };

  const run = async (fn: () => Promise<any>, message = '') => {
    setError('');
    setNotice('');
    try {
      const res = await fn();
      if (res?.case) {
        setData(res);
        setSelected((prev) => (prev ? { ...prev, ...res.case } : res.case));
      }
      await loadCases();
      if (message) flash(message);
      return res;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  };

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return cases;
    return cases.filter((c) => `${c.case_no} ${c.subject}`.includes(q));
  }, [cases, query]);

  const openPrint = (id: string, kind: string, extra = '') => {
    window.open(printUrl(`/arb/cases/${id}/print/${kind}${extra}`), '_blank', 'noopener');
  };

  return (
    <div className="stack arb-page">
      <section className="page-intro arb-intro">
        <div>
          <h2>{t('قضايا تحكيم')}</h2>
          <p className="muted">
            {t('منظومة معزولة تمامًا عن قضايا المكتب العادية: اتفاق التحكيم، المحاضر الهجينة المقفلة، حوافظ الأطراف، محرك صياغة الحكم، وسجل التسليم والإيداع — بترويسة المكتب الديناميكية.')}
          </p>
        </div>
        <div className="row-actions">
          <Link className="btn ghost small" to="/arbitration/legacy">
            قضايا التحكيم السابقة
          </Link>
          <button className="btn primary" onClick={() => setWizard(true)} disabled={!canEdit || isClerk}>
            ＋ فتح ملف قضية تحكيم جديدة
          </button>
        </div>
      </section>

      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}

      <div className={`arb-workspace${selected ? ' has-case' : ''}`}>
        {/* ---------------- القسم الأيمن: شجرة القضايا ---------------- */}
        <aside className="arb-pane arb-tree">
          <div className="arb-pane-head">
            <h3>شجرة قضايا التحكيم</h3>
            <span className="pill">{cases.length}</span>
          </div>
          <input
            className="arb-search"
            placeholder="بحث برقم الملف أو الموضوع…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {loading && <p className="muted small">جارٍ التحميل…</p>}
          {!loading && filtered.length === 0 && (
            <p className="muted small">لا توجد قضايا تحكيم بعد. ابدأ بفتح ملف جديد.</p>
          )}
          <ul className="arb-case-list">
            {filtered.map((c) => {
              const active = selected?.id === c.id;
              return (
                <li key={c.id} className={active ? 'active' : ''}>
                  <button className="arb-case-btn" onClick={() => select(c)}>
                    <span className="arb-case-icon" title={c.status}>
                      {STATUS_ICON[c.status] || '📁'}
                    </span>
                    <span className="arb-case-main">
                      <strong dir="ltr">{c.case_no}</strong>
                      <span>{c.subject}</span>
                      <em className={c.deadline_passed ? 'arb-danger' : ''}>
                        {c.deadline_passed
                          ? `تجاوزت المدة (${c.deadline_due})`
                          : `متبقٍ ${c.days_left ?? '—'} يومًا`}
                      </em>
                    </span>
                  </button>
                  {active && data && (
                    <TreeNode
                      data={data}
                      tab={tab}
                      onTab={setTab}
                      onPrint={() => openPrint(c.id, 'case')}
                      onExhibit={(x: AnyRow) => {
                        if (x.file_key) {
                          window.open(fileUrl(x.file_key), '_blank', 'noopener,noreferrer');
                          return;
                        }
                        setTab('exhibits');
                        setFocusExhibit({ id: x.id, at: Date.now() });
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </aside>

        {/* ---------------- القسم الأوسط: مساحة العمل ---------------- */}
        <section className="arb-pane arb-work">
          {!selected && (
            <div className="arb-empty">
              <div className="arb-empty-icon">⚖️</div>
              <h3>اختر قضية تحكيم من الشجرة</h3>
              <p className="muted">
                تُعرض هنا بيانات الملف والمهل، المحاضر الهجينة، حوافظ مستندات الأطراف، محرك توليد الحكم، وسجل التسليم
                والإيداع.
              </p>
            </div>
          )}

          {selected && !data && <p className="muted">جارٍ تحميل ملف التحكيم…</p>}

          {selected && data && (
            <div className="stack" key={data.case.id}>
              <header className="arb-case-head">
                <div>
                  <div className="row-actions">
                    <span className={`pill ${data.statusTone}`}>{selected.status}</span>
                    <strong dir="ltr">{selected.case_no}</strong>
                    {data.case.award_locked ? <span className="pill ok">مقفل نهائيًا</span> : null}
                  </div>
                  <h3>{selected.subject}</h3>
                  <p className="muted small">
                    {data.case.applicable_law} · {data.case.tribunal_type} · أمين السر: {data.case.secretary || '—'}
                  </p>
                </div>
                <div className="arb-head-actions">
                  <button
                    className="btn primary"
                    disabled={!canEdit}
                    onClick={() => setMinuteOpen(true)}
                    title={
                      isClerk
                        ? 'توليد محضر جلستك وطباعته بترويسة المكتب، ثم رفع النسخة الموقّعة لقفلها'
                        : 'توليد محضر الجلسة القادمة وطباعته بترويسة المكتب'
                    }
                  >
                    🖨 توليد محضر جلسة للطباعة
                  </button>
                  <button className="btn gold small" onClick={() => openPrint(selected.id, 'case')}>
                    🖨 طباعة الملف
                  </button>
                </div>
              </header>

              {minuteOpen && (
                <MinuteGeneratorDialog
                  open={minuteOpen}
                  kindLabel={`محضر جلسة تحكيم — ${data.case.case_no}`}
                  nextSeq={data.rules.next_session_seq}
                  refLabel={`${data.case.case_no}-MIN-${data.rules.next_session_seq}`}
                  blockedReason={
                    data.case.award_locked
                      ? 'الملف مقفل بعد إصدار الحكم الموقّع — التعديل لمدير المكتب فقط.'
                      : !data.case.agreement_file_key
                        ? 'وثيقة اتفاق التحكيم غير مرفوعة — ارفعها أولًا من تبويب «بيانات الملف والمهلة».'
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
                        api.post(`/arb/cases/${selected.id}/sessions`, {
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
                      path: `/arb/cases/${selected.id}/print/minutes?session=${created?.id || ''}&pages=${pages}&letterhead=${letterhead}`,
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
                {(
                  [
                    ['file', 'بيانات الملف والمهلة'],
                    ['sessions', `محاضر الجلسات (${data.sessions.length})`],
                    ['exhibits', `حوافظ الأطراف (${data.exhibits.length})`],
                    ['award', 'محرك الحكم'],
                    ['post', 'سجل التسليم والإيداع'],
                  ] as [Tab, string][]
                ).map(([key, label]) => (
                  <button key={key} className={`tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>
                    {label}
                  </button>
                ))}
              </div>

              {tab === 'file' && <FileTab data={data} canEdit={canEdit && !isClerk} run={run} id={selected.id} />}
              {tab === 'sessions' && <SessionsTab data={data} canEdit={canEdit} run={run} id={selected.id} openPrint={openPrint} />}
              {tab === 'exhibits' && (
                <ExhibitsTab data={data} canEdit={canEdit} run={run} id={selected.id} isAdmin={isAdmin} focus={focusExhibit} openPrint={openPrint} />
              )}
              {tab === 'award' && <AwardTab data={data} canEdit={canEdit} run={run} id={selected.id} openPrint={openPrint} />}
              {tab === 'post' && <PostAwardTab data={data} canEdit={canEdit} run={run} id={selected.id} openPrint={openPrint} />}
            </div>
          )}
        </section>

        {/* ---------------- القسم الأيسر: لوحة سريعة والمهل ---------------- */}
        <aside className="arb-pane arb-quick">
          <div className="arb-pane-head">
            <h3>لوحة التحكم السريعة</h3>
          </div>
          {data ? (
            <>
              <Countdown due={data.deadline?.due} label="مهلة إصدار الحكم" />
              {data.postAward?.annulment_deadline ? (
                <Countdown
                  due={data.postAward.annulment_deadline}
                  label="مهلة الطعن بالبطلان"
                  compact
                />
              ) : null}

              <div className="arb-quick-group">
                <h4>الطباعة بترويسة المكتب</h4>
                <button className="btn ghost small wide" onClick={() => openPrint(selected!.id, 'case')}>
                  ملف القضية
                </button>
                <button
                  className="btn ghost small wide"
                  disabled={!data.sessions.length}
                  onClick={() => openPrint(selected!.id, 'minutes')}
                >
                  نموذج محضر آخر جلسة
                </button>
                <button className="btn ghost small wide" onClick={() => openPrint(selected!.id, 'award-draft')}>
                  مسودة الحكم ومحصّل النزاع
                </button>
                <button className="btn ghost small wide" onClick={() => openPrint(selected!.id, 'award-final')}>
                  حكم التحكيم النهائي
                </button>
                <button
                  className="btn ghost small wide"
                  disabled={!data.award || data.award.status !== 'signed'}
                  onClick={() => openPrint(selected!.id, 'delivery')}
                >
                  محضر تسليم الحكم
                </button>
                <button
                  className="btn ghost small wide"
                  disabled={!data.postAward?.delivered_at}
                  onClick={() => openPrint(selected!.id, 'deposit')}
                >
                  مذكرة إيداع بالاستئناف
                </button>
              </div>

              <div className="arb-quick-group">
                <h4>ملخص سريع</h4>
                <ul className="arb-facts">
                  <li>
                    <span>الأطراف</span>
                    <b>{data.parties.length}</b>
                  </li>
                  <li>
                    <span>الجلسات المؤرشفة</span>
                    <b>
                      {data.sessions.filter((s: AnyRow) => s.status === 'archived_locked').length}/{data.sessions.length}
                    </b>
                  </li>
                  <li>
                    <span>حوافظ المستندات</span>
                    <b>{data.exhibits.length}</b>
                  </li>
                  <li>
                    <span>اتفاق التحكيم</span>
                    <b>{data.agreement?.uploaded ? 'مرفوع ✓' : 'غير مرفوع'}</b>
                  </li>
                  <li>
                    <span>حالة الحكم</span>
                    <b>{data.award?.status === 'signed' ? 'موقّع ومقفل' : data.award?.status === 'issued' ? 'صادر' : data.award ? 'مسودة' : 'لم يولَّد'}</b>
                  </li>
                </ul>
              </div>
            </>
          ) : (
            <p className="muted small">اختر قضية لعرض عدّاد المهل وأدوات الطباعة.</p>
          )}
        </aside>
      </div>

      {wizard && (
        <NewCaseWizard
          onClose={() => setWizard(false)}
          onCreated={async (created) => {
            setWizard(false);
            await loadCases();
            if (created?.case?.id) {
              setSelected(created.case);
              setData(created);
              setTab('file');
            }
            flash(`تم فتح ملف التحكيم ${created?.case?.case_no || ''}`);
          }}
        />
      )}
    </div>
  );
}

/* ==================================================================== */
/* شجرة القضية                                                          */
/* ==================================================================== */
function TreeNode({
  data,
  tab,
  onTab,
  onPrint,
  onExhibit,
}: {
  data: AnyRow;
  tab: Tab;
  onTab: (t: Tab) => void;
  onPrint: () => void;
  onExhibit: (x: AnyRow) => void;
}) {
  const cl = data.exhibits.filter((x: AnyRow) => x.side === 'CL');
  const re = data.exhibits.filter((x: AnyRow) => x.side === 'RE');
  const node = (label: string, icon: string, target?: Tab, count?: number, action?: () => void) => (
    <li>
      <button
        className={`arb-node${target && tab === target ? ' current' : ''}`}
        onClick={() => (action ? action() : target && onTab(target))}
      >
        <span>{icon}</span>
        <span>{label}</span>
        {typeof count === 'number' ? <b>{count}</b> : null}
      </button>
    </li>
  );
  /* مجلد الطرف: يعرض مستنداته فعليًا (الكود المرجعي، رقم الجلسة، تاريخ التقديم) */
  const folder = (label: string, icon: string, list: AnyRow[]) => {
    const sorted = [...list].sort(
      (a, b) =>
        (Number(a.session_seq) || 0) - (Number(b.session_seq) || 0) ||
        String(a.ref_code || '').localeCompare(String(b.ref_code || ''))
    );
    return (
      <li>
        <button
          className={`arb-node${tab === 'exhibits' ? ' current' : ''}`}
          onClick={() => onTab('exhibits')}
        >
          <span>{icon}</span>
          <span>{label}</span>
          <b>{list.length}</b>
        </button>
        <ul className="arb-doc-tree">
          {sorted.length === 0 && <li className="arb-doc-empty">لا مستندات بعد</li>}
          {sorted.map((x: AnyRow) => (
            <li key={x.id}>
              <button
                className="arb-doc-node"
                onClick={() => onExhibit(x)}
                title={x.file_key ? `فتح الملف المرفق — ${x.title || x.ref_code}` : `${x.title || x.ref_code} — إبراز في الحوافظ`}
              >
                <span className="arb-doc-ref" dir="ltr">
                  {x.ref_code}
                </span>
                <span className="arb-doc-title">{x.title}</span>
                <span className="arb-doc-meta">
                  جلسة {x.session_seq ?? '—'} ·{' '}
                  {x.submitted_at ? fmtDate(x.submitted_at) : 'تاريخ غير مسجل'}
                  {x.file_key ? ' · 📎' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </li>
    );
  };
  return (
    <ul className="arb-subtree">
      {node('وثيقة اتفاق التحكيم', '📜', 'file', undefined)}
      {node(
        'المحاضر المؤرشفة',
        '🗂',
        'sessions',
        data.sessions.filter((s: AnyRow) => s.status === 'archived_locked').length
      )}
      {folder('حوافظ مستندات الطرف الأول', '📁', cl)}
      {folder('حوافظ مستندات الطرف الثاني', '📁', re)}
      {node(
        data.award ? `الحكم النهائي (${data.award.status === 'signed' ? 'موقّع' : data.award.status === 'issued' ? 'صادر' : 'مسودة'})` : 'الحكم النهائي',
        '⚖️',
        'award'
      )}
      {node(
        data.postAward?.filed_at ? 'سجل التسليم والإيداع — مودع' : 'سجل التسليم والإيداع',
        '🏛️',
        'post'
      )}
      {node('طباعة ملف القضية', '🖨', undefined, undefined, onPrint)}
    </ul>
  );
}

/* ==================================================================== */
/* تبويب بيانات الملف والمهلة                                           */
/* ==================================================================== */
function FileTab({ data, canEdit, run, id }: { data: AnyRow; canEdit: boolean; run: any; id: string }) {
  const c = data.case;
  const [form, setForm] = useState({
    subject: c.subject || '',
    applicable_law: c.applicable_law || 'القانون اليمني',
    tribunal_type: c.tribunal_type || 'محكم فرد',
    secretary: c.secretary || '',
    agreement_type: c.agreement_type || '',
    agreement_date: c.agreement_date || '',
    agreement_author: c.agreement_author || '',
    deadline_months: c.deadline_months || 6,
    deadline_start: c.deadline_start || '',
    status: c.status || 'قيد التداول',
  });
  const [saving, setSaving] = useState(false);
  const locked = c.award_locked;
  const save = async () => {
    setSaving(true);
    await run(() => api.patch(`/arb/cases/${id}`, form), 'حُفظت بيانات الملف وأُعيد حساب تاريخ الانتهاء');
    setSaving(false);
  };

  return (
    <div className="stack">
      <div className="card arb-card">
        <h3>بيانات ملف التحكيم</h3>
        <div className="form-grid">
          <label>
            رقم الملف
            <input value={c.case_no} readOnly dir="ltr" />
          </label>
          <label>
            تاريخ تسجيل الطلب
            <input value={c.request_date || c.opened_at || ''} readOnly />
          </label>
          <label className="span-2">
            موضوع النزاع
            <input value={form.subject} disabled={!canEdit || locked} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
          </label>
          <label>
            القانون الواجب التطبيق
            <select
              value={form.applicable_law}
              disabled={!canEdit || locked}
              onChange={(e) => setForm({ ...form, applicable_law: e.target.value })}
            >
              {APPLICABLE_LAWS.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <label>
            حالة القضية
            <select value={form.status} disabled={!canEdit || locked} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {['قيد التداول', 'محجوز للحكم', 'حكم قطعي صادر', 'مودع بالمحكمة'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="card arb-card">
        <h3>اتفاق التحكيم</h3>
        <div className="form-grid">
          <label>
            نوع الاتفاق
            <select
              value={form.agreement_type}
              disabled={!canEdit || locked}
              onChange={(e) => setForm({ ...form, agreement_type: e.target.value })}
            >
              <option>شرط تحكيم مدرج بعقد</option>
              <option>مشارطة تحكيم مستقلة</option>
            </select>
          </label>
          <label>
            تاريخ الوثيقة
            <input
              type="date"
              value={form.agreement_date || ''}
              disabled={!canEdit || locked}
              onChange={(e) => setForm({ ...form, agreement_date: e.target.value })}
            />
          </label>
          <label>
            اسم كاتب الاتفاق
            <input
              value={form.agreement_author}
              disabled={!canEdit || locked}
              onChange={(e) => setForm({ ...form, agreement_author: e.target.value })}
            />
          </label>
          <div>
            <span className="field-label">النسخة الضوئية (إلزامية لجدولة الجلسات)</span>
            {data.agreement?.file_key ? (
              <p className="small">
                ✓ <a href={fileUrl(data.agreement.file_key)} target="_blank" rel="noreferrer">{data.agreement.file_name || 'وثيقة الاتفاق'}</a>
              </p>
            ) : (
              <p className="small arb-danger">غير مرفوعة — لا يمكن إنشاء جلسة.</p>
            )}
          </div>
        </div>
      </div>

      <div className="card arb-card">
        <h3>المهل والسقوف الزمنية</h3>
        <div className="form-grid">
          <label>
            المدة المتفق عليها (أشهر)
            <input
              type="number"
              min={1}
              max={120}
              value={form.deadline_months}
              disabled={!canEdit || locked}
              onChange={(e) => setForm({ ...form, deadline_months: Number(e.target.value) })}
            />
          </label>
          <label>
            تاريخ بدء سريان المدة
            <input
              type="date"
              value={form.deadline_start || ''}
              disabled={!canEdit || locked}
              onChange={(e) => setForm({ ...form, deadline_start: e.target.value })}
            />
          </label>
          <label>
            تاريخ الانتهاء النهائي
            <input value={data.deadline?.due || ''} readOnly />
          </label>
          <div>
            <span className="field-label">العدّ التنازلي الحي</span>
            <Countdown due={data.deadline?.due} label="المتبقي لإصدار الحكم" compact />
          </div>
        </div>
        {canEdit && !locked && (
          <button className="btn success" onClick={save} disabled={saving}>
            {saving ? 'جارٍ الحفظ…' : 'حفظ بيانات الملف'}
          </button>
        )}
        {locked && <p className="muted small">الملف مقفل بعد الحكم الموقّع — التعديل بصلاحية مدير المكتب فقط.</p>}
      </div>

      <div className="card arb-card">
        <h3>أطراف التحكيم</h3>
        <PartiesEditor parties={data.parties} canEdit={canEdit && !locked} onSave={(items) => run(() => api.put(`/arb/cases/${id}/parties`, { items }), 'حُدّثت أطراف التحكيم')} />
      </div>

      <div className="card arb-card">
        <h3>تشكيل هيئة التحكيم</h3>
        <TribunalEditor data={data} canEdit={canEdit && !locked} onSave={(body) => run(() => api.put(`/arb/cases/${id}/tribunal`, body), 'حُدّثت هيئة التحكيم')} />
      </div>
    </div>
  );
}

function PartiesEditor({ parties, canEdit, onSave }: { parties: AnyRow[]; canEdit: boolean; onSave: (items: AnyRow[]) => void }) {
  const [items, setItems] = useState<AnyRow[]>(parties.length ? parties : [{ side: 'CL', name: '' }]);
  const set = (i: number, key: string, value: string) =>
    setItems((prev) => prev.map((p, idx) => (idx === i ? { ...p, [key]: value } : p)));
  return (
    <div className="stack-sm">
      {items.map((p, i) => (
        <div key={i} className="arb-party-row">
          <select value={p.side} disabled={!canEdit} onChange={(e) => set(i, 'side', e.target.value)}>
            <option value="CL">المحتكم (الطرف الأول)</option>
            <option value="RE">المحتكم ضده (الطرف الثاني)</option>
          </select>
          <input placeholder="الاسم الكامل" value={p.name || ''} disabled={!canEdit} onChange={(e) => set(i, 'name', e.target.value)} />
          <input placeholder="الهوية / السجل التجاري" value={p.id_number || ''} disabled={!canEdit} onChange={(e) => set(i, 'id_number', e.target.value)} />
          <input placeholder="العنوان" value={p.address || ''} disabled={!canEdit} onChange={(e) => set(i, 'address', e.target.value)} />
          <input placeholder="المحامي / الوكيل" value={p.representative || ''} disabled={!canEdit} onChange={(e) => set(i, 'representative', e.target.value)} />
          {canEdit && (
            <button className="btn ghost small" onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}>
              حذف
            </button>
          )}
        </div>
      ))}
      {canEdit && (
        <div className="row-actions">
          <button className="btn ghost small" onClick={() => setItems((prev) => [...prev, { side: 'RE', name: '' }])}>
            ＋ إضافة طرف
          </button>
          <button className="btn success small" onClick={() => onSave(items.filter((p) => String(p.name || '').trim()))}>
            حفظ الأطراف
          </button>
        </div>
      )}
    </div>
  );
}

function TribunalEditor({ data, canEdit, onSave }: { data: AnyRow; canEdit: boolean; onSave: (body: AnyRow) => void }) {
  const [type, setType] = useState(data.case.tribunal_type || 'محكم فرد');
  const [secretary, setSecretary] = useState(data.case.secretary || '');
  const [rows, setRows] = useState<AnyRow[]>(
    data.tribunal?.arbitrators?.length ? data.tribunal.arbitrators : [{ name: '', role: 'محكم فرد', side: '' }]
  );
  const set = (i: number, key: string, value: string) =>
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, [key]: value } : r)));
  return (
    <div className="stack-sm">
      <div className="form-grid">
        <label>
          طبيعة الهيئة
          <select value={type} disabled={!canEdit} onChange={(e) => setType(e.target.value)}>
            {TRIBUNAL_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          أمين سر الجلسات
          <input value={secretary} disabled={!canEdit} onChange={(e) => setSecretary(e.target.value)} />
        </label>
      </div>
      {rows.map((a, i) => (
        <div key={i} className="arb-party-row three">
          <input placeholder="اسم المحكم" value={a.name || ''} disabled={!canEdit} onChange={(e) => set(i, 'name', e.target.value)} />
          <input
            placeholder="الصفة (معيّن الطرف الأول / رئيس الهيئة…)"
            value={a.role || ''}
            disabled={!canEdit}
            onChange={(e) => set(i, 'role', e.target.value)}
          />
          {canEdit && (
            <button className="btn ghost small" onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}>
              حذف
            </button>
          )}
        </div>
      ))}
      {canEdit && (
        <div className="row-actions">
          <button
            className="btn ghost small"
            onClick={() => setRows((prev) => [...prev, { name: '', role: 'عضو هيئة التحكيم', side: '' }])}
          >
            ＋ إضافة محكم
          </button>
          <button
            className="btn success small"
            onClick={() => onSave({ tribunal_type: type, secretary, arbitrators: rows.filter((r) => String(r.name || '').trim()) })}
          >
            حفظ الهيئة
          </button>
        </div>
      )}
    </div>
  );
}

/* ==================================================================== */
/* تبويب المحاضر الهجينة                                                */
/* ==================================================================== */
function SessionsTab({
  data,
  canEdit,
  run,
  id,
  openPrint,
}: {
  data: AnyRow;
  canEdit: boolean;
  run: any;
  id: string;
  openPrint: (id: string, kind: string, extra?: string) => void;
}) {
  const [newSession, setNewSession] = useState({ session_date: '', session_time: '', place: '' });
  const [pages, setPages] = useState(3);
  const [letterhead, setLetterhead] = useState('office');
  const [archiveFor, setArchiveFor] = useState('');
  const [archiveForm, setArchiveForm] = useState({ file_key: '', file_name: '', decisions: '', tags: '' });
  const blockedReason = !data.case.agreement_file_key
    ? 'وثيقة اتفاق التحكيم غير مرفوعة — ارفعها أولًا من تبويب «بيانات الملف».'
    : !data.rules.last_session_archived
    ? `أرشف المحضر الموقّع للجلسة ${data.sessions[data.sessions.length - 1]?.seq} قبل إنشاء جلسة جديدة.`
    : '';
  const locked = data.case.award_locked;

  return (
    <div className="stack">
      <div className="card arb-card">
        <h3>إنشاء جلسة تحكيم جديدة</h3>
        <p className="muted small">
          يُولَّد رقم المحضر تلقائيًا <b dir="ltr">{data.rules.next_session_seq ? `${data.case.case_no}-MIN-${data.rules.next_session_seq}` : ''}</b>{' '}
          ويُطبع على ترويسة المكتب، ثم يُرفع النسخة الموقّعة لقفل المحضر.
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
        <div className="form-grid">
          <label>
            تاريخ الجلسة
            <input type="date" value={newSession.session_date} disabled={!canEdit || !!blockedReason} onChange={(e) => setNewSession({ ...newSession, session_date: e.target.value })} />
          </label>
          <label>
            الوقت
            <input type="time" value={newSession.session_time} disabled={!canEdit || !!blockedReason} onChange={(e) => setNewSession({ ...newSession, session_time: e.target.value })} />
          </label>
          <label className="span-2">
            مكان انعقاد الجلسة
            <input value={newSession.place} disabled={!canEdit || !!blockedReason} onChange={(e) => setNewSession({ ...newSession, place: e.target.value })} />
          </label>
        </div>
        {blockedReason && <p className="arb-warn small">🔒 {blockedReason}</p>}
        <button
          className="btn primary"
          disabled={!canEdit || !!blockedReason || locked}
          onClick={async () => {
            const res = await run(
              () => api.post(`/arb/cases/${id}/sessions`, { ...newSession, letterhead }),
              'أُنشئت الجلسة — اطبع نموذج المحضر الآن'
            );
            if (res) setNewSession({ session_date: '', session_time: '', place: '' });
          }}
        >
          ＋ إنشاء جلسة تحكيم جديدة
        </button>
      </div>

      {data.sessions.length === 0 && <p className="muted">لا توجد جلسات بعد.</p>}

      {data.sessions.map((s: AnyRow) => {
        const archived = s.status === 'archived_locked';
        const exhibits = data.exhibits.filter((x: AnyRow) => x.session_id === s.id);
        return (
          <div key={s.id} className={`card arb-card arb-session${archived ? ' locked' : ''}`}>
            <header className="module-head">
              <div>
                <h3>
                  جلسة {s.seq} — <span dir="ltr">{s.minute_no}</span>
                </h3>
                <p className="muted small">
                  {s.session_date || '—'} {s.session_time || ''} · {s.place || 'المكان غير محدد'} · {exhibits.length} مستند
                </p>
              </div>
              <div className="row-actions">
                <span className={`pill ${archived ? 'ok' : 'warn'}`}>{archived ? 'مؤرشف ومقفل' : 'مسودة'}</span>
                {archived && s.minutes_paper_only ? (
                  <span
                    className="pill"
                    title="النسخة المرفوعة ورقة مكتوبة بخط اليد ومصوّرة بالسكانر — لا تحمل بصمة QR مقروءة"
                  >
                    نسخة ورقية بلا بصمة
                  </span>
                ) : null}
                <button
                  className="btn gold small"
                  onClick={() =>
                    openPrint(id, 'minutes', `?session=${s.id}&pages=${pages}&letterhead=${s.minute_letterhead || letterhead}`)
                  }
                >
                  🖨 طباعة المحضر ({minutePagesLabel(pages)})
                </button>
                {!archived && canEdit && !locked && (
                  <button
                    className="btn danger small"
                    onClick={async () => {
                      const docs = data.exhibits.filter((x: AnyRow) => x.session_id === s.id).length;
                      if (
                        !window.confirm(
                          `حذف مسودة الجلسة ${s.seq} (${s.minute_no})؟${docs ? ` ستُحذف معها ${docs} مستندًا غير مقفل.` : ''} يُسجَّل الحذف في سجل التدقيق.`
                        )
                      )
                        return;
                      if (archiveFor === s.id) setArchiveFor('');
                      await run(() => api.del(`/arb/cases/${id}/sessions/${s.id}`), `حُذفت مسودة الجلسة ${s.minute_no}`);
                    }}
                  >
                    🗑 حذف المسودة
                  </button>
                )}
              </div>
            </header>

            {!archived && canEdit && !locked && (
              <div className="row-actions" style={{ marginBottom: 8 }}>
                <MinuteLetterheadSelect
                  value={s.minute_letterhead || 'office'}
                  onChange={(value) =>
                    run(
                      () => api.patch(`/arb/cases/${id}/sessions/${s.id}`, { letterhead: value }),
                      'حُفظت ترويسة المحضر'
                    )
                  }
                  label="ترويسة طباعة المسودة"
                />
              </div>
            )}

            {s.decisions && <p className="small"><b>ملخص القرارات:</b> {s.decisions}</p>}
            {s.tags && <p className="small muted">الوسوم: {s.tags}</p>}
            {archived && s.minutes_file_key && (
              <p className="small">
                النسخة الموقّعة: <a href={fileUrl(s.minutes_file_key)} target="_blank" rel="noreferrer">{s.minutes_file_name || 'المحضر'}</a>
              </p>
            )}
            {archived && s.archived_by && (
              <p className="small muted">
                رُفع بواسطة: {s.archived_by}{s.archived_at ? ` — ${fmtDate(s.archived_at)}` : ''}
              </p>
            )}

            {!archived && canEdit && !locked && (
              <div className="arb-archive-box">
                {archiveFor === s.id ? (
                  <div className="stack-sm">
                    <UploadField
                      value={archiveForm.file_key ? { key: archiveForm.file_key, name: archiveForm.file_name } : null}
                      onChange={(f) =>
                        setArchiveForm({
                          ...archiveForm,
                          file_key: f?.key || '',
                          file_name: f?.name || '',
                        })
                      }
                      label="رفع المحضر الموقّع (سكانر/PDF)"
                    />
                    <label>
                      ملخص القرارات
                      <textarea
                        rows={3}
                        value={archiveForm.decisions}
                        onChange={(e) => setArchiveForm({ ...archiveForm, decisions: e.target.value })}
                        placeholder="ما اتُّفق عليه في الجلسة…"
                      />
                    </label>
                    <label>
                      وسوم البحث
                      <input
                        value={archiveForm.tags}
                        onChange={(e) => setArchiveForm({ ...archiveForm, tags: e.target.value })}
                        placeholder="مثال: خبرة، شاهد، تأجيل، إيداع مذكرة"
                      />
                    </label>
                    <div className="row-actions">
                      <button
                        className="btn primary small"
                        disabled={!archiveForm.file_key}
                        onClick={async () => {
                          const res = await run(
                            () => api.post(`/arb/cases/${id}/sessions/${s.id}/archive`, archiveForm),
                            'أُرشف المحضر وقُفل للقراءة فقط'
                          );
                          if (res) {
                            setArchiveFor('');
                            setArchiveForm({ file_key: '', file_name: '', decisions: '', tags: '' });
                          }
                        }}
                      >
                        أرشفة وقفل المحضر
                      </button>
                      <button className="btn ghost small" onClick={() => setArchiveFor('')}>
                        إلغاء
                      </button>
                    </div>
                  </div>
                ) : (
                  <button className="btn primary small" onClick={() => setArchiveFor(s.id)}>
                    ⬆ رفع المحضر الموقّع وأرشفته
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ==================================================================== */
/* تبويب الحوافظ                                                        */
/* ==================================================================== */
function ExhibitsTab({
  data,
  canEdit,
  run,
  id,
  isAdmin,
  focus,
  openPrint,
}: {
  data: AnyRow;
  canEdit: boolean;
  run: any;
  id: string;
  isAdmin: boolean;
  focus?: { id: string; at: number } | null;
  openPrint: (id: string, kind: string, extra?: string) => void;
}) {
  const [highlight, setHighlight] = useState('');
  useEffect(() => {
    if (!focus?.id) return;
    setHighlight(focus.id);
    const el = document.getElementById(`arb-ex-${focus.id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const timer = window.setTimeout(() => setHighlight(''), 4000);
    return () => window.clearTimeout(timer);
  }, [focus]);
  const [form, setForm] = useState({
    session_id: data.sessions[data.sessions.length - 1]?.id || '',
    side: 'CL',
    description: '',
    doc_type: 'مذكرة',
    minute_page: '',
  });
  const [docs, setDocs] = useState<PickedDoc[]>([]);
  const session = data.sessions.find((s: AnyRow) => s.id === form.session_id);
  const locked = data.case.award_locked;
  const grouped = (side: string) => data.exhibits.filter((x: AnyRow) => x.side === side);
  const folderOf = (x: AnyRow) => Number(x.folder_no) || EXHIBIT_FOLDERS.find((f) => f.side === x.side)?.no || 1;
  const folderSeqOf = (x: AnyRow) => Number(x.folder_seq) || Number(x.doc_seq) || 0;

  const save = async () => {
    const res = await run(
      () =>
        api.post(`/arb/cases/${id}/exhibits`, {
          session_id: form.session_id,
          side: form.side,
          doc_type: form.doc_type,
          minute_page: form.minute_page,
          description: form.description,
          items: docs.map((d) => ({
            title: d.title,
            file_key: d.key,
            file_name: d.name,
            mime: d.mime,
            size: d.size,
            minute_page: form.minute_page,
            description: form.description,
          })),
        }),
      docs.length > 1 ? `أُرشف ${docs.length} مستندات بالتسلسل في حوافظ الأطراف` : 'أُضيف المستند إلى الحافظة برقم مرجعي تلقائي'
    );
    if (res) setDocs([]);
  };

  return (
    <div className="stack">
      <div className="card arb-card">
        <h3>تسجيل مستند مقدم في الجلسة</h3>
        {data.sessions.length === 0 ? (
          <p className="muted">أنشئ جلسة أولًا — الترقيم المرجعي مرتبط برقم المحضر.</p>
        ) : (
          <>
            <div className="form-grid">
              <label>
                جهة التقديم
                <select value={form.side} onChange={(e) => setForm({ ...form, side: e.target.value })}>
                  <option value="CL">حافظة 1 — المدعي / الطرف الأول</option>
                  <option value="RE">حافظة 2 — المدعى عليه / الطرف الثاني</option>
                  <option value="CO">حافظة 3 — المحكمة</option>
                </select>
              </label>
              <label>
                الجلسة
                <select value={form.session_id} onChange={(e) => setForm({ ...form, session_id: e.target.value })}>
                  {data.sessions.map((s: AnyRow) => (
                    <option key={s.id} value={s.id}>
                      جلسة {s.seq} — {s.minute_no}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                نوع المستند
                <select value={form.doc_type} onChange={(e) => setForm({ ...form, doc_type: e.target.value })}>
                  {EXHIBIT_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>
                رقم ورقة المحضر اليدوي
                <input value={form.minute_page} onChange={(e) => setForm({ ...form, minute_page: e.target.value })} placeholder="مثال: 3" />
              </label>
              <label className="span-2">
                وصف المستندات (يُطبَّق على الدفعة)
                <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </label>
              <div className="span-2">
                <span className="field-label">
                  الترقيم يبدأ من:{' '}
                  <b>
                    حافظة {EXHIBIT_FOLDERS.find((f) => f.side === form.side)?.no || 1} — مستند{' '}
                    {Math.max(
                      0,
                      ...data.exhibits
                        .filter((x: AnyRow) => folderOf(x) === (EXHIBIT_FOLDERS.find((f) => f.side === form.side)?.no || 1))
                        .map((x: AnyRow) => folderSeqOf(x))
                    ) + 1}
                  </b>{' '}
                  — ويُرتَّب تلقائيًا حسب ترتيب اختيار الملفات. المرجع الداخلي:{' '}
                  <b dir="ltr">
                    {data.case.case_no}-MIN{session?.seq || 1}-{form.side}-
                    {String(
                      data.exhibits.filter((x: AnyRow) => x.session_id === form.session_id && x.side === form.side).length + 1
                    ).padStart(2, '0')}
                  </b>
                </span>
                <MultiFilePicker
                  files={docs}
                  onChange={setDocs}
                  label="رفع مستندات الجلسة (عدة ملفات: سكانر / PDF / صور)"
                  disabled={!canEdit || locked || session?.status === 'archived_locked'}
                />
              </div>
            </div>
            {session?.status === 'archived_locked' && !isAdmin && (
              <p className="arb-warn small">جلسة هذا المستند مؤرشف ومقفل — الإضافة بصلاحية مدير المكتب فقط.</p>
            )}
            <button
              className="btn primary"
              onClick={save}
              disabled={
                !canEdit ||
                locked ||
                docs.length === 0 ||
                docs.some((d) => !d.title.trim()) ||
                (session?.status === 'archived_locked' && !isAdmin)
              }
            >
              ＋ أرشفة {docs.length > 1 ? `${docs.length} مستندات` : 'المستند'} في الحافظة
            </button>
          </>
        )}
      </div>

      <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
        <button className="btn gold small" onClick={() => openPrint(id, 'exhibits')}>
          🖨 طباعة كشف محتويات كل الحوافظ
        </button>
      </div>
      <div className="grid-2">
        {EXHIBIT_FOLDERS.map((folder) => (
          <div key={folder.side} className="card arb-card">
            <header className="module-head">
              <h3>
                حافظة {folder.no} — {folder.label}
              </h3>
              <button
                className="btn ghost small"
                onClick={() => openPrint(id, 'exhibits', `?side=${folder.side}`)}
                title="كشف محتويات هذه الحافظة للطباعة والتقديم للمحكمة"
              >
                🖨 كشف المحتويات
              </button>
            </header>
            {grouped(folder.side).length === 0 ? (
              <p className="muted small">لا مستندات بعد.</p>
            ) : (
              <ul className="arb-exhibit-list">
                {grouped(folder.side).map((x: AnyRow) => (
                  <li key={x.id} id={`arb-ex-${x.id}`} className={highlight === x.id ? 'arb-exhibit-focus' : ''}>
                    <div>
                      <b>حافظة {folderOf(x)} — مستند {folderSeqOf(x)}</b>{' '}
                      <b dir="ltr" className="muted small">{x.ref_code}</b>
                      <span>{x.title}</span>
                      <em className="muted small">
                        جلسة {x.session_seq} · {fmtDate(x.submitted_at)} · {x.doc_type}
                        {x.minute_page ? ` · ورقة ${x.minute_page}` : ''}
                      </em>
                      {x.description && <p className="small muted">{x.description}</p>}
                    </div>
                    <div className="row-actions">
                      {x.file_key && (
                        <a className="btn ghost small" href={fileUrl(x.file_key)} target="_blank" rel="noreferrer">
                          عرض
                        </a>
                      )}
                      {(isAdmin || (!x.locked && canEdit)) && (
                        <button
                          className="btn danger small"
                          onClick={() => run(() => api.del(`/arb/cases/${id}/exhibits/${x.id}`), 'حُذف المستند')}
                        >
                          حذف
                        </button>
                      )}
                      {x.locked ? <span className="pill ok">مقفل</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ==================================================================== */
/* تبويب محرك الحكم                                                     */
/* ==================================================================== */
function AwardTab({
  data,
  canEdit,
  run,
  id,
  openPrint,
}: {
  data: AnyRow;
  canEdit: boolean;
  run: any;
  id: string;
  openPrint: (id: string, kind: string, extra?: string) => void;
}) {
  const award = data.award;
  const [reasons, setReasons] = useState(award?.reasons || '');
  const [operative, setOperative] = useState(award?.operative || '');
  const [signFile, setSignFile] = useState<{ key: string; name: string } | null>(null);
  const locked = data.case.award_locked;
  const snapshot = award?.snapshot || null;
  const archivedSessions = data.sessions.filter((s: AnyRow) => s.status === 'archived_locked');

  useEffect(() => {
    setReasons(award?.reasons || '');
    setOperative(award?.operative || '');
  }, [award?.updated_at]);

  return (
    <div className="stack">
      <div className="card arb-card">
        <header className="module-head">
          <h3>محرك توليد الحكم الهجين</h3>
          <span className={`pill ${award ? (award.status === 'signed' ? 'ok' : 'warn') : ''}`}>
            {award?.status === 'signed' ? 'موقّع ومقفل' : award?.status === 'issued' ? 'صادر' : award ? 'مسودة' : 'لم يولَّد'}
          </span>
        </header>
        <p className="muted small">
          يجمع النظام آليًا: الديباجة، الأطراف والوكلاء، تشكيل الهيئة، السرد الزمني للجلسات المؤرشفة وحوافظ المستندات على
          ترويسة المكتب — ويترك «الأسباب والحيثيات» و«منطوق الحكم» للتفريغ.
        </p>
        <div className="row-actions">
          <button
            className="btn primary small"
            disabled={!canEdit || locked}
            onClick={() => run(() => api.post(`/arb/cases/${id}/award/generate`), 'وُلّدت مسودة الحكم ومحصّل النزاع')}
          >
            ⚙ توليد مسودة الحكم ومحصّل النزاع
          </button>
          <button
            className="btn ghost small"
            disabled={!award}
            onClick={() => openPrint(id, 'award-draft')}
          >
            🖨 طباعة المسودة
          </button>
          <button
            className="btn ghost small"
            disabled={!award}
            onClick={() => openPrint(id, 'award-final')}
          >
            🖨 طباعة الحكم النهائي
          </button>
        </div>
        {!data.case.agreement_file_key && <p className="arb-warn small">وثيقة الاتفاق غير مرفوعة.</p>}
        {archivedSessions.length !== data.sessions.length && data.sessions.length > 0 && (
          <p className="arb-warn small">يلزم أرشفة كل المحاضر الموقّعة قبل توليد الحكم.</p>
        )}
      </div>

      {snapshot && (
        <div className="card arb-card">
          <h3>الديباجة والوقائع (للقراءة فقط)</h3>
          <div className="arb-readonly">
            <p>
              <b>رقم الحكم:</b> <span dir="ltr">{snapshot.award_no}</span> — <b>القضية:</b>{' '}
              <span dir="ltr">{snapshot.case?.case_no}</span>
            </p>
            <p>
              <b>الموضوع:</b> <span data-no-translate>{snapshot.case?.subject}</span> — <b>القانون:</b>{' '}
              <span data-no-translate>{snapshot.case?.applicable_law}</span>
            </p>
            <p>
              <b>الأطراف:</b>{' '}
              <span data-no-translate>
                {(snapshot.parties || []).map((p: AnyRow) => `${p.name} (${SIDE_LABEL[p.side] || p.side})`).join(' — ') || '—'}
              </span>
            </p>
            <p>
              <b>الهيئة:</b>{' '}
              <span data-no-translate>
                {(snapshot.arbitrators || []).map((a: AnyRow) => `${a.name} (${a.role})`).join(' — ') || '—'}
              </span>{' '}—{' '}
              <b>أمين السر:</b> <span data-no-translate>{snapshot.case?.secretary || '—'}</span>
            </p>
            <div>
              <b>السرد الزمني:</b>
              <ol className="arb-timeline">
                {(snapshot.sessions || []).map((s: AnyRow) => (
                  <li key={s.seq}>
                    <b>جلسة {s.seq}</b> — <span dir="ltr">{s.minute_no}</span> ({s.session_date}) — {s.place || '—'}
                    {s.exhibits?.length ? (
                      <ul>
                        {s.exhibits.map((x: AnyRow) => (
                          <li key={x.ref_code}>
                            <span dir="ltr">{x.ref_code}</span> — {x.title}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      )}

      {award && (
        <div className="card arb-card">
          <div className="draft-editor">
            <div className="draft-editor-text">
              <h3>أولاً: الأسباب والحيثيات</h3>
              <textarea
                rows={10}
                value={reasons}
                disabled={!canEdit || locked || award.status === 'signed'}
                onChange={(e) => setReasons(e.target.value)}
                placeholder="تفريغ أسباب الحكم وحيثياته…"
              />
              <h3 style={{ marginTop: 16 }}>ثانياً: منطوق الحكم</h3>
              <textarea
                rows={6}
                value={operative}
                disabled={!canEdit || locked || award.status === 'signed'}
                onChange={(e) => setOperative(e.target.value)}
                placeholder="منطوق الحكم النهائي…"
              />
            </div>
            <LegalAssistantPanel
              context={`${reasons} ${operative}`}
              onInsert={(t) => setReasons((r: string) => (r ? `${r}\n\n${t}` : t))}
            />
          </div>
          {canEdit && !locked && award.status !== 'signed' && (
            <div className="row-actions">
              <button
                className="btn ghost"
                onClick={() => run(() => api.put(`/arb/cases/${id}/award`, { reasons, operative }), 'حُفظت مسودة الحكم')}
              >
                حفظ المسودة
              </button>
              <button
                className="btn primary"
                onClick={() => run(() => api.post(`/arb/cases/${id}/award/issue`), 'صدر حكم التحكيم النهائي — اطبعه للتوقيع والختم')}
              >
                إصدار حكم التحكيم النهائي القطعي
              </button>
            </div>
          )}
        </div>
      )}

      {award && award.status !== 'signed' && (
        <div className="card arb-card">
          <h3>رفع النسخة الموقّعة وقفل القضية</h3>
          <p className="muted small">بعد التوقيع والختم، ارفع النسخة الموقّعة (سكانر/PDF) — تُقفل القضية نهائيًا.</p>
          <UploadField
            value={signFile}
            onChange={(f) => setSignFile(f ? { key: f.key, name: f.name } : null)}
            label="رفع الحكم الموقّع"
            disabled={!canEdit || locked}
          />
          <button
            className="btn primary"
            disabled={!canEdit || locked || !signFile?.key}
            onClick={async () => {
              const res = await run(
                () => api.post(`/arb/cases/${id}/award/sign`, { file_key: signFile?.key, file_name: signFile?.name }),
                'قُفلت القضية بحكم قطعي صادر'
              );
              if (res) setSignFile(null);
            }}
          >
            إقفال القضية بالحكم الموقّع
          </button>
        </div>
      )}

      {award?.status === 'signed' && (
        <div className="card arb-card arb-locked-card">
          <h3>✅ حكم قطعي صادر — مقفل</h3>
          <p className="small">
            النسخة الموقّعة: <a href={fileUrl(award.signed_file_key)} target="_blank" rel="noreferrer">{award.signed_file_name || 'الحكم'}</a> —
            بتاريخ {fmtDate(award.signed_at)}
          </p>
          <p className="muted small">لا تعديل على القضية إلا بصلاحية مدير المكتب.</p>
        </div>
      )}
    </div>
  );
}

/* ==================================================================== */
/* تبويب سجل التسليم والإيداع                                           */
/* ==================================================================== */
function PostAwardTab({
  data,
  canEdit,
  run,
  id,
  openPrint,
}: {
  data: AnyRow;
  canEdit: boolean;
  run: any;
  id: string;
  openPrint: (id: string, kind: string, extra?: string) => void;
}) {
  const post = data.postAward || {};
  const awardSigned = data.award?.status === 'signed';
  const [delivery, setDelivery] = useState({ delivered_at: post.delivered_at || '', notes: post.delivery_notes || '', receipt_key: '', receipt_name: '' });
  const [deposit, setDeposit] = useState({
    filed_at: post.filed_at || '',
    filing_no: post.filing_no || '',
    court: post.deposit_court || 'محكمة الاستئناف المختصة',
    final_status: post.final_status || 'محصّن',
    receipt_key: '',
    receipt_name: '',
  });

  return (
    <div className="stack">
      {!awardSigned && <p className="arb-warn small">🔒 سجل ما بعد الحكم يُفتح بعد رفع نسخة الحكم الموقّعة.</p>}

      <div className="card arb-card">
        <header className="module-head">
          <h3>تسليم الحكم للأطراف</h3>
          <button className="btn ghost small" disabled={!awardSigned} onClick={() => openPrint(id, 'delivery')}>
            🖨 محضر تسليم صورة الحكم
          </button>
        </header>
        <div className="form-grid">
          <label>
            تاريخ التسليم الفعلي
            <input type="date" value={delivery.delivered_at} disabled={!canEdit || !awardSigned} onChange={(e) => setDelivery({ ...delivery, delivered_at: e.target.value })} />
          </label>
          <label>
            ملاحظات
            <input value={delivery.notes} disabled={!canEdit || !awardSigned} onChange={(e) => setDelivery({ ...delivery, notes: e.target.value })} />
          </label>
          <div className="span-2">
            <span className="field-label">صورة سند الاستلام الموقّع</span>
            <UploadField
              value={delivery.receipt_key ? { key: delivery.receipt_key, name: delivery.receipt_name } : null}
              onChange={(f) => setDelivery({ ...delivery, receipt_key: f?.key || '', receipt_name: f?.name || '' })}
              disabled={!canEdit || !awardSigned}
              capture
            />
          </div>
        </div>
        <button
          className="btn primary"
          disabled={!canEdit || !awardSigned || !delivery.delivered_at || !delivery.receipt_key}
          onClick={() =>
            run(
              () =>
                api.post(`/arb/cases/${id}/post-award/delivery`, {
                  delivered_at: delivery.delivered_at,
                  notes: delivery.notes,
                  receipt_key: delivery.receipt_key,
                  receipt_name: delivery.receipt_name,
                }),
              'سُجّل التسليم وبدأ عدّاد مهلة الطعن بالبطلان'
            )
          }
        >
          تسجيل التسليم وبدء عدّاد البطلان
        </button>
        {post.annulment_deadline && (
          <div style={{ marginTop: 12 }}>
            <Countdown due={post.annulment_deadline} label="مهلة الطعن بالبطلان (30 يومًا)" compact />
          </div>
        )}
      </div>

      <div className="card arb-card">
        <header className="module-head">
          <h3>الإيداع بمحكمة الاستئناف</h3>
          <button className="btn ghost small" disabled={!post.delivered_at} onClick={() => openPrint(id, 'deposit')}>
            🖨 مذكرة إيداع أصل الحكم
          </button>
        </header>
        <div className="form-grid">
          <label>
            تاريخ الإيداع بالمحكمة
            <input type="date" value={deposit.filed_at} disabled={!canEdit || !post.delivered_at} onChange={(e) => setDeposit({ ...deposit, filed_at: e.target.value })} />
          </label>
          <label>
            رقم قيد الإيداع بالاستئناف
            <input value={deposit.filing_no} disabled={!canEdit || !post.delivered_at} onChange={(e) => setDeposit({ ...deposit, filing_no: e.target.value })} />
          </label>
          <label>
            المحكمة
            <input value={deposit.court} disabled={!canEdit || !post.delivered_at} onChange={(e) => setDeposit({ ...deposit, court: e.target.value })} />
          </label>
          <label>
            حالة الحكم النهائية
            <select value={deposit.final_status} disabled={!canEdit || !post.delivered_at} onChange={(e) => setDeposit({ ...deposit, final_status: e.target.value })}>
              <option>محصّن</option>
              <option>طُعن فيه بالبطلان</option>
            </select>
          </label>
          <div className="span-2">
            <span className="field-label">صورة سند استلام محكمة الاستئناف</span>
            <UploadField
              value={deposit.receipt_key ? { key: deposit.receipt_key, name: deposit.receipt_name } : null}
              onChange={(f) => setDeposit({ ...deposit, receipt_key: f?.key || '', receipt_name: f?.name || '' })}
              disabled={!canEdit || !post.delivered_at}
              capture
            />
          </div>
        </div>
        <button
          className="btn primary"
          disabled={!canEdit || !post.delivered_at || !deposit.filed_at || !deposit.filing_no || !deposit.receipt_key}
          onClick={() =>
            run(
              () =>
                api.post(`/arb/cases/${id}/post-award/deposit`, {
                  filed_at: deposit.filed_at,
                  filing_no: deposit.filing_no,
                  court: deposit.court,
                  final_status: deposit.final_status,
                  receipt_key: deposit.receipt_key,
                  receipt_name: deposit.receipt_name,
                }),
              'سُجّل الإيداع وصارت القضية مودعة بالمحكمة'
            )
          }
        >
          تسجيل الإيداع
        </button>
        {post.filed_at && (
          <p className="small">
            ✓ مودع بتاريخ {post.filed_at} — قيد رقم <b dir="ltr">{post.filing_no}</b> — الحالة: <b>{post.final_status}</b>
          </p>
        )}
      </div>
    </div>
  );
}

/* ==================================================================== */
/* نافذة فتح ملف تحكيم جديد — 5 تبويبات                                 */
/* ==================================================================== */
function NewCaseWizard({ onClose, onCreated }: { onClose: () => void; onCreated: (data: AnyRow) => void }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [basic, setBasic] = useState({ request_date: new Date().toISOString().slice(0, 10), subject: '', applicable_law: 'القانون اليمني' });
  const [parties, setParties] = useState<AnyRow[]>([
    { side: 'CL', name: '', id_number: '', address: '', representative: '' },
    { side: 'RE', name: '', id_number: '', address: '', representative: '' },
  ]);
  const [agreement, setAgreement] = useState({ type: 'شرط تحكيم مدرج بعقد', date: '', author: '', file_key: '', file_name: '' });
  const [tribunal, setTribunal] = useState<AnyRow>({ type: 'محكم فرد', secretary: '', arbitrators: [{ name: '', role: 'محكم فرد', side: '' }] });
  const [deadline, setDeadline] = useState({ months: 6, start: new Date().toISOString().slice(0, 10) });

  const steps = ['البيانات الأساسية', 'أطراف التحكيم', 'اتفاق التحكيم', 'تشكيل الهيئة', 'المهل والسقوف'];
  const setParty = (i: number, key: string, value: string) =>
    setParties((prev) => prev.map((p, idx) => (idx === i ? { ...p, [key]: value } : p)));

  const validateStep = () => {
    if (step === 0 && !basic.subject.trim()) return 'اكتب موضوع النزاع باختصار.';
    if (step === 1 && !parties.some((p) => p.side === 'CL' && String(p.name).trim()))
      return 'سجّل المحتكم (الطرف الأول) على الأقل.';
    if (step === 2 && !agreement.file_key) return 'وثيقة اتفاق التحكيم إلزامية — ارفع النسخة الضوئية.';
    if (step === 3 && !tribunal.arbitrators.some((a: AnyRow) => String(a.name).trim()))
      return 'سجّل اسم المحكم (أو أسماء الهيئة).';
    if (step === 4 && (!deadline.months || deadline.months < 1) ) return 'حدد مدة التحكيم بالأشهر.';
    if (step === 4 && !deadline.start) return 'حدد تاريخ بدء سريان المدة.';
    return '';
  };

  const next = () => {
    const problem = validateStep();
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    setStep((s) => Math.min(4, s + 1));
  };

  const submit = async () => {
    for (let i = 0; i < 5; i += 1) {
      if (i === 0 && !basic.subject.trim()) return setError('اكتب موضوع النزاع.');
      if (i === 2 && !agreement.file_key) {
        setStep(2);
        return setError('وثيقة اتفاق التحكيم إلزامية.');
      }
    }
    setBusy(true);
    setError('');
    try {
      const created = await api.post('/arb/cases', {
        ...basic,
        parties: parties.filter((p) => String(p.name).trim()),
        agreement: { type: agreement.type, date: agreement.date, author: agreement.author, file_key: agreement.file_key, file_name: agreement.file_name },
        tribunal_type: tribunal.type,
        secretary: tribunal.secretary,
        arbitrators: tribunal.arbitrators.filter((a: AnyRow) => String(a.name).trim()),
        deadline_months: deadline.months,
        deadline_start: deadline.start,
      });
      onCreated(created);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="arb-modal-backdrop" role="dialog" aria-modal="true">
      <div className="arb-modal">
        <header className="arb-modal-head">
          <h3>فتح ملف قضية تحكيم جديدة</h3>
          <button className="btn ghost small" onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="arb-steps">
          {steps.map((label, i) => (
            <button
              key={label}
              className={`arb-step${i === step ? ' active' : ''}${i < step ? ' done' : ''}`}
              onClick={() => setStep(i)}
            >
              <b>{i + 1}</b> {label}
            </button>
          ))}
        </div>
        <div className="arb-modal-body">
          {step === 0 && (
            <div className="form-grid">
              <label>
                رقم الملف (تلقائي)
                <input value="ARB-YYYY-001" readOnly dir="ltr" />
              </label>
              <label>
                تاريخ تسجيل الطلب
                <input type="date" value={basic.request_date} onChange={(e) => setBasic({ ...basic, request_date: e.target.value })} />
              </label>
              <label className="span-2">
                موضوع النزاع باختصار
                <textarea rows={3} value={basic.subject} onChange={(e) => setBasic({ ...basic, subject: e.target.value })} />
              </label>
              <label>
                القانون الواجب التطبيق
                <select value={basic.applicable_law} onChange={(e) => setBasic({ ...basic, applicable_law: e.target.value })}>
                  {APPLICABLE_LAWS.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {step === 1 && (
            <div className="stack-sm">
              {parties.map((p, i) => (
                <div key={i} className="arb-party-row">
                  <select value={p.side} onChange={(e) => setParty(i, 'side', e.target.value)}>
                    <option value="CL">المحتكم (الطرف الأول)</option>
                    <option value="RE">المحتكم ضده (الطرف الثاني)</option>
                  </select>
                  <input placeholder="الاسم الكامل" value={p.name} onChange={(e) => setParty(i, 'name', e.target.value)} />
                  <input placeholder="الهوية / السجل" value={p.id_number} onChange={(e) => setParty(i, 'id_number', e.target.value)} />
                  <input placeholder="العنوان" value={p.address} onChange={(e) => setParty(i, 'address', e.target.value)} />
                  <input placeholder="المحامي / الوكيل" value={p.representative} onChange={(e) => setParty(i, 'representative', e.target.value)} />
                  <button className="btn ghost small" onClick={() => setParties((prev) => prev.filter((_, idx) => idx !== i))}>
                    حذف
                  </button>
                </div>
              ))}
              <button className="btn ghost small" onClick={() => setParties((prev) => [...prev, { side: 'RE', name: '', id_number: '', address: '', representative: '' }])}>
                ＋ إضافة طرف
              </button>
            </div>
          )}

          {step === 2 && (
            <div className="form-grid">
              <label>
                نوع الاتفاق
                <select value={agreement.type} onChange={(e) => setAgreement({ ...agreement, type: e.target.value })}>
                  <option>شرط تحكيم مدرج بعقد</option>
                  <option>مشارطة تحكيم مستقلة</option>
                </select>
              </label>
              <label>
                تاريخ الوثيقة
                <input type="date" value={agreement.date} onChange={(e) => setAgreement({ ...agreement, date: e.target.value })} />
              </label>
              <label className="span-2">
                اسم كاتب الاتفاق
                <input value={agreement.author} onChange={(e) => setAgreement({ ...agreement, author: e.target.value })} />
              </label>
              <div className="span-2">
                <span className="field-label">نسخة ضوئية (PDF / صورة سكانر) — إلزامية</span>
                <UploadField
                  value={agreement.file_key ? { key: agreement.file_key, name: agreement.file_name } : null}
                  onChange={(f) => setAgreement({ ...agreement, file_key: f?.key || '', file_name: f?.name || '' })}
                  label="رفع وثيقة اتفاق التحكيم"
                />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="stack-sm">
              <div className="form-grid">
                <label>
                  طبيعة الهيئة
                  <select value={tribunal.type} onChange={(e) => setTribunal({ ...tribunal, type: e.target.value })}>
                    {TRIBUNAL_TYPES.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <label>
                  أمين سر الجلسات
                  <input value={tribunal.secretary} onChange={(e) => setTribunal({ ...tribunal, secretary: e.target.value })} />
                </label>
              </div>
              {tribunal.arbitrators.map((a: AnyRow, i: number) => (
                <div key={i} className="arb-party-row three">
                  <input
                    placeholder="اسم المحكم"
                    value={a.name}
                    onChange={(e) =>
                      setTribunal({
                        ...tribunal,
                        arbitrators: tribunal.arbitrators.map((x: AnyRow, idx: number) => (idx === i ? { ...x, name: e.target.value } : x)),
                      })
                    }
                  />
                  <input
                    placeholder="الصفة"
                    value={a.role}
                    onChange={(e) =>
                      setTribunal({
                        ...tribunal,
                        arbitrators: tribunal.arbitrators.map((x: AnyRow, idx: number) => (idx === i ? { ...x, role: e.target.value } : x)),
                      })
                    }
                  />
                  <button
                    className="btn ghost small"
                    onClick={() =>
                      setTribunal({ ...tribunal, arbitrators: tribunal.arbitrators.filter((_: AnyRow, idx: number) => idx !== i) })
                    }
                  >
                    حذف
                  </button>
                </div>
              ))}
              <button
                className="btn ghost small"
                onClick={() =>
                  setTribunal({
                    ...tribunal,
                    arbitrators: [...tribunal.arbitrators, { name: '', role: 'عضو هيئة التحكيم', side: '' }],
                  })
                }
              >
                ＋ إضافة محكم
              </button>
            </div>
          )}

          {step === 4 && (
            <div className="form-grid">
              <label>
                المدة المتفق عليها لإصدار الحكم (أشهر)
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={deadline.months}
                  onChange={(e) => setDeadline({ ...deadline, months: Number(e.target.value) })}
                />
              </label>
              <label>
                تاريخ بدء سريان المدة
                <input type="date" value={deadline.start} onChange={(e) => setDeadline({ ...deadline, start: e.target.value })} />
              </label>
              <div className="span-2 arb-deadline-preview">
                تاريخ الانتهاء المتوقع:{' '}
                <b>
                  {(() => {
                    const d = new Date(`${deadline.start}T00:00:00Z`);
                    if (Number.isNaN(d.getTime())) return '—';
                    d.setUTCMonth(d.getUTCMonth() + Number(deadline.months || 0));
                    return d.toISOString().slice(0, 10);
                  })()}
                </b>{' '}
                — يُحسب العدّ التنازلي تلقائيًا ويظهر في لوحة التحكم.
              </div>
            </div>
          )}

          {error && <div className="alert">{error}</div>}
        </div>
        <footer className="arb-modal-foot">
          <button className="btn ghost" onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>
            {step === 0 ? 'إلغاء' : 'السابق'}
          </button>
          {step < 4 ? (
            <button className="btn primary" onClick={next}>
              التالي
            </button>
          ) : (
            <button className="btn primary" onClick={submit} disabled={busy}>
              {busy ? 'جارٍ فتح الملف…' : 'فتح قضية التحكيم'}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
