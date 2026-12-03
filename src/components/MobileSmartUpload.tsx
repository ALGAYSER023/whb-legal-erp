import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

/**
 * الرفع الذكي من الجوال داخل قاعة المحكمة:
 * بحث بالاسم الأول للموكل، جهة التقديم (موكل/خصم)، تصوير أو اختيار عدة ملفات،
 * ثم أرشفة تسلسلية وOCR خلفي وفهرسة في الأرشيف الذكي.
 */
export default function MobileSmartUpload({
  flash,
  onRefresh,
  defaultCategory,
}: {
  flash: (t: string) => void;
  onRefresh: () => void;
  defaultCategory: string;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [context, setContext] = useState<any>(null);
  const [party, setParty] = useState('');
  const [sessionDate, setSessionDate] = useState(new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState('');
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/smart/context?q=${encodeURIComponent(q)}`);
        if (alive) setResults(res.items || []);
      } catch {
        if (alive) setResults([]);
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  const pick = (row: any) => {
    setContext(row);
    setQuery(`${row.client_name} — ${row.case_number}`);
    setResults([]);
  };

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy('upload');
    try {
      const added: any[] = [];
      for (const file of Array.from(list).slice(0, 20)) {
        const up = await api.upload(file);
        added.push({
          key: up.key,
          name: file.name,
          mime: up.mime,
          size: up.size,
          title: '',
          description: '',
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
        });
      }
      setRows((prev) => [...prev, ...added]);
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy('');
    }
  };

  const submit = async () => {
    if (!context) return flash('ابحث واختر الموكل/القضية أولًا');
    if (!party) return flash('حدّد جهة تقديم المستند: الموكل أو الخصم');
    if (!rows.length) return flash('التقط صورة أو أضف ملفًا');
    setBusy('save');
    try {
      const res = await api.post(`/cases/${context.case_id}/smart-upload`, {
        party,
        session_date: sessionDate,
        title,
        source: 'mobile',
        files: rows.map((r) => ({
          key: r.key,
          name: r.name,
          mime: r.mime,
          size: r.size,
          title: r.title,
          description: r.description,
        })),
      });
      flash(
        `حُفظت ${res.items.length} مستندًا في «${res.case.party_label}» بترقيم متسلسل، وأُرشف في ${res.archive?.archive_no || 'الأرشيف الذكي'} مع OCR خلفي.`
      );
      setRows([]);
      setTitle('');
      setParty('');
      onRefresh();
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card capture-card">
      <h3>الرفع الذكي من الجوال</h3>
      <p className="muted small">
        {defaultCategory === 'محضر' ? 'تصوير محاضر الجلسة — ' : ''}ابحث بالاسم الأول للموكل ثم حدّد جهة التقديم.
      </p>

      <label>
        الاسم الأول للموكل (أو رمز الموكل / رقم القضية)
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="اكتب أول حروف الاسم…"
          autoComplete="off"
        />
      </label>
      {results.length > 0 && (
        <ul className="smart-results">
          {results.map((row) => (
            <li key={row.case_id}>
              <button type="button" onClick={() => pick(row)}>
                <strong>{row.client_name}</strong>
                <span className="muted small" dir="ltr"> {row.client_code} </span>
                <span className="muted small"> · {row.case_number} · {row.court_line || '—'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {context && (
        <>
          <div className="smart-context">
            <span><b>{context.client_name}</b> <span dir="ltr">({context.client_code})</span></span>
            <span>{context.case_number} · {context.court_line || '—'}</span>
            <span>مركز الموكل: {context.client_capacity || '—'} · الخصم: {context.opponent_name || '—'}</span>
          </div>

          <div className="form-grid">
            <label className="span-2">
              جهة تقديم المستند (إلزامي)
              <select value={party} onChange={(e) => setParty(e.target.value)}>
                <option value="">— اختر —</option>
                <option value="client">مستندات مقدَّمة من الموكل</option>
                <option value="opponent">مستندات مقدَّمة من الغريم (الخصم)</option>
              </select>
            </label>
            <label>
              تاريخ الجلسة
              <input type="date" value={sessionDate} onChange={(e) => setSessionDate(e.target.value)} />
            </label>
            <label>
              عنوان المجموعة (اختياري)
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: مستندات الجلسة" />
            </label>
          </div>

          <div className="capture-actions">
            <button type="button" className="btn primary" onClick={() => cameraRef.current?.click()}>
              تصوير مستند
            </button>
            <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}>
              اختيار ملفات
            </button>
          </div>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden-input"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,image/*"
            multiple
            className="hidden-input"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {busy === 'upload' && <p className="muted small">جارٍ رفع الملفات…</p>}

          {rows.length > 0 && (
            <div className="smart-file-list">
              {rows.map((r, i) => (
                <div className="smart-file" key={r.key}>
                  {r.preview ? <img src={r.preview} alt={r.name} data-no-translate /> : <span className="pill">PDF</span>}
                  <div className="smart-file-meta">
                    <span className="attach-name">{r.name}</span>
                    <input
                      placeholder="عنوان المستند"
                      value={r.title}
                      onChange={(e) =>
                        setRows((prev) => prev.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))
                      }
                    />
                    <input
                      placeholder="وصف مختصر"
                      value={r.description}
                      onChange={(e) =>
                        setRows((prev) => prev.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className="btn danger small"
                    onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                  >
                    إزالة
                  </button>
                </div>
              ))}
            </div>
          )}

          <button className="btn primary wide" onClick={submit} disabled={busy === 'save' || busy === 'upload'}>
            {busy === 'save' ? 'جارٍ الحفظ والأرشفة…' : 'حفظ المستندات'}
          </button>
        </>
      )}
    </section>
  );
}
