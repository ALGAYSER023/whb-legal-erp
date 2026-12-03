import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, Home } from 'lucide-react';
import { NAV, navLabel } from '../../shared/modules.js';

type Crumb = {
  label: string;
  path?: string;
};

const DETAIL_LABELS: Array<[string, string]> = [
  ['/clients/', 'ملف الموكل'],
  ['/cases/', 'ملف القضية'],
  ['/drafts/', 'تحرير العريضة'],
  ['/documents/', 'ملف المستند'],
  ['/arbitration/', 'ملف التحكيم'],
  ['/estates/', 'ملف التركة'],
];

function inside(pathname: string, path: string) {
  return pathname === path || (path !== '/' && pathname.startsWith(`${path}/`));
}

function detailLabel(pathname: string) {
  const known = DETAIL_LABELS.find(([prefix]) => pathname.startsWith(prefix));
  if (known) return known[1];
  const raw = pathname.split('/').filter(Boolean).pop() || '';
  try {
    return decodeURIComponent(raw).replace(/[-_]+/g, ' ').trim() || 'صفحة';
  } catch {
    return raw || 'صفحة';
  }
}

export function buildBreadcrumbs(pathname: string): Crumb[] {
  const home: Crumb = { label: 'الرئيسية', path: '/' };
  if (pathname === '/') return [home];

  for (const item of NAV) {
    if (item.children) {
      const child = item.children.find((entry: any) => inside(pathname, entry.path));
      if (child) {
        return [
          home,
          { label: item.label, path: item.children[0]?.path },
          { label: child.label, path: child.path },
        ];
      }
      continue;
    }
    if (inside(pathname, item.path)) {
      const crumbs: Crumb[] = [home, { label: item.label, path: item.path }];
      if (pathname !== item.path) crumbs.push({ label: detailLabel(pathname) });
      return crumbs;
    }
  }

  const fallback = navLabel(pathname);
  return fallback ? [home, { label: fallback }] : [home, { label: 'صفحة' }];
}

/** شريط مسار قابل للنقر: يعرض الموقع الحالي ويعيد المستخدم لأي مستوى. */
export default function Breadcrumbs() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const crumbs = useMemo(() => buildBreadcrumbs(pathname), [pathname]);

  return (
    <nav className="breadcrumbs" aria-label="مسار التنقل">
      {crumbs.map((crumb, index) => {
        const current = index === crumbs.length - 1;
        return (
          <span key={`${crumb.label}-${index}`} className="crumb-segment">
            {index > 0 && <ChevronLeft className="crumb-separator" size={13} aria-hidden="true" />}
            {crumb.path && !current ? (
              <button
                type="button"
                className="crumb crumb-link"
                onClick={() => navigate(crumb.path as string)}
              >
                {index === 0 ? <Home size={14} aria-hidden="true" /> : null}
                <span>{crumb.label}</span>
              </button>
            ) : (
              <span className={`crumb${current ? ' crumb-current' : ''}`} aria-current={current ? 'page' : undefined}>
                {index === 0 ? <Home size={14} aria-hidden="true" /> : null}
                <span>{crumb.label}</span>
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
