import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

/**
 * الأخبار والتعميمات القضائية — تُسحب من المصادر الرسمية وتُحفظ محليًا،
 * فتُقرأ بلا إنترنت. تعمل في اللابتوب والجوال، مع إدارة روابط المصادر.
 */

type NewsItem = {
  id: string;
  url: string;
  title: string;
  summary?: string;
  body?: string;
  source_name?: string;
  kind: string;
  kind_title?: string;
  published_at?: string;
  fetched_at?: string;
  is_read?: boolean;
};

const CACHE_KEY = 'whb.news.cache.v1';
const CACHE_TTL = 30 * 24 * 60 * 60 * 1000;

function readCache(): { items: NewsItem[]; unread: number; saved_at: string } | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const at = Date.parse(parsed?.saved_at || '');
    if (!at || Date.now() - at > CACHE_TTL) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(items: NewsItem[], unread: number) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ items: items.slice(0, 80), unread, saved_at: new Date().toISOString() }));
  } catch {
    /* مساحة ممتلئة — يبقى العرض من الخادم */
  }
}

const FILTERS = [
  ['', 'الكل'],
  ['circular', 'تعميمات'],
  ['decision', 'قرارات'],
  ['principle', 'مبادئ وأحكام'],
  ['law', 'قوانين وتعديلات'],
  ['news', 'أخبار'],
];

export default function LegalNewsFeed({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const cached = useMemo(readCache, []);
  const [items, setItems] = useState<NewsItem[]>(cached?.items || []);
  const [unread, setUnread] = useState(cached?.unread || 0);
  const [cachedAt, setCachedAt] = useState(cached?.saved_at || '');
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<NewsItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/lib/news?limit=80');
      setItems(res.items || []);
      setUnread(Number(res.unread || 0));
      setCachedAt(new Date().toISOString());
      writeCache(res.items || [], Number(res.unread || 0));
      setError('');
    } catch {
      /* بلا إنترنت: نبقى على النسخة المحفوظة بلا رسالة خطأ */
    }
  }, []);

  useEffect(() => {
    load();
    const onUpdate = () => load();
    window.addEventListener('whb:news-updated', onUpdate);
    return () => window.removeEventListener('whb:news-updated', onUpdate);
  }, [load]);

  const refresh = async () => {
    setBusy(true);
    setMessage('');
    try {
      const res = await api.post('/lib/news/sync', isAdmin ? { force: true } : {});
      if (res?.skipped) setMessage('المكتبة محدّثة حديثًا — تُعاد المزامنة تلقائيًا لاحقًا.');
      else setMessage(`اكتملت المزامنة: ${res.added || 0} جديد، ${res.updated || 0} محدّث.`);
      await load();
    } catch (e: any) {
      setError('تعذّرت المزامنة الآن — الأخبار المحفوظة متاحة بلا إنترنت.');
    } finally {
      setBusy(false);
    }
  };

  const open = async (item: NewsItem) => {
    setSelected(item);
    if (!item.is_read) {
      setItems((rows) => {
        const next = rows.map((r) => (r.id === item.id ? { ...r, is_read: true } : r));
        writeCache(next, Math.max(0, unread - 1));
        return next;
      });
      setUnread((n) => Math.max(0, n - 1));
    }
    try {
      const full = await api.get(`/lib/news/${item.id}`);
      setSelected(full);
      setItems((rows) => {
        const next = rows.map((r) => (r.id === item.id ? { ...r, ...full } : r));
        writeCache(next, unread);
        return next;
      });
    } catch {
      /* التفاصيل المحفوظة تكفي */
    }
  };

  const markAll = async () => {
    try {
      await api.post('/lib/news/read-all', {});
      setUnread(0);
      setItems((rows) => rows.map((r) => ({ ...r, is_read: true })));
    } catch {
      setError('تعذّر تعليم الكل كمقروء الآن.');
    }
  };

  const visible = items.filter((item) => {
    if (kind && item.kind !== kind) return false;
    if (query.trim()) {
      const needle = query.trim();
      if (!`${item.title} ${item.summary || ''} ${item.source_name || ''}`.includes(needle)) return false;
    }
    return true;
  });

  return (
    <section className={`card news-feed${compact ? ' compact' : ''}`}>
      <header className="module-head">
        <div>
          <h3>الأخبار والتعميمات القضائية</h3>
          <span className="muted small">
            أحدث القرارات والتعميمات من مجلس القضاء ووزارة العدل والنيابة العامة والمحكمة العليا — محفوظة للقراءة بلا إنترنت.
          </span>
        </div>
        <div className="news-feed-actions">
          {unread > 0 && <span className="news-badge">{unread} تحديث جديد</span>}
          <button className="btn ghost small" disabled={busy} onClick={refresh}>
            {busy ? 'جارٍ التحديث…' : '🔄 تحديث'}
          </button>
          {unread > 0 && (
            <button className="btn ghost small" onClick={markAll}>
              تعليم الكل كمقروء
            </button>
          )}
        </div>
      </header>

      {error && <p className="muted small">{error}</p>}
      {message && <p className="ok small">{message}</p>}
      {cachedAt && <p className="muted small">آخر تحديث محفوظ: {cachedAt.slice(0, 10)}</p>}

      <div className="news-filters">
        {FILTERS.map(([key, label]) => (
          <button key={key} className={`chip${kind === key ? ' active' : ''}`} onClick={() => setKind(key)}>
            {label}
          </button>
        ))}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="بحث في الأخبار والتعميمات…"
          aria-label="بحث في الأخبار"
        />
      </div>

      {selected ? (
        <article className="news-reader">
          <div className="module-head">
            <div>
              <h4 data-no-translate>{selected.title}</h4>
              <span className="muted small">
                {selected.source_name} · {selected.published_at || selected.fetched_at?.slice(0, 10)}
              </span>
            </div>
            <button className="btn ghost small" onClick={() => setSelected(null)}>
              ✕ رجوع
            </button>
          </div>
          <div className="news-body" data-no-translate>
            {selected.body || selected.summary || 'لا نص محفوظ لهذا الخبر بعد.'}
          </div>
          <div className="lib-actions">
            <a className="btn ghost small" href={selected.url} target="_blank" rel="noreferrer">
              فتح المصدر الرسمي
            </a>
          </div>
        </article>
      ) : (
        <div className="news-list">
          {visible.length === 0 && <p className="muted">لا أخبار محفوظة بعد — ستُجلب تلقائيًا عند توفر الإنترنت.</p>}
          {visible.map((item) => (
            <button key={item.id} className={`news-item${item.is_read ? '' : ' unread'}`} onClick={() => open(item)}>
              <div className="news-item-head">
                <span className="pill" data-no-translate>{item.kind_title || item.kind}</span>
                <strong data-no-translate>{item.title}</strong>
                <span className="muted small">{item.published_at || item.fetched_at?.slice(0, 10)}</span>
              </div>
              {!compact && <span className="muted small" data-no-translate>{item.summary || ''}</span>}
              <span className="muted small" data-no-translate>{item.source_name}</span>
            </button>
          ))}
        </div>
      )}

      {isAdmin && !compact && <SourcesEditor />}
    </section>
  );
}

function SourcesEditor() {
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState({ name: '', url: '', section: 'news' });
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(() => {
    api.get('/lib/sources')
      .then((res) => setRows(res.sources || []))
      .catch(() => setRows([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (row: any) => {
    setBusy(row.key);
    try {
      await api.post('/lib/sources', {
        key: row.key,
        name: row.name,
        url: row.url,
        section: row.section || 'news',
        enabled: row.enabled,
      });
      setMessage('حُفظ رابط المصدر.');
      load();
    } catch (e: any) {
      setMessage(String(e?.message || e));
    } finally {
      setBusy('');
    }
  };

  const add = async () => {
    if (!form.name.trim() || !/^https?:\/\//i.test(form.url.trim())) {
      setMessage('أدخل اسمًا ورابط http(s) صحيحًا.');
      return;
    }
    setBusy('new');
    try {
      await api.post('/lib/sources', form);
      setMessage('أُضيف المصدر الجديد.');
      setForm({ name: '', url: '', section: 'news' });
      load();
    } catch (e: any) {
      setMessage(String(e?.message || e));
    } finally {
      setBusy('');
    }
  };

  return (
    <details className="news-sources">
      <summary>إدارة روابط مصادر المزامنة (مدير المكتب)</summary>
      {message && <p className="muted small">{message}</p>}
      <div className="news-source-list">
        {rows.map((row) => (
          <div key={row.key} className="news-source-row">
            <input
              value={row.name}
              onChange={(e) => setRows((list) => list.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))}
              aria-label="اسم المصدر"
            />
            <input
              dir="ltr"
              value={row.url}
              onChange={(e) => setRows((list) => list.map((r) => (r.key === row.key ? { ...r, url: e.target.value } : r)))}
              aria-label="رابط المصدر"
            />
            <label className="lib-check">
              <input
                type="checkbox"
                checked={Boolean(row.enabled)}
                onChange={(e) => setRows((list) => list.map((r) => (r.key === row.key ? { ...r, enabled: e.target.checked } : r)))}
              />
              مفعّل
            </label>
            <button className="btn ghost small" disabled={busy === row.key} onClick={() => save(row)}>
              حفظ
            </button>
          </div>
        ))}
      </div>
      <div className="news-source-row new">
        <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="اسم مصدر جديد" />
        <input dir="ltr" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…" />
        <select value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })}>
          <option value="news">أخبار</option>
          <option value="library">مكتبة</option>
        </select>
        <button className="btn primary small" disabled={busy === 'new'} onClick={add}>
          إضافة مصدر
        </button>
      </div>
    </details>
  );
}
