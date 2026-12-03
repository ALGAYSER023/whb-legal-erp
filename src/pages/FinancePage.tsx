import { useCallback, useEffect, useState } from 'react';
import ModulePanel from '../components/ModulePanel';
import { api, fmtMoney } from '../lib/api';
import { CURRENCIES } from '../../shared/modules.js';
import { AgreementsPanel, VouchersPanel } from '../components/FinanceExtras';
import { useI18n } from '../lib/i18n';

type Rate = { code: string; name: string; rate: number; updated_at?: string | null };

export default function FinancePage() {
  const { t } = useI18n();
  const [summary, setSummary] = useState<any>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [rates, setRates] = useState<Record<string, string>>({ USD: '', SAR: '' });
  const [savingRates, setSavingRates] = useState(false);

  const load = useCallback(() => {
    api
      .get('/finance/summary')
      .then((d) => {
        setSummary(d);
        setRates({
          YER: '1',
          USD: String(d.rates?.USD?.rate ?? ''),
          SAR: String(d.rates?.SAR?.rate ?? ''),
        });
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  const saveRates = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRates(true);
    setError('');
    setSaved('');
    try {
      await api.put('/finance/rates', {
        rates: { USD: Number(rates.USD), SAR: Number(rates.SAR) },
      });
      setSaved('حُفظت أسعار الصرف.');
      load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingRates(false);
    }
  };

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{t('المحاسب')}</h2>
        <p className="muted">
          {t('حركات متعددة العملات مع أسعار الصرف، وأتعاب المكتب منفصلة تمامًا عن أمانات الموكلين.')}
        </p>
      </section>

      {error && <div className="alert">{error}</div>}
      {saved && <div className="ok">{saved}</div>}

      <section className="kpis three">
        <div className="kpi">
          <span>قبض الشهر (بالريال اليمني)</span>
          <strong>{fmtMoney(summary?.office?.income_yer || 0)}</strong>
        </div>
        <div className="kpi">
          <span>صرف الشهر (بالريال اليمني)</span>
          <strong>{fmtMoney(summary?.office?.expense_yer || 0)}</strong>
        </div>
        <div className="kpi">
          <span>صافي أتعاب المكتب</span>
          <strong>{fmtMoney(summary?.office?.net_yer || 0)}</strong>
        </div>
        <div className="kpi trust-kpi">
          <span>إجمالي أمانات الموكلين</span>
          <strong>{fmtMoney(summary?.trust?.total_yer || 0)}</strong>
          <small>حساب منفصل — لا يُحتسب ضمن أتعاب المكتب</small>
        </div>
      </section>

      <section className="grid-2">
        <div className="card">
          <h3>الأرصدة حسب العملة</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>العملة</th>
                  <th>سعر الصرف (لليمني)</th>
                  <th>قبض</th>
                  <th>صرف</th>
                  <th>الصافي</th>
                </tr>
              </thead>
              <tbody>
                {(summary?.office?.by_currency || []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted center">
                      لا حركات هذا الشهر بعد.
                    </td>
                  </tr>
                )}
                {(summary?.office?.by_currency || []).map((b: any) => (
                  <tr key={b.currency}>
                    <td>{CURRENCIES.find((c) => c[0] === b.currency)?.[1] || b.currency}</td>
                    <td>{b.rate == null ? '—' : fmtMoney(b.rate)}</td>
                    <td>{fmtMoney(b.income)}</td>
                    <td>{fmtMoney(b.expense)}</td>
                    <td>
                      {fmtMoney(b.net)}{' '}
                      <span className="muted small">
                        {b.net_yer == null ? '· بلا سعر صرف — لا تحويل' : `≈ ${fmtMoney(b.net_yer)} ي`}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <form className="card" onSubmit={saveRates}>
          <h3>أسعار الصرف</h3>
          <div className="form-grid">
            {CURRENCIES.filter(([code]) => code !== 'YER').map(([code, name]) => (
              <label key={code}>
                {name} مقابل الريال اليمني
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={rates[code] ?? ''}
                  onChange={(e) => setRates((r) => ({ ...r, [code]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          <p className="muted small">
            تُستخدم الأسعار لتحويل الحركات إلى الريال اليمني في الإجماليات، وتُحفظ مع كل حركة جديدة.
          </p>
          <div className="modal-foot">
            <button className="btn success" disabled={savingRates}>
              {savingRates ? 'جارٍ الحفظ…' : 'حفظ الأسعار'}
            </button>
          </div>
        </form>
      </section>

      <ModulePanel moduleKey="transactions" onChanged={load} />

      <VouchersPanel />

      <AgreementsPanel />

      <section className="card">
        <header className="module-head">
          <h3>حساب أمانات الموكلين</h3>
          <span className="pill">منفصل عن أتعاب المكتب</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الموكل</th>
                <th>العملة</th>
                <th>الرصيد المتبقي</th>
                <th>ما يعادله باليمني</th>
              </tr>
            </thead>
            <tbody>
              {(summary?.trust?.clients || []).length === 0 && (
                <tr>
                  <td colSpan={4} className="muted center">
                    لا توجد أمانات مسجّلة بعد.
                  </td>
                </tr>
              )}
              {(summary?.trust?.clients || []).map((c: any) => (
                <tr key={`${c.client_id}-${c.currency}`}>
                  <td data-no-translate>{c.client_name}</td>
                  <td>{CURRENCIES.find((x) => x[0] === c.currency)?.[1] || c.currency}</td>
                  <td>{fmtMoney(c.balance)}</td>
                  <td className="muted">{c.balance_yer == null ? '— بلا سعر صرف' : fmtMoney(c.balance_yer)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ModulePanel moduleKey="trust" onChanged={load} />
      <ModulePanel moduleKey="agreements" title="إدارة اتفاقيات الأتعاب (إنشاء وتعديل)" />
      <ModulePanel moduleKey="charges" />
      <ModulePanel moduleKey="agents" />
    </div>
  );
}
