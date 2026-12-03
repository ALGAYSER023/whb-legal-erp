import { useEffect, useState } from 'react';
import { api, fileUrl } from '../lib/api';

/**
 * الرفع الذكي للمستندات (السكرتير):
 * بحث بالاسم الأول للموكل/الرمز/رقم القضية، جهة تقديم إلزامية (موكل/خصم)،
 * عدة ملفات دفعة واحدة لكل منها عنوان ووصف، ثم أرشفة تسلسلية وOCR خلفي
 * وفهرسة في الأرشيف الذكي.
 */

type Row = {
  key: string;
  name: string;
  mime: string;
  size: number;
  title: string;
  description: string;
  preview?: string;
};

export default function SmartUploadPanel({ onDone }: { onDone?: () => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [context, setContext] = useState<any>(null);
  const [party, setParty] = useState('');
  const [sessionDate, setSessionDate] = useState(new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.get(`/smart/context?q=${encodeURIComponent(q)}`);
        if (alive) setResults(res.items || []);
      } catch {
        if (alive) setResults([]);
      } finally {
        if (alive) setSearching(false);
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
    setError('');
    try {
      const added: Row[] = [];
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
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const patchRow = (i: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    if (!context) return setError('ابحث واختر الموكل/القضية أولًا');
    if (!party) return setError('حدّد جهة تقديم المستند: الموكل أو الخصم');
    if (!rows.length) return setError('أضف مستندًا واحدًا على الأقل');
    setBusy('save');
    setError('');
    setNotice('');
    try {
      const res = await api.post(`/cases/${context.case_id}/smart-upload`, {
        party,
        session_date: sessionDate,
        title,
        description,
        source: 'web',
        files: rows.map((r) => ({
          key: r.key,
          name: r.name,
          mime: r.mime,
          size: r.size,
          title: r.title,
          description: r.description,
        })),
      });
      setNotice(
        `حُفظت ${res.items.length} مستندًا في تبويب «${res.case.party_label}» بترقيم متسلسل، ` +
          `وأُرشف في ${res.archive?.archive_no || 'الأرشيف الذكي'}، والقراءة الضوئية تعمل في الخلفية.`
      );
      setRows([]);
      setTitle('');
      setDescription('');
      onDone?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card smart-upload">
      <header className="module-head">
        <div>
          <h3>الرفع الذكي للمستندات</h3>
          <p className="muted small">
            ابحث بالاسم الأول للموكل — تُجلب القضية والمحكمة ورمز الموكل تلقائيًا. الأرشفة التسلسلية والـOCR
            يعملان عند الحفظ.
          </p>
        </div>
      </header>
      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok small">{notice}</div>}

      <div className="smart-client-search">
        <label>
          الاسم الأول للموكل (أو رمز الموكل / رقم القضية)
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="اكتب أول حروف الاسم…"
            autoComplete="off"
          />
        </label>
        {searching && <span className="muted small">جارٍ البحث…</span>}
        {results.length > 0 && (
          <ul className="smart-results">
            {results.map((row) => (
              <li key={row.case_id}>
                <button type="button" onClick={() => pick(row)}>
                  <strong>{row.client_name}</strong>
                  <span className="muted small" dir="ltr"> {row.client_code} </span>
                  <span className="muted small">
                    {' '}· {row.case_number} · {row.court_line || '—'}
                    {row.client_capacity ? ` · ${row.client_capacity}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {context && (
        <>
          <div className="smart-context">
            <span><b>الموكل:</b> {context.client_name} <span dir="ltr">({context.client_code})</span></span>
            <span><b>القضية:</b> {context.case_number}</span>
            <span><b>المحكمة:</b> {context.court_line || '—'}</span>
            <span><b>مركز الموكل:</b> {context.client_capacity || '—'}</span>
            <span><b>الخصم:</b> {context.opponent_name || '—'} {context.opponent_capacity ? `(${context.opponent_capacity})` : ''}</span>
          </div>

          <div className="form-grid">
            <label>
              جهة تقديم المستند (إلزامي)
              <select value={party} onChange={(e) => setParty(e.target.value)} required>
                <option value="">— اختر —</option>
                <option value="client">مستندات مقدَّمة من الموكل</option>
                <option value="opponent">مستندات مقدَّمة من الغريم (الخصم)</option>
              </select>
            </label>
            <label>
              تاريخ الجلسة / التسليم
              <input type="date" value={sessionDate} onChange={(e) => setSessionDate(e.target.value)} />
            </label>
            <label>
              عنوان المجموعة (اختياري)
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: مستندات جلسة 12/5" />
            </label>
            <label>
              وصف المجموعة (اختياري)
              <input value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label className="span-2">
              إضافة مستندات (PDF أو صور سكانر — عدة ملفات دفعة واحدة)
              <input
                type="file"
                accept="application/pdf,image/*"
                multiple
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              {busy === 'upload' && <span className="muted small">جارٍ رفع الملفات…</span>}
            </label>
          </div>

          {rows.length > 0 && (
            <div className="smart-file-list">
              {rows.map((r, i) => (
                <div className="smart-file" key={r.key}>
                  {r.preview ? (
                    <img src={r.preview} alt={r.name} data-no-translate />
                  ) : (
                    <span className="pill">PDF</span>
                  )}
                  <div className="smart-file-meta">
                    <span className="attach-name">{r.name}</span>
                    <input
                      placeholder="عنوان المستند"
                      value={r.title}
                      onChange={(e) => patchRow(i, { title: e.target.value })}
                    />
                    <input
                      placeholder="وصف مختصر"
                      value={r.description}
                      onChange={(e) => patchRow(i, { description: e.target.value })}
                    />
                  </div>
                  <a className="link small" href={fileUrl(r.key)} target="_blank" rel="noreferrer">فتح</a>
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

          <button className="btn primary" onClick={submit} disabled={busy === 'save' || busy === 'upload'}>
            {busy === 'save' ? 'جارٍ الحفظ والأرشفة…' : 'حفظ المستندات'}
          </button>
        </>
      )}
    </section>
  );
}
