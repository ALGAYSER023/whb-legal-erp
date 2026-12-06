import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, apiCredentials, apiUrl, authHeaders, fmtDate, fmtMoney, printUrl } from '../lib/api';

type Column = {
  key: string;
  label: string;
  format: 'text' | 'money' | 'int' | 'date';
  align: 'right' | 'left' | 'center';
};

type Section = { key: string; title: string; columns: Column[]; rows: Record<string, any>[] };

type SummaryItem = {
  label: string;
  value: string | number;
  format?: 'money' | 'int' | 'text';
  currency?: string;
  note?: string;
};

type Report = {
  key: string;
  title: string;
  description: string;
  generated_at: string;
  today: string;
  filters: {
    from: string;
    to: string;
    currency: string;
    currency_name: string;
    lawyer_id: string;
    lawyer_name: string;
    window: number;
  };
  summary: SummaryItem[];
  sections: Section[];
  notes: string[];
};

type Meta = {
  today: string;
  currencies: { code: string; name: string }[];
  lawyers: { id: string; name: string; role: string; role_label: string }[];
  reports: { key: string; title: string; description: string }[];
};

type Filters = {
  from: string;
  to: string;
  currency: string;
  lawyer: string;
  window: string;
};

const REPORT_ORDER = ['aging', 'revenue', 'trust', 'productivity', 'upcoming', 'registry'];

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function defaultsFor(key: string, today: string): Filters {
  const yearStart = `${today.slice(0, 4)}-01-01`;
  if (key === 'revenue' || key === 'productivity') {
    return { from: yearStart, to: today, currency: '', lawyer: '', window: '30' };
  }
  if (key === 'upcoming') {
    return { from: today, to: addDays(today, 30), currency: '', lawyer: '', window: '30' };
  }
  if (key === 'registry') {
    return { from: '', to: addDays(today, 90), currency: '', lawyer: '', window: '30' };
  }
  return { from: '', to: today, currency: '', lawyer: '', window: '30' };
}

function tableValue(column: Column, row: Record<string, any>): string {
  const value = row?.[column.key];
  if (value === null || value === undefined || value === '') return '—';
  if (column.format === 'money') return `${fmtMoney(value)}${row.currency ? ` ${row.currency}` : ''}`;
  if (column.format === 'int') return fmtMoney(value);
  if (column.format === 'date') return fmtDate(String(value));
  return String(value);
}

function summaryValue(item: SummaryItem): string {
  if (item.format === 'money') return `${fmtMoney(item.value)}${item.currency ? ` ${item.currency}` : ''}`;
  if (item.format === 'int') return fmtMoney(item.value);
  return String(item.value ?? '—');
}

function paramsFor(key: string, filters: Filters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.currency) params.set('currency', filters.currency);
  if (filters.lawyer) params.set('lawyer', filters.lawyer);
  if (key === 'upcoming') params.set('window', filters.window);
  return params;
}

export default function ReportsPage() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [key, setKey] = useState('aging');
  const [filters, setFilters] = useState<Filters>({ from: '', to: '', currency: '', lawyer: '', window: '30' });
  const [report, setReport] = useState<Report | null>(null);
  /* الفلاتر التي بُني بها التقرير المعروض — الطباعة والتصدير يتبعانها لا الحقول غير المطبقة */
  const [applied, setApplied] = useState<Filters>({ from: '', to: '', currency: '', lawyer: '', window: '30' });
  const requestSeq = useRef(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const definitions = useMemo(() => {
    const fromMeta = meta?.reports || [];
    return REPORT_ORDER.filter((reportKey) => fromMeta.some((item) => item.key === reportKey)).map(
      (reportKey) => fromMeta.find((item) => item.key === reportKey)!
    );
  }, [meta]);

  const load = useCallback(async (reportKey: string, nextFilters: Filters) => {
    requestSeq.current += 1;
    const seq = requestSeq.current;
    setLoading(true);
    setError('');
    try {
      const query = paramsFor(reportKey, nextFilters).toString();
      const data = await api.get(`/admin/reports/${reportKey}${query ? `?${query}` : ''}`);
      if (seq !== requestSeq.current) return;
      setReport(data.report);
      setApplied(nextFilters);
    } catch (e: any) {
      if (seq !== requestSeq.current) return;
      setError(e.message);
      setReport(null);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    api
      .get('/admin/reports/meta')
      .then((data: Meta) => {
        setMeta(data);
        const initial = defaultsFor('aging', data.today);
        setFilters(initial);
        load('aging', initial);
      })
      .catch((e) => {
        setError(e.message);
        setLoading(false);
      });
  }, [load]);

  const chooseReport = (reportKey: string) => {
    setKey(reportKey);
    const next = defaultsFor(reportKey, meta?.today || new Date().toISOString().slice(0, 10));
    setFilters(next);
    load(reportKey, next);
  };

  const apply = (event?: React.FormEvent) => {
    event?.preventDefault();
    load(key, filters);
  };

  const changeWindow = (window: string) => {
    const today = meta?.today || new Date().toISOString().slice(0, 10);
    setFilters((current) => ({
      ...current,
      window,
      from: today,
      to: addDays(today, Number(window)),
    }));
  };

  const print = () => {
    const query = paramsFor(key, applied).toString();
    window.open(printUrl(`/admin/reports/${key}/print${query ? `?${query}` : ''}`), '_blank', 'noopener');
  };

  const exportFile = async (format: 'csv' | 'excel') => {
    setBusy(true);
    setError('');
    try {
      const query = paramsFor(key, applied);
      query.set('format', format);
      const res = await fetch(apiUrl(`/admin/reports/${key}/export?${query.toString()}`), {
        credentials: apiCredentials(),
        headers: authHeaders(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'تعذر تصدير التقرير');
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = match?.[1] || `whb-report-${key}.${format === 'csv' ? 'csv' : 'xls'}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack reports-page">
      <section className="page-intro">
        <h2>التقارير الإدارية والمالية</h2>
        <p className="muted">
          ستة تقارير تشغيلية من بيانات المكتب نفسها، بفلاتر التاريخ والعملة والمحامي، مع طباعة A4 RTL وتصدير
          CSV وExcel. أمانات الموكلين منفصلة عن أتعاب المكتب.
        </p>
      </section>

      <div className="report-tabs" role="tablist" aria-label="التقارير">
        {definitions.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={key === item.key}
            className={`report-tab${key === item.key ? ' active' : ''}`}
            onClick={() => chooseReport(item.key)}
          >
            <strong>{item.title}</strong>
            <span>{item.description}</span>
          </button>
        ))}
      </div>

      <form className="card report-filters" onSubmit={apply}>
        <header className="module-head">
          <h3>الفلاتر</h3>
          <span className="pill">مطبقة على العرض والطباعة والتصدير</span>
        </header>
        <div className="form-grid">
          <label>
            من تاريخ
            <input
              type="date"
              value={filters.from}
              onChange={(e) => setFilters((current) => ({ ...current, from: e.target.value }))}
            />
          </label>
          <label>
            إلى تاريخ
            <input
              type="date"
              value={filters.to}
              onChange={(e) => setFilters((current) => ({ ...current, to: e.target.value }))}
            />
          </label>
          <label>
            العملة
            <select
              value={filters.currency}
              onChange={(e) => setFilters((current) => ({ ...current, currency: e.target.value }))}
            >
              <option value="">كل العملات</option>
              {(meta?.currencies || []).map((currency) => (
                <option key={currency.code} value={currency.code}>
                  {currency.name} ({currency.code})
                </option>
              ))}
            </select>
          </label>
          <label>
            المحامي
            <select
              value={filters.lawyer}
              onChange={(e) => setFilters((current) => ({ ...current, lawyer: e.target.value }))}
            >
              <option value="">كل المحامين</option>
              {(meta?.lawyers || []).map((lawyer) => (
                <option key={lawyer.id} value={lawyer.id}>
                  {lawyer.name} — {lawyer.role_label}
                </option>
              ))}
            </select>
          </label>
          {key === 'upcoming' && (
            <label>
              النطاق
              <select value={filters.window} onChange={(e) => changeWindow(e.target.value)}>
                <option value="7">خلال 7 أيام</option>
                <option value="14">خلال 14 يومًا</option>
                <option value="30">خلال 30 يومًا</option>
              </select>
            </label>
          )}
        </div>
        <footer className="modal-foot wrap">
          <button type="submit" className="btn primary" disabled={loading}>
            {loading ? 'جارٍ التجهيز…' : 'عرض التقرير'}
          </button>
          <button type="button" className="btn ghost" onClick={print} disabled={!report || loading}>
            طباعة A4
          </button>
          <button type="button" className="btn ghost" onClick={() => exportFile('csv')} disabled={!report || busy}>
            {busy ? 'جارٍ التصدير…' : 'تصدير CSV'}
          </button>
          <button type="button" className="btn ghost" onClick={() => exportFile('excel')} disabled={!report || busy}>
            تصدير Excel
          </button>
        </footer>
      </form>

      {error && <div className="alert">{error}</div>}

      {report && (
        <section className="report-sheet" aria-live="polite">
          <header className="report-head">
            <div>
              <h2>{report.title}</h2>
              <p className="muted">{report.description}</p>
            </div>
            <div className="report-stamp">
              <span>{report.filters.from || 'البداية'} — {report.filters.to || 'النهاية'}</span>
              <span>{report.filters.currency_name}</span>
              <span>{report.filters.lawyer_name}</span>
            </div>
          </header>

          {report.summary?.length > 0 && (
            <div className="kpis report-kpis">
              {report.summary.map((item) => (
                <div className="kpi" key={`${item.label}-${item.currency || ''}`}>
                  <span>{item.label}</span>
                  <strong>{summaryValue(item)}</strong>
                  {item.note && <small className="muted">{item.note}</small>}
                </div>
              ))}
            </div>
          )}

          {report.sections.map((part) => (
            <section className="card report-section" key={part.key}>
              <header className="module-head">
                <h3>{part.title}</h3>
                <span className="pill">{part.rows.length} صفًا</span>
              </header>
              <div className="table-wrap">
                <table className="report-table">
                  <thead>
                    <tr>
                      {part.columns.map((column) => (
                        <th key={column.key} className={column.align}>
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {part.rows.length === 0 && (
                      <tr>
                        <td colSpan={part.columns.length} className="muted center">
                          لا توجد بيانات مطابقة للفلاتر.
                        </td>
                      </tr>
                    )}
                    {part.rows.map((row, index) => (
                      <tr key={`${part.key}-${row.id || row.record_id || row.client_id || index}-${index}`}>
                        {part.columns.map((column) => (
                          <td key={column.key} className={column.align}>
                            {tableValue(column, row)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          {report.notes?.length > 0 && (
            <div className="report-notes muted small">
              {report.notes.map((note) => (
                <p key={note}>• {note}</p>
              ))}
            </div>
          )}
        </section>
      )}

      {!report && !loading && !error && <div className="card muted center">اختر تقريرًا واضغط «عرض التقرير».</div>}
    </div>
  );
}
