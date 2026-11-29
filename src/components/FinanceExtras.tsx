import { useCallback, useEffect, useState } from 'react';
import { api, fileUrl, fmtDate, fmtMoney } from '../lib/api';
import { getDeviceToken, getServerUrl } from '../lib/connection';
import { useAuth } from '../lib/auth';

/** رابط سند الطباعة — يعمل على الويب بالكوكي، وفي التطبيق الأصلي برمز الجهاز */
function voucherUrl(transactionId: string) {
  const base = getServerUrl() ? `${getServerUrl()}/api` : '/api';
  const token = getDeviceToken();
  return `${base}/finance/transactions/${transactionId}/voucher${token ? `?access_token=${encodeURIComponent(token)}` : ''}`;
}

/* ------------------------- اتفاقيات الأتعاب ------------------------- */
export function AgreementsPanel() {
  const { perms } = useAuth();
  const canEdit = perms?.canEdit !== false;
  const [items, setItems] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/agreements?limit=100');
      setItems(res.items || []);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const sign = async (row: any, file: File) => {
    setBusy(row.id);
    setError('');
    try {
      const uploaded = await api.upload(file);
      await api.post(`/finance/agreements/${row.id}/sign`, {
        file_key: uploaded.key,
        file_name: file.name,
        mime: uploaded.mime,
        size: uploaded.size,
      });
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card">
      <header className="module-head">
        <h3>توقيع اتفاقيات الأتعاب</h3>
        <span className="pill">{items.length} اتفاقية</span>
      </header>
      <p className="muted small">
        الاتفاقية تُنشأ من نموذج «اتفاقيات الأتعاب» أدناه. بعد التوقيع الورقي ارفع النسخة الموقّعة لتصبح حالتها
        «موقّعة» ويُثبت تاريخ التوقيع في الملف.
      </p>
      {error && <div className="alert">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>العنوان</th>
              <th>النوع</th>
              <th>المبلغ</th>
              <th>الحالة</th>
              <th>النسخة الموقّعة</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="muted center">
                  لا اتفاقيات أتعاب بعد.
                </td>
              </tr>
            )}
            {items.map((row) => (
              <tr key={row.id}>
                <td>{row.title}</td>
                <td>{row.kind}</td>
                <td>
                  {fmtMoney(row.total_amount)}
                  {row.billing_mode === 'بالجلسة' && row.per_session_amount
                    ? ` · ${fmtMoney(row.per_session_amount)}/جلسة`
                    : ''}
                </td>
                <td>
                  <span className="chip">{row.status}</span>
                </td>
                <td className="small">
                  {row.signed_key ? (
                    <a className="link" href={fileUrl(row.signed_key)} target="_blank" rel="noreferrer">
                      {row.signed_name || 'فتح'} · {fmtDate(row.signed_at)}
                    </a>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="actions">
                  {canEdit && (
                    <label className="btn ghost small">
                      {busy === row.id ? 'جارٍ الرفع…' : row.signed_key ? 'استبدال النسخة' : 'إرفاق الموقّعة'}
                      <input
                        type="file"
                        hidden
                        disabled={busy === row.id}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) sign(row, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ------------------------ سندات القبض والصرف ------------------------ */
export function VouchersPanel() {
  const { perms } = useAuth();
  const canEdit = perms?.canEdit !== false;
  const [items, setItems] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [overview, setOverview] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const [txns, ov] = await Promise.all([api.get('/transactions?limit=100'), api.get('/finance/overview')]);
      setItems(txns.items || []);
      setOverview(ov);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const attach = async (row: any, file: File) => {
    setBusy(row.id);
    setError('');
    try {
      const uploaded = await api.upload(file);
      await api.post(`/finance/transactions/${row.id}/voucher`, {
        file_key: uploaded.key,
        file_name: file.name,
        mime: uploaded.mime,
        size: uploaded.size,
      });
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card">
      <header className="module-head">
        <h3>سندات القبض والصرف</h3>
        <span className="pill">
          {overview?.counts?.charges ?? 0} مستحق · {overview?.due_charges?.length ?? 0} مستحقّ الأداء
        </span>
      </header>
      <p className="muted small">
        كل حركة مالية لها سند مطبوع (A5) يحتوي المبلغ رقماً وكتابةً وتفقيطه بالعربية وتوقيعات المحاسب والمستلم وختم
        المكتب. بعد التوقيع ارفع صورة/ملف السند ليُربط بالحركة.
      </p>
      {error && <div className="alert">{error}</div>}

      {overview?.due_charges?.length > 0 && (
        <div className="deadline-alerts">
          {overview.due_charges.slice(0, 5).map((c: any) => (
            <div className="deadline-alert" key={c.id}>
              مستحقّ الأداء: <b>{c.title}</b> — {fmtMoney(c.amount)} — استحق في {fmtDate(c.due_date)}
            </div>
          ))}
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>التاريخ</th>
              <th>الاتجاه</th>
              <th>البند</th>
              <th>المبلغ</th>
              <th>المرجع</th>
              <th>السند الموقّع</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={7} className="muted center">
                  لا حركات مالية بعد — أضف حركة من نموذج «الحركات المالية» أدناه ثم اطبع سندها.
                </td>
              </tr>
            )}
            {items.map((row) => (
              <tr key={row.id}>
                <td>{fmtDate(row.txn_date)}</td>
                <td>
                  <span className="chip">{row.direction}</span>
                </td>
                <td>{row.kind}</td>
                <td>{fmtMoney(row.amount)}</td>
                <td className="muted small" dir="ltr">
                  {row.reference || row.id.slice(0, 8)}
                </td>
                <td className="small">
                  {row.voucher_key ? (
                    <a className="link" href={fileUrl(row.voucher_key)} target="_blank" rel="noreferrer">
                      {row.voucher_name || 'فتح السند'}
                    </a>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="actions">
                  <button
                    className="btn ghost small"
                    onClick={() => window.open(voucherUrl(row.id), '_blank', 'noopener')}
                  >
                    طباعة السند
                  </button>
                  {canEdit && (
                    <label className="btn ghost small">
                      {busy === row.id ? 'جارٍ الرفع…' : 'إرفاق السند'}
                      <input
                        type="file"
                        hidden
                        disabled={busy === row.id}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) attach(row, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
