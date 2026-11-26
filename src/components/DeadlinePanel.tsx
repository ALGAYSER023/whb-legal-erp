import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtDate } from '../lib/api';
import { DEADLINE_KINDS } from '../../shared/modules.js';
import { useAuth } from '../lib/auth';

type Row = {
  id: string;
  case_id: string;
  kind: string;
  basis?: string | null;
  start_date: string;
  days: number;
  due_date: string;
  status: string;
  notes?: string | null;
  case_number?: string | null;
  subject?: string | null;
  days_left: number | null;
  state: string;
};

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const STATE_CLASS: Record<string, string> = {
  متأخرة: 'danger',
  قريبة: 'warn',
  سارية: 'ok',
  منتهية: 'muted',
};

export default function DeadlinePanel({
  caseId,
  compact,
  title = 'حاسبة المهل النظامية ومواعيد الطعون',
}: {
  caseId?: string;
  compact?: boolean;
  title?: string;
}) {
  const { perms } = useAuth();
  const canEdit = perms?.canEdit !== false;
  const [rows, setRows] = useState<Row[]>([]);
  const [cases, setCases] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    case_id: caseId || '',
    kind: DEADLINE_KINDS[0].kind,
    start_date: new Date().toISOString().slice(0, 10),
    days: String(DEADLINE_KINDS[0].days),
    notes: '',
  });

  const load = useCallback(() => {
    api
      .get('/deadlines')
      .then((r) => setRows(r.items || []))
      .catch((e) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    if (caseId) return;
    api
      .get('/cases?limit=500')
      .then((r) => setCases(r.items || []))
      .catch(() => {});
  }, [caseId]);

  useEffect(() => {
    if (caseId) setForm((f) => ({ ...f, case_id: caseId }));
  }, [caseId]);

  const picked = DEADLINE_KINDS.find((k) => k.kind === form.kind);
  const due = useMemo(() => addDays(form.start_date, Math.max(1, Number(form.days) || 1)), [form.start_date, form.days]);
  const visible = caseId ? rows.filter((r) => r.case_id === caseId) : rows;
  const alerts = visible.filter((r) => r.status !== 'منتهية' && (r.state === 'متأخرة' || r.state === 'قريبة'));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await api.post('/deadlines', {
        case_id: form.case_id,
        kind: form.kind,
        basis: picked?.basis || '',
        start_date: form.start_date,
        days: Number(form.days) || 15,
        notes: form.notes,
      });
      setMessage(`سُجّلت المهلة — آخر موعد ${fmtDate(res.due_date)}.`);
      setOpen(false);
      setForm((f) => ({ ...f, notes: '' }));
      load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const close = async (id: string) => {
    try {
      await api.patch(`/deadlines/${id}`, { status: 'منتهية' });
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const remove = async (id: string) => {
    if (!confirm('حذف هذه المهلة؟')) return;
    try {
      await api.del(`/deadlines/${id}`);
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <section className="card">
      <header className="module-head">
        <h3>{title}</h3>
        <div className="module-tools">
          {!compact && canEdit && (
            <button className="btn primary small" onClick={() => setOpen((v) => !v)}>
              {open ? 'إغلاق الحاسبة' : '+ مهلة / طعن'}
            </button>
          )}
        </div>
      </header>

      {error && <div className="alert">{error}</div>}
      {message && <div className="ok">{message}</div>}

      <div className="deadline-note">
        ⚠ المدد المعروضة (استئناف 15 يومًا، نقض 30 يومًا، ...) <b>افتراضية استرشادية وقابلة للتعديل</b>،
        وليست مرجعًا قانونيًا ملزمًا — تحقّق دائمًا من النص القانوني النافذ وتاريخ التبليغ الفعلي قبل رفع الطعن.
      </div>

      {alerts.length > 0 && (
        <div className="deadline-alerts">
          {alerts.map((r) => (
            <div key={r.id} className={`deadline-alert ${r.state === 'متأخرة' ? 'late' : 'soon'}`}>
              <strong>{r.kind}</strong>
              <span>
                {r.case_number ? `قضية ${r.case_number} — ` : ''}
                {r.subject || ''}
              </span>
              <span>
                آخر موعد {fmtDate(r.due_date)} ·{' '}
                {r.days_left === null
                  ? 'غير محدد'
                  : r.days_left < 0
                    ? `تأخرت ${Math.abs(r.days_left)} يومًا`
                    : `باقٍ ${r.days_left} يومًا`}
              </span>
            </div>
          ))}
        </div>
      )}

      {open && !compact && (
        <form className="deadline-calc" onSubmit={submit}>
          <div className="form-grid">
            <label>
              القضية
              {caseId ? (
                <input value={cases.find((c) => c.id === caseId)?.case_number || 'القضية الحالية'} readOnly />
              ) : (
                <select value={form.case_id} onChange={(e) => setForm({ ...form, case_id: e.target.value })} required>
                  <option value="">— اختر القضية —</option>
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.case_number} — {c.subject}
                    </option>
                  ))}
                </select>
              )}
            </label>
            <label>
              نوع المهلة / الطعن
              <select
                value={form.kind}
                onChange={(e) => {
                  const kind = DEADLINE_KINDS.find((k) => k.kind === e.target.value);
                  setForm({ ...form, kind: e.target.value, days: String(kind?.days || form.days) });
                }}
              >
                {DEADLINE_KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.kind} ({k.days} يومًا)
                  </option>
                ))}
              </select>
            </label>
            <label>
              تاريخ البدء (تاريخ الحكم / التبليغ)
              <input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
            </label>
            <label>
              عدد الأيام
              <input
                type="number"
                min={1}
                value={form.days}
                onChange={(e) => setForm({ ...form, days: e.target.value })}
              />
            </label>
            <label className="span-2">
              ملاحظات
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>
          </div>
          <p className="deadline-result">
            آخر موعد: <strong>{fmtDate(due)}</strong>
            {picked?.basis ? <span className="muted small"> — {picked.basis}</span> : null}
          </p>
          <div className="modal-foot">
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              إلغاء
            </button>
            <button className="btn primary" disabled={saving}>
              {saving ? 'جارٍ الحفظ…' : 'حفظ المهلة'}
            </button>
          </div>
        </form>
      )}

      {!compact && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>القضية</th>
                <th>المهلة</th>
                <th>تاريخ البدء</th>
                <th>الأيام</th>
                <th>آخر موعد</th>
                <th>المتبقي</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted center">
                    لا توجد مهل مسجّلة بعد.
                  </td>
                </tr>
              )}
              {visible.map((r) => (
                <tr key={r.id}>
                  <td>{r.case_number || '—'}</td>
                  <td>{r.kind}</td>
                  <td>{fmtDate(r.start_date)}</td>
                  <td>{r.days}</td>
                  <td>{fmtDate(r.due_date)}</td>
                  <td>
                    <span className={`pill ${STATE_CLASS[r.state] === 'muted' ? '' : STATE_CLASS[r.state]}`}>
                      {r.state === 'منتهية'
                        ? 'منتهية'
                        : r.days_left === null
                          ? '—'
                          : r.days_left < 0
                            ? `متأخرة ${Math.abs(r.days_left)} ي`
                            : `${r.days_left} يوم`}
                    </span>
                  </td>
                  <td className="actions">
                    {canEdit && r.status !== 'منتهية' && (
                      <button className="btn ghost small" onClick={() => close(r.id)}>
                        إنجاز
                      </button>
                    )}
                    {perms?.canDelete && (
                      <button className="btn danger small" onClick={() => remove(r.id)}>
                        حذف
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
