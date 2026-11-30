import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtDate } from '../lib/api';
import { getDeviceToken, getServerUrl } from '../lib/connection';

/**
 * العرائض والمذكرات — محرّر بسيط ثم طباعة على A4 بترويسة المكتب.
 * الترويسة (الاسم/الشعار/العنوان/الهاتف/التذييل) تُقرأ من إعدادات المكتب في الخادم،
 * فما يكتبه السكرتير هنا يخرج جاهزًا على ورق المكتب بلا أي تنسيق يدوي.
 */

const KINDS = ['عريضة دعوى', 'مذكرة دفاع', 'إنذار قانوني', 'طلب/التماس', 'مراسلة', 'أخرى'];
const STATUSES = ['مسودة', 'معتمدة'];

type DraftForm = {
  id?: string;
  kind: string;
  case_id: string;
  title: string;
  body: string;
  status: string;
};

const EMPTY: DraftForm = { kind: KINDS[0], case_id: '', title: '', body: '', status: 'مسودة' };

function printUrl(id: string) {
  const base = getServerUrl() ? `${getServerUrl()}/api` : '/api';
  const token = getDeviceToken();
  return `${base}/drafts/${id}/print${token ? `?access_token=${encodeURIComponent(token)}` : ''}`;
}

function templateFor(kind: string, c: any) {
  const court = c?.court || '…………';
  const client = c?.client_name || '…………';
  const opponent = c?.opponent_name || '…………';
  const number = c?.case_number || '…………';
  const subject = c?.case_subject || c?.subject || '…………';
  if (kind === 'مذكرة دفاع') {
    return `إلى: محكمة ${court}
في القضية رقم: ${number} — ${client} ضد ${opponent}

الموضوع: مذكرة دفاع

أولًا: الوقائع
…………

ثانيًا: دفاعنا القانوني
…………

ثالثًا: الطلبات
1- …………
2- …………

وتفضلوا بقبول فائق الاحترام.`;
  }
  if (kind === 'إنذار قانوني') {
    return `الموجه إلى: ${opponent}
بخصوص: ${subject}

الموضوع: إنذار قانوني

بموجب هذا الإنذار الرسمي، ننبهكم إلى …………
وعليه، نطلب منكم ………… خلال مدة ………… من تاريخ استلامكم هذا الإنذار، وإلا سنضطر لاتخاذ كافة الإجراءات القانونية.

وتفضلوا بقبول فائق الاحترام.`;
  }
  if (kind === 'طلب/التماس') {
    return `إلى: محكمة ${court}
في القضية رقم: ${number}

الموضوع: طلب/التماس

نتقدم إلى عدالتكم بطلب …………

لذلك نلتمس من عدالتكم …………

وتفضلوا بقبول فائق الاحترام.`;
  }
  if (kind === 'مراسلة') {
    return `إلى: …………
تحية طيبة وبعد،

الموضوع: ${subject}

…………

وتفضلوا بقبول فائق الاحترام.`;
  }
  return `إلى: محكمة ${court}

المدعي: ${client}
المدعى عليه: ${opponent}

الموضوع: ${subject}

الوقائع:
…………

الطلبات:
1- …………
2- …………

الأسانيد القانونية:
…………

المرفقات:
1- …………`;
}

export default function DraftsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [cases, setCases] = useState<any[]>([]);
  const [form, setForm] = useState<DraftForm>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const load = useCallback(async () => {
    const [drafts, caseList] = await Promise.all([
      api.get('/drafts'),
      api.get('/cases?limit=500').catch(() => ({ items: [] })),
    ]);
    setItems(drafts.items || []);
    setCases(caseList.items || []);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const selectedCase = useMemo(
    () => cases.find((c) => c.id === form.case_id),
    [cases, form.case_id]
  );

  const reset = () => {
    setForm(EMPTY);
    setSaved('');
    setError('');
  };

  const save = async () => {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      if (!form.title.trim()) throw new Error('اكتب عنوان المستند أولًا');
      const payload = {
        kind: form.kind,
        case_id: form.case_id || null,
        title: form.title.trim(),
        body: form.body,
        status: form.status,
      };
      if (form.id) await api.put(`/drafts/${form.id}`, payload);
      else {
        const created = await api.post('/drafts', payload);
        setForm((f) => ({ ...f, id: created.item?.id }));
      }
      await load();
      setSaved(form.id ? 'حُفظ التعديل.' : 'حُفظ المستند وأصبح جاهزًا للطباعة بترويسة المكتب.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (row: any) => {
    setForm({
      id: row.id,
      kind: row.kind || KINDS[0],
      case_id: row.case_id || '',
      title: row.title || '',
      body: row.body || '',
      status: row.status || 'مسودة',
    });
    setSaved('');
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const remove = async (row: any) => {
    if (!window.confirm(`حذف «${row.title}» نهائيًا؟`)) return;
    try {
      await api.del(`/drafts/${row.id}`);
      if (form.id === row.id) reset();
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="drafts-page">
      <div className="card">
        <header className="module-head">
          <div>
            <h3>{form.id ? 'تحرير مستند' : 'مستند جديد'}</h3>
            <p className="muted small">
              اكتب العريضة أو المذكرة، ثم اطبعها — تخرج تلقائيًا على ترويسة المكتب مع بيانات القضية.
            </p>
          </div>
          {form.id && (
            <button className="btn ghost small" onClick={reset}>
              مستند جديد
            </button>
          )}
        </header>

        {error && <div className="alert">{error}</div>}
        {saved && <div className="ok">{saved}</div>}

        <div className="form-grid">
          <label>
            نوع المستند
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            القضية (اختياري)
            <select
              value={form.case_id}
              onChange={(e) => {
                const c = cases.find((x) => x.id === e.target.value);
                setForm({
                  ...form,
                  case_id: e.target.value,
                  title: form.title || (c ? `${form.kind} — ${c.client_name || c.case_number || ''}` : form.title),
                });
              }}
            >
              <option value="">— بلا قضية —</option>
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.case_number} — {c.client_name || c.subject || 'قضية'}
                </option>
              ))}
            </select>
          </label>
          <label className="span-2">
            العنوان
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="مثال: مذكرة دفاع في الدعوى رقم …"
            />
          </label>
          <label className="span-2">
            المتن
            <textarea
              className="draft-body"
              rows={16}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="اكتب هنا، واترك سطرًا فارغًا بين الفقرات…"
            />
          </label>
        </div>

        <footer className="modal-foot drafts-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              setForm({ ...form, body: templateFor(form.kind, selectedCase) })
            }
            title="يُدرج هيكلًا جاهزًا مع بيانات القضية"
          >
            إدراج قالب {form.kind}
          </button>
          <select
            value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value })}
            aria-label="حالة المستند"
          >
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>
            {busy ? 'جارٍ الحفظ…' : form.id ? 'حفظ التعديل' : 'حفظ المستند'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!form.id}
            onClick={() => form.id && window.open(printUrl(form.id), '_blank', 'noopener')}
            title={form.id ? 'طباعة بترويسة المكتب' : 'احفظ المستند أولًا'}
          >
            معاينة وطباعة
          </button>
        </footer>
      </div>

      <div className="card">
        <header className="module-head">
          <h3>المستندات المحرَّرة</h3>
          <span className="muted small">{items.length} مستند</span>
        </header>
        {items.length === 0 ? (
          <p className="muted">لا توجد عرائض أو مذكرات بعد. اكتب أول مستند أعلاه.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>العنوان</th>
                  <th>النوع</th>
                  <th>القضية</th>
                  <th>الحالة</th>
                  <th>آخر تعديل</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <td>{row.title}</td>
                    <td>{row.kind}</td>
                    <td>{row.case_number || row.client_name || '—'}</td>
                    <td>
                      <span className={`pill${row.status === 'معتمدة' ? ' ok' : ''}`}>{row.status}</span>
                    </td>
                    <td>{fmtDate(row.updated_at)}</td>
                    <td className="row-actions">
                      <button className="btn ghost small" onClick={() => edit(row)}>
                        تحرير
                      </button>
                      <button
                        className="btn ghost small"
                        onClick={() => window.open(printUrl(row.id), '_blank', 'noopener')}
                      >
                        طباعة
                      </button>
                      <button className="btn ghost small danger" onClick={() => remove(row)}>
                        حذف
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
