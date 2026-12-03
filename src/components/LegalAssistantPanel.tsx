import { useEffect, useState } from 'react';
import { api, printUrl } from '../lib/api';

/**
 * المساعد القانوني داخل المحرر: يقترح المواد والقواعد والتعليقات والنماذج
 * والمدد المرتبطة بنص المذكرة أو القضية، ويُدرجها بضغطة في موضع المؤشر.
 */
export default function LegalAssistantPanel({
  context,
  onInsert,
  compact = false,
}: {
  context: string;
  onInsert: (text: string) => void;
  compact?: boolean;
}) {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seed = String(context || '').replace(/\s+/g, ' ').trim();
  const shortSeed = seed.length > 180 ? seed.slice(0, 180) : seed;

  useEffect(() => {
    if (shortSeed.length < 6) {
      setData(null);
      return;
    }
    setBusy(true);
    const timer = window.setTimeout(() => {
      api
        .get(`/lib/suggest?q=${encodeURIComponent(shortSeed)}`)
        .then((res) => {
          setData(res);
          setError('');
        })
        .catch((e) => setError(String(e?.message || e)))
        .finally(() => setBusy(false));
    }, 600);
    return () => window.clearTimeout(timer);
  }, [shortSeed]);

  const insert = (row: any) => {
    const body = String(row.body || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    const cite = `${row.citation || `${row.doc_title || ''} — ${row.number || ''}`}: «${body}».`;
    onInsert(cite);
  };

  return (
    <aside className={`legal-assistant${compact ? ' compact' : ''}`}>
      <header>
        <strong>المساعد القانوني</strong>
        <span className="muted small">{busy ? 'يبحث…' : data ? `${(data.results || []).length} مقترح` : 'اكتب في المتن'}</span>
      </header>
      {error && <p className="muted small">{error}</p>}
      {(data?.results || []).map((row: any) => (
        <article key={row.id} className="legal-assistant-item">
          <strong>{row.number}</strong>
          <span className="legal-assistant-title" data-no-translate>{row.title}</span>
          <div className="legal-assistant-snippet" data-no-translate dangerouslySetInnerHTML={{ __html: row.snippet }} />
          <div className="legal-assistant-actions">
            <button type="button" className="btn primary small" onClick={() => insert(row)}>
              إدراج السند القانوني
            </button>
            <a className="btn ghost small" href={printUrl(`/lib/articles/${row.id}/print`)} target="_blank" rel="noreferrer">
              عرض
            </a>
          </div>
        </article>
      ))}
      {(data?.deadlines || []).length > 0 && (
        <div className="legal-assistant-deadlines">
          <strong>مدد إجرائية مرتبطة</strong>
          {(data.deadlines || []).map((d: any) => (
            <span key={d.key} className="chip">
              {d.label} — {d.days} يومًا
            </span>
          ))}
        </div>
      )}
      {!busy && data && !(data.results || []).length && (
        <p className="muted small">لا اقتراحات مطابقة — جرّب كلمات المتن الأساسية (ميعاد، فسخ، تعويض…).</p>
      )}
    </aside>
  );
}
