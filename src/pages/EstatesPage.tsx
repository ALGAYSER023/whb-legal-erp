import { useCallback, useEffect, useMemo, useState } from 'react';
import ModulePanel from '../components/ModulePanel';
import { api, fileUrl, fmtDate, fmtMoney } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Field } from '../components/FormField';

/** صلات القرابة — نفس مفاتيح shared/modules.js */
const RELATIONS: [string, string][] = [
  ['son', 'ابن'],
  ['daughter', 'ابنة'],
  ['wife', 'زوجة'],
  ['husband', 'زوج'],
  ['father', 'أب'],
  ['mother', 'أم'],
  ['fullBrother', 'أخ شقيق'],
  ['fullSister', 'أخت شقيقة'],
  ['paternalBrother', 'أخ لأب'],
  ['paternalSister', 'أخت لأب'],
  ['maternalBrother', 'أخ لأم'],
  ['maternalSister', 'أخت لأم'],
  ['grandson', 'حفيد'],
  ['granddaughter', 'حفيدة'],
  ['paternalGrandfather', 'جد'],
  ['paternalGrandmother', 'جدة'],
  ['uncle', 'عم'],
  ['aunt', 'عمة'],
  ['nephew', 'ابن أخ'],
];
const REL_LABEL = Object.fromEntries(RELATIONS);

const STATUSES = ['حي', 'متوفى', 'قاصر', 'مفقود'];

/** المذاهب المدعومة في حاسبة الفروض — الافتراضي شافعي (اليمن) */
const SCHOOLS: [string, string][] = [
  ['shafii', 'الشافعي'],
  ['maliki', 'المالكي'],
  ['hanbali', 'الحنبلي'],
  ['hanafi', 'الحنفي'],
];
const DOC_CATEGORIES = ['شهادة وفاة', 'حصر إرث', 'قرار تنصيب', 'محضر قسمة', 'مخطط هندسي', 'بيانات مسح', 'صك', 'أخرى'];

type Tab = 'overview' | 'heirs' | 'parcels' | 'sessions' | 'documents' | 'team' | 'audit';

export default function EstatesPage() {
  const [openId, setOpenId] = useState('');
  const [version, setVersion] = useState(0);

  if (openId) {
    return <EstateFile id={openId} onBack={() => setOpenId('')} />;
  }

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>قضايا التركات</h2>
        <p className="muted">
          ملف تركة كامل: حصر الورثة، حساب الفروض الشرعية، مواضع المسح، جلسات القسمة ومحاضرها، التراكيز وتوقيعها،
          مستندات التركة، فريق الميدان، وسجل تدقيق لكل تعديل.
        </p>
      </section>
      <ModulePanel
        key={version}
        moduleKey="estates"
        onOpen={(row) => setOpenId(row.id)}
        openLabel="فتح الملف"
        onChanged={() => setVersion((v) => v + 1)}
      />
    </div>
  );
}

function EstateFile({ id, onBack }: { id: string; onBack: () => void }) {
  const { perms } = useAuth();
  const canEdit = perms?.canEdit !== false;
  const canDelete = Boolean(perms?.canDelete);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [school, setSchool] = useState(() => localStorage.getItem('whb.farz.school') || 'shafii');

  useEffect(() => {
    localStorage.setItem('whb.farz.school', school);
  }, [school]);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/estates/${id}/full?school=${encodeURIComponent(school)}`);
      setData(res);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, [id, school]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn?: () => Promise<any>, message = '') => {
    setError('');
    setNotice('');
    try {
      if (fn) await fn();
      await load();
      if (message) setNotice(message);
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (!data) {
    return (
      <div className="stack">
        <button className="btn ghost small" onClick={onBack}>
          ← رجوع إلى القائمة
        </button>
        {error ? <div className="alert">{error}</div> : <p className="muted">جارٍ تحميل ملف التركة…</p>}
      </div>
    );
  }

  const estate = data.estate;
  const heirs: any[] = data.heirs || [];
  const parcels: any[] = data.parcels || [];
  const sessions: any[] = data.sessions || [];
  const documents: any[] = data.documents || [];
  const assignments: any[] = data.assignments || [];
  const staff: any[] = data.staff || [];
  const farz = data.farz;
  const concentration = data.concentration;
  const parcelsTotal = parcels.reduce((sum, p) => sum + Number(p.price || 0), 0);

  const tabs: [Tab, string][] = [
    ['overview', 'نظرة عامة'],
    ['heirs', `الورثة والفروض (${heirs.length})`],
    ['parcels', `مواضع المسح (${parcels.length})`],
    ['sessions', `جلسات القسمة (${sessions.length})`],
    ['documents', `المستندات (${documents.length})`],
    ['team', `فريق الميدان (${assignments.length})`],
    ['audit', 'سجل التدقيق'],
  ];

  return (
    <div className="stack">
      <div className="module-head">
        <button className="btn ghost small" onClick={onBack}>
          ← كل الملفات
        </button>
        <div className="module-tools">
          <select value={school} onChange={(e) => setSchool(e.target.value)} title="مذهب حساب الفروض">
            {SCHOOLS.map(([key, label]) => (
              <option key={key} value={key}>
                مذهب {label}
              </option>
            ))}
          </select>
          <span className="pill">{estate.status}</span>
          <span className="muted small" dir="ltr">
            {estate.ref}
          </span>
        </div>
      </div>

      <section className="page-intro">
        <h2>تركة {estate.deceased_name}</h2>
        <p className="muted">
          {estate.court || 'بلا جهة مختصة'} · الوفاة {fmtDate(estate.death_date)} ·{' '}
          {estate.commissioners || 'بلا قسّامين مسجّلين'}
        </p>
      </section>

      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}

      <div className="tabs">
        {tabs.map(([key, label]) => (
          <button key={key} className={`tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <Overview estate={estate} farz={farz} parcelsTotal={parcelsTotal} heirs={heirs} concentration={concentration} />
      )}

      {tab === 'heirs' && (
        <HeirsTab
          estateId={id}
          heirs={heirs}
          farz={farz}
          concentration={concentration}
          school={school}
          canEdit={canEdit}
          canDelete={canDelete}
          run={run}
        />
      )}

      {tab === 'parcels' && (
        <ParcelsTab estateId={id} parcels={parcels} parcelsTotal={parcelsTotal} canEdit={canEdit} canDelete={canDelete} run={run} />
      )}

      {tab === 'sessions' && (
        <SessionsTab estateId={id} sessions={sessions} canEdit={canEdit} canDelete={canDelete} run={run} />
      )}

      {tab === 'documents' && (
        <DocumentsTab estateId={id} documents={documents} sessions={sessions} parcels={parcels} canEdit={canEdit} canDelete={canDelete} run={run} />
      )}

      {tab === 'team' && (
        <TeamTab estateId={id} assignments={assignments} staff={staff} canEdit={canEdit} canDelete={canDelete} run={run} />
      )}

      {tab === 'audit' && <AuditTab rows={data.audit || []} />}
    </div>
  );
}

function Overview({ estate, farz, parcelsTotal, heirs, concentration }: any) {
  const net = Math.max(0, (parcelsTotal > 0 ? parcelsTotal : Number(estate.estate_value || 0)) - Number(estate.debts || 0));
  return (
    <div className="stack">
      <section className="kpis three">
        <div className="kpi">
          <span>قيمة التركة المسجلة</span>
          <strong>{fmtMoney(estate.estate_value)}</strong>
        </div>
        <div className="kpi">
          <span>أثمان مواضع المسح</span>
          <strong>{fmtMoney(parcelsTotal)}</strong>
        </div>
        <div className="kpi">
          <span>الديون</span>
          <strong>{fmtMoney(estate.debts)}</strong>
        </div>
        <div className="kpi trust-kpi">
          <span>الصافي القابل للتوزيع</span>
          <strong>{fmtMoney(net)}</strong>
          <small>{concentration?.status ? `التراكيز: ${concentration.status}` : 'لم تُولّد التراكيز بعد'}</small>
        </div>
      </section>

      <section className="grid-2">
        <div className="card">
          <h3>بيانات الملف</h3>
          <div className="list">
            <div>
              <span className="muted small">الرقم الوطني للمتوفى</span>
              <p dir="ltr">{estate.deceased_national_id || '—'}</p>
            </div>
            <div>
              <span className="muted small">جهة الاختصاص</span>
              <p>{estate.authority_type}</p>
            </div>
            <div>
              <span className="muted small">طريقة القسمة</span>
              <p>{estate.commissioners_mode}</p>
            </div>
            <div>
              <span className="muted small">الممثلون</span>
              <p>{estate.representatives || '—'}</p>
            </div>
            <div>
              <span className="muted small">أمناء التوثيق</span>
              <p>{estate.notaries || '—'}</p>
            </div>
            <div>
              <span className="muted small">المساحون</span>
              <p>{estate.engineers || '—'}</p>
            </div>
          </div>
          {estate.notes && <p className="muted small">{estate.notes}</p>}
        </div>

        <div className="card">
          <h3>حالة المسألة الإرثية</h3>
          <div className="kpis three">
            <div className="kpi">
              <span>الورثة الأحياء</span>
              <strong>{heirs.length}</strong>
            </div>
            <div className="kpi">
              <span>أصل المسألة</span>
              <strong>{farz?.base || '—'}</strong>
            </div>
            <div className="kpi">
              <span>مجموع الأنصبة</span>
              <strong>{farz?.totalPercent ? `${farz.totalPercent}%` : '—'}</strong>
            </div>
          </div>
          <p className="muted small">
            {farz?.status === 'مكتملة'
              ? 'المسألة مكتملة: مجموع الأنصبة 100%.'
              : `الحالة: ${farz?.status || 'غير محسوبة'} — راجع تبويب الورثة والفروض.`}
          </p>
          {Array.isArray(farz?.warnings) &&
            farz.warnings.map((w: string) => (
              <p className="deadline-note" key={w}>
                ⚠ {w}
              </p>
            ))}
        </div>
      </section>
    </div>
  );
}

function HeirsTab({ estateId, heirs, farz, concentration, school, canEdit, canDelete, run }: any) {
  const [form, setForm] = useState<any>({ name: '', relation: 'son', age: '', status: 'حي', guardian: '' });
  const [editId, setEditId] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const body = { ...form, age: form.age === '' ? null : Number(form.age) };
    try {
      if (editId) await api.patch(`/estates/${estateId}/heirs/${editId}`, body);
      else await api.post(`/estates/${estateId}/heirs`, body);
      setForm({ name: '', relation: 'son', age: '', status: 'حي', guardian: '' });
      setEditId('');
      await run();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="stack">
      {canEdit && (
        <form className="card" onSubmit={submit}>
          <h3>{editId ? 'تعديل وارث' : 'إضافة وارث'}</h3>
          {error && <div className="alert">{error}</div>}
          <div className="form-grid">
            <Field label="الاسم">
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="صلة القرابة">
              <select value={form.relation} onChange={(e) => setForm({ ...form, relation: e.target.value })}>
                {RELATIONS.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="العمر">
              <input
                type="number"
                min={0}
                value={form.age}
                onChange={(e) => setForm({ ...form, age: e.target.value })}
              />
            </Field>
            <Field label="الحالة">
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="الولي (للقاصر)">
              <input value={form.guardian} onChange={(e) => setForm({ ...form, guardian: e.target.value })} />
            </Field>
          </div>
          <div className="modal-foot">
            {editId && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setEditId('');
                  setForm({ name: '', relation: 'son', age: '', status: 'حي', guardian: '' });
                }}
              >
                إلغاء التعديل
              </button>
            )}
            <button className="btn primary">{editId ? 'حفظ التعديل' : 'إضافة الوارث'}</button>
          </div>
        </form>
      )}

      <section className="card">
        <header className="module-head">
          <h3>الورثة المسجّلون</h3>
          <span className="pill">{heirs.length} وارث</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الاسم</th>
                <th>الصلة</th>
                <th>العمر</th>
                <th>الحالة</th>
                <th>الولي</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {heirs.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted center">
                    لم يُسجَّل ورثة بعد — أضف الورثة ليُحسب الفرض تلقائيًا.
                  </td>
                </tr>
              )}
              {heirs.map((h: any) => (
                <tr key={h.id}>
                  <td>{h.name}</td>
                  <td>{REL_LABEL[h.relation] || h.relation}</td>
                  <td>{h.age ?? '—'}</td>
                  <td>
                    <span className="chip">{h.status}</span>
                  </td>
                  <td>{h.guardian || '—'}</td>
                  <td className="actions">
                    {canEdit && (
                      <button
                        className="btn ghost small"
                        onClick={() => {
                          setEditId(h.id);
                          setForm({
                            name: h.name || '',
                            relation: h.relation || 'son',
                            age: h.age ?? '',
                            status: h.status || 'حي',
                            guardian: h.guardian || '',
                          });
                        }}
                      >
                        تعديل
                      </button>
                    )}
                    {canDelete && (
                      <button
                        className="btn danger small"
                        onClick={() =>
                          confirm(`حذف الوارث «${h.name}»؟`) &&
                          run(() => api.del(`/estates/${estateId}/heirs/${h.id}`))
                        }
                      >
                        حذف
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <FarzPanel farz={farz} />

      <section className="card">
        <header className="module-head">
          <h3>التراكيز</h3>
          <span className="pill">{concentration?.status || 'لم تُولّد'}</span>
        </header>
        <p className="muted small">
          توزيع صافي التركة (أثمان المواضع أو القيمة المسجلة بعد الديون) على الأنصبة المحسوبة. تُحفظ كمسودة، ثم تُرفق
          النسخة الموقّعة لتصبح معتمدة.
        </p>
        {canEdit && (
          <div className="support-actions">
            <button
              className="btn primary"
              onClick={() =>
                run(
                  () => api.post(`/estates/${estateId}/concentration`, { school }),
                  'وُلّدت التراكيز — راجع الأنصبة ثم أرفق النسخة الموقّعة.'
                )
              }
            >
              توليد التراكيز
            </button>
            <label className="btn ghost">
              إرفاق النسخة الموقّعة
              <input
                type="file"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const uploaded = await api.upload(file);
                    await run(
                      () =>
                        api.post(`/estates/${estateId}/concentration/sign`, {
                          file_key: uploaded.key,
                          file_name: uploaded.name,
                          mime: uploaded.mime,
                          size: uploaded.size,
                        }),
                      'أُرفقت التراكيز الموقّعة.'
                    );
                  } catch (err: any) {
                    setError(err.message);
                  } finally {
                    e.target.value = '';
                  }
                }}
              />
            </label>
          </div>
        )}
        {concentration?.rows?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الوارث / الفرض</th>
                  <th>النسبة</th>
                  <th>الكسر</th>
                  <th>المبلغ</th>
                  <th>الأساس</th>
                </tr>
              </thead>
              <tbody>
                {concentration.rows.map((r: any) => (
                  <tr key={r.key}>
                    <td>
                      {r.label} {r.count > 1 && <span className="muted small">({r.count})</span>}
                    </td>
                    <td>{r.percent}%</td>
                    <td className="muted">{r.fractionText}</td>
                    <td>{fmtMoney(r.amount)}</td>
                    <td className="muted small">{r.basis}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">لم تُولّد تراكيز لهذا الملف بعد.</p>
        )}
        {concentration?.signed && (
          <p className="ok small">
            النسخة الموقّعة: <a className="link" href={fileUrl(concentration.signed.file_key)} target="_blank" rel="noreferrer">{concentration.signed.file_name}</a>{' '}
            — {fmtDate(concentration.signed.signed_at)}
          </p>
        )}
      </section>
    </div>
  );
}

function FarzPanel({ farz }: { farz: any }) {
  if (!farz) return null;
  return (
    <section className="card">
      <header className="module-head">
        <h3>حساب الفروض الشرعية</h3>
        <span className="pill">{farz.status}</span>
      </header>
      <div className="kpis three">
        <div className="kpi">
          <span>أصل المسألة</span>
          <strong>{farz.base}</strong>
        </div>
        <div className="kpi">
          <span>مجموع الأنصبة</span>
          <strong>{farz.totalPercent}%</strong>
        </div>
        <div className="kpi">
          <span>عدد المستحقين</span>
          <strong>{farz.rows?.length || 0}</strong>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>الفرض</th>
              <th>الكسر</th>
              <th>النسبة</th>
              <th>الأساس</th>
            </tr>
          </thead>
          <tbody>
            {(farz.rows || []).length === 0 && (
              <tr>
                <td colSpan={4} className="muted center">
                  لا أنصبة محسوبة — تأكد من صلات القرابة.
                </td>
              </tr>
            )}
            {(farz.rows || []).map((r: any) => (
              <tr key={r.key}>
                <td>{r.label}</td>
                <td className="muted">{r.fractionText}</td>
                <td>{r.percent}%</td>
                <td className="muted small">{r.basis}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(farz.notes || []).map((n: string) => (
        <p className="muted small" key={n}>
          • {n}
        </p>
      ))}
      {(farz.warnings || []).map((w: string) => (
        <p className="deadline-note" key={w}>
          ⚠ {w}
        </p>
      ))}
      <p className="muted small">
        الحساب مطابق لأحكام المذهب المختار: {farz.school_label} — فروض و عصبة 2:1، عول، ورد/بيت مال، ومقاسمة
        الجد للإخوة (طريقة زيد) أو حجبهم (الحنفي)، والمشتركة، والأكدرية، وتكملة الثلثين. الباقي غير المستحق
        يُحال إلى بيت المال عند الشافعية والمالكية.
      </p>
    </section>
  );
}

function ParcelsTab({ estateId, parcels, parcelsTotal, canEdit, canDelete, run }: any) {
  const [form, setForm] = useState<any>({ place: '', area: '', unit: 'متر مربع', price: '', north: '', south: '', east: '', west: '', engineer: '' });
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post(`/estates/${estateId}/parcels`, {
        ...form,
        area: Number(form.area || 0),
        price: Number(form.price || 0),
      });
      setForm({ place: '', area: '', unit: 'متر مربع', price: '', north: '', south: '', east: '', west: '', engineer: '' });
      await run();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="stack">
      {canEdit && (
        <form className="card" onSubmit={submit}>
          <h3>إضافة موضع مسح</h3>
          {error && <div className="alert">{error}</div>}
          <div className="form-grid">
            <Field label="الموضع">
              <input value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })} required />
            </Field>
            <Field label="المساحة">
              <input type="number" step="any" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} />
            </Field>
            <Field label="الوحدة">
              <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                {['متر مربع', 'قيراط', 'سهم', 'هكتار'].map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="الثمن المقدّر">
              <input type="number" step="any" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </Field>
            <Field label="الحد الشمالي">
              <input value={form.north} onChange={(e) => setForm({ ...form, north: e.target.value })} />
            </Field>
            <Field label="الحد الجنوبي">
              <input value={form.south} onChange={(e) => setForm({ ...form, south: e.target.value })} />
            </Field>
            <Field label="الحد الشرقي">
              <input value={form.east} onChange={(e) => setForm({ ...form, east: e.target.value })} />
            </Field>
            <Field label="الحد الغربي">
              <input value={form.west} onChange={(e) => setForm({ ...form, west: e.target.value })} />
            </Field>
            <Field label="المهندس / العدل">
              <input value={form.engineer} onChange={(e) => setForm({ ...form, engineer: e.target.value })} />
            </Field>
          </div>
          <div className="modal-foot">
            <button className="btn primary">إضافة الموضع</button>
          </div>
        </form>
      )}

      <section className="card">
        <header className="module-head">
          <h3>مواضع المسح</h3>
          <span className="pill">إجمالي الأثمان: {fmtMoney(parcelsTotal)}</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الموضع</th>
                <th>المساحة</th>
                <th>الثمن</th>
                <th>الحدود</th>
                <th>المهندس</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {parcels.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted center">
                    لم تُسجَّل مواضع مسح بعد.
                  </td>
                </tr>
              )}
              {parcels.map((p: any) => (
                <tr key={p.id}>
                  <td>{p.place}</td>
                  <td>
                    {fmtMoney(p.area)} {p.unit}
                  </td>
                  <td>{fmtMoney(p.price)}</td>
                  <td className="muted small">
                    ش: {p.north || '—'} · ج: {p.south || '—'} · ق: {p.east || '—'} · غ: {p.west || '—'}
                  </td>
                  <td>{p.engineer || '—'}</td>
                  <td className="actions">
                    {canDelete && (
                      <button
                        className="btn danger small"
                        onClick={() => confirm(`حذف الموضع «${p.place}»؟`) && run(() => api.del(`/estates/${estateId}/parcels/${p.id}`))}
                      >
                        حذف
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function SessionsTab({ estateId, sessions, canEdit, canDelete, run }: any) {
  const [form, setForm] = useState<any>({ date: '', time: '', place: '', attendees: '' });
  const [minuteFor, setMinuteFor] = useState<any | null>(null);
  const [error, setError] = useState('');

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post(`/estates/${estateId}/sessions`, { ...form, seq: sessions.length + 1 });
      setForm({ date: '', time: '', place: '', attendees: '' });
      await run();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="stack">
      {canEdit && (
        <form className="card" onSubmit={add}>
          <h3>جلسة قسمة جديدة</h3>
          {error && <div className="alert">{error}</div>}
          <div className="form-grid">
            <Field label="التاريخ">
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
            </Field>
            <Field label="الوقت">
              <input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </Field>
            <Field label="المكان">
              <input value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })} />
            </Field>
            <Field label="الحضور">
              <input value={form.attendees} onChange={(e) => setForm({ ...form, attendees: e.target.value })} />
            </Field>
          </div>
          <div className="modal-foot">
            <button className="btn primary">إضافة الجلسة</button>
          </div>
        </form>
      )}

      <section className="card">
        <header className="module-head">
          <h3>جلسات القسمة ومحاضرها</h3>
          <span className="pill">{sessions.length} جلسة</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>التاريخ</th>
                <th>المكان</th>
                <th>الحضور</th>
                <th>المحضر</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sessions.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted center">
                    لا جلسات قسمة بعد.
                  </td>
                </tr>
              )}
              {sessions.map((s: any) => (
                <tr key={s.id}>
                  <td>{s.seq}</td>
                  <td>{fmtDate(s.date)}</td>
                  <td>{s.place || '—'}</td>
                  <td className="muted small">{s.attendees || '—'}</td>
                  <td>
                    <span className="chip">
                      {s.minute?.status === 'مسحوب' ? 'مسحوب' : s.minute ? 'مسودة' : 'لم يُحرَّر'}
                    </span>
                  </td>
                  <td className="actions">
                    {canEdit && (
                      <button className="btn ghost small" onClick={() => setMinuteFor(s)}>
                        {s.minute ? 'تحرير المحضر' : 'إنشاء المحضر'}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        className="btn danger small"
                        onClick={() => confirm(`حذف جلسة ${s.seq}؟`) && run(() => api.del(`/estates/${estateId}/sessions/${s.id}`))}
                      >
                        حذف
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {minuteFor && (
        <MinuteDialog
          estateId={estateId}
          session={minuteFor}
          onClose={() => setMinuteFor(null)}
          onSaved={async () => {
            setMinuteFor(null);
            await run();
          }}
        />
      )}
    </div>
  );
}

function MinuteDialog({ estateId, session, onClose, onSaved }: any) {
  const minute = session.minute || {};
  const [form, setForm] = useState<any>({
    header: minute.header || 'محضر جلسة قسمة',
    date: minute.date || session.date || '',
    place: minute.place || session.place || '',
    attendees: minute.attendees || session.attendees || '',
    body: minute.body || '',
    decisions: minute.decisions || session.decisions || '',
    next_date: minute.next_date || session.next_date || '',
    status: minute.status || 'مسودة',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.put(`/estates/${estateId}/sessions/${session.id}/minute`, { ...form, pages: minute.pages || [] });
      onSaved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h3>محضر جلسة القسمة #{session.seq}</h3>
        {error && <div className="alert">{error}</div>}
        <div className="form-grid">
          <Field label="عنوان المحضر">
            <input value={form.header} onChange={(e) => setForm({ ...form, header: e.target.value })} />
          </Field>
          <Field label="التاريخ">
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </Field>
          <Field label="المكان">
            <input value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })} />
          </Field>
          <Field label="الحضور">
            <input value={form.attendees} onChange={(e) => setForm({ ...form, attendees: e.target.value })} />
          </Field>
          <Field label="وقائع الجلسة">
            <textarea rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </Field>
          <Field label="القرارات">
            <textarea rows={3} value={form.decisions} onChange={(e) => setForm({ ...form, decisions: e.target.value })} />
          </Field>
          <Field label="الجلسة القادمة">
            <input type="date" value={form.next_date} onChange={(e) => setForm({ ...form, next_date: e.target.value })} />
          </Field>
          <Field label="حالة المحضر">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="مسودة">مسودة</option>
              <option value="مسحوب">مسحوب للتوقيع</option>
            </select>
          </Field>
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn success" disabled={busy}>
            {busy ? 'جارٍ الحفظ…' : 'حفظ المحضر'}
          </button>
        </footer>
      </form>
    </div>
  );
}

function DocumentsTab({ estateId, documents, sessions, parcels, canEdit, canDelete, run }: any) {
  const [category, setCategory] = useState(DOC_CATEGORIES[0]);
  const [title, setTitle] = useState('');
  const [linkTo, setLinkTo] = useState('');
  const [error, setError] = useState('');

  const upload = async (file: File) => {
    setError('');
    try {
      const uploaded = await api.upload(file);
      const sessionId = linkTo.startsWith('s:') ? linkTo.slice(2) : null;
      const parcelId = linkTo.startsWith('p:') ? linkTo.slice(2) : null;
      await api.post(`/estates/${estateId}/documents`, {
        category,
        title: title.trim() || uploaded.name.replace(/\.[^.]+$/, ''),
        file_key: uploaded.key,
        file_name: uploaded.name,
        mime: uploaded.mime,
        size: uploaded.size,
        session_id: sessionId,
        parcel_id: parcelId,
      });
      setTitle('');
      await run();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="stack">
      {canEdit && (
        <section className="card">
          <h3>رفع مستند للتركة</h3>
          {error && <div className="alert">{error}</div>}
          <div className="form-grid">
            <Field label="التصنيف">
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                {DOC_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="العنوان (اختياري)">
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="يُستخدم اسم الملف إن تُرك فارغًا" />
            </Field>
            <Field label="ربط بمحضر/موضع (اختياري)">
              <select value={linkTo} onChange={(e) => setLinkTo(e.target.value)}>
                <option value="">— بلا ربط —</option>
                {sessions.map((s: any) => (
                  <option key={s.id} value={`s:${s.id}`}>
                    جلسة #{s.seq} — {fmtDate(s.date)}
                  </option>
                ))}
                {parcels.map((p: any) => (
                  <option key={p.id} value={`p:${p.id}`}>
                    موضع: {p.place}
                  </option>
                ))}
              </select>
            </Field>
            <label className="btn ghost">
              اختيار ملف ورفعه
              <input
                type="file"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </section>
      )}

      <section className="card">
        <header className="module-head">
          <h3>أرشيف مستندات التركة</h3>
          <span className="pill">{documents.length} مستند</span>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>العنوان</th>
                <th>التصنيف</th>
                <th>الحجم</th>
                <th>التاريخ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {documents.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted center">
                    لا مستندات — ارفع شهادة الوفاة أو حصر الإرث للبدء.
                  </td>
                </tr>
              )}
              {documents.map((d: any) => (
                <tr key={d.id}>
                  <td>{d.title}</td>
                  <td>{d.category}</td>
                  <td className="muted">{Math.max(1, Math.round(Number(d.size) / 1024))} ك.ب</td>
                  <td className="muted small">{fmtDate(d.created_at)}</td>
                  <td className="actions">
                    <a className="btn ghost small" href={fileUrl(d.file_key)} target="_blank" rel="noreferrer">
                      عرض
                    </a>
                    {canDelete && (
                      <button
                        className="btn danger small"
                        onClick={() => confirm(`حذف المستند «${d.title}»؟`) && run(() => api.del(`/estates/${estateId}/documents/${d.id}`))}
                      >
                        حذف
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function TeamTab({ estateId, assignments, staff, canEdit, canDelete, run }: any) {
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState('عدل');
  const [error, setError] = useState('');
  const roles = useMemo(() => ['قسّام', 'عدل', 'مهندس مساح', 'أمين توثيق', 'ممثل ورثة'], []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post(`/estates/${estateId}/assignments`, { user_id: userId, role });
      setUserId('');
      await run();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="stack">
      {canEdit && (
        <form className="card" onSubmit={add}>
          <h3>تكليف عضو بفريق الميدان</h3>
          {error && <div className="alert">{error}</div>}
          <div className="form-grid">
            <Field label="العضو">
              <select value={userId} onChange={(e) => setUserId(e.target.value)} required>
                <option value="">— اختر عضوًا —</option>
                {staff.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.role})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="المهمة">
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                {roles.map((r: string) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="modal-foot">
            <button className="btn primary">إضافة التكليف</button>
          </div>
        </form>
      )}

      <section className="card">
        <h3>الفريق المسند</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>العضو</th>
                <th>الدور في النظام</th>
                <th>المهمة</th>
                <th>تاريخ التكليف</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {assignments.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted center">
                    لم يُكلَّف أحد بعد.
                  </td>
                </tr>
              )}
              {assignments.map((a: any) => (
                <tr key={a.id}>
                  <td>{a.user_name || a.user_id}</td>
                  <td className="muted">{a.user_role || '—'}</td>
                  <td>{a.role}</td>
                  <td className="muted small">{fmtDate(a.created_at)}</td>
                  <td className="actions">
                    {canDelete && (
                      <button
                        className="btn danger small"
                        onClick={() => confirm('إلغاء التكليف؟') && run(() => api.del(`/estates/${estateId}/assignments/${a.id}`))}
                      >
                        إلغاء
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function AuditTab({ rows }: { rows: any[] }) {
  return (
    <section className="card">
      <header className="module-head">
        <h3>سجل تدقيق الملف</h3>
        <span className="pill">{rows.length} عملية</span>
      </header>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>العملية</th>
              <th>الملخص</th>
              <th>المستخدم</th>
              <th>الوقت</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="muted center">
                  لا عمليات مسجلة بعد.
                </td>
              </tr>
            )}
            {rows.map((a) => (
              <tr key={a.id}>
                <td>{a.action}</td>
                <td className="muted small">{a.summary}</td>
                <td>
                  {a.actor_name} <span className="muted small">({a.actor_role})</span>
                </td>
                <td className="muted small">{fmtDate(a.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
