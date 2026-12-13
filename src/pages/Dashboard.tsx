import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate, fmtMoney } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { BarChart, CHART_COLORS, DonutChart } from '../components/Charts';

export default function Dashboard() {
  const { user, perms } = useAuth();
  const isAdmin = user?.role === 'admin';
  const modules = perms?.modules || [];
  const allow = (m: string) => isAdmin || modules.includes(m);
  const { t } = useI18n();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [arbAlerts, setArbAlerts] = useState<any[]>([]);

  useEffect(() => {
    api.get('/dashboard').then(setData).catch((e) => setError(e.message));
    if (allow('arbitration')) {
      api
        .get('/arb/deadlines')
        .then((res) => setArbAlerts(res?.alerts || []))
        .catch(() => setArbAlerts([]));
    }
  }, []);

  if (error) return <div className="alert">{error}</div>;
  if (!data) return <div className="muted">جارٍ تحميل لوحة التحكم…</div>;

  const finance = data.finance;
  const net = finance ? Number(finance.income) - Number(finance.expense) : 0;
  const charts = data.charts || {};
  const financeSeries = [
    { key: 'income', label: 'قبض', color: CHART_COLORS[0] },
    { key: 'expense', label: 'صرف', color: CHART_COLORS[4] },
  ];

  return (
    <div className="stack">
      <section className="hello">
        <h2>مرحبًا، <span data-no-translate>{user?.full_name}</span></h2>
        <p className="muted">ملخّص سريع لأعمال المكتب اليوم.</p>
      </section>

      <section className="kpis">
        {allow('cases') && (
          <div className="kpi">
            <span>القضايا</span>
            <strong>{data.cases?.total ?? 0}</strong>
            <small>{data.cases?.active ?? 0} قضية نشطة</small>
          </div>
        )}
        {allow('clients') && (
          <div className="kpi">
            <span>الموكلون</span>
            <strong>{data.clients ?? 0}</strong>
            <small>إجمالي المسجّلين</small>
          </div>
        )}
        {allow('estates') && (
          <div className="kpi">
            <span>قضايا التركات</span>
            <strong>{data.estates ?? 0}</strong>
            <small>ملفات مفتوحة</small>
          </div>
        )}
        {finance && allow('finance') && (
          <div className="kpi">
            <span>صافي الشهر (موحّد بالريال اليمني)</span>
            <strong>{fmtMoney(net)}</strong>
            <small>
              {t('قبض {income} · صرف {expense}', {
                income: fmtMoney(finance.income),
                expense: fmtMoney(finance.expense),
              })}
            </small>
          </div>
        )}
      </section>

      {allow('hearings') && (
      <section className="grid-2">
        <div className="card">
          <header className="module-head">
            <h3>تقويم المواعيد</h3>
            <span className="pill">{new Intl.DateTimeFormat('ar', { month: 'long', year: 'numeric' }).format(new Date())}</span>
          </header>
          {(() => {
            const now = new Date();
            const y = now.getFullYear();
            const m = now.getMonth();
            const firstDow = new Date(y, m, 1).getDay();
            const dim = new Date(y, m + 1, 0).getDate();
            const hearingDays = new Set(
              (data.hearings || [])
                .map((h: any) => {
                  const d = new Date(h.date);
                  if (d.getFullYear() === y && d.getMonth() === m) return d.getDate();
                  return null;
                })
                .filter(Boolean)
            );
            return (
              <>
                <div className="calendar-weekdays">
                  {['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'].map((d) => (
                    <span key={d}>{d}</span>
                  ))}
                </div>
                <div className="calendar-days">
                  {Array.from({ length: firstDow }).map((_, i) => (
                    <span key={`e-${i}`} className="calendar-day empty" />
                  ))}
                  {Array.from({ length: dim }).map((_, i) => {
                    const day = i + 1;
                    const isToday = day === now.getDate();
                    const has = hearingDays.has(day);
                    return (
                      <span
                        key={day}
                        className={`calendar-day${isToday ? ' today' : ''}${has ? ' has' : ''}`}
                      >
                        {day}
                      </span>
                    );
                  })}
                </div>
              </>
            );
          })()}
        </div>
        <div className="card">
          <h3>الجلسات القادمة</h3>
          {(data.hearings || []).length === 0 && <p className="muted">لا توجد جلسات مجدولة.</p>}
          <ul className="list">
            {(data.hearings || []).slice(0, 6).map((h: any) => (
              <li key={h.id}>
                <div>
                  <strong>{h.case_subject || h.decision || 'جلسة'}</strong>
                  <span className="muted"> {h.case_number ? `#${h.case_number}` : ''}</span>
                </div>
                <span className="pill">
                  {fmtDate(h.date)}{h.time ? ` · ${h.time}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>
      )}

      {allow('arbitration') && (
      <section className="card arb-deadlines-card">
        <header className="module-head">
          <h3>مهل قضايا التحكيم</h3>
          <div className="row-actions">
            <span className={`pill${arbAlerts.some((a) => a.passed) ? ' danger' : ''}`}>{arbAlerts.length} تنبيهًا</span>
            <Link className="btn ghost small" to="/arbitration">
              فتح قضايا التحكيم
            </Link>
          </div>
        </header>
        {arbAlerts.length === 0 ? (
          <p className="muted small">لا مهل تحكيم مستحقة أو قريبة خلال 30 يومًا.</p>
        ) : (
          <ul className="list arb-deadline-list">
            {arbAlerts.map((a: any) => (
              <li key={a.id}>
                <div>
                  <strong className={a.passed ? 'arb-danger' : ''}>
                    {a.label} — <span dir="ltr">{a.case_no}</span>
                  </strong>
                  <span className="muted"> {a.subject}</span>
                </div>
                <span className={`pill ${a.passed ? 'danger' : a.days_left <= 7 ? 'warn' : ''}`}>
                  {a.passed
                    ? `متجاوزة ${Math.abs(a.days_left)} يومًا`
                    : a.days_left === 0
                      ? 'تنتهي اليوم'
                      : `متبقٍ ${a.days_left} يومًا`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      {allow('cases') && (
      <section className="grid-2 charts-grid">
        <div className="card">
          <header className="module-head">
            <h3>توزيع القضايا حسب النوع</h3>
            <span className="pill">{(charts.cases_by_type || []).length} نوعًا</span>
          </header>
          <DonutChart data={charts.cases_by_type || []} />
        </div>
        <div className="card">
          <header className="module-head">
            <h3>القضايا المفتوحة — آخر 6 أشهر</h3>
            <span className="pill">
              {data.cases.active} نشطة من {data.cases.total}
            </span>
          </header>
          <BarChart
            data={charts.cases_monthly || []}
            series={[{ key: 'value', label: 'قضايا', color: CHART_COLORS[0] }]}
          />
        </div>
      </section>
      )}

      {finance && allow('finance') && charts.finance_monthly && (
        <section className="card">
          <header className="module-head">
            <h3>الحركة المالية — آخر 6 أشهر (موحّدة بالريال اليمني)</h3>
            <div className="chart-series">
              {financeSeries.map((s) => (
                <span key={s.key}>
                  <span className="dot" style={{ background: s.color }} />
                  {s.label}
                </span>
              ))}
            </div>
          </header>
          <BarChart data={charts.finance_monthly} series={financeSeries} valueFormat={(v) => fmtMoney(v)} />
        </section>
      )}

      {finance && allow('finance') && (
        <section className="card">
          <header className="module-head">
            <h3>الإجمالي المالي موحّدًا بالريال اليمني</h3>
            <span className="pill">سعر الصرف المحفوظ</span>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>العملة</th>
                  <th>سعر الصرف</th>
                  <th>قبض</th>
                  <th>صرف</th>
                  <th>ما يعادله بالريال اليمني</th>
                </tr>
              </thead>
              <tbody>
                {(finance.by_currency || []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted center">
                      لا حركات مالية هذا الشهر.
                    </td>
                  </tr>
                )}
                {(finance.by_currency || []).map((b: any) => (
                  <tr key={b.currency}>
                    <td>{b.currency === 'YER' ? 'ريال يمني' : b.currency === 'USD' ? 'دولار أمريكي' : b.currency === 'SAR' ? 'ريال سعودي' : b.currency}</td>
                    <td>{b.rate == null ? '—' : fmtMoney(b.rate)}</td>
                    <td>{fmtMoney(b.income)}</td>
                    <td>{fmtMoney(b.expense)}</td>
                    <td>{b.rate == null ? 'بلا سعر صرف' : fmtMoney((b.income - b.expense) * b.rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            حُوّلت جميع المبالغ إلى الريال اليمني بسعر الصرف المحفوظ في صفحة المحاسبة · أمانات الموكلين:{' '}
            {fmtMoney(finance.trust_yer || 0)} (حساب منفصل لا يدخل في الأتعاب).
          </p>
        </section>
      )}

      {(allow('hearings') || allow('tasks')) && (
      <section className="grid-2">
        {allow('hearings') && (
        <div className="card">
          <h3>الجلسات القادمة</h3>
          {(data.hearings || []).length === 0 && <p className="muted">لا توجد جلسات مجدولة.</p>}
          <ul className="list">
            {(data.hearings || []).map((h: any) => (
              <li key={h.id}>
                <div>
                  <strong>{h.case_subject || h.decision || 'جلسة'}</strong>
                  <span className="muted">
                    {' '}
                    {h.case_number ? `#${h.case_number}` : ''} — {h.court || 'المحكمة'}
                  </span>
                </div>
                <span className="pill">
                  {fmtDate(h.date)}
                  {h.time ? ` · ${h.time}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
        )}
        {allow('tasks') && (
        <div className="card">
          <h3>مهام قيد العمل</h3>
          {(data.tasks || []).length === 0 && <p className="muted">لا توجد مهام مفتوحة.</p>}
          <ul className="list">
            {(data.tasks || []).map((t: any) => (
              <li key={t.id}>
                <div>
                  <strong>{t.title}</strong>
                  <span className="muted"> {t.priority}</span>
                </div>
                <span className={`pill ${t.priority === 'عاجل' ? 'danger' : ''}`}>{t.due ? fmtDate(t.due) : 'بلا موعد'}</span>
              </li>
            ))}
          </ul>
        </div>
        )}
      </section>
      )}
    </div>
  );
}
