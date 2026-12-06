import { lazy, Suspense, useEffect, useState } from 'react';
import { Route, Routes, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { api } from './lib/api';
import { NAV, ROLE_LABELS, navForProfession } from '../shared/modules.js';
import { professionInfo } from '../shared/professions.js';
import { ArrowLeft, ArrowRight, Building2, ChevronDown, ChevronLeft, DatabaseBackup, Home, Menu, Users, X } from 'lucide-react';
import NavIcon from './components/NavIcon';
import DesktopTitlebar from './components/DesktopTitlebar';
import Breadcrumbs from './components/Breadcrumbs';
import BrandLogo, { BrandMark } from './components/BrandLogo';
import LicenseNotice from './components/LicenseNotice';
import TrialActivationModal from './components/TrialActivationModal';
import NotificationBell from './components/NotificationBell';
import AppLockGate from './components/AppLockGate';
import OfficeLinks from './components/OfficeLinks';
import LanguageSwitch from './components/LanguageSwitch';
import { useI18n } from './lib/i18n';
import { DocumentViewerProvider } from './lib/document-viewer';
import { BRAND } from '../shared/brand.js';
import Login from './pages/Login';
import FieldPortal from './pages/FieldPortal';
import Dashboard from './pages/Dashboard';
import ModulePage from './pages/ModulePage';
import GlobalSearchBar from './components/GlobalSearchBar';
import CasesPage from './pages/CasesPage';
import HearingsPage from './pages/HearingsPage';
import FinancePage from './pages/FinancePage';
import Setup from './pages/Setup';
import Activate from './pages/Activate';
import Connect from './pages/Connect';
import InviteLanding from './pages/InviteLanding';
import ClientPage from './pages/ClientPage';
import Welcome from './pages/Welcome';
import { handleInviteUrl } from './lib/invite';
import { appModeLabel, readAppMode } from './lib/app-mode';

/** مسارات تبقى متاحة قبل اختيار وضع التشغيل (دعوة، ربط خادم، بوابة ميدان) */
const MODE_FREE_PATHS = new Set(['/invite', '/connect', '/field']);

/**
 * تقسيم الحزمة (R-23): الصفحات الثقيلة تُحمَّل عند فتح مسارها فقط،
 * فينخفض حجم الحزمة الابتدائية ويفتح النظام أسرع على شبكات المكتب.
 */
const ArchiveWorkspace = lazy(() => import('./pages/ArchiveWorkspace'));
const EstatesPage = lazy(() => import('./pages/EstatesPage'));
const EstatesWorkspace = lazy(() => import('./pages/EstatesWorkspace'));
const ArbitrationPage = lazy(() => import('./pages/ArbitrationPage'));
const ArbitrationWorkspace = lazy(() => import('./pages/ArbitrationWorkspace'));
const MobileApp = lazy(() => import('./pages/MobileApp'));
const Settings = lazy(() => import('./pages/Settings'));
const DraftsPage = lazy(() => import('./pages/DraftsPage'));
const LegalLibraryPage = lazy(() => import('./pages/LegalLibraryPage'));
const NotaryPage = lazy(() => import('./pages/NotaryPage'));
const BackupPage = lazy(() => import('./pages/BackupPage'));
const AuditPage = lazy(() => import('./pages/AuditPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));

function RouteFallback() {
  return (
    <div className="splash" role="status" aria-live="polite">
      جارٍ تحميل الوحدة…
    </div>
  );
}
import { getServerUrl, isNativeApp } from './lib/connection';
import { isElectronDesktop } from './lib/desktop';

const PERM_OF: Record<string, string> = {
  '/': 'read',
  '/cases': 'cases',
  '/hearings': 'hearings',
  '/clients': 'clients',
  '/documents': 'documents',
  '/drafts': 'documents',
  '/archive': 'archive',
  '/finance': 'finance',
  '/reports': 'finance',
  '/arbitration': 'arbitration',
  '/arbitration/legacy': 'arbitration',
  '/estates': 'estates',
  '/estates/legacy': 'estates',
  '/notary': 'notary',
  '/library': 'library',
  '/mobile': 'read',
  '/audit': 'settings',
  '/settings': 'settings',
};

function Shell({ children }: { children: React.ReactNode }) {
  const { user, perms, logout, settings } = useAuth();
  const { language, t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [secretariatOpen, setSecretariatOpen] = useState(true);
  const profession = professionInfo(settings?.profession);
  const visibleNav = navForProfession(profession.id);
  const allowed = (path: string) => {
    const perm = PERM_OF[path] ?? 'read';
    if (perm === 'read') return true;
    if (perm === 'settings') return user?.role === 'admin';
    return Boolean(perms?.modules.includes(perm));
  };
  const allowedItem = (item: any) =>
    item.children ? item.children.some((child: any) => allowed(child.path)) : allowed(item.path);
  const active = (path: string) =>
    location.pathname === path || (path !== '/' && location.pathname.startsWith(`${path}/`));

  const desktop = isElectronDesktop();

  /* اختصارات الرجوع: Alt + السهم الأيمن (RTL)، وزر الرجوع في الفأرة */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        navigate(-1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        navigate(1);
      }
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 3) return;
      event.preventDefault();
      navigate(-1);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [navigate]);

  return (
    <DocumentViewerProvider>
    <AppLockGate>
    <div className={desktop ? 'desktop-shell' : undefined}>
      {desktop && <DesktopTitlebar />}
      <div className="app">
      <aside className={`sidebar${open ? ' open' : ''}`}>
        <div className="brand">
          <BrandLogo size={42} />
          <span className="brand-persona" title={profession.description}>{profession.short}</span>
        </div>
        <nav>
          {visibleNav.filter(allowedItem).map((item) =>
            item.children ? (
              <div key={item.path} className="nav-group">
                <button
                  className={`nav-item nav-parent${item.children.some((child) => active(child.path)) ? ' active' : ''}`}
                  aria-expanded={secretariatOpen}
                  onClick={() => setSecretariatOpen((v) => !v)}
                >
                  <NavIcon name={item.icon} />
                  <span>{item.label}</span>
                  <span className="nav-caret">
                    {secretariatOpen ? <ChevronDown size={14} /> : <ChevronLeft size={14} />}
                  </span>
                </button>
                {secretariatOpen && (
                  <div className="nav-children">
                    {item.children
                      .filter((child) => allowed(child.path))
                      .map((child) => (
                        <button
                          key={child.path}
                          className={`nav-item nav-child${active(child.path) ? ' active' : ''}`}
                          onClick={() => {
                            setOpen(false);
                            navigate(child.path);
                          }}
                        >
                          <NavIcon name={child.icon} />
                          <span>{child.label}</span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <button
                key={item.path}
                className={`nav-item${active(item.path) ? ' active' : ''}`}
                onClick={() => {
                  setOpen(false);
                  navigate(item.path);
                }}
              >
                <NavIcon name={item.icon} />
                <span>{item.label}</span>
              </button>
            )
          )}
        </nav>
        <div className="sidebar-foot">
          <OfficeLinks compact />
          <div className="who">
            <strong data-no-translate>{user?.full_name}</strong>
            <span>{ROLE_LABELS[(user?.role || '') as keyof typeof ROLE_LABELS] || user?.role}</span>
          </div>
          <button className="btn ghost small" onClick={() => logout()}>
            {t('تسجيل الخروج')}
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu" onClick={() => setOpen((v) => !v)} aria-label="القائمة">
            <Menu size={18} />
          </button>
          <div className="topbar-nav" aria-label="أزرار التنقل">
            <button
              type="button"
              className="topbar-icon labeled"
              title="الرئيسية / لوحة التحكم"
              aria-label="الرئيسية / لوحة التحكم"
              onClick={() => navigate('/')}
            >
              <Home size={16} />
              <span>الرئيسية</span>
            </button>
            <button
              type="button"
              className="topbar-icon labeled back"
              title="رجوع للصفحة السابقة (Alt + السهم الأيمن)"
              aria-label="رجوع للصفحة السابقة"
              onClick={() => navigate(-1)}
            >
              <ArrowRight size={17} />
              <span>رجوع للصفحة السابقة</span>
            </button>
            <button
              type="button"
              className="topbar-icon"
              title="تقدم للأمام"
              aria-label="تقدم للأمام"
              onClick={() => navigate(1)}
            >
              <ArrowLeft size={18} />
            </button>
          </div>
          <Breadcrumbs />
          <div className="topbar-tools">
            <GlobalSearchBar />
            <NotificationBell />
            <LanguageSwitch compact />
            <span className="today">
              {new Date().toLocaleDateString(language === 'en' ? 'en-GB' : 'ar-LY', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
            </span>
          </div>
        </header>
        <div className="content">
          <LicenseNotice />
          <TrialActivationModal />
          {children}
        </div>
      </main>
      </div>
    </div>
    </AppLockGate>
    </DocumentViewerProvider>
  );
}

/** غلاف تطبيق أندرويد — رأس خفيف بدل الشريط الجانبي، ومسار الجوال فقط */
function NativeShell({ children }: { children: React.ReactNode }) {
  const { user, perms, logout, license, settings } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { t, language } = useI18n();
  const [drawer, setDrawer] = useState(false);
  const appMode = readAppMode();
  const standalone = appMode === 'standalone';
  const modeLabel = t(appModeLabel(appMode));
  /* القائمة تتبع الصفة المهنية في كل الأوضاع: محاماة، أمين شرعي، محكّم أو مكتب شامل. */
  const visibleNav = navForProfession(professionInfo(settings?.profession).id);
  const allowed = (path: string) => {
    if (path === '/' || path === '/mobile') return true;
    if (path === '/settings') return user?.role === 'admin';
    const item = NAV.find((entry: any) => entry.path === path);
    const perm = item?.perm || 'read';
    if (perm === 'read') return true;
    return Boolean(perms?.modules.includes(perm));
  };
  const allowedItem = (item: any) =>
    item.children ? item.children.some((child: any) => allowed(child.path)) : allowed(item.path);
  const active = (path: string) =>
    location.pathname === path || (path !== '/' && location.pathname.startsWith(`${path}/`));
  const go = (path: string) => {
    setDrawer(false);
    navigate(path);
  };
  return (
    <DocumentViewerProvider>
    <AppLockGate>
    <div className="native-shell">
      <header className="native-bar">
        <button
          type="button"
          className="native-menu"
          aria-label={t('القائمة')}
          aria-expanded={drawer}
          onClick={() => setDrawer((value) => !value)}
        >
          <Menu size={20} />
        </button>
        <div className="native-brand">
          <BrandMark size={30} />
          <div>
            <strong data-no-translate>
              {language === 'en' ? (
                BRAND.nameEn
              ) : (
                <>
                  {BRAND.nameAr} <span className="native-brand-en">| {BRAND.nameEn}</span>
                </>
              )}
            </strong>
            <span className="muted small">
              <span data-no-translate={Boolean(license?.office)}>{license?.office}</span>
              {!license?.office && (getServerUrl() ? 'متصل بخادم المكتب' : 'اتصال تلقائي بخادم المكتب')}
            </span>
          </div>
        </div>
        <span
          className={`native-mode-badge ${appMode || 'unset'}`}
          title={t('وضع التشغيل على هذا الجهاز')}
          aria-label={`${t('وضع التشغيل')}: ${modeLabel}`}
        >
          {standalone ? <Building2 size={12} /> : appMode === 'team' ? <Users size={12} /> : null}
          {modeLabel}
        </span>
        <div className="native-actions">
          <LanguageSwitch compact />
          {!standalone && (
            <button type="button" className="btn ghost small" onClick={() => navigate('/connect')}>
              {t('الاتصال')}
            </button>
          )}
          <button type="button" className="btn ghost small" onClick={() => logout()}> {t('خروج')} </button>
        </div>
        {user?.full_name && <span className="native-user muted small" data-no-translate>{user.full_name}</span>}
      </header>
      {drawer && (
        <div className="native-drawer-backdrop" onClick={() => setDrawer(false)} role="presentation">
          <aside className="native-drawer" role="navigation" aria-label={t('أقسام النظام')} onClick={(event) => event.stopPropagation()}>
            <div className="native-drawer-head">
              <BrandMark size={32} />
              <strong>{BRAND.nameAr}</strong>
              <button type="button" className="btn ghost small" aria-label={t('إغلاق')} onClick={() => setDrawer(false)}>
                <X size={16} />
              </button>
            </div>
            {standalone && (
              <button
                type="button"
                className={`native-nav-item${active('/backup') ? ' active' : ''}`}
                onClick={() => go('/backup')}
              >
                <DatabaseBackup size={18} />
                <span>{t('النسخ الاحتياطي والاسترجاع')}</span>
              </button>
            )}
            {visibleNav.filter(allowedItem).map((item: any) =>
              item.children ? (
                <div key={item.path} className="native-nav-group">
                  <span className="native-nav-title">{t(item.label)}</span>
                  {item.children.filter(allowed).map((child: any) => (
                    <button
                      key={child.path}
                      type="button"
                      className={`native-nav-item child${active(child.path) ? ' active' : ''}`}
                      onClick={() => go(child.path)}
                    >
                      <NavIcon name={child.icon} size={17} />
                      <span>{t(child.label)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <button
                  key={item.path}
                  type="button"
                  className={`native-nav-item${active(item.path) ? ' active' : ''}`}
                  onClick={() => go(item.path)}
                >
                  <NavIcon name={item.icon} size={18} />
                  <span>{t(item.label)}</span>
                </button>
              )
            )}
            <div className="native-drawer-foot">
              <button type="button" className="btn ghost small" onClick={() => { setDrawer(false); navigate('/activate'); }}>
                {license?.trial ? t('تفعيل النسخة') : t('الترخيص')}
              </button>
              {standalone ? (
                <p className="native-mode-note">
                  {t('وضع المكتب المستقل — لا اتصال بخادم خارجي.')}
                </p>
              ) : (
                <button type="button" className="btn ghost small" onClick={() => { setDrawer(false); navigate('/connect'); }}>
                  {t('الاتصال بخادم المكتب')}
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
      <main className="native-content">
        <LicenseNotice />
        <TrialActivationModal />
        {children}
      </main>
      <footer className="native-office">
        <OfficeLinks />
      </footer>
    </div>
    </AppLockGate>
    </DocumentViewerProvider>
  );
}

export default function App() {
  const { user, loading, needsSetup, license } = useAuth();
  const location = useLocation();

  /* روابط الدعوة العميقة: whblex://login?server=…&invite=… من واتساب (أندرويد). */
  useEffect(() => {
    const onDeepLink = (event: Event) => {
      const url = (event as CustomEvent<{ url?: string }>).detail?.url;
      if (url) handleInviteUrl(url).catch(() => undefined);
    };
    const pending = (window as any).__WHB_DEEP_LINK__;
    if (pending) {
      (window as any).__WHB_DEEP_LINK__ = '';
      handleInviteUrl(String(pending)).catch(() => undefined);
    }
    window.addEventListener('whblex:deeplink', onDeepLink);
    return () => window.removeEventListener('whblex:deeplink', onDeepLink);
  }, []);

  if (loading) return <div className="splash">جارٍ التحميل…</div>;

  if (location.pathname === '/invite') return <InviteLanding />;

  /*
   * أول تشغيل: اختيار وضع الجهاز قبل أي دخول — لا يمس مسار الدخول نفسه.
   * وجود جلسة صالحة يعني جهازًا مستخدمًا فعلًا (ترقية مثلًا)، فلا نعترضه
   * بشاشة ترحيب؛ والوضع يبقى قابلًا للضبط من الإعدادات.
   */
  if (!user && !readAppMode() && !MODE_FREE_PATHS.has(location.pathname)) return <Welcome />;

  /* تطبيق أندرويد المستقل: يبدأ من /mobile، ويطلب ربط الخادم قبل أي شيء */
  if (isNativeApp()) {
    /* أول تشغيل لمكتب مستقل: شاشة التفعيل أولًا، وفيها بدء التجربة أو إدخال الكود. */
    const standaloneDevice = readAppMode() === 'standalone';
    if (
      license &&
      (!license.licensed || (standaloneDevice && license.activation_required)) &&
      !license.read_only
    ) {
      return <Activate status={license} />;
    }
    if (needsSetup) return <Setup />;
    if (!user) {
      return (
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/connect" element={<Connect />} />
            <Route path="/field" element={<AppLockGate><FieldPortal /></AppLockGate>} />
            <Route path="*" element={<Login />} />
          </Routes>
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/connect" element={<Connect />} />
        <Route path="/field" element={<AppLockGate><FieldPortal /></AppLockGate>} />
        <Route path="/activate" element={license ? <Activate status={license} /> : <Login />} />
        <Route path="/" element={<NativeShell><Dashboard /></NativeShell>} />
        <Route path="/clients" element={<NativeShell><ModulePage moduleKey="clients" /></NativeShell>} />
        <Route path="/clients/:id" element={<NativeShell><ClientPage /></NativeShell>} />
        <Route path="/cases" element={<NativeShell><CasesPage /></NativeShell>} />
        <Route path="/hearings" element={<NativeShell><HearingsPage /></NativeShell>} />
        <Route path="/arbitration" element={<NativeShell><ArbitrationWorkspace /></NativeShell>} />
        <Route path="/estates" element={<NativeShell><EstatesWorkspace /></NativeShell>} />
        <Route path="/notary" element={<NativeShell><NotaryPage /></NativeShell>} />
        <Route path="/archive" element={<NativeShell><ArchiveWorkspace /></NativeShell>} />
        <Route path="/library" element={<NativeShell><LegalLibraryPage /></NativeShell>} />
        <Route path="/finance" element={<NativeShell><FinancePage /></NativeShell>} />
        <Route path="/reports" element={<NativeShell><ReportsPage /></NativeShell>} />
        <Route path="/documents" element={<NativeShell><ModulePage moduleKey="documents" /></NativeShell>} />
        <Route path="/drafts" element={<NativeShell><DraftsPage /></NativeShell>} />
        <Route path="/mobile" element={<NativeShell><MobileApp /></NativeShell>} />
        <Route path="/backup" element={<NativeShell><BackupPage /></NativeShell>} />
        <Route path="/mobile/library" element={<NativeShell><LegalLibraryPage /></NativeShell>} />
        <Route path="/mobile/drafts" element={<NativeShell><DraftsPage /></NativeShell>} />
        <Route path="/audit" element={<NativeShell><AuditPage /></NativeShell>} />
        <Route path="/settings" element={<NativeShell><Settings /></NativeShell>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    );
  }

  if (license && !license.licensed && !license.read_only) return <Activate status={license} />;
  if (needsSetup) return <Setup />;

  /* بوابة الميدان شاشة مستقلة: تُفتح بمسارها قبل أي جلسة مكتب */
  if (location.pathname === '/field') return <AppLockGate><FieldPortal /></AppLockGate>;

  if (!user) return <Login />;

  return (
    <Shell>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/cases" element={<CasesPage />} />
        <Route path="/hearings" element={<HearingsPage />} />
        <Route path="/clients" element={<ModulePage moduleKey="clients" />} />
        <Route path="/clients/:id" element={<ClientPage />} />
        <Route path="/archive" element={<ArchiveWorkspace />} />
        <Route path="/library" element={<LegalLibraryPage />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/arbitration" element={<ArbitrationWorkspace />} />
        <Route path="/arbitration/legacy" element={<ArbitrationPage />} />
        <Route path="/estates" element={<EstatesWorkspace />} />
        <Route path="/estates/legacy" element={<EstatesPage />} />
        <Route path="/notary" element={<NotaryPage />} />
        <Route path="/documents" element={<ModulePage moduleKey="documents" />} />
        <Route path="/drafts" element={<DraftsPage />} />
        <Route path="/mobile" element={<MobileApp />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/activate" element={license ? <Activate status={license} /> : <Login />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </Shell>
  );
}
