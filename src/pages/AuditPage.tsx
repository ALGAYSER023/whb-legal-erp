import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

type AuditItem = {
  id: string;
  at: string;
  user_name: string;
  user_role: string;
  action: string;
  action_type: string;
  action_label: string;
  table_name: string;
  record_id: string;
  entity: string;
  entity_label: string;
  link: string | null;
  before: any;
  after: any;
  ip: string;
  source: string;
};

type Filters = { user: string; entity: string; action: string; from: string; to: string };

const EMPTY_FILTERS: Filters = { user: '', entity: '', action: '', from: '', to: '' };

const ENTITY_OPTIONS = [
  ['case', 'قضية'],
  ['client', 'موكل'],
  ['transaction', 'حركة مالية'],
  ['document', 'مستند'],
  ['user', 'مستخدم'],
  ['backup', 'نسخ احتياطي'],
] as const;

const ACTION_OPTIONS = [
  ['create', 'إنشاء'],
  ['update', 'تعديل'],
  ['delete', 'حذف'],
  ['export', 'تصدير'],
  ['login_failed', 'فشل دخول'],
] as const;

const FIELD_LABELS: Record<string, string> = {
  id: 'المعرّف',
  name: 'الاسم',
  full_name: 'الاسم الكامل',
  code: 'الرمز',
  case_number: 'رقم القضية',
  subject: 'الموضوع',
  status: 'الحالة',
  phone: 'الهاتف',
  email: 'البريد',
  address: 'العنوان',
  client_id: 'الموكل',
  case_id: 'القضية',
  amount: 'المبلغ',
  currency: 'العملة',
  direction: 'الاتجاه',
  kind: 'النوع',
  txn_date: 'تاريخ الحركة',
  due_date: 'تاريخ الاستحقاق',
  paid: 'مسدّد',
  notes: 'ملاحظات',
  title: 'العنوان',
  file_name: 'اسم الملف',
  description: 'الوصف',
  role: 'الدور',
  active: 'نشط',
  assigned_lawyer_id: 'المحامي المسؤول',
  court: 'المحكمة',
  next_hearing: 'الجلسة القادمة',
  created_at: 'تاريخ الإنشاء',
  updated_at: 'تاريخ التحديث',
  summary: 'التفاصيل',
};

const ACTION_CLASS: Record<string, string> = {
  create: 'success',
  update: 'warn',
  delete: 'danger',
  export: 'info',
  login_failed: 'danger',
  other: 'muted',
};

function formatAt(value: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('ar-LY', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function valueText(value: any) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  return String(value);
}

function csvCell(value: any) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function diffRows(item: AuditItem) {
  const before = item.before && typeof item.before === 'object' && !Array.isArray(item.before) ? item.before : null;
  const after = item.after && typeof item.after === 'object' && !Array.isArray(item.after) ? item.after : null;
  if (!before && !after) return [];
  const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])];
  return keys
    .filter((key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]))
    .map((key) => ({
      key,
      label: FIELD_LABELS[key] || key,
      before: before?.[key],
      after: after?.[key],
    }));
}

export default function AuditPage() {
  const { user } = useAuth();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<AuditItem | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    api
      .get(`/audit-trail?${query.toString()}`)
      .then((result) => {
        if (alive) setData(result);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [filters, page, pageSize]);

  const items: AuditItem[] = data?.items || [];
  const total = Number(data?.total || 0);
  const pages = Math.max(1, Number(data?.pages || 1));
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(page * pageSize, total);

  const users: { id: string; name: string; role?: string }[] = data?.users || [];
  const selectedRows = useMemo(() => (selected ? diffRows(selected) : []), [selected]);

  const updateFilter = (key: keyof Filters, value: string) => {
    setPage(1);
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const exportRecord = () => {
    if (!selected) return;
    const header = ['الوقت', 'المستخدم', 'الدور', 'العملية', 'الكيان', 'معرّف السجل', 'IP', 'الحقل', 'القيمة قبل', 'القيمة بعد'];
    const rows = selectedRows.length
      ? selectedRows.map((row) => [
          selected.at,
          selected.user_name,
          selected.user_role,
          selected.action_label,
          selected.entity_label,
          selected.record_id,
          selected.ip,
          row.label,
          valueText(row.before),
          valueText(row.after),
        ])
      : [
          [
            selected.at,
            selected.user_name,
            selected.user_role,
            selected.action_label,
            selected.entity_label,
            selected.record_id,
            selected.ip,
            'التفاصيل',
            valueText(selected.before),
            valueText(selected.after),
          ],
        ];
    const csv = '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = `audit-${selected.record_id || selected.id}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(href);
  };

  if (user?.role !== 'admin') {
    return (
      <div className="stack">
        <div className="alert">سجل التدقيق والرقابة متاح لمدير المكتب فقط.</div>
      </div>
    );
  }

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>سجل التدقيق والرقابة</h2>
        <p className="muted">
          متابعة كل إنشاء وتعديل وحذف وتصدير في النظام، مع القيم قبل وبعد التعديل ومحاولات الدخول الفاشلة.
        </p>
      </section>

      <section className="kpis three audit-kpis">
        <div className="kpi">
          <span>إجمالي السجلات المطابقة</span>
          <strong>{total}</strong>
        </div>
        <div className="kpi">
          <span>السجلات المعروضة</span>
          <strong>{items.length}</strong>
        </div>
        <div className="kpi">
          <span>الصفحة</span>
          <strong>{page} / {pages}</strong>
        </div>
      </section>

      <section className="card audit-card">
        <header className="module-head">
          <div>
            <h3>سجل العمليات</h3>
            <p className="muted small">اضغط على أي سجل لعرض التفاصيل والقيم قبل وبعد التعديل.</p>
          </div>
          <span className="pill">{total} سجل</span>
        </header>

        <div className="audit-filters">
          <label>
            <span>المستخدم</span>
            <select value={filters.user} onChange={(e) => updateFilter('user', e.target.value)}>
              <option value="">جميع المستخدمين</option>
              {users.map((row) => (
                <option key={`${row.id}-${row.name}`} value={row.id}>
                  {row.name}
                  {row.role ? ` — ${row.role}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>نوع الكيان</span>
            <select value={filters.entity} onChange={(e) => updateFilter('entity', e.target.value)}>
              <option value="">جميع الكيانات</option>
              {ENTITY_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            <span>نوع العملية</span>
            <select value={filters.action} onChange={(e) => updateFilter('action', e.target.value)}>
              <option value="">جميع العمليات</option>
              {ACTION_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            <span>من تاريخ</span>
            <input type="date" value={filters.from} onChange={(e) => updateFilter('from', e.target.value)} />
          </label>
          <label>
            <span>إلى تاريخ</span>
            <input type="date" value={filters.to} onChange={(e) => updateFilter('to', e.target.value)} />
          </label>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setPage(1);
              setFilters(EMPTY_FILTERS);
            }}
            disabled={!Object.values(filters).some(Boolean) && page === 1}
          >
            مسح التصفية
          </button>
        </div>

        {error && <div className="alert">{error}</div>}
        {loading && <p className="muted small">جارٍ تحميل سجل التدقيق…</p>}

        {!loading && !error && (
          <>
            <div className="table-wrap">
              <table className="audit-table">
                <thead>
                  <tr>
                    <th>الوقت والتاريخ</th>
                    <th>المستخدم</th>
                    <th>العملية</th>
                    <th>الكيان المتأثر</th>
                    <th>عنوان IP</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted center">لا توجد سجلات مطابقة للتصفية الحالية.</td>
                    </tr>
                  )}
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="audit-row"
                      tabIndex={0}
                      role="button"
                      onClick={() => setSelected(item)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelected(item);
                        }
                      }}
                    >
                      <td className="audit-time">{formatAt(item.at)}</td>
                      <td>
                        <strong>{item.user_name}</strong>
                        {item.user_role && <span className="muted small audit-role">{item.user_role}</span>}
                      </td>
                      <td>
                        <span className={`chip audit-action ${ACTION_CLASS[item.action_type] || 'muted'}`}>
                          {item.action_label}
                        </span>
                      </td>
                      <td>
                        <span className="audit-entity">{item.entity_label}</span>
                        <span className="muted small audit-record" dir="ltr">{item.record_id}</span>
                        {item.after?.summary ? (
                          <span className="muted small audit-summary">{String(item.after.summary)}</span>
                        ) : null}
                        {item.link && (
                          <Link
                            className="link small audit-link"
                            to={item.link}
                            onClick={(event) => event.stopPropagation()}
                          >
                            فتح
                          </Link>
                        )}
                      </td>
                      <td className="audit-ip" dir="ltr">{item.ip || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="audit-pagination">
              <div className="muted small">
                عرض {fromRow}–{toRow} من {total}
              </div>
              <div className="audit-page-actions">
                <label className="muted small">
                  لكل صفحة
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPage(1);
                      setPageSize(Number(e.target.value));
                    }}
                  >
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
                <button className="btn ghost small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  السابق
                </button>
                <span className="pill">{page} / {pages}</span>
                <button className="btn ghost small" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                  التالي
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {selected && (
        <div className="modal-back" onClick={() => setSelected(null)}>
          <div className="modal audit-modal" onClick={(event) => event.stopPropagation()}>
            <header className="module-head">
              <div>
                <h3>تفاصيل سجل التدقيق</h3>
                <p className="muted small">{formatAt(selected.at)}</p>
              </div>
              <button type="button" className="btn ghost small" onClick={() => setSelected(null)}>إغلاق</button>
            </header>

            <div className="audit-meta">
              <div><span>المستخدم</span><strong>{selected.user_name}</strong></div>
              <div><span>الدور</span><strong>{selected.user_role || '—'}</strong></div>
              <div><span>العملية</span><strong>{selected.action_label}</strong></div>
              <div><span>الكيان</span><strong>{selected.entity_label}</strong></div>
              <div><span>معرّف السجل</span><strong dir="ltr">{selected.record_id}</strong></div>
              <div><span>عنوان IP</span><strong dir="ltr">{selected.ip || '—'}</strong></div>
            </div>

            <h4 className="audit-detail-title">القيم قبل وبعد التعديل</h4>
            {selectedRows.length ? (
              <div className="table-wrap">
                <table className="audit-diff">
                  <thead>
                    <tr><th>الحقل</th><th>القيمة قبل</th><th>القيمة بعد</th></tr>
                  </thead>
                  <tbody>
                    {selectedRows.map((row) => (
                      <tr key={row.key}>
                        <td>{row.label}</td>
                        <td><pre className="audit-value before">{valueText(row.before)}</pre></td>
                        <td><pre className="audit-value after">{valueText(row.after)}</pre></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="audit-raw">
                <p className="muted small">لا توجد فروق حقول قابلة للعرض؛ هذه التفاصيل المسجلة:</p>
                <div className="audit-raw-grid">
                  <div>
                    <span>قبل</span>
                    <pre className="audit-value">{valueText(selected.before)}</pre>
                  </div>
                  <div>
                    <span>بعد</span>
                    <pre className="audit-value">{valueText(selected.after)}</pre>
                  </div>
                </div>
              </div>
            )}

            <footer className="modal-foot">
              <span className="muted small">{selected.table_name} · {selected.source === 'login' ? 'محاولة دخول' : 'سجل تدقيق'}</span>
              <button type="button" className="btn ghost" onClick={exportRecord}>تصدير السجل CSV</button>
              <button type="button" className="btn primary" onClick={() => setSelected(null)}>إغلاق</button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
