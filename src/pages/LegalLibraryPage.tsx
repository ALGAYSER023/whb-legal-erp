import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, printUrl, uiLocale } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { DEADLINE_RULES, LIB_CATEGORIES, LIB_SOURCES, JUDICIAL_SERVICES } from '../../shared/legal-library.js';

/**
 * المكتبة القانونية الذكية: فهرس شجري، بحث عربي فوري، عارض المواد بالإسناد
 * الرسمي، السوابق المرتبطة، حاسبة المدد، المزامنة من المصادر المعتمدة،
 * وبوابة الخدمات القضائية — تعمل كاملة بلا إنترنت بعد التغذية أو المزامنة.
 */

type AnyRow = Record<string, any>;

const TABS = [
  ['library', 'المكتبة القانونية'],
  ['services', 'الخدمات الإلكترونية للسلطة القضائية'],
  ['favorites', 'المفضلة القانونية'],
];

function localizedWeekday(date: string, fallback: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return new Intl.DateTimeFormat(uiLocale(), { weekday: 'long', timeZone: 'UTC' }).format(parsed);
}

export default function LegalLibraryPage() {
  const { user, perms } = useAuth();
  const { language } = useI18n();
  const articlesCount = (n: number) =>
    language === 'en' ? `${n} ${n === 1 ? 'article' : 'articles'}` : `${n} مادة`;
  const resultsCount = (n: number) =>
    language === 'en' ? `${n} ${n === 1 ? 'result' : 'results'}` : `${n} نتيجة`;
  const isAdmin = user?.role === 'admin';
  const canWrite = Boolean(perms?.modules?.includes('library')) && perms?.canEdit !== false;

  const [tab, setTab] = useState('library');
  const [tree, setTree] = useState<AnyRow | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<AnyRow | null>(null);
  const [searching, setSearching] = useState(false);
  const [filter, setFilter] = useState<{ category?: string; doc?: string; label?: string }>({});
  const [article, setArticle] = useState<AnyRow | null>(null);
  const [favorites, setFavorites] = useState<AnyRow[]>([]);
  const [syncStatus, setSyncStatus] = useState<AnyRow | null>(null);
  const [syncBusy, setSyncBusy] = useState('');
  const [syncResult, setSyncResult] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const flash = (text: string) => {
    setMessage(text);
    setError('');
    window.setTimeout(() => setMessage(''), 5000);
  };
  const warn = (e: any) => setError(String(e?.message || e));

  const loadTree = useCallback(() => {
    api.get('/lib/tree').then(setTree).catch(warn);
  }, []);
  const loadFavorites = useCallback(() => {
    api
      .get('/lib/favorites')
      .then((r) => setFavorites(r.items || []))
      .catch(() => setFavorites([]));
  }, []);
  const loadSync = useCallback(() => {
    api.get('/lib/sync/status').then(setSyncStatus).catch(() => {});
  }, []);

  useEffect(() => {
    loadTree();
    loadFavorites();
    loadSync();
  }, [loadTree, loadFavorites, loadSync]);

  /* بحث فوري بتأخير قصير — يبقى تحت نصف ثانية على قاعدة المكتب المحلية */
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setFound(null);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .get(`/lib/search?q=${encodeURIComponent(q)}&limit=25${filter.category ? `&category=${filter.category}` : ''}${filter.doc ? `&doc=${filter.doc}` : ''}`)
        .then(setFound)
        .catch(() => setFound(null))
        .finally(() => setSearching(false));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query, filter]);

  const openArticle = async (id: string) => {
    try {
      const row = await api.get(`/lib/articles/${id}`);
      setArticle(row);
      setTab('library');
    } catch (e) {
      warn(e);
    }
  };

  const toggleFavorite = async (row: AnyRow) => {
    try {
      await api.post('/lib/favorites', { article_id: row.id, on: !row.favorite });
      setArticle((a) => (a && a.id === row.id ? { ...a, favorite: !a.favorite } : a));
      loadFavorites();
    } catch (e) {
      warn(e);
    }
  };

  const copyCitation = async () => {
    if (!article) return;
    const payload = `${article.body}\n\nالإسناد: ${article.citation}`;
    try {
      await navigator.clipboard.writeText(payload);
      flash('نُسخ النص مع الإسناد الرسمي.');
    } catch {
      warn('تعذّر النسخ إلى الحافظة — انسخ النص يدويًا.');
    }
  };

  const runSync = async (sourceKey = '') => {
    setSyncBusy(sourceKey || 'all');
    setSyncResult('');
    try {
      const res = await api.post('/lib/sync', sourceKey ? { source: sourceKey } : {});
      const lines = (res.results || []).map((r: AnyRow) =>
        r.error ? `${r.source}: تعذّر — ${String(r.error).slice(0, 80)}` : `${r.source}: ${r.message || `${r.added || 0} مادة`}`
      );
      setSyncResult(lines.join('\n'));
      flash('انتهت محاولة المزامنة — راجع نتيجة كل مصدر.');
      loadTree();
      loadSync();
    } catch (e) {
      warn(e);
    } finally {
      setSyncBusy('');
    }
  };

  const uploadBook = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('title', file.name.replace(/\.pdf$/i, ''));
      form.append('category', filter.category || 'legislation');
      const res = await api.postForm('/lib/upload', form);
      flash(`استُورد «${file.name}» وفُهرست ${res.articles} مادة.`);
      loadTree();
      if (fileRef.current) fileRef.current.value = '';
    } catch (e) {
      warn(e);
    } finally {
      setUploading(false);
    }
  };

  const activeDoc = useMemo(() => {
    if (!tree || !filter.doc) return null;
    for (const c of tree.categories || []) {
      const doc = (c.documents || []).find((d: AnyRow) => d.id === filter.doc);
      if (doc) return doc;
    }
    return null;
  }, [tree, filter.doc]);

  return (
    <div className="stack lib-page">
      <section className="page-intro">
        <h2>المكتبة القانونية</h2>
        <p className="muted">
          تشريعات وقواعد قضائية وتعليقات ونماذج مفهرسة نصيًا تعمل بلا إنترنت، مع بحث عربي فائق، وحاسبة مواعيد، وربط مباشر
          بأرشيف المكتب وبمحرر المذكرات. الترويسة والاسم في كل مطبوعة من إعدادات المكتب.
        </p>
      </section>

      {error && <div className="alert">{error}</div>}
      {message && <div className="ok">{message}</div>}

      <div className="lib-tabs">
        {TABS.map(([id, label]) => (
          <button key={id} className={`arc-tab${tab === id ? ' active' : ''}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'services' && <ServicesTab />}

      {tab === 'favorites' && (
        <section className="card arb-card">
          <h3>المفضلة القانونية للمكتب</h3>
          {!favorites.length && <p className="muted">لا مواد في المفضلة بعد — أضفها من العارض.</p>}
          <div className="lib-fav-grid">
            {favorites.map((f) => (
              <button key={f.id} className="lib-fav" onClick={() => openArticle(f.id)}>
                <strong data-no-translate>{f.citation}</strong>
                <span className="muted small" data-no-translate>{String(f.body || '').slice(0, 120)}…</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {tab === 'library' && (
        <>
          <section className="card lib-searchbar">
            <div className="lib-search-row">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث في المواد والقواعد والمبادئ والنماذج… (مثال: ميعاد الاستئناف، نفقة، شيك، قاعدة قضائية)"
              />
              {found && (
                <span className={`pill ${found.ms > 500 ? 'warn' : ''}`}>
                  {language === 'en'
                    ? `${found.total} ${found.total === 1 ? 'result' : 'results'} · ${found.ms} ms`
                    : `${found.total} نتيجة · ${found.ms} مللي ثانية`}
                </span>
              )}
              {filter.label && (
                <button className="btn ghost small" onClick={() => setFilter({})}>
                  ✕ إلغاء التصفية: {filter.label}
                </button>
              )}
            </div>
            <div className="lib-quick">
              {['ميعاد الاستئناف', 'إيداع حكم التحكيم', 'النفقة', 'قواعد قضائية', 'نموذج عقد بيع', 'المعجم'].map((hint) => (
                <button key={hint} className="chip" onClick={() => setQuery(hint)}>
                  {hint}
                </button>
              ))}
            </div>
          </section>

          <div className="lib-grid">
            {/* الفهرس الشجري */}
            <aside className="lib-col lib-tree">
              <h3>فهرس المكتبة</h3>
              {!tree && <p className="muted small">جارٍ التحميل…</p>}
              {(tree?.categories || []).map((c: AnyRow) => (
                <details key={c.key} className="lib-cat" open={filter.category === c.key}>
                  <summary onClick={() => setFilter({ category: c.key, label: c.name })}>
                    <span>{c.icon}</span> <span data-no-translate>{c.name}</span>
                    <span className="muted small">({c.count})</span>
                  </summary>
                  {(c.documents || []).map((d: AnyRow) => (
                    <button
                      key={d.id}
                      className={`lib-doc${filter.doc === d.id ? ' active' : ''}`}
                      onClick={() => setFilter({ category: c.key, doc: d.id, label: d.title })}
                    >
                      <span data-no-translate>{d.title}</span>
                      <span className="muted small">{articlesCount(d.article_count)}</span>
                    </button>
                  ))}
                </details>
              ))}

              <div className="lib-upload">
                <h4>رفع كتاب أو PDF</h4>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/pdf,text/plain"
                  disabled={!canWrite || uploading}
                  onChange={(e) => uploadBook(e.target.files?.[0])}
                />
                <p className="muted small">يُستخرج النص ويُفهرس تلقائيًا داخل المكتبة (PDF أو نص).</p>
              </div>

              <div className="lib-sync">
                <h4>مزامنة المصادر</h4>
                <p className="muted small">
                  تعمل عند توفر الإنترنت وتحفظ النتائج محليًا. {isAdmin ? '' : 'المزامنة متاحة لمدير المكتب.'}
                </p>
                <button className="btn primary small" disabled={!isAdmin || Boolean(syncBusy)} onClick={() => runSync()}>
                  {syncBusy === 'all' ? 'جارٍ المزامنة…' : '🔄 مزامنة وتحديث المكتبة'}
                </button>
                {(syncStatus?.sources || []).map((s: AnyRow) => (
                  <div key={s.key} className="lib-source">
                    <div>
                      <strong data-no-translate>{s.name}</strong>
                      <span className="muted small">{s.last ? `${s.last.status === 'done' ? 'آخر مزامنة' : 'فشل'} — ${String(s.last.finished_at || s.last.started_at).slice(0, 10)}` : 'لم تُزامن بعد'}</span>
                    </div>
                    <button className="btn ghost small" disabled={!isAdmin || Boolean(syncBusy)} onClick={() => runSync(s.key)}>
                      {syncBusy === s.key ? '…' : 'مزامنة'}
                    </button>
                  </div>
                ))}
                {syncResult && <pre className="lib-sync-result">{syncResult}</pre>}
              </div>
            </aside>

            {/* العارض */}
            <main className="lib-col lib-viewer">
              {!article && !found && (
                <section className="card lib-empty">
                  <h3>اختر مادة أو ابدأ بالبحث</h3>
                  <p className="muted small">
                    المكتبة مدمجة مع أرشيف المكتب: تظهر هنا السوابق القضائية التي استندت إلى النص، وتُدرج المادة في المذكرة
                    بإسنادها الرسمي.
                  </p>
                  <p className="muted small">
                    {language === 'en'
                      ? `${(tree?.articles || 0).toLocaleString(uiLocale())} articles and principles in ${(tree?.documents || 0).toLocaleString(uiLocale())} documents.`
                      : `${(tree?.articles || 0).toLocaleString(uiLocale())} مادة ومبدأ في ${tree?.documents || 0} مستندًا.`}
                  </p>
                </section>
              )}

              {!article && found && (
                <section className="card">
                  <div className="module-head">
                    <h3>نتائج البحث</h3>
                    <span className="muted small">
                      {searching
                        ? language === 'en'
                          ? 'Searching…'
                          : 'جارٍ البحث…'
                        : resultsCount(found.total)}
                    </span>
                  </div>
                  {!found.results.length && <p className="muted">لا نتائج مطابقة — جرّب صيغة أخرى أو جذر الكلمة.</p>}
                  <div className="lib-results">
                    {found.results.map((r: AnyRow) => (
                      <button key={r.id} className="lib-result" data-article-id={r.id} onClick={() => openArticle(r.id)}>
                        <div className="lib-result-head">
                          <strong data-no-translate>{r.number}</strong>
                          <span data-no-translate>{r.title}</span>
                          <span className="pill" data-no-translate>{r.category}</span>
                        </div>
                        <div className="lib-snippet" data-no-translate dangerouslySetInnerHTML={{ __html: r.snippet }} />
                        <span className="muted small" data-no-translate>{r.citation}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {article && (
                <section className="card lib-article">
                  <div className="module-head">
                    <h3 data-no-translate={article.title ? true : undefined}>
                      {article.title || (language === 'en' ? `Article (${article.number})` : `المادة (${article.number})`)}
                    </h3>
                    <span className="pill" data-no-translate>{article.category}</span>
                  </div>
                  <div className="lib-citation" data-no-translate>
                    <strong>{article.citation}</strong>
                    <span className="muted small">
                      {article.source || ''}
                      {article.edition ? ` · ${article.edition}` : ''}
                    </span>
                  </div>
                  <div className="lib-body" data-no-translate>{article.body}</div>
                  <div className="lib-actions">
                    <button className="btn primary small" onClick={copyCitation}>
                      📋 نسخ النص مع الإسناد الرسمي
                    </button>
                    <button className="btn ghost small" onClick={() => toggleFavorite(article)}>
                      {article.favorite ? '★ في المفضلة' : '☆ أضف إلى المفضلة'}
                    </button>
                    <a className="btn ghost small" href={printUrl(`/lib/articles/${article.id}/print`)} target="_blank" rel="noreferrer">
                      🖨 طباعة بترويسة المكتب
                    </a>
                    {article.file_key && (
                      <a className="btn ghost small" href={`/api/files/${article.file_key}`} target="_blank" rel="noreferrer">
                        الملف الأصلي
                      </a>
                    )}
                    <button className="btn ghost small" onClick={() => setArticle(null)}>
                      ✕ إغلاق العارض
                    </button>
                  </div>
                  <p className="muted small lib-disclaimer">
                    النصوص المدمجة محررة للاسترشاد السريع، وتُعتمد النسخة الرسمية بعد المزامنة أو رفع الأصل.
                  </p>
                </section>
              )}
            </main>

            {/* المرتبط والمدد */}
            <aside className="lib-col lib-side">
              <DeadlineCalculator />
              {article && (
                <>
                  <section className="card sunnah-card">
                    <h4>مواد مرتبطة</h4>
                    {(article.related || []).length === 0 && <p className="muted small">لا مواد مرتبطة في هذا التصنيف.</p>}
                    {(article.related || []).map((r: AnyRow) => (
                      <button key={r.id} className="lib-related" onClick={() => openArticle(r.id)}>
                        <strong data-no-translate>{r.number}</strong> <span data-no-translate>{r.title}</span>
                        <span className="muted small" data-no-translate>{r.doc_title}</span>
                      </button>
                    ))}
                  </section>
                  <section className="card sunnah-card">
                    <h4>سوابق من أرشيف المكتب</h4>
                    {(article.precedents || []).length === 0 && <p className="muted small">لم تُرصد سوابق مكتبية استندت إلى هذا النص.</p>}
                    {(article.precedents || []).map((p: AnyRow) => (
                      <a key={`${p.arc_id}-${p.page_no}`} className="lib-related" href={`/archive?arc=${p.arc_id}`}>
                        <strong data-no-translate>{p.archive_no}</strong> <span data-no-translate>{p.title}</span>
                        <span className="muted small">صفحة {p.page_no || 1}</span>
                      </a>
                    ))}
                  </section>
                </>
              )}
              {activeDoc && (
                <section className="card sunnah-card">
                  <h4>عن المستند</h4>
                  <p className="small" data-no-translate>{activeDoc.title}</p>
                  <p className="muted small">
                    <span data-no-translate>{activeDoc.edition || activeDoc.kind}</span> · {articlesCount(activeDoc.article_count)} ·{' '}
                    {language === 'en'
                      ? activeDoc.origin === 'seed'
                        ? 'seeded content'
                        : activeDoc.origin === 'sync'
                          ? 'synced source'
                          : 'manual upload'
                      : activeDoc.origin === 'seed'
                        ? 'تغذية أساسية'
                        : activeDoc.origin === 'sync'
                          ? 'مصدر مُزامن'
                          : 'رفع يدوي'}
                  </p>
                </section>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

function DeadlineCalculator() {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rule, setRule] = useState(DEADLINE_RULES[0].key);
  const [days, setDays] = useState('');
  const [skipFriday, setSkipFriday] = useState(true);
  const [result, setResult] = useState<AnyRow | null>(null);
  const [error, setError] = useState('');

  const calc = useCallback(() => {
    api
      .post('/lib/deadlines/calc', { date, rule, days: days ? Number(days) : undefined, skipFriday })
      .then((r) => {
        setResult(r);
        setError('');
      })
      .catch((e) => {
        setResult(null);
        setError(String(e?.message || e));
      });
  }, [date, rule, days, skipFriday]);

  useEffect(() => {
    calc();
  }, [calc]);

  return (
    <section className="card lib-deadline">
      <h4>⏳ احسب ميعادك</h4>
      <label className="small">
        تاريخ الحكم/الإجراء
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="small">
        نوع الميعاد
        <select value={rule} onChange={(e) => setRule(e.target.value)}>
          {DEADLINE_RULES.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label} ({r.days} يومًا)
            </option>
          ))}
        </select>
      </label>
      <label className="small">
        مدة مخصصة بالأيام (اختياري)
        <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} placeholder="تتجاوز النوع" />
      </label>
      <label className="lib-check">
        <input type="checkbox" checked={skipFriday} onChange={(e) => setSkipFriday(e.target.checked)} /> تجاوز أيام الجمعة
      </label>
      {error && <p className="muted small">{error}</p>}
      {result && (
        <div className="lib-deadline-result">
          <strong>{result.due}</strong>
          <span>
            {result.label} — {result.days} يومًا ({localizedWeekday(result.due, result.weekday)})
          </span>
          <span className="muted small" data-no-translate>{result.basis}</span>
        </div>
      )}
    </section>
  );
}

function ServicesTab() {
  return (
    <section className="stack">
      <div className="grid-2">
        <section className="card arb-card">
          <h3>بوابات السلطة القضائية اليمنية</h3>
          <p className="muted small">روابط الاستعلام الرسمية — تحتاج إنترنت، وتُفتح في نافذة مستقلة.</p>
          <div className="lib-services">
            {JUDICIAL_SERVICES.map((s: AnyRow) => (
              <a key={s.key} className="lib-service" href={s.url} target="_blank" rel="noreferrer">
                <strong>{s.title}</strong>
                <span className="muted small">{s.body}</span>
                <span className="pill">{s.org}</span>
              </a>
            ))}
          </div>
        </section>
        <section className="card arb-card">
          <h3>المصادر المعتمدة للمكتبة</h3>
          <p className="muted small">ثمانية مصادر رسمية تُزامَن وتُحفظ محليًا للبحث الدائم بلا إنترنت.</p>
          <div className="lib-services">
            {LIB_SOURCES.map((s: AnyRow) => (
              <a key={s.key} className="lib-service" href={s.url} target="_blank" rel="noreferrer">
                <strong>{s.name}</strong>
                <span className="muted small">{s.note}</span>
                <span className="muted small" dir="ltr">
                  {s.url}
                </span>
              </a>
            ))}
          </div>
        </section>
      </div>
      <section className="card arb-card">
        <h3>تصنيفات المكتبة</h3>
        <div className="lib-cat-grid">
          {LIB_CATEGORIES.map((c: AnyRow) => (
            <span key={c.key} className="chip">
              {c.icon} {c.name}
            </span>
          ))}
        </div>
      </section>
    </section>
  );
}
