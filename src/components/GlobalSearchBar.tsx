import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';

/**
 * شريط البحث العالمي: يبحث في أسماء الأطراف وأرقام القضايا والوسوم والنصوص
 * المستخرجة من الوثائق، ويعرض النتيجة مع تمييز الكلمة ورقم الصفحة.
 */
export default function GlobalSearchBar() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [data, setData] = useState<any>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setData(null);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .get(`/arc/search?q=${encodeURIComponent(term)}&limit=8`)
        .then((d) => setData(d))
        .catch(() => setData(null));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const go = (row: any) => {
    setOpen(false);
    setQ('');
    navigate(`/archive?arc=${row.arc_id}${row.doc_id ? `&doc=${row.doc_id}` : ''}&q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <div className="global-search" ref={box}>
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="بحث فائق: موكل، خصم، رقم قضية، وسم، أو نص وثيقة…"
        aria-label="البحث العالمي"
      />
      {open && data && (
        <div className="gs-panel">
          <div className="gs-head muted small">
            {data.total} نتيجة · {data.ms} مللي ثانية
          </div>
          {data.results.length === 0 && <div className="gs-empty muted small">لا نتائج مطابقة.</div>}
          {data.results.map((r: any, i: number) => (
            <button key={`${r.arc_id}-${r.doc_id}-${r.page_no}-${i}`} className="gs-item" onClick={() => go(r)}>
              <div className="gs-title">
                <strong>{r.archive_no}</strong> <span data-no-translate>{r.title}</span>
                {r.page_no > 0 && <span className="muted small"> · صفحة {r.page_no}</span>}
              </div>
              <div className="arc-snippet small" data-no-translate dangerouslySetInnerHTML={{ __html: r.snippet }} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
