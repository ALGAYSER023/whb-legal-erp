import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, printUrl } from '../lib/api';
import MobileSessionTools from './MobileSessionTools';

/**
 * أمانة سر جلسات التركات على الجوال: طباعة المحضر الورقي بعدد صفحات، رفع
 * المحضر الموقّع بالكاميرا لقفله، ورفع مستندات الجلسة دفعة واحدة مع تحديد
 * الطرف المقدِّم (الطرف الأول / الطرف الثاني / أحد الورثة).
 * تستخدم جلسة المكتب نفسها، فلا تحتاج أي إعداد إضافي على الهاتف.
 */
export default function MobileEstatesSecretariat() {
  const [cases, setCases] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [pages, setPages] = useState(3);
  const [form, setForm] = useState({ session_id: '', presented_by: 'الطرف الأول', heir_id: '', doc_type: 'بصيرة' });

  const flash = (msg: string) => {
    setNotice(msg);
    setError('');
    window.setTimeout(() => setNotice(''), 5000);
  };

  const loadCases = useCallback(async () => {
    try {
      const res = await api.get('/est/cases');
      setCases(res.cases || []);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  const openCase = async (c: any) => {
    setSelected(c);
    setData(null);
    try {
      setData(await api.get(`/est/cases/${c.id}`));
    } catch (e: any) {
      setError(e.message);
    }
  };

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const reload = async (id: string) => {
    try {
      setData(await api.get(`/est/cases/${id}`));
    } catch {
      /* يبقى العرض السابق */
    }
  };

  const archive = async (session: any, file?: File) => {
    if (!file || !selected) return;
    setBusy(true);
    try {
      const up = await api.upload(file);
      await api.post(`/est/cases/${selected.id}/sessions/${session.id}/archive`, {
        file_key: up.key,
        file_name: file.name,
      });
      await reload(selected.id);
      flash(`أُرشف محضر ${session.minute_no} وقُفل للقراءة فقط — يمكن الآن جدولة الجلسة التالية.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!selected) {
    return (
      <section className="card arb-mobile">
        <header className="module-head">
          <h3>أمانة سر جلسات التركات</h3>
          <span className="pill">{cases.length}</span>
        </header>
        {error && <div className="alert">{error}</div>}
        <ul className="list">
          {cases.length === 0 && <p className="muted small">لا ملفات تركات متاحة لهذا الحساب.</p>}
          {cases.map((c) => (
            <li key={c.id}>
              <button className="arb-mobile-case" onClick={() => openCase(c)}>
                <div>
                  <strong dir="ltr">{c.case_no}</strong>
                  <span className="muted"> {c.deceased_name}</span>
                  <small className="muted">{c.sessions_count || 0} جلسة · {c.status}</small>
                </div>
                <span className="pill">فتح</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  const sessions = data?.sessions || [];
  const heirs = data?.heirs || [];
  const openSessions = sessions.filter((s: any) => s.status !== 'archived_locked');

  return (
    <section className="card arb-mobile">
      <header className="module-head">
        <button className="btn ghost small" onClick={() => { setSelected(null); setData(null); }}>
          ← كل التركات
        </button>
        <span className="pill">{selected.status}</span>
      </header>
      <h4 dir="ltr">{selected.case_no}</h4>
      <p className="muted small">{selected.deceased_name}</p>
      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}
      {!data && <p className="muted small">جارٍ التحميل…</p>}

      {data && (
        <MobileSessionTools
          sessions={sessions}
          pages={pages}
          onPagesChange={setPages}
          printHref={(s) => printUrl(`/est/cases/${selected.id}/print/minutes?session=${s.id}&pages=${pages}`)}
          dateText={(s) => fmtDate(s.session_date)}
          emptyText="لا جلسات — تُنشأ من نسخة المكتب."
          signedLabel="عرض الموقّع"
          renderSessionFooter={(s) =>
            s.status !== 'archived_locked' ? (
              <label className="btn ghost small arb-camera">
                📷 تصوير المحضر الموقّع وأرشفته
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden-input"
                  disabled={busy}
                  onChange={(e) => archive(s, e.target.files?.[0])}
                />
              </label>
            ) : null
          }
          documents={
            openSessions.length > 0
              ? {
                  title: 'رفع مستندات مقدَّمة في الجلسة',
                  endpoint: `/est/cases/${selected.id}/exhibits`,
                  submitLabel: (count) => `أرشفة ${count || ''} مستند`,
                  canSubmit:
                    Boolean(form.session_id) &&
                    (form.presented_by !== 'أحد الورثة' || Boolean(form.heir_id)),
                  fields: (
                    <>
                      <label>
                        الجلسة
                        <select value={form.session_id} onChange={(e) => setForm({ ...form, session_id: e.target.value })}>
                          <option value="">— اختر —</option>
                          {openSessions.map((s: any) => (
                            <option key={s.id} value={s.id}>{s.minute_no}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        الطرف المقدِّم
                        <select value={form.presented_by} onChange={(e) => setForm({ ...form, presented_by: e.target.value })}>
                          <option value="الطرف الأول">الطرف الأول</option>
                          <option value="الطرف الثاني">الطرف الثاني</option>
                          <option value="أحد الورثة">أحد الورثة</option>
                        </select>
                      </label>
                      {form.presented_by === 'أحد الورثة' && (
                        <label>
                          الوارث
                          <select value={form.heir_id} onChange={(e) => setForm({ ...form, heir_id: e.target.value })}>
                            <option value="">— اختر —</option>
                            {heirs.map((h: any) => (
                              <option key={h.id} value={h.id}>H{h.heir_seq} — {h.name}</option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  ),
                  buildBody: (items) => ({
                    session_id: form.session_id,
                    heir_id: form.presented_by === 'أحد الورثة' ? form.heir_id : '',
                    presented_by: form.presented_by === 'أحد الورثة' ? '' : form.presented_by,
                    doc_type: form.doc_type,
                    items,
                  }),
                  onDone: async (count) => {
                    await reload(selected.id);
                    setForm({ session_id: '', heir_id: '', presented_by: 'الطرف الأول', doc_type: 'بصيرة' });
                    flash(count > 1 ? `أُرشف ${count} مستندات بالتسلسل في الجلسة.` : 'أُرشف المستند في الجلسة.');
                  },
                  onError: setError,
                }
              : undefined
          }
        />
      )}
    </section>
  );
}
