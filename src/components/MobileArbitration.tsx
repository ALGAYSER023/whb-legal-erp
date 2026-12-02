import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fileUrl, printUrl } from '../lib/api';
import { MINUTE_PAGE_OPTIONS } from '../../shared/minute-pages.js';

/**
 * التحكيم على الجوال: قائمة القضايا، عدّاد المهل، أرشفة المحضر الموقّع
 * بالكاميرا، وإضافة مستندات الأطراف — بنفس واجهات الخادم المعزولة.
 */
const SIDE_LABEL: Record<string, string> = { CL: 'الطرف الأول', RE: 'الطرف الثاني' };

function clock(due?: string | null) {
  if (!due) return null;
  const target = new Date(`${String(due).slice(0, 10)}T23:59:59`).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - Date.now();
  const abs = Math.abs(diff);
  return {
    passed: diff < 0,
    days: Math.floor(abs / 864e5),
    hours: Math.floor((abs % 864e5) / 36e5),
    minutes: Math.floor((abs % 36e5) / 6e4),
  };
}

async function pickAndUpload(file: File) {
  if (file.size > 25 * 1024 * 1024) throw new Error('الحد الأقصى 25 ميجابايت');
  return api.upload(file);
}

export default function MobileArbitration() {
  const [cases, setCases] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [pages, setPages] = useState(3);

  const flash = (m: string) => {
    setNotice(m);
    setError('');
    window.setTimeout(() => setNotice(''), 5000);
  };

  const loadCases = useCallback(async () => {
    try {
      const res = await api.get('/arb/cases');
      setCases(res.cases || []);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  const loadCase = useCallback(async (id: string) => {
    try {
      const res = await api.get(`/arb/cases/${id}`);
      setData(res);
      setError('');
      return res;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  }, []);

  useEffect(() => {
    loadCases();
    const timer = window.setInterval(() => setTick((t) => t + 1), 60000);
    return () => window.clearInterval(timer);
  }, [loadCases]);

  const remaining = useMemo(() => clock(data?.deadline?.due), [data?.deadline?.due, tick]);
  const open = async (c: any) => {
    setSelected(c);
    setData(null);
    await loadCase(c.id);
  };

  const archive = async (session: any, file: File | undefined, decisions: string, tags: string) => {
    if (!file) return flash('صوّر المحضر الموقّع أولًا');
    setBusy(true);
    try {
      const up = await pickAndUpload(file);
      await api.post(`/arb/cases/${selected.id}/sessions/${session.id}/archive`, {
        file_key: up.key,
        file_name: file.name,
        decisions,
        tags,
      });
      await loadCase(selected.id);
      await loadCases();
      flash('أُرشف المحضر وقُفل — يمكن الآن إنشاء الجلسة التالية');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const removeDraft = async (session: any) => {
    if (!window.confirm(`حذف مسودة الجلسة ${session.minute_no}؟ يُسجَّل الحذف في سجل التدقيق.`)) return;
    setBusy(true);
    try {
      await api.del(`/arb/cases/${selected.id}/sessions/${session.id}`);
      await loadCase(selected.id);
      await loadCases();
      flash('حُذفت مسودة الجلسة — يمكنك إنشاء الجلسات من جديد');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card arb-mobile">
      <header className="module-head">
        <h3>قضايا التحكيم</h3>
        <span className="pill">{cases.length}</span>
      </header>
      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}

      {!selected && (
        <ul className="list">
          {cases.length === 0 && <li className="muted">لا توجد قضايا تحكيم مسجلة بعد — تُفتح من نسخة المكتب.</li>}
          {cases.map((c) => (
            <li key={c.id}>
              <button className="arb-mobile-case" onClick={() => open(c)}>
                <div>
                  <strong dir="ltr">{c.case_no}</strong>
                  <span className="muted"> {c.subject}</span>
                  <small className={c.deadline_passed ? 'arb-danger' : 'muted'}>
                    {c.deadline_passed ? `تجاوزت المدة (${c.deadline_due})` : `متبقٍ ${c.days_left} يومًا`}
                  </small>
                </div>
                <span className="pill">{c.status}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <div className="stack-sm">
          <div className="module-head">
            <button className="btn ghost small" onClick={() => { setSelected(null); setData(null); }}>
              ← كل القضايا
            </button>
            <span className="pill">{selected.status}</span>
          </div>
          <h4>
            <span dir="ltr">{selected.case_no}</span> — {selected.subject}
          </h4>
          {!data && <p className="muted small">جارٍ التحميل…</p>}
          {data && (
            <>
              {remaining && (
                <div className={`arb-clock compact${remaining.passed ? ' danger' : ''}`}>
                  <span className="arb-clock-label">مهلة إصدار الحكم</span>
                  <div className="arb-clock-digits" dir="ltr">
                    <span>{remaining.days}<small>يوم</small></span>
                    <span>{String(remaining.hours).padStart(2, '0')}<small>ساعة</small></span>
                    <span>{String(remaining.minutes).padStart(2, '0')}<small>دقيقة</small></span>
                  </div>
                  <span className="arb-clock-note">{remaining.passed ? 'انتهت المدة' : `حتى ${data.deadline.due}`}</span>
                </div>
              )}

              <div className="row-actions">
                <a className="btn ghost small" href={printUrl(`/arb/cases/${selected.id}/print/case`)} target="_blank" rel="noreferrer">
                  🖨 ملف القضية
                </a>
                <a
                  className="btn ghost small"
                  href={printUrl(`/arb/cases/${selected.id}/print/award-final`)}
                  target="_blank"
                  rel="noreferrer"
                >
                  🖨 الحكم
                </a>
              </div>

              <div className="row-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <h5>المحاضر والجلسات ({data.sessions.length})</h5>
                <label className="small">
                  صفحات المحضر{' '}
                  <select value={pages} onChange={(e) => setPages(Number(e.target.value))}>
                    {MINUTE_PAGE_OPTIONS.map((n: number) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </label>
              </div>
              {data.sessions.length === 0 && <p className="muted small">لا جلسات — تُنشأ من نسخة المكتب.</p>}
              {data.sessions.map((s: any) => (
                <div key={s.id} className="arb-mobile-session">
                  <div className="module-head">
                    <div>
                      <b dir="ltr">{s.minute_no}</b>
                      <div className="muted small">{s.session_date} — {s.place || '—'}</div>
                    </div>
                    <span className={`pill ${s.status === 'archived_locked' ? 'ok' : 'warn'}`}>
                      {s.status === 'archived_locked' ? 'مؤرشف' : 'بانتظار الرفع'}
                    </span>
                  </div>
                  <div className="row-actions">
                    <a
                      className="btn ghost small"
                      href={printUrl(`/arb/cases/${selected.id}/print/minutes?session=${s.id}&pages=${pages}`)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      🖨 طباعة المحضر ({pages} صفحات)
                    </a>
                    {s.status === 'archived_locked' && s.minutes_file_key && (
                      <a className="btn ghost small" href={fileUrl(s.minutes_file_key)} target="_blank" rel="noreferrer">
                        عرض المحضر الموقّع
                      </a>
                    )}
                  </div>
                  {s.status === 'archived_locked' ? null : (
                    <div className="stack-sm">
                      <UploadMinutes disabled={busy} onArchive={(file, decisions, tags) => archive(s, file, decisions, tags)} />
                      <button className="btn danger small" disabled={busy} onClick={() => removeDraft(s)}>
                        🗑 حذف المسودة
                      </button>
                    </div>
                  )}
                </div>
              ))}

              <h5>حوافظ المستندات ({data.exhibits.length})</h5>
              <ul className="arb-mobile-exhibits">
                {data.exhibits.map((x: any) => (
                  <li key={x.id}>
                    <div>
                      <b dir="ltr">{x.ref_code}</b>
                      <span> {x.title}</span>
                      <small className="muted"> {SIDE_LABEL[x.side]} — جلسة {x.session_seq}</small>
                    </div>
                    {x.file_key && (
                      <a className="btn ghost small" href={fileUrl(x.file_key)} target="_blank" rel="noreferrer">
                        عرض
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              {data.sessions.length > 0 && (
                <MobileExhibitForm
                  data={data}
                  caseId={selected.id}
                  onDone={async (msg) => {
                    await loadCase(selected.id);
                    await loadCases();
                    flash(msg);
                  }}
                  onError={setError}
                />
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function UploadMinutes({
  disabled,
  onArchive,
}: {
  disabled: boolean;
  onArchive: (file: File | undefined, decisions: string, tags: string) => void;
}) {
  const [decisions, setDecisions] = useState('');
  const [tags, setTags] = useState('');
  const [file, setFile] = useState<File | undefined>();
  return (
    <div className="stack-sm">
      <label>
        ملخص قرارات الجلسة
        <textarea rows={2} value={decisions} onChange={(e) => setDecisions(e.target.value)} />
      </label>
      <label>
        وسوم البحث
        <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="خبرة، شاهد، تأجيل…" />
      </label>
      <label className="btn ghost small arb-camera">
        📷 تصوير المحضر الموقّع
        <input
          type="file"
          accept="image/*,application/pdf"
          capture="environment"
          className="hidden-input"
          onChange={(e) => setFile(e.target.files?.[0])}
        />
      </label>
      {file && <span className="small">✓ {file.name}</span>}
      <button className="btn primary small" disabled={disabled || !file} onClick={() => onArchive(file, decisions, tags)}>
        رفع وأرشفة وقفل المحضر
      </button>
    </div>
  );
}

function MobileExhibitForm({
  data,
  caseId,
  onDone,
  onError,
}: {
  data: any;
  caseId: string;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState('CL');
  const [sessionId, setSessionId] = useState(data.sessions[data.sessions.length - 1]?.id || '');
  const [docType, setDocType] = useState('مذكرة');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  if (!open)
    return (
      <button className="btn ghost wide" onClick={() => setOpen(true)}>
        ＋ تسجيل مستند مقدم في الجلسة
      </button>
    );

  const submit = async () => {
    if (files.length === 0) return onError('صوّر أو اختر مستندًا واحدًا على الأقل');
    setBusy(true);
    try {
      const items = [];
      for (const file of files) {
        const up = await pickAndUpload(file);
        items.push({
          title: file.name.replace(/\.[^.]+$/, '') || 'مستند',
          file_key: up.key,
          file_name: file.name,
          mime: up.mime,
          size: up.size,
        });
      }
      await api.post(`/arb/cases/${caseId}/exhibits`, {
        session_id: sessionId,
        side,
        doc_type: docType,
        items,
      });
      setFiles([]);
      setOpen(false);
      onDone(items.length > 1 ? `أُرشف ${items.length} مستندات بالتسلسل في حافظة الطرف` : 'أُضيف المستند إلى حافظة الطرف');
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="arb-mobile-form">
      <div className="form-grid">
        <label>
          جهة التقديم
          <select value={side} onChange={(e) => setSide(e.target.value)}>
            <option value="CL">الطرف الأول CL</option>
            <option value="RE">الطرف الثاني RE</option>
          </select>
        </label>
        <label>
          الجلسة
          <select value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            {data.sessions.map((s: any) => (
              <option key={s.id} value={s.id}>
                جلسة {s.seq}
              </option>
            ))}
          </select>
        </label>
        <label>
          نوع المستند
          <select value={docType} onChange={(e) => setDocType(e.target.value)}>
            {['مذكرة', 'سند رسمي', 'تقرير فني', 'أخرى'].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="btn ghost small arb-camera">
        📷 تصوير/اختيار المستندات (عدة ملفات)
        <input
          type="file"
          multiple
          accept="image/*,application/pdf"
          className="hidden-input"
          onChange={(e) => setFiles(Array.from(e.target.files || []))}
        />
      </label>
      {files.length > 0 && (
        <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>{f.name}</li>
          ))}
        </ul>
      )}
      <div className="row-actions">
        <button className="btn primary small" disabled={busy} onClick={submit}>
          {busy ? 'جارٍ الرفع…' : 'حفظ المستند'}
        </button>
        <button className="btn ghost small" onClick={() => setOpen(false)}>
          إلغاء
        </button>
      </div>
    </div>
  );
}
