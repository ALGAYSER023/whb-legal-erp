import { useEffect, useMemo, useRef, useState } from 'react';
import { api, printUrl } from '../lib/api';

type Row = {
  id: string;
  number?: string;
  title?: string;
  citation?: string;
  law?: string;
  snippet?: string;
  text?: string;
  body?: string;
  doc_title?: string;
  group_title?: string;
};

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * شريط أفقي قابل للطي للسندات القانونية — يعرض المواد والمبادئ المقترحة
 * أسفل/أعلى المحرر بكامل العرض، ويُدرج المادة في موضع المؤشر.
 */
export default function DraftSourcesBar({
  seed,
  onInsertHtml,
}: {
  seed: string;
  onInsertHtml: (html: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [fetched, setFetched] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deadlines, setDeadlines] = useState<any[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const seedKey = useMemo(() => String(seed || '').replace(/\s+/g, ' ').trim().slice(0, 240), [seed]);

  useEffect(() => {
    const q = (query.trim() || seedKey).trim();
    if (!open) return;
    window.clearTimeout(timer.current);
    if (q.length < 3) {
      setFetched([]);
      return;
    }
    setBusy(true);
    timer.current = window.setTimeout(() => {
      api
        .get(`/lib/suggest?q=${encodeURIComponent(q)}`)
        .then((res) => {
          setFetched(res.results || []);
          setDeadlines(res.deadlines || []);
          setExpanded(res.expanded || []);
          setError('');
        })
        .catch((e) => setError(String(e?.message || e)))
        .finally(() => setBusy(false));
    }, 450);
    return () => window.clearTimeout(timer.current);
  }, [open, query, seedKey]);

  const insert = (row: Row) => {
    const body = String(row.text || row.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const citation = row.citation || [row.number, row.doc_title].filter(Boolean).join(' — ');
    const law = row.law || row.doc_title || '';
    const head = [citation, law && !String(citation).includes(law) ? `(${law})` : ''].filter(Boolean).join(' ');
    onInsertHtml(
      `<blockquote><p><strong>${esc(head)}</strong></p><p>«${esc(body.slice(0, 1600))}»</p></blockquote><p><br></p>`
    );
  };

  return (
    <section className={`draft-sources${open ? ' open' : ''}`} aria-label="السندات القانونية المقترحة">
      <header>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {open ? '▾' : '▸'} السندات القانونية والمبادئ المقترحة
        </button>
        <span className="muted small">{busy ? 'جارٍ البحث…' : `${fetched.length} مادة/مبدأ مطابق`}</span>
        {open && (
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث في نصوص المكتبة: مادة، مبدأ، قانون، حكم…"
            aria-label="بحث في المكتبة القانونية"
          />
        )}
      </header>
      {open && (
        <>
          {error && <p className="muted small">{error}</p>}
          {expanded.length > 0 && (
            <div className="draft-sources-expanded">
              <span className="muted small">بحث موسّع بمرادفات:</span>
              {expanded.slice(0, 10).map((w) => (
                <span key={w} className="chip" data-no-translate>{w}</span>
              ))}
            </div>
          )}
          {!busy && fetched.length === 0 && (
            <p className="muted small">
              اكتب موضوع العريضة أو نوع القضية في العنوان والمتن، أو ابحث بكلمة مثل «فسخ» أو «تعويض» أو
              «مادة ٢٤».
            </p>
          )}
          <div className="draft-sources-list">
            {fetched.map((row) => (
              <article key={row.id} className="draft-source">
                <div className="draft-source-head">
                  <strong>{row.citation || row.number || row.title}</strong>
                  {row.law || row.doc_title ? <span className="muted small">{row.law || row.doc_title}</span> : null}
                  {row.group_title ? <span className="pill" data-no-translate>{row.group_title}</span> : null}
                </div>
                <div
                  className="draft-source-snippet"
                  data-no-translate
                  dangerouslySetInnerHTML={{ __html: row.snippet || esc(row.text || '') }}
                />
                <div className="draft-source-actions">
                  <button
                    type="button"
                    className="btn primary small"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insert(row)}
                  >
                    إدراج في المذكرة
                  </button>
                  <a
                    className="btn ghost small"
                    href={printUrl(`/lib/articles/${row.id}/print`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    عرض النص
                  </a>
                </div>
              </article>
            ))}
          </div>
          {deadlines.length > 0 && (
            <div className="draft-sources-deadlines">
              {deadlines.map((d: any) => (
                <span key={d.key} className="chip">
                  {d.label} — {d.days} يومًا
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
