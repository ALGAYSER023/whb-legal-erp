import { useState } from 'react';
import { Route, Routes, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { api } from './lib/api';
import { NAV, ROLE_LABELS } from '../shared/modules.js';
import NavIcon from './components/NavIcon';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import ModulePage from './pages/ModulePage';
import CasesPage from './pages/CasesPage';
import HearingsPage from './pages/HearingsPage';
import FinancePage from './pages/FinancePage';
import EstatesPage from './pages/EstatesPage';
import ArbitrationPage from './pages/ArbitrationPage';
import MobileApp from './pages/MobileApp';
import Settings from './pages/Settings';
import Setup from './pages/Setup';

const PERM_OF: Record<string, string> = {
  '/': 'read',
  '/cases': 'cases',
  '/hearings': 'hearings',
  '/clients': 'clients',
  '/archive': 'archive',
  '/finance': 'finance',
  '/arbitration': 'arbitration',
  '/estates': 'estates',
  '/library': 'library',
  '/mobile': 'read',
  '/settings': 'settings',
};

function Shell({ children }: { children: React.ReactNode }) {
  const { user, perms, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const allowed = (path: string) => {
    const perm = PERM_OF[path] ?? 'read';
    if (perm === 'read') return true;
    if (perm === 'settings') return user?.role === 'admin';
    return Boolean(perms?.modules.includes(perm));
  };

  return (
    <div className="app">
      <aside className={`sidebar${open ? ' open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">و</div>
          <div>
            <strong>مكتب وهيب الجمالي</strong>
            <span>نظام إدارة قانوني متكامل</span>
          </div>
        </div>
        <nav>
          {NAV.filter((n) => allowed(n.path)).map((item) => (
            <button
              key={item.path}
              className={`nav-item${location.pathname === item.path ? ' active' : ''}`}
              onClick={() => {
                setOpen(false);
                navigate(item.path);
              }}
            >
              <NavIcon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <strong>{user?.full_name}</strong>
            <span>{ROLE_LABELS[(user?.role || '') as keyof typeof ROLE_LABELS] || user?.role}</span>
          </div>
          <button className="btn ghost small" onClick={() => logout()}>
            تسجيل الخروج
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu" onClick={() => setOpen((v) => !v)} aria-label="القائمة">
            ☰
          </button>
          <h1>{NAV.find((n) => n.path === location.pathname)?.label || 'نظام المكتب'}</h1>
          <span className="today">{new Date().toLocaleDateString('ar-LY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
        </header>
        <div className="content">{children}</div>
      </main>
    </div>
  );
}

export default function App() {
  const { user, loading, needsSetup } = useAuth();

  if (loading) return <div className="splash">جارٍ التحميل…</div>;
  if (needsSetup) return <Setup />;
  if (!user) return <Login />;

  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/cases" element={<CasesPage />} />
        <Route path="/hearings" element={<HearingsPage />} />
        <Route path="/clients" element={<ModulePage moduleKey="clients" />} />
        <Route path="/archive" element={<ModulePage moduleKey="archive" />} />
        <Route path="/library" element={<ModulePage moduleKey="library" />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/arbitration" element={<ArbitrationPage />} />
        <Route path="/estates" element={<EstatesPage />} />
        <Route path="/documents" element={<ModulePage moduleKey="documents" />} />
        <Route path="/mobile" element={<MobileApp />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
