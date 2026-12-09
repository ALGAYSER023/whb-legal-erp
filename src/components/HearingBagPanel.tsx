import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '../lib/api';
import { isNativeApp } from '../lib/connection';
import { useAuth } from '../lib/auth';

/**
 * حقيبة الجلسة على سطح المكتب: قرار الجلسة السابقة (يُجلب تلقائيًا)،
 * التزامات المكتب والخصم، تعليمات مدير المكتب، مهام المحامي المكلف،
 * وصندوق التنبيهات المسبقة مع تذكير الموكل عبر واتساب أو بوابة SMS.
 */
type Bag = {
  id: string;
  case_id: string;
  case_number: string;
  subject?: string | null;
  court?: string | null;
  circuit_name?: string | null;
  date: string;
  time?: string | null;
  status?: string | null;
  prev_decision?: string | null;
  office_commitments?: string | null;
  opponent_commitments?: string | null;
  manager_instructions?: string | null;
  assigned_lawyer_id?: string | null;
  lawyer_name?: string | null;
  client_name?: string | null;
  tasks?: { id: string; title: string; due?: string | null; priority?: string | null; general?: boolean }[];
};

type Reminder = {
  id: string;
  title: string;
  body: string;
  hearing_date?: string | null;
  case_number?: string | null;
  created_at: string;
  read_at?: string | null;
  days_before?: number;
};

const emptyForm = (bag: Bag) => ({
  prev_decision: bag.prev_decision || '',
  office_commitments: bag.office_commitments || '',
  opponent_commitments: bag.opponent_commitments || '',
  manager_instructions: bag.manager_instructions || '',
});

export default function HearingBagPanel({ onChanged }: { onChanged?: () => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canRemind = user?.role === 'admin' || user?.role === 'clerk';
  const [bags, setBags] = useState<Bag[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [unread, setUnread] = useState(0);
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    api
      .get('/hearing-bags?days=30')
      .then((res) => setBags(res.items || []))
      .catch((e) => setError(e.message));
    api
      .get('/hearing-reminders')
      .then((res) => {
        setReminders(res.items || []);
        setUnread(Number(res.unread) || 0);
      })
      .catch(() => {});
    api
      .get('/settings')
      .then((res) => setSmsEnabled(Boolean(res.sms_enabled && res.sms_url)))
      .catch(() => {});
  }, []);

  useEffect(load, [load]);

  const runEngine = async () => {
    setBusy('engine');
    setError('');
    setMessage('');
    try {
      const res = await api.post('/hearing-reminders/run');
      setMessage(
        `فُحصت ${res.checked || 0} جلسة: ${res.created || 0} تنبيهًا جديدًا، ${res.client_sent || 0} تذكير موكل` +
          (res.client_failed ? `، تعذر ${res.client_failed}` : '')
      );
      load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const markRead = async (id: string) => {
    try {
      await api.post(`/hearing-reminders/${id}/read`);
      setReminders((list) => list.map((r) => (r.id === id ? { ...r, read_at: new Date().toISOString() } : r)));
      setUnread((n) => Math.max(0, n - 1));
    } catch {
      /* لا نُفشل الصفحة بسبب تعليم التنبيه */
    }
  };

  return (
    <section className="card bag-panel">
      <header className="module-head">
        <h3>حقيبة الجلسة والتنبيهات المسبقة</h3>
        <div className="module-tools">
          {unread > 0 && <span className="pill warn">{unread} تنبيه غير مقروء</span>}
          {isAdmin && (
            <button
              type="button"
              className="btn ghost small"
              onClick={runEngine}
              disabled={busy === 'engine'}
            >
              {busy === 'engine' ? 'جارٍ الفحص…' : 'فحص التنبيهات الآن'}
            </button>
          )}
          <button type="button" className="btn ghost small" onClick={load}>
            تحديث
          </button>
        </div>
      </header>
      <p className="muted small">
        تُجهَّز الحقيبة قبل الجلسة: قرار الجلسة السابقة يُجلب من آخر جلسة في القضية، وتُكتب التزامات المكتب والخصم
        وتعليمات المدير، وتظهر مهام المحامي المكلف. يرسل الخادم تنبيهًا تلقائيًا قبل الجلسة بثلاثة أو أربعة أيام
        (حسب الإعدادات) للمدير والمحامي المكلف.
      </p>

      {message && <div className="ok">{message}</div>}
      {error && <div className="alert">{error}</div>}

      {reminders.length > 0 && (
        <div className="reminder-inbox">
          <h4>تنبيهاتي</h4>
          <ul className="list">
            {reminders.slice(0, 8).map((r) => (
              <li key={r.id} className={r.read_at ? '' : 'unread'}>
                <div>
                  <strong>{r.title}</strong>
                  <span className="muted small">
                    {r.hearing_date ? ` · جلسة ${fmtDate(r.hearing_date)}` : ''}
                    {r.case_number ? ` · قضية ${r.case_number}` : ''}
                  </span>
                </div>
                {!r.read_at ? (
                  <button type="button" className="btn ghost small" onClick={() => markRead(r.id)}>
                    تم الاطلاع
                  </button>
                ) : (
                  <span className="pill">مقروء</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {bags.length === 0 && <p className="muted">لا توجد جلسات قادمة خلال 30 يومًا.</p>}

      <div className="bag-list">
        {bags.map((bag) => (
          <BagCard
            key={bag.id}
            bag={bag}
            isAdmin={Boolean(isAdmin)}
            canRemind={Boolean(canRemind)}
            smsEnabled={smsEnabled}
            onChanged={() => {
              load();
              onChanged?.();
            }}
            onMessage={setMessage}
            onError={setError}
          />
        ))}
      </div>
    </section>
  );
}

function BagCard({
  bag,
  isAdmin,
  canRemind,
  smsEnabled,
  onChanged,
  onMessage,
  onError,
}: {
  bag: Bag;
  isAdmin: boolean;
  canRemind: boolean;
  smsEnabled: boolean;
  onChanged: () => void;
  onMessage: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [form, setForm] = useState(() => emptyForm(bag));
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setForm(emptyForm(bag));
  }, [bag]);

  const set = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    setBusy('save');
    onError('');
    try {
      await api.patch(`/hearing-bags/${bag.id}`, form);
      onMessage(`حُفظت حقيبة جلسة ${bag.case_number}.`);
      onChanged();
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy('');
    }
  };

  const remind = async (channel: 'whatsapp' | 'sms') => {
    /* في تطبيق الجوال لا نفتح نافذة about:blank: أندرويد يرسلها إلى المتصفح
       على صفحة بيضاء. نفتح رابط واتساب نفسه بعد تجهيز الرسالة. */
    const native = isNativeApp();
    const win = channel === 'whatsapp' && !native ? window.open('', '_blank') : null;
    if (win) {
      try {
        win.document.title = 'جارٍ فتح واتساب…';
        win.document.body.innerHTML =
          '<p style="font-family:sans-serif;padding:2rem;text-align:center">جارٍ فتح واتساب…</p>';
      } catch {
        /* نافذة لا تقبل الكتابة — تُترك حتى التنقل */
      }
    }
    setBusy(channel);
    onError('');
    try {
      const res = await api.post(`/hearings/${bag.id}/client-reminder`, { channel });
      if (channel === 'whatsapp') {
        if (!res.url) win?.close();
        else if (win) win.location.href = res.url;
        else window.open(res.url, '_blank', 'noopener');
        onMessage(`أُعدّ تذكير واتساب للموكل (${res.phone}) وسُجّل في سجل القضية.`);
      } else {
        onMessage(`أُرسل تذكير الموكل عبر بوابة SMS إلى ${res.phone} وسُجّل في السجل.`);
      }
      onChanged();
    } catch (e: any) {
      win?.close();
      onError(e.message);
    } finally {
      setBusy('');
    }
  };

  const daysLeft = (() => {
    const diff = Math.ceil(
      (new Date(`${String(bag.date).slice(0, 10)}T00:00:00Z`).getTime() -
        new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime()) /
        864e5
    );
    return Number.isFinite(diff) ? diff : null;
  })();

  return (
    <div className={`bag-card${open ? ' open' : ''}`}>
      <header className="bag-head">
        <button type="button" className="bag-toggle" onClick={() => setOpen((v) => !v)}>
          <strong>
            {bag.case_number} — {bag.subject || 'بدون موضوع'}
          </strong>
          <span className="muted small">
            {fmtDate(bag.date)}
            {bag.time ? ` · ${bag.time}` : ''} · {bag.court || 'المحكمة'}
            {bag.lawyer_name ? ` · ${bag.lawyer_name}` : ''}
            {daysLeft !== null ? ` · بعد ${daysLeft} يوم` : ''}
          </span>
        </button>
        <span className="pill">{bag.status || 'مجدولة'}</span>
      </header>

      {open && (
        <div className="stack bag-body">
          <div className="form-grid">
            <label className="span-2">
              قرار الجلسة السابقة (يُجلب تلقائيًا — يمكن تعديله)
              <textarea rows={2} value={form.prev_decision} onChange={(e) => set('prev_decision', e.target.value)} />
            </label>
            <label className="span-2">
              التزامات المكتب في هذه الجلسة
              <textarea
                rows={2}
                value={form.office_commitments}
                onChange={(e) => set('office_commitments', e.target.value)}
                placeholder="مثال: تقديم مذكرة الرد، إحضار شاهد، سداد الرسوم…"
              />
            </label>
            <label className="span-2">
              التزامات الخصم
              <textarea
                rows={2}
                value={form.opponent_commitments}
                onChange={(e) => set('opponent_commitments', e.target.value)}
                placeholder="ما التزم به الخصم في الجلسة السابقة أو مذكرة الرد"
              />
            </label>
            <label className="span-2">
              تعليمات مدير المكتب {!isAdmin && <span className="muted small">(للمدير فقط)</span>}
              <textarea
                rows={2}
                value={form.manager_instructions}
                onChange={(e) => set('manager_instructions', e.target.value)}
                disabled={!isAdmin}
                placeholder="توجيهات المدير للمحامي المكلف قبل الجلسة"
              />
            </label>
          </div>

          <div className="bag-tasks">
            <h4>مهام المحامي المكلف ({bag.tasks?.length || 0})</h4>
            {(bag.tasks?.length || 0) === 0 ? (
              <p className="muted small">لا مهام مفتوحة مرتبطة بهذه القضية.</p>
            ) : (
              <ul className="list">
                {bag.tasks!.map((t) => (
                  <li key={t.id}>
                    <div>
                      <strong>{t.title}</strong>
                      <span className="muted small">
                        {t.general ? ' · مهمة عامة' : ''}
                        {t.due ? ` · استحقاق ${fmtDate(t.due)}` : ''}
                      </span>
                    </div>
                    <span className={`pill${t.priority === 'عاجل' ? ' danger' : t.priority === 'مهم' ? ' warn' : ''}`}>
                      {t.priority || 'عادي'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <footer className="modal-foot wrap">
            <button type="button" className="btn primary small" onClick={save} disabled={busy === 'save'}>
              {busy === 'save' ? 'جارٍ الحفظ…' : 'حفظ الحقيبة'}
            </button>
            {canRemind && (
              <>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => remind('whatsapp')}
                  disabled={busy === 'whatsapp'}
                >
                  {busy === 'whatsapp' ? 'جارٍ التجهيز…' : 'إرسال تذكير واتساب للموكل'}
                </button>
                {smsEnabled && (
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => remind('sms')}
                    disabled={busy === 'sms'}
                  >
                    {busy === 'sms' ? 'جارٍ الإرسال…' : 'إرسال تذكير SMS'}
                  </button>
                )}
              </>
            )}
          </footer>
          <p className="muted small">
            يُسجَّل كل تذكير للموكل في سجل القضية وسجل التدقيق مع نص الرسالة ورقم الهاتف.
          </p>
        </div>
      )}
    </div>
  );
}
