import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { api, fmtDate, isNetworkError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import FilePreview from '../components/FilePreview';
import MobileHearingBag from '../components/MobileHearingBag';
import MobileArbitration from '../components/MobileArbitration';
import MobileEstatesSecretariat from '../components/MobileEstatesSecretariat';
import MobileArchive from '../components/MobileArchive';
import MobileSmartUpload from '../components/MobileSmartUpload';
import MobileFieldWorkspace from '../components/MobileFieldWorkspace';
import AppLockSettings from '../components/AppLockSettings';
import StandaloneBackup from '../components/StandaloneBackup';
import StorageSettings from '../components/StorageSettings';
import MobileSyncStatus from '../components/MobileSyncStatus';
import LegalNewsFeed from '../components/LegalNewsFeed';
import BrandLogo from '../components/BrandLogo';
import { BRAND } from '../../shared/brand.js';
import { ROLE_LABELS } from '../../shared/modules.js';
import { packSession, fileToJpegBase64, newPackageId, type SyncPackage, type SyncImage } from '../lib/whbsync';
import {
  enqueueSyncPackage,
  flushSyncPackages,
  pendingSyncCount,
  pendingRequestCount,
  OFFLINE_SYNC_EVENT,
} from '../lib/offline-sync';
import { isNativeApp } from '../lib/connection';
import { mobileDataProblem } from '../../shared/mobile-data.js';

const CATEGORIES = ['محضر', 'صورة', 'لائحة', 'مذكرة', 'عقد', 'حكم', 'وكالة', 'إثبات', 'أخرى'];

/**
 * آخر نسخة من بيانات الجوال — تتيح تصدير حزمة جلسة حتى دون اتصال.
 * تُحفظ محليًا على الجهاز، وتنتهي صلاحيتها بعد 7 أيام، وتُمسح عند تسجيل الخروج.
 */
const MOBILE_CACHE_KEY = 'whb.mobile.cache.v1';
const MOBILE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function readMobileCache(): MobileData | null {
  try {
    const raw = localStorage.getItem(MOBILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const at = Date.parse(parsed?.saved_at || '');
    if (!at || Date.now() - at > MOBILE_CACHE_TTL_MS) {
      localStorage.removeItem(MOBILE_CACHE_KEY);
      return null;
    }
    const data = parsed?.data;
    return data && Array.isArray(data.hearings) ? (data as MobileData) : null;
  } catch {
    return null;
  }
}

type MobileData = {
  role: string;
  today: string;
  hearings: any[];
  upcoming?: any[];
  cases: any[];
  clients?: any[];
  estate_cases?: any[];
  arb_sessions?: any[];
  finance?: {
    charges_due: number;
    charges_count: number;
    received: number;
    paid: number;
  };
  tasks: any[];
  drafts: any[];
  stats: { hearings_today: number; open_cases: number; tasks: number; drafts: number };
};

export default function MobileApp() {
  const { user, perms } = useAuth();
  const { language, t } = useI18n();
  const navigate = useNavigate();
  const [data, setData] = useState<MobileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [pendingSync, setPendingSync] = useState(0);

  useEffect(() => {
    const up = () => {
      setOnline(true);
      flushSyncPackages().then((r) => setPendingSync(r.pending)).catch(() => undefined);
    };
    const down = () => setOnline(false);
    const queued = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (typeof detail?.pending === 'number') setPendingSync(detail.pending);
    };
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    window.addEventListener(OFFLINE_SYNC_EVENT, queued);
    pendingSyncCount()
      .then(async (packages) => setPendingSync(packages + (await pendingRequestCount().catch(() => 0))))
      .catch(() => undefined);
    if (navigator.onLine) {
      flushSyncPackages().then((r) => setPendingSync(r.pending)).catch(() => undefined);
    }
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      window.removeEventListener(OFFLINE_SYNC_EVENT, queued);
    };
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    api
      .get('/mobile')
      .then((d) => {
        const problem = mobileDataProblem(d);
        if (problem) throw new Error(problem);
        setData(d);
        setError('');
        try {
          localStorage.setItem(MOBILE_CACHE_KEY, JSON.stringify({ saved_at: new Date().toISOString(), data: d }));
        } catch {
          /* التخزين المحلي قد يكون ممتلئًا أو معطّلًا — لا نُفشل الصفحة */
        }
      })
      .catch((e) => {
        // العرض من النسخة المحفوظة فقط عند انقطاع الشبكة — لا عند رفض الخادم (401/403)
        const cached = isNetworkError(e) ? readMobileCache() : null;
        if (cached) {
          setData(cached);
          setError('');
        } else {
          setError(e?.message || 'تعذر تحميل بيانات الجوال — أعد المحاولة');
        }
      })
      .finally(() => setLoading(false));
    /* جلسة المكتب قد تكتمل بعد تركيب الصفحة (أول دخول): أعد المحاولة عند تغيّر المستخدم */
  }, [user?.id]);

  useEffect(load, [load]);

  const role = data?.role || user?.role || '';
  /* عزل صارم: كل دور يرى قسمه فقط — لا يرى الميدان قضايا المكتب ولا مالية،
     ولا يرى المحاسب وقائع التركات والقضايا. */
  const isFieldRole = ['surveyor', 'appraiser', 'divider', 'adel'].includes(role);
  const isClerk = role === 'clerk';
  const isAccountant = role === 'accountant';
  const isLawyerView = role === 'admin' || role === 'lawyer';
  const isTraineeView = role === 'trainee';

  const flash = (text: string) => {
    setMessage(text);
    setError('');
    window.setTimeout(() => setMessage(''), 4000);
  };

  return (
    <div className="stack mobile-page">
      <section className="page-intro">
        <BrandLogo size={44} className="mobile-brand" />
        <h2>{BRAND.full} — {t('تطبيق الجوال')}</h2>
        <p className="muted">{t(BRAND.tagline)}</p>
        <p className="muted">
          {t('واجهة حسب دورك:')} <span className="role-badge">{ROLE_LABELS[role as keyof typeof ROLE_LABELS] || role}</span>{' '}
          {t(
            isAccountant
              ? '— المالية والأتعاب وسندات القبض والصرف فقط.'
              : isClerk
                ? '— أمانة السر: جلسات التركة وجلسات التحكيم المكلّف بها.'
                : role === 'surveyor'
                  ? '— تقرير المسح الميداني للملفات المكلّف بها.'
                  : role === 'appraiser'
                    ? '— تقرير التثمين العقاري للملفات المكلّف بها.'
                    : role === 'divider' || role === 'adel'
                      ? '— الجرد والقسمة للملفات المكلّف بها.'
                      : '— جلسات اليوم، المحاضر، مسودات المتدربين ورمز الحضور.'
          )}
        </p>
      </section>

      {!online && (
        <div className="offline-bar">
          لا يوجد اتصال بالشبكة الآن — تُعرض آخر نسخة محفوظة. المحاضر التي تحفظها تُخزَّن في الطابور وتُزامن تلقائيًا عند عودة الاتصال.
        </div>
      )}
      {pendingSync > 0 && (
        <div className="offline-bar sync-pending-bar">
          {pendingSync} عنصر محفوظ محليًا بانتظار المزامنة — يُرسل تلقائيًا عند توفر الإنترنت.
        </div>
      )}
      {error && isNativeApp() && (
        <div className="offline-bar">
          وضع العمل الميداني دون إنترنت — صلاحيات دورك محفوظة على الجهاز، وكل ما تحفظه هنا يُرسل تلقائيًا عندما
          يعود الإنترنت.
        </div>
      )}

      {role === 'admin' && (
        <section className="card mobile-staff-cta">
          <div>
            <h3>إدارة المكتب من الجوال</h3>
            <p className="muted small">
              كل ما تحتاجه لإدارة المكتب دون لابتوب: بيانات المكتب والترويسة، حسابات الفريق
              والصلاحيات، الأمان، التخزين، والترخيص.
            </p>
            <div className="row-actions wrap">
              <button className="btn ghost small" onClick={() => navigate('/settings?tab=office')}>
                بيانات المكتب
              </button>
              <button className="btn ghost small" onClick={() => navigate('/settings?tab=security')}>
                الأمان
              </button>
              <button className="btn ghost small" onClick={() => navigate('/storage')}>
                التخزين
              </button>
              <button className="btn ghost small" onClick={() => navigate('/activate')}>
                الترخيص
              </button>
            </div>
          </div>
          <button className="btn primary small" onClick={() => navigate('/settings?tab=staff')}>
            إدارة الحسابات والصلاحيات
          </button>
        </section>
      )}

      <StorageSettings compact />

      <StandaloneBackup />

      <MobileSyncStatus />

      <AppLockSettings compact />

      <InstallCard />

      {perms?.modules?.includes('library') && (
        <section className="card lib-mobile-link">
          <div>
            <h3>المكتبة القانونية الذكية</h3>
            <p className="muted small">تشريعات وقواعد قضائية ونماذج مفهرسة، وبحث عربي فوري يعمل بلا إنترنت.</p>
          </div>
          <button className="btn ghost small" onClick={() => navigate('/mobile/drafts')}>
            ✍ العرائض والمذكرات
          </button>
          <button className="btn primary small" onClick={() => navigate('/mobile/library')}>
            فتح المكتبة
          </button>
        </section>
      )}

      <LegalNewsFeed compact />

      {error && <div className="alert">{error}</div>}
      {message && <div className="ok">{message}</div>}

      {!data && (
        <div className="muted">
          {loading ? (
            'جارٍ تحميل بيانات الجوال…'
          ) : (
            <>
              {!error && 'لم تصل بيانات الجوال.'}{' '}
              <button className="btn ghost small" onClick={load}>
                إعادة المحاولة
              </button>
            </>
          )}
        </div>
      )}

      {data && (
        <>
          <section className="kpis three">
            <div className="kpi">
              <span>{isFieldRole ? 'ملفاتي المكلّف بها' : 'جلسات اليوم'}</span>
              <strong>{isFieldRole ? (data.estate_cases || []).length : data.stats.hearings_today}</strong>
              <small>{fmtDate(data.today)}</small>
            </div>
            <div className="kpi">
              <span>{isFieldRole ? 'ملفات التركة' : isAccountant ? 'مستحقات الأتعاب' : 'قضاياي المسندة'}</span>
              <strong>
                {isFieldRole
                  ? (data.estate_cases || []).length
                  : isAccountant
                    ? Math.round(data.finance?.charges_due || 0).toLocaleString('en-US')
                    : data.stats.open_cases}
              </strong>
              <small>{isFieldRole ? 'لا ملفات أخرى في نطاقك' : 'آخر 50 في نطاق صلاحيتك'}</small>
            </div>
            <div className="kpi">
              <span>{isLawyerView ? 'مسودات بانتظار الاعتماد' : isAccountant ? 'المقبوض هذا الشهر' : 'مهامي المفتوحة'}</span>
              <strong>{isLawyerView ? data.stats.drafts : isAccountant ? Math.round(data.finance?.received || 0).toLocaleString('en-US') : data.stats.tasks}</strong>
              <small>{isLawyerView ? 'من المتدربين' : isAccountant ? 'سندات قبض' : 'مهام ميدانية'}</small>
            </div>
          </section>

          {isLawyerView && (
            <>
              <HearingsToday hearings={data.hearings} onRefresh={load} flash={flash} busy={busy} setBusy={setBusy} />
              <Drafts drafts={data.drafts} onRefresh={load} flash={flash} />
            </>
          )}

          {isTraineeView && (
            <>
              <HearingsToday hearings={data.hearings} onRefresh={load} flash={flash} busy={busy} setBusy={setBusy} />
              <FieldTasks tasks={data.tasks} onRefresh={load} flash={flash} />
              <AttendanceCode hearings={data.hearings} onRefresh={load} flash={flash} />
            </>
          )}

          {isFieldRole && (
            <>
              <MobileFieldWorkspace role={role} cases={data.estate_cases || []} flash={flash} />
              <FieldTasks tasks={data.tasks} onRefresh={load} flash={flash} />
            </>
          )}

          {isClerk && (
            <>
              <HearingsToday hearings={data.hearings} onRefresh={load} flash={flash} busy={busy} setBusy={setBusy} />
              {/* أمين السر: يطبع محاضر التحكيم المكلّف بها ويرفع الموقّع ومستندات الجلسة،
                  ويُدير محاضر جلسات التركات. إنشاء المحاضر يبقى لنسخة المكتب. */}
              {perms?.modules?.includes('arbitration') && <MobileArbitration clerkMode />}
              {perms?.modules?.includes('estates') && <MobileEstatesSecretariat />}
            </>
          )}

          {isAccountant && data.finance && (
            <section className="card">
              <h3>المالية والمحاسبة</h3>
              <p className="muted small">
                لا تُعرض لك وقائع القضايا أو التركات — الأتعاب وسندات القبض والصرف فقط.
              </p>
              <ul className="list">
                <li>
                  <strong>مستحقات مسجّلة</strong>
                  <span className="pill">{Math.round(data.finance.charges_due).toLocaleString('en-US')}</span>
                </li>
                <li>
                  <strong>عدد المستحقات</strong>
                  <span className="pill">{data.finance.charges_count}</span>
                </li>
                <li>
                  <strong>إجمالي المقبوض</strong>
                  <span className="pill">{Math.round(data.finance.received).toLocaleString('en-US')}</span>
                </li>
                <li>
                  <strong>إجمالي المصروف</strong>
                  <span className="pill">{Math.round(data.finance.paid).toLocaleString('en-US')}</span>
                </li>
              </ul>
              <a className="btn primary wide" href="/finance">
                فتح قسم المحاسبة
              </a>
            </section>
          )}

          {!isFieldRole && !isAccountant && <MobileHearingBag hearings={data.hearings} upcoming={data.upcoming} />}

          {!isFieldRole && !isAccountant && !isClerk && perms?.modules?.includes('arbitration') && <MobileArbitration />}

          {!isFieldRole && !isAccountant && !isClerk && perms?.modules?.includes('estates') && <MobileEstatesSecretariat />}

          {!isFieldRole && !isAccountant && perms?.modules?.includes('archive') && <MobileArchive cases={data.cases} flash={flash} />}

          {!isFieldRole && !isAccountant && (
            <MobileSmartUpload
              onRefresh={load}
              flash={flash}
              defaultCategory={isTraineeView ? 'محضر' : 'صورة'}
            />
          )}

          {!isFieldRole && !isAccountant && <SessionPackageCard hearings={data.hearings} flash={flash} />}

          {!isFieldRole && !isAccountant && (
          <section className="card">
            <h3>{isTraineeView ? 'قضايا المكتب في نطاقي' : 'قضاياي المسندة'}</h3>
            {data.cases.length === 0 && <p className="muted">لا توجد قضايا مسندة إليك بعد.</p>}
            <ul className="list">
              {data.cases.map((c) => (
                <li key={c.id}>
                  <div>
                    <strong>
                      {c.case_number} — {c.subject}
                    </strong>
                    <span className="muted">
                      {' '}
                      {c.client_name || ''} ·{' '}
                      {[c.venue_entity || c.court, c.court_section || c.court_specialized, c.venue_branch || c.appeal_division || c.supreme_circuit]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                      {c.poa_number ? ` · وكالة ${c.poa_number}` : ''}
                    </span>
                    {c.fee_total !== undefined && (
                      <span className="muted small">
                        {' '}
                        {c.fee_mode === 'أتعاب بالجلسة'
                          ? `أتعاب بالجلسة — ${c.session_fee || 0}`
                          : `اتفاق ${c.fee_total || 0} — المدفوع ${c.fee_paid || 0}`}
                        {c.fee_currency ? ` ${c.fee_currency}` : ''}
                      </span>
                    )}
                  </div>
                  <span className="pill">{c.status || '—'}</span>
                </li>
              ))}
            </ul>
          </section>
          )}

          {!isFieldRole && !isAccountant && (
          <section className="card">
            <h3>الموكلون والوكالات</h3>
            {(data.clients || []).length === 0 && <p className="muted">لا موكلون في نطاق صلاحيتك.</p>}
            <ul className="list">
              {(data.clients || []).map((cl) => (
                <li key={cl.id}>
                  <div>
                    <strong data-no-translate>{cl.name}</strong>
                    <span className="muted small" dir="ltr" data-no-translate> {cl.code} </span>
                    <span className="muted small">
                      {' '}· {language === 'en'
                        ? `${cl.cases_count || 0} ${cl.cases_count === 1 ? 'case' : 'cases'} · ${cl.poas_count || 0} ${cl.poas_count === 1 ? 'power of attorney' : 'powers of attorney'}`
                        : `${cl.cases_count || 0} قضية · ${cl.poas_count || 0} وكالة`}
                    </span>
                  </div>
                  <span className="pill">{cl.status || '—'}</span>
                </li>
              ))}
            </ul>
          </section>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------ تثبيت التطبيق على الجوال ------------------------------ */
function InstallCard() {
  const [prompt, setPrompt] = useState<any>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
    setInstalled(Boolean(standalone));
    setIos(/iPad|iPhone|iPod/.test(navigator.userAgent));
    const onPrompt = (e: any) => {
      e.preventDefault();
      setPrompt(e);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!prompt) return;
    prompt.prompt();
    await prompt.userChoice.catch(() => undefined);
    setPrompt(null);
  };

  if (installed) {
    return (
      <section className="card install-card done">
        <strong>التطبيق مثبّت على هذا الجهاز ✓</strong>
        <p className="muted small">يعمل بملء الشاشة مع أيقونة المكتب، ويُخزّن الواجهة للعمل دون اتصال.</p>
      </section>
    );
  }

  return (
    <section className="card install-card">
      <header className="module-head">
        <h3>ثبّت التطبيق على جوالك</h3>
        <span className="pill">PWA</span>
      </header>
      {prompt ? (
        <>
          <p className="muted small">تثبيت مباشر بأيقونة المكتب، بلا متجر تطبيقات.</p>
          <button className="btn primary wide" onClick={install}>
            تثبيت الآن
          </button>
        </>
      ) : (
        <p className="muted small">
          {ios
            ? 'على iPhone/iPad: افتح زر المشاركة في Safari ← «إضافة إلى الشاشة الرئيسية».'
            : 'من قائمة المتصفح: «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».'}
        </p>
      )}
    </section>
  );
}

const ROLE_NAMES: Record<string, string> = {
  admin: 'مدير المكتب',
  lawyer: 'محامٍ',
  trainee: 'متدرب',
  clerk: 'أمين سر',
  accountant: 'محاسب',
  divider: 'عدل قسمة',
  surveyor: 'مهندس مساح',
  appraiser: 'مهندس مثمّن',
};

/* ------------------------------ جلسات اليوم + المحاضر ------------------------------ */
function HearingsToday({
  hearings,
  onRefresh,
  flash,
  busy,
  setBusy,
}: {
  hearings: any[];
  onRefresh: () => void;
  flash: (t: string) => void;
  busy: string;
  setBusy: (v: string) => void;
}) {
  const [qr, setQr] = useState<{ code: string; image: string; hearing: any } | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  const [decision, setDecision] = useState<Record<string, string>>({});
  const cameraRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const showQr = async (hearing: any) => {
    try {
      const res = await api.get(`/hearings/${hearing.id}/attendance`);
      const image = await QRCode.toDataURL(`WHB-ATTEND:${res.code}`, {
        width: 260,
        margin: 1,
        color: { dark: '#0d1f42', light: '#ffffff' },
      });
      setQr({ code: res.code, image, hearing });
    } catch (e: any) {
      flash(e.message);
    }
  };

  const saveDecision = async (hearing: any) => {
    const value = String(decision[hearing.id] || '').trim();
    if (!value) {
      flash('اكتب ما تم في الجلسة أولًا.');
      return;
    }
    setBusy(hearing.id);
    try {
      await api.patch(`/hearings/${hearing.id}`, { decision: value, status: 'منعقدة' });
      flash('حُفظ ما تم في الجلسة.');
      onRefresh();
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy('');
    }
  };

  const uploadMinutes = async (hearing: any, file: File) => {
    if (file.size > 25 * 1024 * 1024) {
      flash('الحد الأقصى للمحضر 25 ميجابايت — اضغط الملف أو صوّر صفحاته.');
      return;
    }
    setBusy(hearing.id);
    try {
      const form = new FormData();
      form.append('file', file);
      if (decision[hearing.id]) form.append('decision', decision[hearing.id]);
      // على الجوال يكون الخادم أصلًا آخر، لذا يمر الرفع عبر نفس طبقة API
      // التي تضيف عنوان المكتب ورمز الجهاز بدل مسار نسبي لا وجود له داخل التطبيق.
      await api.postForm(`/hearings/${hearing.id}/minutes`, form);
      flash('تم حفظ محضر الجلسة في ملف القضية.');
      onRefresh();
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card">
      <header className="module-head">
        <h3>جلسات اليوم</h3>
        <span className="pill">{fmtDate(new Date().toISOString().slice(0, 10))}</span>
      </header>
      {hearings.length === 0 && <p className="muted">لا توجد جلسات مجدولة لك اليوم.</p>}
      <div className="mobile-hearings">
        {hearings.map((h) => (
          <article key={h.id} className="mobile-hearing">
            <div className="mobile-hearing-head">
              <strong>
                {h.time || '—'} · {h.case_number}
              </strong>
              <span className={`pill ${h.status === 'مؤجلة' ? 'warn' : ''}`}>{h.status || 'مجدولة'}</span>
            </div>
            <p className="muted small">
              {h.subject} — {h.court || 'المحكمة'}
            </p>
            {h.minutes_uploaded_at && (
              <p className="muted small">
                محضر مرفوع: {h.minutes_uploader_name || 'مستخدم'}
                {h.minutes_uploader_role ? ` — ${ROLE_NAMES[h.minutes_uploader_role] || h.minutes_uploader_role}` : ''}
                {' — '}
                {fmtDate(h.minutes_uploaded_at)}
              </p>
            )}
            <input
              className="date-input"
              placeholder="ملخص القرار / ما تم في الجلسة"
              value={decision[h.id] || ''}
              onChange={(e) => setDecision((d) => ({ ...d, [h.id]: e.target.value }))}
            />
            <div className="row-actions">
              <button
                className="btn primary small"
                onClick={() => cameraRefs.current[h.id]?.click()}
                disabled={busy === h.id}
              >
                {busy === h.id ? 'جارٍ الرفع…' : '📷 مسح المحضر'}
              </button>
              <input
                ref={(el) => {
                  cameraRefs.current[h.id] = el;
                }}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden-input"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadMinutes(h, f);
                  e.target.value = '';
                }}
              />
              <button
                className="btn ghost small"
                onClick={() => saveDecision(h)}
                disabled={busy === h.id}
              >
                حفظ ما تم
              </button>
              <button
                className="btn ghost small"
                onClick={() => fileRefs.current[h.id]?.click()}
                disabled={busy === h.id}
              >
                رفع ملف المحضر
              </button>
              <input
                ref={(el) => {
                  fileRefs.current[h.id] = el;
                }}
                type="file"
                accept="image/*,application/pdf"
                className="hidden-input"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadMinutes(h, f);
                  e.target.value = '';
                }}
              />
              <button className="btn ghost small" onClick={() => showQr(h)}>
                رمز الحضور QR
              </button>
              {h.minutes_key && (
                <button
                  className="btn ghost small"
                  onClick={() =>
                    setPreview({
                      file_key: h.minutes_key,
                      file_name: h.minutes_name,
                      mime: h.minutes_mime,
                      title: `محضر ${h.case_number}`,
                    })
                  }
                >
                  معاينة المحضر
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      {preview && (
        <FilePreview
          fileKey={preview.file_key}
          fileName={preview.file_name}
          mime={preview.mime}
          title={preview.title}
          onClose={() => setPreview(null)}
        />
      )}

      {qr && (
        <div className="modal-back" onClick={() => setQr(null)}>
          <div className="modal qr-modal" onClick={(e) => e.stopPropagation()}>
            <h3>رمز حضور الجلسة — {qr.hearing.case_number}</h3>
            <img className="qr-image" src={qr.image} alt="رمز حضور الجلسة" />
            <p className="qr-code">{qr.code}</p>
            <p className="muted small">
              يعرض المحامي الرمز، ويسجّل المتدرب حضوره بإدخال الرمز في قسم «رمز الحضور» بتطبيقه.
            </p>
            <div className="modal-foot">
              <button className="btn primary" onClick={() => setQr(null)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/* ------------------------------ مسودات المتدربين ------------------------------ */
function Drafts({
  drafts,
  onRefresh,
  flash,
}: {
  drafts: any[];
  onRefresh: () => void;
  flash: (t: string) => void;
}) {
  const [preview, setPreview] = useState<any | null>(null);
  const review = async (id: string, status: string) => {
    try {
      await api.post(`/documents/${id}/review`, { status });
      flash(status === 'معتمد' ? 'اعتُمدت المسودة.' : 'رُفضت المسودة.');
      onRefresh();
    } catch (e: any) {
      flash(e.message);
    }
  };

  return (
    <section className="card">
      <h3>مسودات المتدربين بانتظار الاعتماد</h3>
      {drafts.length === 0 && <p className="muted">لا مسودات معلّقة.</p>}
      <ul className="list">
        {drafts.map((d) => (
          <li key={d.id}>
            <div>
              <strong>{d.title}</strong>
              <span className="muted">
                {' '}
                {d.author || 'متدرب'} · {d.case_number || ''} · {fmtDate(d.created_at)}
              </span>
            </div>
            <span className="actions">
              <button className="btn ghost small" onClick={() => setPreview(d)}>
                معاينة
              </button>
              <button className="btn primary small" onClick={() => review(d.id, 'معتمد')}>
                اعتماد
              </button>
              <button className="btn danger small" onClick={() => review(d.id, 'مرفوض')}>
                رفض
              </button>
            </span>
          </li>
        ))}
      </ul>
      {preview?.file_key && (
        <FilePreview
          fileKey={preview.file_key}
          fileName={preview.file_name}
          mime={preview.mime}
          title={preview.title}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}

/* ------------------------------ مهام ميدانية ------------------------------ */
function FieldTasks({ tasks, onRefresh, flash }: { tasks: any[]; onRefresh: () => void; flash: (t: string) => void }) {
  const done = async (id: string) => {
    try {
      await api.patch(`/tasks/${id}`, { done: '1' });
      flash('أُنجزت المهمة.');
      onRefresh();
    } catch (e: any) {
      flash(e.message);
    }
  };
  return (
    <section className="card">
      <h3>مهامي الميدانية</h3>
      {tasks.length === 0 && <p className="muted">لا مهام مفتوحة.</p>}
      <ul className="list">
        {tasks.map((t) => (
          <li key={t.id}>
            <div>
              <strong>{t.title}</strong>
              <span className="muted">
                {' '}
                {t.case_ref ? `قضية ${t.case_ref} · ` : ''}
                {t.due ? `الاستحقاق ${fmtDate(t.due)}` : 'بلا موعد'}
              </span>
            </div>
            <span className="actions">
              <span className={`pill ${t.priority === 'عاجل' ? 'danger' : ''}`}>{t.priority}</span>
              <button className="btn primary small" onClick={() => done(t.id)}>
                إنجاز
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------ رمز الحضور ------------------------------ */
function AttendanceCode({
  hearings,
  onRefresh,
  flash,
}: {
  hearings: any[];
  onRefresh: () => void;
  flash: (t: string) => void;
}) {
  const [hearingId, setHearingId] = useState(hearings[0]?.id || '');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!hearingId && hearings[0]) setHearingId(hearings[0].id);
  }, [hearings, hearingId]);

  const submit = async () => {
    setSending(true);
    try {
      await api.post('/mobile/checkin', { hearing_id: hearingId, code });
      flash('سُجّل حضورك في الجلسة.');
      setCode('');
      onRefresh();
    } catch (e: any) {
      flash(e.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card">
      <h3>تسجيل الحضور برمز الجلسة</h3>
      <div className="form-grid">
        <label>
          الجلسة
          <select value={hearingId} onChange={(e) => setHearingId(e.target.value)}>
            {hearings.length === 0 && <option value="">لا جلسات اليوم</option>}
            {hearings.map((h) => (
              <option key={h.id} value={h.id}>
                {h.time || ''} — {h.case_number} ({h.subject})
              </option>
            ))}
          </select>
        </label>
        <label>
          رمز الحضور (من شاشة المحامي)
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="WHB-XXXXX" />
        </label>
      </div>
      <button className="btn primary wide" onClick={submit} disabled={sending || !hearingId}>
        {sending ? 'جارٍ التسجيل…' : 'تسجيل حضوري'}
      </button>
    </section>
  );
}

/* ------------------------------ الكاميرا والرفع ------------------------------ */
function CaptureCard({
  cases,
  onRefresh,
  flash,
  defaultCategory,
}: {
  cases: any[];
  onRefresh: () => void;
  flash: (t: string) => void;
  defaultCategory: string;
}) {
  const [caseId, setCaseId] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(defaultCategory);
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = (f: File | null) => {
    if (!f) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
  };

  const submit = async () => {
    if (!file) return flash('التقط صورة أو اختر ملفًا أولًا');
    if (!caseId) return flash('اختر القضية التي سيُحفظ المستند داخلها');
    setUploading(true);
    try {
      const up = await api.upload(file);
      await api.post('/documents', {
        title: title || 'مستند من الجوال',
        category,
        case_id: caseId,
        file_key: up.key,
        file_name: up.name,
        mime: up.mime,
        size: up.size,
      });
      setFile(null);
      setPreview(null);
      setTitle('');
      if (inputRef.current) inputRef.current.value = '';
      flash('تم رفع المستند وحفظه في ملف القضية.');
      onRefresh();
    } catch (e: any) {
      flash(e.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="card capture-card">
      <h3>كاميرا مسح المحاضر والمستندات</h3>
      <div className="capture-area" onClick={() => inputRef.current?.click()}>
        {preview ? (
          <img src={preview} alt="معاينة الصورة الملتقطة" />
        ) : (
          <div className="capture-hint">
            <span className="cam">📷</span>
            <strong>التقاط صورة أو اختيار ملف</strong>
            <small>صورة، PDF، أو مستند — حتى 25 ميجابايت</small>
          </div>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        className="hidden-input"
        onChange={(e) => pick(e.target.files?.[0] || null)}
      />

      <div className="form-grid">
        <label>
          عنوان المستند
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: محضر جلسة" />
        </label>
        <label>
          التصنيف
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className="span-2">
          القضية
          <select value={caseId} onChange={(e) => setCaseId(e.target.value)}>
            <option value="">— اختر القضية —</option>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.case_number} — {c.subject}
              </option>
            ))}
          </select>
        </label>
      </div>

      <button className="btn primary wide" onClick={submit} disabled={uploading}>
        {uploading ? 'جارٍ الرفع…' : 'رفع المستند'}
      </button>
    </section>
  );
}

/* --------------------- حزمة جلسة مشفرة (.whbsync) --------------------- */
function SessionPackageCard({ hearings, flash }: { hearings: any[]; flash: (t: string) => void }) {
  const { language } = useI18n();
  const [hearingId, setHearingId] = useState(hearings[0]?.id || '');
  const [caseNumber, setCaseNumber] = useState(hearings[0]?.case_number || '');
  const [decision, setDecision] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [images, setImages] = useState<SyncImage[]>([]);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const hearing = hearings.find((h) => h.id === hearingId);
    if (hearing) {
      setCaseNumber(hearing.case_number || '');
      setDecision(hearing.decision || '');
    }
  }, [hearingId, hearings]);

  const addPhotos = async (list: FileList | null) => {
    if (!list || !list.length) return;
    const room = 12 - images.length;
    if (room <= 0) return flash('الحد الأقصى 12 صورة للحزمة الواحدة.');
    const picked = Array.from(list).slice(0, room);
    setBusy('photos');
    try {
      const next: SyncImage[] = [];
      for (let i = 0; i < picked.length; i++) {
        setStatus(`جارٍ تجهيز الصورة ${i + 1} من ${picked.length}…`);
        next.push(await fileToJpegBase64(picked[i]));
      }
      setImages((prev) => [...prev, ...next]);
      setStatus(`أُضيفت ${next.length} صورة إلى الحزمة.`);
    } catch (e: any) {
      flash(e.message || 'تعذر تجهيز الصورة');
    } finally {
      setBusy('');
    }
  };

  const buildPackage = (): SyncPackage | null => {
    if (!caseNumber.trim()) {
      flash('اختر جلسة أو أدخل رقم القضية.');
      return null;
    }
    if (!decision.trim()) {
      flash('اكتب ما تم في الجلسة أولًا.');
      return null;
    }
    const hearing = hearings.find((h) => h.id === hearingId);
    return {
      v: 1,
      kind: 'whb-hearing-session',
      id: newPackageId(),
      exported_at: new Date().toISOString(),
      hearing: {
        id: hearing?.id,
        case_number: caseNumber.trim(),
        subject: hearing?.subject,
        court: hearing?.court,
        date: hearing?.date ? String(hearing.date).slice(0, 10) : new Date().toISOString().slice(0, 10),
        time: hearing?.time || undefined,
        status: hearing?.status || undefined,
        decision: decision.trim(),
        next_date: nextDate || null,
      },
      images,
    };
  };

  const uploadDirect = async () => {
    const pkg = buildPackage();
    if (!pkg) return;
    setBusy('direct');
    setStatus('جارٍ رفع المحضر ودمجه في ملف القضية…');
    try {
      const res = await api.post('/sync/import', { package: pkg });
      setStatus(
        `✓ حُفظ المحضر في ملف القضية (${res.images || 0} صورة مدمجة)${
          res.next_hearing ? ` · الجلسة القادمة ${res.next_hearing}` : ''
        }`
      );
    } catch (e: any) {
      if (isNetworkError(e)) {
        try {
          const pending = await enqueueSyncPackage(pkg);
          setStatus(`✓ لا يوجد اتصال الآن — حُفظت الجلسة محليًا (${pending} في الطابور) وستُزامن تلقائيًا.`);
        } catch {
          setStatus('');
          flash('تعذّر حفظ الحزمة محليًا — صدّرها كملف مشفر للسلامة.');
        }
      } else {
        setStatus('');
        flash(e.message || 'تعذّر الحفظ المباشر — جرّب تصدير الحزمة.');
      }
    } finally {
      setBusy('');
    }
  };

  const exportPackage = async () => {
    if (!caseNumber.trim()) return flash('اختر جلسة أو أدخل رقم القضية.');
    if (!decision.trim()) return flash('اكتب ما تم في الجلسة قبل التصدير.');
    if (passphrase.length < 8) return flash('كلمة سر الحزمة يجب أن تكون 8 أحرف على الأقل.');
    if (passphrase !== confirm) return flash('تأكيد كلمة السر غير مطابق.');
    const pkg = buildPackage();
    if (!pkg) return;
    setBusy('export');
    setStatus('جارٍ تشفير الحزمة محليًا…');
    try {
      const text = await packSession(pkg, passphrase);
      const blob = new Blob([text], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `WHB-${caseNumber.trim().replace(/[^\w-]+/g, '_')}-${pkg.hearing.date}.whbsync`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setStatus(`✓ تم إخراج الحزمة المشفرة (${(blob.size / 1024).toFixed(0)} كيلوبايت) — احفظ كلمة السر لتسليمها للمكتب.`);
      setPassphrase('');
      setConfirm('');
    } catch (e: any) {
      setStatus('');
      flash(e.message || 'تعذر تصدير الحزمة');
    } finally {
      setBusy('');
    }
  };

  const totalKb = images.reduce((n, img) => n + Math.round((img.data.length * 3) / 4 / 1024), 0);

  return (
    <section className="card sync-card">
      <header className="module-head">
        <h3>حزمة جلسة مشفرة (.whbsync)</h3>
        <span className="pill">تعمل دون إنترنت</span>
      </header>
      <p className="muted small">
        سجّل إجراء الجلسة والتاريخ القادم وصوّر المحاضر، ثم صدّرها في ملف مشفر واحد بكلمة سر. يفتحها المكتب على سطح
        المكتب ويستوردها في ملف الموكل والقضية وسجل التدقيق — دون أي اتصال شبكي من الجوال.
      </p>

      <label>
        الجلسة
        <select value={hearingId} onChange={(e) => setHearingId(e.target.value)}>
          <option value="">— إدخال يدوي لرقم القضية —</option>
          {hearings.map((h) => (
            <option key={h.id} value={h.id}>
              {(h.date ? String(h.date).slice(0, 10) : '')} {h.time || ''} — {h.case_number} ({h.subject})
            </option>
          ))}
        </select>
      </label>

      <div className="form-grid">
        <label>
          رقم القضية
          <input value={caseNumber} onChange={(e) => setCaseNumber(e.target.value)} placeholder="٢٠٢٦/٠٠٠١" />
        </label>
        <label>
          تاريخ الجلسة القادمة
          <input className="date-input" type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
        </label>
        <label className="span-2">
          إجراء الجلسة / ما تم فيها
          <textarea
            rows={3}
            value={decision}
            onChange={(e) => setDecision(e.target.value)}
            placeholder="مثال: تأجيل الإجابة، تقديم مذكرة الخصم، حجز للحكم…"
          />
        </label>
      </div>

      <div className="sync-photos">
        <div className="row-actions">
          <button type="button" className="btn primary small" onClick={() => cameraRef.current?.click()} disabled={busy === 'photos'}>
            📷 تصوير المحضر
          </button>
          <button type="button" className="btn ghost small" onClick={() => fileRef.current?.click()} disabled={busy === 'photos'}>
            إضافة صور من الجهاز
          </button>
          <span className="muted small">
            {language === 'en'
              ? `${images.length} ${images.length === 1 ? 'image' : 'images'} · ~${totalKb} KB`
              : `${images.length} صورة · ~${totalKb} كيلوبايت`}
          </span>
        </div>
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          className="hidden-input"
          onChange={(e) => {
            addPhotos(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden-input"
          onChange={(e) => {
            addPhotos(e.target.files);
            e.target.value = '';
          }}
        />
        {images.length > 0 && (
          <ul className="sync-photo-list">
            {images.map((img, i) => (
              <li key={`${img.name}-${i}`}>
                <span>{img.name}</span>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}
                >
                  حذف
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="form-grid">
        <label>
          كلمة سر الحزمة
          <input
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="8 أحرف على الأقل"
          />
        </label>
        <label>
          تأكيد كلمة السر
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="أعد كتابتها"
          />
        </label>
      </div>

      {status && <div className="ok">{status}</div>}
      <button
        className="btn primary wide"
        onClick={uploadDirect}
        disabled={busy === 'direct' || busy === 'photos' || busy === 'export'}
      >
        {busy === 'direct' ? 'جارٍ الرفع والدمج…' : 'حفظ مباشر في ملف القضية (يتطلب اتصالًا)'}
      </button>
      <button
        className="btn ghost wide"
        onClick={exportPackage}
        disabled={busy === 'export' || busy === 'photos' || busy === 'direct'}
      >
        {busy === 'export' ? 'جارٍ التشفير…' : 'تصدير حزمة جلسة مشفرة (.whbsync)'}
      </button>
      <p className="muted small">
        التشفير يتم على الجوال (AES-256-GCM + PBKDF2). لا تُرسل الحزمة إلى أي خادم، وبدون كلمة السر لا يمكن فتحها.
      </p>
    </section>
  );
}
