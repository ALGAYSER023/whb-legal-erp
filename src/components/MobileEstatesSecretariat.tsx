import { useCallback, useEffect, useState } from 'react';
import { api, fileUrl, fmtDate, printUrl } from '../lib/api';
import { MINUTE_PAGE_OPTIONS } from '../../shared/minute-pages.js';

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
  const [files, setFiles] = useState<File[]>([]);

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

  const addDocs = async () => {
    if (!selected || !form.session_id || files.length === 0) return;
    setBusy(true);
    try {
      const items = [];
      for (const file of files) {
        const up = await api.upload(file);
        items.push({
          title: file.name.replace(/\.[^.]+$/, '') || 'مستند',
          file_key: up.key,
          file_name: file.name,
          mime: up.mime,
          size: up.size,
        });
      }
      await api.post(`/est/cases/${selected.id}/exhibits`, {
        session_id: form.session_id,
        heir_id: form.presented_by === 'أحد الورثة' ? form.heir_id : '',
        presented_by: form.presented_by === 'أحد الورثة' ? '' : form.presented_by,
        doc_type: form.doc_type,
        items,
      });
      await reload(selected.id);
      setFiles([]);
      flash(items.length > 1 ? `أُرشف ${items.length} مستندات بالتسلسل في الجلسة.` : 'أُرشف المستند في الجلسة.');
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
        <>
          <div className="row-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h5>المحاضر والجلسات ({sessions.length})</h5>
            <label className="small">
              صفحات المحضر{' '}
              <select value={pages} onChange={(e) => setPages(Number(e.target.value))}>
                {MINUTE_PAGE_OPTIONS.map((n: number) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          {sessions.length === 0 && <p className="muted small">لا جلسات — تُنشأ من نسخة المكتب.</p>}
          {sessions.map((s: any) => (
            <div key={s.id} className="arb-mobile-session">
              <div className="module-head">
                <div>
                  <b dir="ltr">{s.minute_no}</b>
                  <div className="muted small">{fmtDate(s.session_date)} — {s.place || '—'}</div>
                </div>
                <span className={`pill ${s.status === 'archived_locked' ? 'ok' : 'warn'}`}>
                  {s.status === 'archived_locked' ? 'مؤرشف' : 'بانتظار الرفع'}
                </span>
              </div>
              <div className="row-actions">
                <a
                  className="btn ghost small"
                  href={printUrl(`/est/cases/${selected.id}/print/minutes?session=${s.id}&pages=${pages}`)}
                  target="_blank"
                  rel="noreferrer"
                >
                  🖨 طباعة المحضر ({pages} صفحات)
                </a>
                {s.minutes_file_key && (
                  <a className="btn ghost small" href={fileUrl(s.minutes_file_key)} target="_blank" rel="noreferrer">
                    عرض الموقّع
                  </a>
                )}
              </div>
              {s.status !== 'archived_locked' && (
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
              )}
            </div>
          ))}

          {openSessions.length > 0 && (
            <div className="arb-mobile-form">
              <h5>رفع مستندات مقدَّمة في الجلسة</h5>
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
              <label className="btn ghost small arb-camera">
                📎 اختيار عدة ملفات (سكانر / PDF / صور)
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  multiple
                  className="hidden-input"
                  onChange={(e) => setFiles(Array.from(e.target.files || []))}
                />
              </label>
              {files.length > 0 && (
                <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }}>
                  {files.map((f, i) => <li key={`${f.name}-${i}`}>{f.name}</li>)}
                </ul>
              )}
              <button
                className="btn primary small"
                disabled={busy || !form.session_id || files.length === 0 || (form.presented_by === 'أحد الورثة' && !form.heir_id)}
                onClick={addDocs}
              >
                {busy ? 'جارٍ الرفع…' : `أرشفة ${files.length || ''} مستند`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
