import { useEffect, useMemo, useState } from 'react';
import { api, fmtDate, fmtMoney, printUrl } from '../lib/api';
import { CURRENCIES } from '../../shared/modules.js';

type Filters = { case_id: string; currency: string; from: string; to: string };
type Props = { clientId: string; clientName?: string };

const emptyFilters: Filters = { case_id: '', currency: '', from: '', to: '' };
const currencyName = (code: string) => CURRENCIES.find(([c]) => c === code)?.[1] || code;
const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

export default function ClientStatement({ clientId, clientName }: Props) {
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [invoiceError, setInvoiceError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const query = new URLSearchParams();
    if (filters.case_id) query.set('case_id', filters.case_id);
    if (filters.currency) query.set('currency', filters.currency);
    if (filters.from) query.set('from', filters.from);
    if (filters.to) query.set('to', filters.to);
    api
      .get(`/clients/${clientId}/statement${query.toString() ? `?${query.toString()}` : ''}`)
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
  }, [clientId, filters, reloadKey]);

  const currencies: any[] = data?.currencies || [];
  const movements: any[] = data?.movements || [];
  const feeSchedules: any[] = data?.fee_schedules || [];
  const invoices: any[] = data?.invoices || [];
  const available = feeSchedules.filter((item) => !item.invoiced && !Number(item.paid));
  const selectedRows = feeSchedules.filter((item) => selected[item.id]);
  const selectedTotal = selectedRows.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const selectedCurrencies = [...new Set(selectedRows.map((item) => item.currency))];

  const queryString = useMemo(() => {
    const query = new URLSearchParams();
    if (filters.case_id) query.set('case_id', filters.case_id);
    if (filters.currency) query.set('currency', filters.currency);
    if (filters.from) query.set('from', filters.from);
    if (filters.to) query.set('to', filters.to);
    return query.toString();
  }, [filters]);

  const openInvoice = () => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    setDueDate(d.toISOString().slice(0, 10));
    setNotes('');
    setInvoiceError('');
    setSelected({});
    setInvoiceOpen(true);
  };

  const issueInvoice = async () => {
    setInvoiceError('');
    if (!selectedRows.length) {
      setInvoiceError('اختر بندًا واحدًا على الأقل');
      return;
    }
    if (selectedCurrencies.length > 1) {
      setInvoiceError('اختر بنودًا بعملة واحدة في كل فاتورة');
      return;
    }
    setBusy(true);
    try {
      await api.post('/finance/invoices', {
        client_id: clientId,
        case_id: selectedRows.every((row) => row.case_id === selectedRows[0].case_id) ? selectedRows[0].case_id : undefined,
        currency: selectedCurrencies[0],
        schedule_ids: selectedRows.map((row) => row.id),
        due_date: dueDate,
        notes,
      });
      setInvoiceOpen(false);
      setReloadKey((key) => key + 1);
    } catch (e: any) {
      setInvoiceError(e.message || 'تعذر إصدار الفاتورة');
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const header = ['التاريخ', 'القضية', 'النوع', 'البيان', 'المرجع', 'مدين', 'دائن', 'الرصيد', 'العملة'];
    const rows = movements.map((m) => [
      m.date,
      m.case_number || '',
      m.kind || '',
      m.description || '',
      m.reference || '',
      m.debit || 0,
      m.credit || 0,
      m.balance || 0,
      m.currency,
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `كشف-حساب-${data?.client?.code || clientId}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const printStatement = () => {
    window.open(printUrl(`/clients/${clientId}/statement/print${queryString ? `?${queryString}` : ''}`), '_blank');
  };

  return (
    <section className="card statement-card">
      <header className="module-head statement-head">
        <div>
          <h3>كشف حساب الموكل الشامل</h3>
          <p className="muted small">حركات جميع القضايا — الأتعاب والمصروفات والمقبوضات والأمانات</p>
        </div>
        <div className="statement-actions">
          <button type="button" className="btn ghost small" onClick={exportCsv} disabled={!movements.length}>
            تصدير Excel/CSV
          </button>
          <button type="button" className="btn ghost small" onClick={printStatement}>
            طباعة كشف الحساب
          </button>
          <button type="button" className="btn primary small" onClick={openInvoice} disabled={!available.length}>
            إصدار فاتورة أتعاب
          </button>
        </div>
      </header>

      <div className="statement-filters">
        <label>
          <span>القضية</span>
          <select
            value={filters.case_id}
            onChange={(e) => setFilters({ ...filters, case_id: e.target.value })}
          >
            <option value="">جميع القضايا</option>
            {(data?.cases || []).map((row: any) => (
              <option key={row.id} value={row.id}>
                {row.case_number} — {row.subject || ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>العملة</span>
          <select
            value={filters.currency}
            onChange={(e) => setFilters({ ...filters, currency: e.target.value })}
          >
            <option value="">جميع العملات</option>
            <option value="YER">ريال يمني (YER)</option>
            <option value="USD">دولار أمريكي (USD)</option>
            <option value="SAR">ريال سعودي (SAR)</option>
          </select>
        </label>
        <label>
          <span>من تاريخ</span>
          <input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </label>
        <label>
          <span>إلى تاريخ</span>
          <input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </label>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setFilters(emptyFilters)}
          disabled={!filters.case_id && !filters.currency && !filters.from && !filters.to}
        >
          مسح التصفية
        </button>
      </div>

      {error && <div className="alert">{error}</div>}
      {loading && <p className="muted small">جارٍ تجميع كشف الحساب…</p>}

      {!loading && !error && (
        <>
          {currencies.length === 0 ? (
            <p className="muted center">لا توجد حركات مالية مسجّلة لهذا الموكل.</p>
          ) : (
            <div className="statement-currencies">
              {currencies.map((bucket: any) => {
                const due = Number(bucket.agreed_fees || 0) + Number(bucket.court_expenses || 0);
                return (
                  <article className={`statement-currency ${Number(bucket.outstanding) > 0 ? 'is-due' : ''}`} key={bucket.currency}>
                    <header>
                      <h4>{currencyName(bucket.currency)}</h4>
                      <span className="pill" dir="ltr">{bucket.currency}</span>
                    </header>
                    <div className="statement-currency-grid">
                      <div>
                        <span>المستحق</span>
                        <strong>{fmtMoney(due)}</strong>
                      </div>
                      <div>
                        <span>المدفوع</span>
                        <strong className="paid">{fmtMoney(bucket.receipts)}</strong>
                      </div>
                      <div>
                        <span>المتبقي</span>
                        <strong className={Number(bucket.outstanding) > 0 ? 'due' : ''}>{fmtMoney(bucket.outstanding)}</strong>
                      </div>
                      <div>
                        <span>رصيد الأمانات</span>
                        <strong>{fmtMoney(bucket.trust_balance)}</strong>
                      </div>
                    </div>
                    <small className="muted">
                      أتعاب {fmtMoney(bucket.agreed_fees)} · مصروفات قضائية {fmtMoney(bucket.court_expenses)}
                      {Number(bucket.opening_balance) ? ` · رصيد افتتاحي ${fmtMoney(bucket.opening_balance)}` : ''}
                    </small>
                  </article>
                );
              })}
            </div>
          )}

          <div className="table-wrap">
            <table className="statement-table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>القضية</th>
                  <th>البيان</th>
                  <th>المرجع</th>
                  <th>مدين</th>
                  <th>دائن</th>
                  <th>الرصيد التراكمي</th>
                  <th>العملة</th>
                </tr>
              </thead>
              <tbody>
                {movements.length === 0 && (
                  <tr>
                    <td colSpan={8} className="muted center">
                      لا توجد حركات في الفترة المحددة.
                    </td>
                  </tr>
                )}
                {movements.map((m: any) => (
                  <tr key={m.id}>
                    <td>{fmtDate(m.date)}</td>
                    <td dir="ltr">{m.case_number || '—'}</td>
                    <td>
                      <span className={`chip statement-kind ${m.type}`}>{m.kind || 'حركة'}</span>
                      <span className="muted small"> {m.description || ''}</span>
                    </td>
                    <td className="muted small">{m.reference || '—'}</td>
                    <td className="num debit">{m.debit ? fmtMoney(m.debit) : '—'}</td>
                    <td className="num credit">{m.credit ? fmtMoney(m.credit) : '—'}</td>
                    <td className="num strong">{fmtMoney(m.balance)}</td>
                    <td dir="ltr">{m.currency}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {invoices.length > 0 && (
            <div className="statement-invoices">
              <h4>فواتير الأتعاب الصادرة</h4>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>الرقم</th>
                      <th>تاريخ الإصدار</th>
                      <th>الاستحقاق</th>
                      <th>الإجمالي</th>
                      <th>الحالة</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((invoice: any) => (
                      <tr key={invoice.id}>
                        <td dir="ltr">{invoice.invoice_number}</td>
                        <td>{fmtDate(invoice.issue_date)}</td>
                        <td>{fmtDate(invoice.due_date)}</td>
                        <td>{fmtMoney(invoice.total)} {invoice.currency}</td>
                        <td>
                          <span className={`chip ${invoice.status === 'مدفوعة' ? 'success' : invoice.status === 'مدفوعة جزئيًا' ? 'warn' : 'danger'}`}>
                            {invoice.status}
                          </span>
                        </td>
                        <td>
                          <a
                            className="btn ghost small"
                            href={printUrl(`/finance/invoices/${invoice.id}/print`)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            طباعة
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {invoiceOpen && (
        <div className="modal-back" onClick={() => setInvoiceOpen(false)}>
          <div className="modal statement-invoice-modal" onClick={(e) => e.stopPropagation()}>
            <header className="module-head">
              <h3>إصدار فاتورة أتعاب — {clientName || data?.client?.name || ''}</h3>
              <button type="button" className="btn ghost small" onClick={() => setInvoiceOpen(false)}>
                إغلاق
              </button>
            </header>
            {invoiceError && <div className="alert">{invoiceError}</div>}
            <p className="muted small">
              اختر بنود الأتعاب غير المسدّدة وغير المفوترة. تصدر الفاتورة برقم تسلسلي وتاريخ استحقاق.
            </p>
            <div className="table-wrap statement-invoice-picker">
              <table>
                <thead>
                  <tr>
                    <th />
                    <th>القضية</th>
                    <th>البند</th>
                    <th>المبلغ</th>
                    <th>الاستحقاق</th>
                  </tr>
                </thead>
                <tbody>
                  {feeSchedules.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted center">
                        لا بنود أتعاب متاحة — أضف أقساطًا من إدارة أتعاب القضية أولًا.
                      </td>
                    </tr>
                  )}
                  {feeSchedules.map((item: any) => {
                    const disabled = Boolean(item.invoiced) || Boolean(Number(item.paid));
                    return (
                      <tr key={item.id} className={disabled ? 'muted' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={Boolean(selected[item.id])}
                            disabled={disabled}
                            onChange={(e) =>
                              setSelected((prev) => ({ ...prev, [item.id]: e.target.checked }))
                            }
                          />
                        </td>
                        <td dir="ltr">{item.case_number || '—'}</td>
                        <td>
                          {item.label}
                          {disabled && <span className="muted small"> ({item.invoiced ? 'مفوتر' : 'مسدّد'})</span>}
                        </td>
                        <td>{fmtMoney(item.amount)} {item.currency}</td>
                        <td>{fmtDate(item.due_date)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="statement-invoice-total">
              <span>إجمالي المحدد</span>
              <strong>{fmtMoney(selectedTotal)} {selectedCurrencies[0] || ''}</strong>
            </div>
            <div className="statement-invoice-form">
              <label>
                <span>تاريخ الاستحقاق</span>
                <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
              <label>
                <span>ملاحظات</span>
                <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="اختياري" />
              </label>
            </div>
            <footer className="modal-foot">
              <button type="button" className="btn ghost" onClick={() => setInvoiceOpen(false)}>
                إلغاء
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={issueInvoice}
                disabled={busy || !selectedRows.length || selectedCurrencies.length > 1}
              >
                {busy ? 'جارٍ الإصدار…' : 'إصدار الفاتورة'}
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
