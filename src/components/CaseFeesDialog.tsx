import { useCallback, useEffect, useState } from 'react';
import { api, printUrl, uiLocale } from '../lib/api';

/**
 * لوحة الأتعاب المتشعبة لقضية قائمة:
 * أقساط عقد المقاولة (مع سداد وسند قبض قابل للطباعة) وأتعاب الجلسات وحالة سدادها.
 * كل الحساب من الخادم المحلي، والسند يُطبع بترويسة المكتب من الإعدادات.
 */

type Props = { caseRow: any; onClose: () => void; onChanged?: () => void };

const fmt = (n: any) => new Intl.NumberFormat(uiLocale(), { maximumFractionDigits: 2 }).format(Number(n) || 0);

export default function CaseFeesDialog({ caseRow, onClose, onChanged }: Props) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [sessions, setSessions] = useState<Record<string, any>>({});

  const load = useCallback(() => {
    api
      .get(`/cases/${caseRow.id}/fees`)
      .then((res) => {
        setData(res);
        setError('');
        const map: Record<string, any> = {};
        for (const h of res.hearings || []) {
          const saved = (res.session_fees || []).find((f: any) => f.hearing_id === h.id);
          map[h.id] = {
            id: saved?.id,
            amount: saved?.amount ?? res.case?.session_fee ?? '',
            paid: Number(saved?.paid) || 0,
            date: saved?.session_date || h.date,
          };
        }
        setSessions(map);
      })
      .catch((e: any) => setError(e.message));
  }, [caseRow.id]);

  useEffect(load, [load]);

  const pay = async (kind: 'installments' | 'session-fees', id: string) => {
    setBusy(id);
    setError('');
    try {
      const res = await api.post(`/cases/${caseRow.id}/${kind}/${id}/pay`);
      setNotice(`سُدّدت الأتعاب وأُنشئ سند قبض — ${res.receipt_url || ''}`);
      load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const saveSessions = async () => {
    setBusy('sessions');
    setError('');
    try {
      await api.put(`/cases/${caseRow.id}/fees`, {
        fee_mode: data?.case?.fee_mode || 'أتعاب بالجلسة',
        fee_stage: data?.case?.fee_stage || '',
        currency: data?.case?.fee_currency || 'YER',
        fee_total: Number(data?.case?.fee_total) || 0,
        session_fee: Number(data?.case?.session_fee) || 0,
        installments: data?.installments || [],
        sessions: Object.entries(sessions).map(([hearingId, s]: any) => ({
          id: s.id,
          hearing_id: hearingId,
          date: s.date,
          amount: Number(s.amount) || 0,
        })),
      });
      setNotice('حُفظت أتعاب الجلسات.');
      load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const totals = data?.totals || {};

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal case-fees" onClick={(e) => e.stopPropagation()}>
        <header className="module-head">
          <h3>الأتعاب — {caseRow.case_number || ''} · {caseRow.subject || ''}</h3>
          <button type="button" className="btn ghost small" onClick={onClose}>إغلاق</button>
        </header>
        {error && <div className="alert">{error}</div>}
        {notice && <div className="ok small">{notice}</div>}
        {!data ? (
          <p className="muted">جارٍ التحميل…</p>
        ) : (
          <>
            <div className="stats-row">
              <span>النوع: <b>{data.case.fee_mode}</b></span>
              <span>العملة: <b>{data.case.fee_currency}</b></span>
              <span>المخطط: <b>{fmt(totals.planned)}</b></span>
              <span>المحصّل من الأقساط: <b>{fmt(totals.paid_installments)}</b></span>
              <span>المتبقي: <b>{fmt(totals.remaining_installments)}</b></span>
            </div>

            <h4>أقساط عقد المقاولة</h4>
            {data.installments.length === 0 ? (
              <p className="muted small">لا أقساط مسجّلة — أضفها من تعديل القضية.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>القسط</th>
                      <th>القيمة</th>
                      <th>الاستحقاق</th>
                      <th>الشرط</th>
                      <th>الحالة</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.installments.map((row: any) => (
                      <tr key={row.id}>
                        <td>{row.label}</td>
                        <td>{fmt(row.amount)}</td>
                        <td>{row.due_date || '—'}</td>
                        <td>{row.condition || '—'}</td>
                        <td>{Number(row.paid) ? 'مسدّد' : 'غير مسدّد'}</td>
                        <td className="actions">
                          {Number(row.paid) ? (
                            <a
                              className="btn ghost small"
                              href={printUrl(`/finance/transactions/${row.transaction_id}/voucher`)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              سند القبض
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="btn primary small"
                              disabled={busy === row.id}
                              onClick={() => pay('installments', row.id)}
                            >
                              سداد وإصدار سند
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h4>أتعاب الجلسات</h4>
            {data.hearings.length === 0 ? (
              <p className="muted small">لا جلسات مسجّلة لهذه القضية بعد.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>الجلسة</th>
                      <th>القيمة</th>
                      <th>الحالة</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.hearings.map((h: any) => {
                      const s = sessions[h.id] || {};
                      return (
                        <tr key={h.id}>
                          <td>{h.date} {h.status ? `— ${h.status}` : ''}</td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              value={s.amount ?? ''}
                              disabled={Number(s.paid) === 1}
                              onChange={(e) => setSessions((prev) => ({ ...prev, [h.id]: { ...prev[h.id], amount: e.target.value } }))}
                              style={{ maxWidth: 130 }}
                            />
                          </td>
                          <td>{Number(s.paid) ? 'مدفوعة' : s.id ? 'غير مدفوعة' : 'غير مسجّلة'}</td>
                          <td className="actions">
                            {Number(s.paid) ? (
                              <a
                                className="btn ghost small"
                                href={printUrl(`/finance/transactions/${data.session_fees.find((f: any) => f.hearing_id === h.id)?.transaction_id}/voucher`)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                سند القبض
                              </a>
                            ) : s.id ? (
                              <button type="button" className="btn primary small" disabled={busy === s.id} onClick={() => pay('session-fees', s.id)}>
                                سداد
                              </button>
                            ) : (
                              <span className="muted small">احفظ أولًا</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <footer className="modal-foot">
              <span className="muted small">
                إجمالي أتعاب الجلسات: {fmt(totals.session_total)} · المسدّد {fmt(totals.session_paid)} · المتبقي {fmt(totals.session_remaining)}
              </span>
              <button type="button" className="btn primary" onClick={saveSessions} disabled={busy === 'sessions'}>
                {busy === 'sessions' ? 'جارٍ الحفظ…' : 'حفظ أتعاب الجلسات'}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
