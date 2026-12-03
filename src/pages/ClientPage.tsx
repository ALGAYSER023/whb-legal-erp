import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, fileUrl, fmtDate, fmtMoney } from '../lib/api';
import { CURRENCIES } from '../../shared/modules.js';
import ClientPoas from '../components/ClientPoas';

const currencyName = (code: string) => CURRENCIES.find(([c]) => c === code)?.[1] || code;

export default function ClientPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    api
      .get(`/clients/${id}/full`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [id]);

  if (error) {
    return (
      <div className="stack">
        <button className="btn ghost small" onClick={() => navigate('/clients')}>
          ← كل الموكلين
        </button>
        <div className="alert">{error}</div>
      </div>
    );
  }

  if (!data) return <p className="muted">جارٍ تحميل ملف الموكل…</p>;

  const client = data.client;
  const cases: any[] = data.cases || [];
  const documents: any[] = data.documents || [];
  const hearings: any[] = data.hearings || [];
  const balances: any[] = data.trust?.balances || [];

  return (
    <div className="stack">
      <div className="module-head">
        <button className="btn ghost small" onClick={() => navigate('/clients')}>
          ← كل الموكلين
        </button>
        <span className="muted small" dir="ltr">
          {client.code}
        </span>
      </div>

      <section className="page-intro">
        <h2 data-no-translate>{client.name}</h2>
        <p className="muted">
          <span data-no-translate>{client.type}</span> · <span data-no-translate>{client.status}</span> ·{' '}
          <span dir="ltr" data-no-translate>{client.phone}</span>
          {client.whatsapp ? ` · واتساب ${client.whatsapp}` : ''}
        </p>
      </section>

      <section className="kpis three">
        <div className="kpi">
          <span>إجمالي القضايا</span>
          <strong>{data.summary.total_cases}</strong>
        </div>
        <div className="kpi">
          <span>قضايا مفتوحة</span>
          <strong>{data.summary.open_cases}</strong>
        </div>
        <div className="kpi trust-kpi">
          <span>رصيد الأمانات (يمني)</span>
          <strong>{fmtMoney(data.summary.trust_yer_balance)}</strong>
          <small>حساب منفصل عن أتعاب المكتب</small>
        </div>
      </section>

      <section className="grid-2">
        <div className="card">
          <h3>بيانات الموكل</h3>
          <div className="list">
            <div>
              <span className="muted small">الهوية / السجل</span>
              <p dir="ltr">{client.national_id || '—'}</p>
            </div>
            <div>
              <span className="muted small">العنوان</span>
              <p>{client.address || '—'}</p>
            </div>
            <div>
              <span className="muted small">البريد</span>
              <p dir="ltr">{client.email || '—'}</p>
            </div>
            <div>
              <span className="muted small">الشخص المتابع من طرف الموكل</span>
              <p>
                {client.follower_name
                  ? `${client.follower_name} (${client.follower_relation || '—'})${client.follower_phone ? ` — ${client.follower_phone}` : ''}`
                  : '—'}
              </p>
              {Number(client.follower_is_agent) === 1 && (
                <p className="small">
                  وكيل عن الموكل —{' '}
                  {client.follower_poa_file_key ? (
                    <a className="link small" href={fileUrl(client.follower_poa_file_key)} target="_blank" rel="noreferrer">
                      وكالة المتابع
                    </a>
                  ) : (
                    'لم تُرفع صورة الوكالة بعد'
                  )}
                </p>
              )}
            </div>
            <div>
              <span className="muted small">تاريخ التسجيل</span>
              <p>{fmtDate(client.created_at)}</p>
            </div>
          </div>
          {client.notes && <p className="muted small">{client.notes}</p>}
        </div>

        <div className="card">
          <h3>أرصدة الأمانات</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>العملة</th>
                  <th>إيداعات</th>
                  <th>مسحوبات</th>
                  <th>الرصيد</th>
                </tr>
              </thead>
              <tbody>
                {balances.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted center">
                      لا أمانات مسجّلة.
                    </td>
                  </tr>
                )}
                {balances.map((b) => (
                  <tr key={b.currency}>
                    <td>{currencyName(b.currency)}</td>
                    <td>{fmtMoney(b.deposits)}</td>
                    <td>{fmtMoney(b.withdrawals)}</td>
                    <td>{fmtMoney(b.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <ClientPoas clientId={client.id} onChanged={() => api.get(`/clients/${client.id}/full`).then(setData).catch(() => {})} />

      <section className="card">
        <header className="module-head">
          <h3>قضايا الموكل</h3>
          <span className="pill">{cases.length} قضية</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>رقم القضية</th>
                <th>النوع</th>
                <th>المحكمة</th>
                <th>الحالة</th>
                <th>الجلسة القادمة</th>
                <th>الموضوع</th>
              </tr>
            </thead>
            <tbody>
              {cases.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted center">
                    لا قضايا مسجّلة لهذا الموكل.
                  </td>
                </tr>
              )}
              {cases.map((c) => (
                <tr key={c.id}>
                  <td dir="ltr">{c.case_number}</td>
                  <td>{c.type}</td>
                  <td>{c.court}</td>
                  <td>
                    <span className="chip">{c.status}</span>
                  </td>
                  <td>{fmtDate(c.next_hearing)}</td>
                  <td className="muted small">{c.subject}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid-2">
        <div className="card">
          <h3>مستندات الموكل</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>العنوان</th>
                  <th>التصنيف</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {documents.length === 0 && (
                  <tr>
                    <td colSpan={3} className="muted center">
                      لا مستندات — ارفع الوكالة والهوية من شاشة الموكلين.
                    </td>
                  </tr>
                )}
                {documents.map((d) => (
                  <tr key={d.id}>
                    <td>{d.title}</td>
                    <td>{d.category}</td>
                    <td>
                      <a className="btn ghost small" href={fileUrl(d.file_key)} target="_blank" rel="noreferrer">
                        عرض
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3>آخر الجلسات</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>القضية</th>
                  <th>القرار</th>
                </tr>
              </thead>
              <tbody>
                {hearings.length === 0 && (
                  <tr>
                    <td colSpan={3} className="muted center">
                      لا جلسات مسجّلة.
                    </td>
                  </tr>
                )}
                {hearings.slice(0, 10).map((h) => (
                  <tr key={h.id}>
                    <td>{fmtDate(h.date)}</td>
                    <td dir="ltr">{h.case_number}</td>
                    <td className="muted small">{h.decision || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
