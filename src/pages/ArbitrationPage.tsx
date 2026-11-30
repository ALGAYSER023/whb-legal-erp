import { useCallback, useEffect, useState } from 'react';
import ModulePanel from '../components/ModulePanel';
import { api, fileUrl, fmtDate } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Field } from '../components/FormField';
import { getDeviceToken, getServerUrl } from '../lib/connection';

/** رابط طباعة مستند التحكيم على ترويسة المكتب (كوكي على الويب، رمز جهاز في التطبيق) */
function arbPrintUrl(id: string, kind: 'draft' | 'agreement') {
  const base = getServerUrl() ? `${getServerUrl()}/api` : '/api';
  const token = getDeviceToken();
  return `${base}/arbitration/${id}/${kind}/print${token ? `?access_token=${encodeURIComponent(token)}` : ''}`;
}

type Tab = 'overview' | 'parties' | 'sessions' | 'draft' | 'agreement' | 'award' | 'docs';

export default function ArbitrationPage() {
  const [openId, setOpenId] = useState('');
  const [version, setVersion] = useState(0);

  if (openId) return <ArbitrationFile id={openId} onBack={() => setOpenId('')} />;

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>التحكيم</h2>
        <p className="muted">
          ملف تحكيم كامل: الأطراف والهيئة، الجلسات ومحاضرها، مذكرة التحكيم، اتفاقية التحكيم وتوقيعها، الحكم وإيداعه،
          ومستندات الملف — مع مدة التحكيم وتنبيه تجاوزها.
        </p>
      </section>
      <ModulePanel
        key={version}
        moduleKey="arbitration"
        onOpen={(row) => setOpenId(row.id)}
        openLabel="فتح الملف"
        onChanged={() => setVersion((v) => v + 1)}
      />
    </div>
  );
}

function ArbitrationFile({ id, onBack }: { id: string; onBack: () => void }) {
  const { perms } = useAuth();
  const canEdit = perms?.canEdit !== false;
  const canDelete = Boolean(perms?.canDelete);
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.get(`/arbitration/${id}/full`));
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, [id]);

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
          ← رجوع
        </button>
        {error ? <div className="alert">{error}</div> : <p className="muted">جارٍ تحميل ملف التحكيم…</p>}
      </div>
    );
  }

  const record = data.case;
  const tabs: [Tab, string][] = [
    ['overview', 'نظرة عامة'],
    ['parties', `الأطراف والهيئة (${data.parties.length}/${data.arbitrators.length})`],
    ['sessions', `الجلسات (${data.sessions.length})`],
    ['draft', 'مذكرة التحكيم'],
    ['agreement', 'اتفاقية التحكيم'],
    ['award', 'الحكم'],
    ['docs', `المستندات (${data.docs.length})`],
  ];

  return (
    <div className="stack">
      <div className="module-head">
        <button className="btn ghost small" onClick={onBack}>
          ← كل الملفات
        </button>
        <div className="module-tools">
          <span className="pill">{record.status}</span>
          <span className="muted small" dir="ltr">
            {record.ref}
          </span>
        </div>
      </div>

      <section className="page-intro">
        <h2>{record.title}</h2>
        <p className="muted">
          {record.tribunal_type} · فُتح {fmtDate(record.opened_at)} · مدة التحكيم {record.deadline_months} شهرًا
          {data.deadline.due ? ` (تنتهي ${fmtDate(data.deadline.due)})` : ''}
        </p>
      </section>

      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}
      {data.deadline.passed && <div className="alert">انتهت مدة التحكيم المتفق عليها — يلزم قرار بتمديدها أو إيداع الحكم.</div>}

      <div className="tabs">
        {tabs.map(([key, label]) => (
          <button key={key} className={`tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <Overview record={record} data={data} />}

      {tab === 'parties' && (
        <PartiesTab id={id} parties={data.parties} arbitrators={data.arbitrators} canEdit={canEdit} run={run} />
      )}

      {tab === 'sessions' && (
        <SessionsTab id={id} sessions={data.sessions} canEdit={canEdit} canDelete={canDelete} run={run} />
      )}

      {tab === 'draft' && <DraftTab id={id} draft={data.draft} sections={data.draftSections} canEdit={canEdit} run={run} />}

      {tab === 'agreement' && <AgreementTab id={id} agreement={data.agreement} canEdit={canEdit} run={run} />}

      {tab === 'award' && <AwardTab id={id} award={data.award} canEdit={canEdit} run={run} />}

      {tab === 'docs' && <DocsTab id={id} docs={data.docs} canEdit={canEdit} canDelete={canDelete} run={run} />}
    </div>
  );
}

function Overview({ record, data }: any) {
  return (
    <section className="grid-2">
      <div className="card">
        <h3>موضوع التحكيم</h3>
        <p>{record.subject}</p>
        <div className="list">
          <div>
            <span className="muted small">أمين السر</span>
            <p>{record.secretary || '—'}</p>
          </div>
          <div>
            <span className="muted small">بداية المدة</span>
            <p>{fmtDate(record.deadline_start)}</p>
          </div>
          <div>
            <span className="muted small">نهاية المدة</span>
            <p>{data.deadline.due ? fmtDate(data.deadline.due) : '—'}</p>
          </div>
        </div>
      </div>
      <div className="card">
        <h3>حالة الملف</h3>
        <div className="kpis three">
          <div className="kpi">
            <span>الأطراف</span>
            <strong>{data.parties.length}</strong>
          </div>
          <div className="kpi">
            <span>أعضاء الهيئة</span>
            <strong>{data.arbitrators.length}</strong>
          </div>
          <div className="kpi">
            <span>الجلسات</span>
            <strong>{data.sessions.length}</strong>
          </div>
        </div>
        <p className="muted small">
          المذكرة: {data.draft?.status || 'لم تُحرَّر'} · الاتفاقية: {data.agreement?.signed_key ? 'موقعة' : 'مسودة'} · الحكم:{' '}
          {data.award?.status || 'لم يصدر'}
        </p>
      </div>
    </section>
  );
}

function RowsEditor({ rows, fields, onChange }: any) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {fields.map((f: any) => (
              <th key={f.key}>{f.label}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row: any, index: number) => (
            <tr key={index}>
              {fields.map((f: any) => (
                <td key={f.key}>
                  <input
                    value={row[f.key] ?? ''}
                    onChange={(e) => onChange(rows.map((r: any, i: number) => (i === index ? { ...r, [f.key]: e.target.value } : r)))}
                  />
                </td>
              ))}
              <td className="actions">
                <button className="btn danger small" onClick={() => onChange(rows.filter((_: any, i: number) => i !== index))}>
                  حذف
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PartiesTab({ id, parties, arbitrators, canEdit, run }: any) {
  const [partyRows, setPartyRows] = useState<any[]>(parties);
  const [arbRows, setArbRows] = useState<any[]>(arbitrators);

  return (
    <div className="stack">
      <section className="card">
        <header className="module-head">
          <h3>أطراف التحكيم</h3>
          {canEdit && (
            <button
              className="btn ghost small"
              onClick={() => setPartyRows([...partyRows, { name: '', role: 'مدعي', representative: '', phone: '' }])}
            >
              + طرف
            </button>
          )}
        </header>
        <RowsEditor
          rows={partyRows}
          onChange={setPartyRows}
          fields={[
            { key: 'name', label: 'الاسم' },
            { key: 'role', label: 'الصفة' },
            { key: 'representative', label: 'الممثل' },
            { key: 'phone', label: 'الهاتف' },
          ]}
        />
        {canEdit && (
          <div className="modal-foot">
            <button className="btn primary" onClick={() => run(() => api.put(`/arbitration/${id}/parties`, { items: partyRows }), 'حُفظ الأطراف.')}>
              حفظ الأطراف
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <header className="module-head">
          <h3>هيئة التحكيم</h3>
          {canEdit && (
            <button
              className="btn ghost small"
              onClick={() => setArbRows([...arbRows, { name: '', role: 'محكم', side: '', appointed_at: '' }])}
            >
              + عضو
            </button>
          )}
        </header>
        <RowsEditor
          rows={arbRows}
          onChange={setArbRows}
          fields={[
            { key: 'name', label: 'الاسم' },
            { key: 'role', label: 'الصفة' },
            { key: 'side', label: 'الجهة' },
            { key: 'appointed_at', label: 'تاريخ التعيين' },
          ]}
        />
        {canEdit && (
          <div className="modal-foot">
            <button className="btn primary" onClick={() => run(() => api.put(`/arbitration/${id}/arbitrators`, { items: arbRows }), 'حُفظت الهيئة.')}>
              حفظ الهيئة
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function SessionsTab({ id, sessions, canEdit, canDelete, run }: any) {
  const [form, setForm] = useState<any>({ date: '', time: '', place: '', attendees: '' });
  const [minuteFor, setMinuteFor] = useState<any | null>(null);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    await run(() => api.post(`/arbitration/${id}/sessions`, form));
    setForm({ date: '', time: '', place: '', attendees: '' });
  };

  return (
    <div className="stack">
      {canEdit && (
        <form className="card" onSubmit={add}>
          <h3>جلسة تحكيم جديدة</h3>
          <div className="form-grid">
            <Field label="التاريخ">
              <input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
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
        <h3>جلسات التحكيم</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>التاريخ</th>
                <th>المكان</th>
                <th>القرارات</th>
                <th>الحالة</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sessions.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted center">
                    لا جلسات بعد.
                  </td>
                </tr>
              )}
              {sessions.map((s: any) => (
                <tr key={s.id}>
                  <td>{s.seq}</td>
                  <td>{fmtDate(s.date)}</td>
                  <td>{s.place || '—'}</td>
                  <td className="muted small">{s.minute ? `${s.minute.slice(0, 60)}…` : '—'}</td>
                  <td>
                    <span className="chip">{s.status}</span>
                  </td>
                  <td className="actions">
                    {canEdit && (
                      <button className="btn ghost small" onClick={() => setMinuteFor(s)}>
                        المحضر
                      </button>
                    )}
                    {canDelete && (
                      <button
                        className="btn danger small"
                        onClick={() => confirm('حذف الجلسة؟') && run(() => api.del(`/arbitration/${id}/sessions/${s.id}`))}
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
          id={id}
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

function MinuteDialog({ id, session, onClose, onSaved }: any) {
  const [form, setForm] = useState<any>({
    minute: session.minute || '',
    decisions: session.decisions || '',
    status: session.status || 'مجدولة',
    next_date: session.next_date || '',
  });
  const [error, setError] = useState('');

  return (
    <div className="modal-back" onClick={onClose}>
      <form
        className="modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.patch(`/arbitration/${id}/sessions/${session.id}`, form);
            onSaved();
          } catch (err: any) {
            setError(err.message);
          }
        }}
      >
        <h3>محضر جلسة التحكيم #{session.seq}</h3>
        {error && <div className="alert">{error}</div>}
        <div className="form-grid">
          <Field label="المحضر">
            <textarea rows={6} value={form.minute} onChange={(e) => setForm({ ...form, minute: e.target.value })} />
          </Field>
          <Field label="القرارات">
            <textarea rows={3} value={form.decisions} onChange={(e) => setForm({ ...form, decisions: e.target.value })} />
          </Field>
          <Field label="الجلسة القادمة">
            <input type="date" value={form.next_date} onChange={(e) => setForm({ ...form, next_date: e.target.value })} />
          </Field>
          <Field label="الحالة">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {['مجدولة', 'منعقدة', 'مؤجلة', 'مغلقة'].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn primary">حفظ المحضر</button>
        </footer>
      </form>
    </div>
  );
}

function DraftTab({ id, draft, sections, canEdit, run }: any) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const s of sections || []) initial[s.key] = draft?.sections?.[s.key] || '';
    return initial;
  });

  return (
    <section className="card">
      <header className="module-head">
        <h3>مذكرة التحكيم</h3>
        <div className="actions">
          <span className="pill">{draft?.status || 'لم تُحرَّر'}</span>
          <a className="btn ghost small" href={arbPrintUrl(id, 'draft')} target="_blank" rel="noreferrer">
            طباعة على الترويسة
          </a>
        </div>
      </header>
      {sections.map((s: any) => (
        <Field key={s.key} label={s.label}>
          <textarea
            rows={4}
            disabled={!canEdit}
            value={values[s.key] || ''}
            onChange={(e) => setValues({ ...values, [s.key]: e.target.value })}
          />
        </Field>
      ))}
      {canEdit && (
        <div className="modal-foot">
          <button
            className="btn primary"
            onClick={() =>
              run(
                () => api.put(`/arbitration/${id}/draft`, { sections: values, status: draft?.status === 'معتمدة' ? 'معتمدة' : 'مسودة' }),
                'حُفظت المذكرة.'
              )
            }
          >
            حفظ المذكرة
          </button>
          <button
            className="btn ghost"
            onClick={() => run(() => api.put(`/arbitration/${id}/draft`, { sections: values, status: 'معتمدة' }), 'اعتُمدت المذكرة.')}
          >
            اعتماد المذكرة
          </button>
        </div>
      )}
    </section>
  );
}

function AgreementTab({ id, agreement, canEdit, run }: any) {
  const [form, setForm] = useState<any>({ title: agreement?.title || 'اتفاقية تحكيم', clauses: agreement?.clauses || '' });

  return (
    <section className="card">
      <header className="module-head">
        <h3>اتفاقية التحكيم</h3>
        <div className="actions">
          <span className="pill">{agreement?.signed_key ? 'موقعة' : 'مسودة'}</span>
          <a className="btn ghost small" href={arbPrintUrl(id, 'agreement')} target="_blank" rel="noreferrer">
            طباعة على الترويسة
          </a>
        </div>
      </header>
      <div className="form-grid">
        <Field label="العنوان">
          <input disabled={!canEdit} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="بنود الاتفاقية">
          <textarea
            rows={8}
            disabled={!canEdit}
            value={form.clauses}
            onChange={(e) => setForm({ ...form, clauses: e.target.value })}
          />
        </Field>
      </div>
      {agreement?.signed_key && (
        <p className="ok small">
          النسخة الموقعة:{' '}
          <a className="link" href={fileUrl(agreement.signed_key)} target="_blank" rel="noreferrer">
            {agreement.signed_name || 'فتح الملف'}
          </a>{' '}
          — {fmtDate(agreement.signed_at)}
        </p>
      )}
      {canEdit && (
        <div className="modal-foot">
          <button className="btn primary" onClick={() => run(() => api.put(`/arbitration/${id}/agreement`, form), 'حُفظت الاتفاقية.')}>
            حفظ الاتفاقية
          </button>
          <label className="btn ghost">
            إرفاق النسخة الموقعة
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
                      api.put(`/arbitration/${id}/agreement`, {
                        ...form,
                        signed_key: uploaded.key,
                        signed_name: file.name,
                      }),
                    'أُرفقت الاتفاقية الموقعة.'
                  );
                } catch (err: any) {
                  console.error(err);
                } finally {
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>
      )}
    </section>
  );
}

function AwardTab({ id, award, canEdit, run }: any) {
  const [form, setForm] = useState<any>({
    status: award?.status || 'لم يصدر',
    issued_at: award?.issued_at || '',
    filed_at: award?.filed_at || '',
    note: award?.note || '',
    sections: award?.sections || {},
  });
  const sections = [
    ['preamble', 'الديباجة'],
    ['facts', 'الوقائع'],
    ['reasons', 'الحيثيات'],
    ['operative', 'منطوق الحكم'],
  ];

  return (
    <section className="card">
      <header className="module-head">
        <h3>حكم التحكيم</h3>
        <span className="pill">{award?.status || 'لم يصدر'}</span>
      </header>
      <div className="form-grid">
        <Field label="الحالة">
          <select disabled={!canEdit} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {['لم يصدر', 'مسودة', 'صادر', 'مُودَع'].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <Field label="تاريخ الصدور">
          <input type="date" disabled={!canEdit} value={form.issued_at} onChange={(e) => setForm({ ...form, issued_at: e.target.value })} />
        </Field>
        <Field label="تاريخ الإيداع">
          <input type="date" disabled={!canEdit} value={form.filed_at} onChange={(e) => setForm({ ...form, filed_at: e.target.value })} />
        </Field>
        {sections.map(([key, label]) => (
          <Field key={key} label={label}>
            <textarea
              rows={4}
              disabled={!canEdit}
              value={form.sections?.[key] || ''}
              onChange={(e) => setForm({ ...form, sections: { ...form.sections, [key]: e.target.value } })}
            />
          </Field>
        ))}
        <Field label="ملاحظات">
          <textarea rows={2} disabled={!canEdit} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </Field>
      </div>
      {award?.award_key && (
        <p className="ok small">
          نسخة الحكم:{' '}
          <a className="link" href={fileUrl(award.award_key)} target="_blank" rel="noreferrer">
            {award.award_name || 'فتح الملف'}
          </a>
        </p>
      )}
      {canEdit && (
        <div className="modal-foot">
          <button className="btn primary" onClick={() => run(() => api.put(`/arbitration/${id}/award`, form), 'حُفظ الحكم.')}>
            حفظ الحكم
          </button>
          <label className="btn ghost">
            إرفاق نسخة الحكم
            <input
              type="file"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const uploaded = await api.upload(file);
                  await run(
                    () => api.put(`/arbitration/${id}/award`, { ...form, award_key: uploaded.key, award_name: file.name, status: form.status }),
                    'أُرفقت نسخة الحكم.'
                  );
                } catch (err: any) {
                  console.error(err);
                } finally {
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>
      )}
    </section>
  );
}

function DocsTab({ id, docs, canEdit, canDelete, run }: any) {
  const [category, setCategory] = useState('مذكرة');
  const [title, setTitle] = useState('');

  return (
    <section className="card">
      <header className="module-head">
        <h3>مستندات التحكيم</h3>
        <span className="pill">{docs.length} مستند</span>
      </header>
      {canEdit && (
        <div className="form-grid">
          <Field label="التصنيف">
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {['مذكرة', 'اتفاقية', 'حكم', 'محضر', 'وكالة', 'مراسلة', 'أخرى'].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
          <Field label="العنوان">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="يُستخدم اسم الملف إن تُرك فارغًا" />
          </Field>
          <label className="btn ghost">
            رفع مستند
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
                      api.post(`/arbitration/${id}/docs`, {
                        category,
                        title: title || file.name,
                        file_key: uploaded.key,
                        file_name: file.name,
                        mime: uploaded.mime,
                        size: uploaded.size,
                      }),
                    'أُضيف المستند.'
                  );
                  setTitle('');
                } catch (err: any) {
                  console.error(err);
                } finally {
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>العنوان</th>
              <th>التصنيف</th>
              <th>التاريخ</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {docs.length === 0 && (
              <tr>
                <td colSpan={4} className="muted center">
                  لا مستندات بعد.
                </td>
              </tr>
            )}
            {docs.map((d: any) => (
              <tr key={d.id}>
                <td>{d.title}</td>
                <td>{d.category}</td>
                <td className="muted small">{fmtDate(d.created_at)}</td>
                <td className="actions">
                  <a className="btn ghost small" href={fileUrl(d.file_key)} target="_blank" rel="noreferrer">
                    عرض
                  </a>
                  {canDelete && (
                    <button
                      className="btn danger small"
                      onClick={() => confirm('حذف المستند؟') && run(() => api.del(`/arbitration/${id}/docs/${d.id}`))}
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
  );
}
