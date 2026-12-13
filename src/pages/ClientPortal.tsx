import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, fileUrl, fmtDate } from '../lib/api';
import BrandLogo from '../components/BrandLogo';

export default function ClientPortal() {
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
      <div className="stack client-portal">
        <button className="btn ghost small" onClick={() => navigate('/clients')}>
          ← رجوع
        </button>
        <div className="alert">{error}</div>
      </div>
    );
  }

  if (!data) return <p className="muted">جارٍ تحميل بوابة الموكل…</p>;

  const client = data.client;
  const cases: any[] = data.cases || [];
  const documents: any[] = data.documents || [];
  const hearings: any[] = data.hearings || [];

  return (
    <div className="stack client-portal">
      <div className="module-head">
        <button className="btn ghost small" onClick={() => navigate('/clients')}>
          ← رجوع إلى الموكلين
        </button>
        <button className="btn ghost small" onClick={() => window.print()}>
          طباعة
        </button>
      </div>

      <section className="page-intro">
        <BrandLogo size={40} />
        <h2 data-no-translate>{client.name}</h2>
        <p className="muted">
          <span data-no-translate>{client.type}</span> · <span data-no-translate>{client.status}</span> ·{' '}
          <span dir="ltr" data-no-translate>{client.phone}</span>
        </p>
        <p className="muted small">بوابة موكل — عرض للقراءة فقط</p>
      </section>

      <section className="kpis three">
        <div className="kpi">
          <span>إجمالي القضايا</span>
          <strong>{data.summary?.total_cases ?? cases.length}</strong>
        </div>
        <div className="kpi">
          <span>قضايا مفتوحة</span>
          <strong>{data.summary?.open_cases ?? 0}</strong>
        </div>
        <div className="kpi">
          <span>المستندات</span>
          <strong>{documents.length}</strong>
        </div>
      </section>

      <section className="card">
        <h3>بيانات الموكل</h3>
        <div className="list">
          <div>
            <span className="muted small">الرمز</span>
            <p dir="ltr">{client.code || '—'}</p>
          </div>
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
        </div>
      </section>

      <section className="card">
        <header className="module-head">
          <h3>القضايا</h3>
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
          <h3>المستندات</h3>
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
                      لا مستندات.
                    </td>
                  </tr>
                )}
                {documents.map((d) => (
                  <tr key={d.id}>
                    <td>{d.title}</td>
                    <td>{d.category}</td>
                    <td>
                      {d.file_key && (
                        <a className="btn ghost small" href={fileUrl(d.file_key)} target="_blank" rel="noreferrer">
                          عرض
                        </a>
                      )}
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