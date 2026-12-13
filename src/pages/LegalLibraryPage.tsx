import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, printUrl, uiLocale } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { DEADLINE_RULES, LIB_SECTIONS, LIB_SOURCES, JUDICIAL_SERVICES } from '../../shared/legal-library.js';

/**
 * المكتبة القانونية الذكية: شجرة هرمية بثمانية أقسام وفروعها، رفع متعدد
 * الملفات إلى الفرع المختار، مكتبة أساسية مدمجة محمية، عارض قراءة كامل
 * بالأبواب والفصول والمواد، وتصدير حزمة Seed لحزمة التثبيت.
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
  const [filter, setFilter] = useState<{ section?: string; category?: string; doc?: string; label?: string }>({});
  const [article, setArticle] = useState<AnyRow | null>(null);
  const [docReader, setDocReader] = useState<AnyRow | null>(null);
  const [readerQuery, setReaderQuery] = useState('');
  const [favorites, setFavorites] = useState<AnyRow[]>([]);
  const [syncStatus, setSyncStatus] = useState<AnyRow | null>(null);
  const [syncBusy, setSyncBusy] = useState('');
  const [syncResult, setSyncResult] = useState('');
  const [keywordsDraft, setKeywordsDraft] = useState('');
  const [savingKeywords, setSavingKeywords] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadSection, setUploadSection] = useState(LIB_SECTIONS[0].key);
  const [uploadBranch, setUploadBranch] = useState(LIB_SECTIONS[0].branches[0].key);
  const [uploadKind, setUploadKind] = useState('كتاب');
  const [uploadBuiltin, setUploadBuiltin] = useState(false);
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const flash = (text: string) => {
    setMessage(text);
    setError('');
    window.setTimeout(() => setMessage(''), 6000);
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

  useEffect(() => {
    setKeywordsDraft(String(article?.keywords || ''));
  }, [article]);

  const saveKeywords = async () => {
    if (!article) return;
    setSavingKeywords(true);
    try {
      const res = await api.post(`/lib/articles/${article.id}/keywords`, { keywords: keywordsDraft });
      setArticle((a) => (a ? { ...a, keywords: res.keywords } : a));
      flash('حُفظت الكلمات المفتاحية وأُعيدت فهرسة المادة.');
    } catch (e) {
      warn(e);
    } finally {
      setSavingKeywords(false);
    }
  };

  const openArticle = async (id: string) => {
    try {
      const row = await api.get(`/lib/articles/${id}`);
      setArticle(row);
      setDocReader(null);
      setTab('library');
    } catch (e) {
      warn(e);
    }
  };

  const openDocument = async (id: string) => {
    try {
      const row = await api.get(`/lib/documents/${id}`);
      setDocReader(row);
      setArticle(null);
      setReaderQuery('');
      setTab('library');
    } catch (e) {
      warn(e);
    }
  };

  const removeDocument = async (doc: AnyRow) => {
    if (!window.confirm(`حذف «${doc.title}» من مكتبة المكتب؟`)) return;
    try {
      await api.del(`/lib/documents/${doc.id}`);
      flash('حُذف المستند من مكتبة المكتب.');
      if (docReader?.id === doc.id) setDocReader(null);
      loadTree();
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

  const copyText = async (payload: string, note: string) => {
    try {
      await navigator.clipboard.writeText(payload);
      flash(note);
    } catch {
      warn('تعذّر النسخ إلى الحافظة — انسخ النص يدويًا.');
    }
  };

  const copyCitation = () => {
    if (!article) return;
    void copyText(`${article.body}\n\nالإسناد: ${article.citation}`, 'نُسخ النص مع الإسناد الرسمي.');
  };

  const docCitation = (doc: AnyRow) =>
    `${doc.title}${doc.edition ? ` — ${doc.edition}` : ''}${doc.source ? ` — ${doc.source}` : ''}`;

  const copyDocument = () => {
    if (!docReader) return;
    const body = (docReader.articles || [])
      .map((a: AnyRow) => `${a.chapter ? `${a.chapter}\n` : ''}المادة (${a.number})${a.title ? ` — ${a.title}` : ''}\n${a.body}`)
      .join('\n\n');
    void copyText(`${body}\n\nالإسناد: ${docCitation(docReader)}`, 'نُسخ نص المستند كاملًا مع الإسناد.');
  };

  const copyArticleFromDoc = (a: AnyRow) => {
    if (!docReader) return;
    void copyText(
      `${a.chapter ? `${a.chapter}\n` : ''}المادة (${a.number})${a.title ? ` — ${a.title}` : ''}\n${a.body}\n\nالإسناد: ${a.number} من ${docCitation(docReader)}`,
      'نُسخت المادة مع الإسناد الرسمي.'
    );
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

  const activeSection = useMemo(
    () => LIB_SECTIONS.find((s) => s.key === uploadSection) || LIB_SECTIONS[0],
    [uploadSection]
  );

  const pickSection = (key: string) => {
    const section = LIB_SECTIONS.find((s) => s.key === key) || LIB_SECTIONS[0];
    setUploadSection(section.key);
    setUploadBranch(section.branches[0].key);
  };

  const uploadBooks = async () => {
    if (!uploadFiles.length) {
      warn('اختر ملفًا واحدًا على الأقل.');
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('section', uploadSection);
      form.append('branch', uploadBranch);
      form.append('kind', uploadKind);
      form.append('is_builtin', uploadBuiltin ? '1' : '0');
      for (const file of uploadFiles) form.append('files', file);
      const res = await api.postForm('/lib/upload', form);
      const list = res.results || [res];
      const done = list.filter((r: AnyRow) => r.doc_id);
      const failed = list.filter((r: AnyRow) => r.error);
      flash(
        `استُورد ${done.length} ملفًا وفُهرست ${done.reduce((n: number, r: AnyRow) => n + Number(r.articles || 0), 0)} مادة داخل الفرع.` +
          (failed.length ? ` تعذّر ${failed.length}.` : '')
      );
      setUploadOpen(false);
      setUploadFiles([]);
      if (fileRef.current) fileRef.current.value = '';
      loadTree();
    } catch (e) {
      warn(e);
    } finally {
      setUploading(false);
    }
  };

  const activeDoc = useMemo(() => {
    if (!tree || !filter.doc) return null;
    for (const s of tree.sections || []) {
      for (const b of s.branches || []) {
        const doc = (b.documents || []).find((d: AnyRow) => d.id === filter.doc);
        if (doc) return doc;
      }
    }
    return null;
  }, [tree, filter.doc]);

  const readerGroups = useMemo(() => {
    const needle = readerQuery.trim();
    const list = (docReader?.articles || []).filter((a: AnyRow) => {
      if (!needle) return true;
      return `${a.number} ${a.title || ''} ${a.body || ''} ${a.chapter || ''}`.includes(needle);
    });
    const groups: { chapter: string; articles: AnyRow[] }[] = [];
    for (const a of list) {
      const chapter = a.chapter || 'نص المستند';
      let group = groups.find((g) => g.chapter === chapter);
      if (!group) {
        group = { chapter, articles: [] };
        groups.push(group);
      }
      group.articles.push(a);
    }
    return groups;
  }, [docReader, readerQuery]);

  const searchHits = found ? found.results || [] : [];
  const resultCard = (r: AnyRow) => (
    <button key={r.id} className="lib-result" data-article-id={r.id} onClick={() => openArticle(r.id)}>
      <div className="lib-result-head">
        <strong data-no-translate>{r.number}</strong>
        <span data-no-translate>{r.title}</span>
        <span className="pill" data-no-translate>{r.category}</span>
      </div>
      <div className="lib-snippet" data-no-translate dangerouslySetInnerHTML={{ __html: r.snippet }} />
      <span className="muted small" data-no-translate>{r.citation}</span>
    </button>
  );

  return (
    <div className="stack lib-page">
      <section className="page-intro">
        <h2>المكتبة القانونية</h2>
        <p className="muted">
          ثمانية أقسام رئيسية بفروعها التخصصية، تُرفع إليها الكتب والملفات دفعة واحدة وتُفهرس تلقائيًا. عارض قراءة كامل
          بالأبواب والفصول والمواد، ومكتبة أساسية مدمجة تعمل بلا إنترنت، وتصدير حزمة Seed لحزمة التثبيت.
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
                            {found && (found.expanded || []).length > 0 && (
                  <div className="lib-expanded">
                    <span className="muted small">وُسّع البحث بمرادفات:</span>
                    {(found.expanded || []).slice(0, 12).map((w: string) => (
                      <span key={w} className="chip" data-no-translate>{w}</span>
                    ))}
                  </div>
                )}
                <div className="lib-quick">
              {['ميعاد الاستئناف', 'إيداع حكم التحكيم', 'النفقة', 'قواعد قضائية', 'نموذج عقد بيع', 'المعجم'].map((hint) => (
                <button key={hint} className="chip" onClick={() => setQuery(hint)}>
                  {hint}
                </button>
              ))}
            </div>
          </section>

          <div className="lib-grid">
            {/* الشجرة الهرمية */}
            <aside className="lib-col lib-tree">
              <h3>شجرة المكتبة</h3>
              {!tree && <p className="muted small">جارٍ التحميل…</p>}
              {(tree?.sections || []).map((s: AnyRow) => (
                <details key={s.key} className="lib-section" open={filter.section === s.key}>
                  <summary>
                    <span>{s.icon}</span> <span data-no-translate>{s.name}</span>
                    <span className="muted small">({s.count})</span>
                  </summary>
                  {(s.branches || []).map((b: AnyRow) => (
                    <details key={b.key} className="lib-branch" open={filter.category === b.key}>
                      <summary
                        onClick={() => setFilter({ section: s.key, category: b.key, label: b.name })}
                      >
                        <span data-no-translate>{b.name}</span>
                        <span className="muted small">({b.count})</span>
                      </summary>
                      {(b.documents || []).map((d: AnyRow) => (
                        <div key={d.id} className={`lib-doc-row${filter.doc === d.id ? ' active' : ''}`}>
                          <button className="lib-doc" onClick={() => openDocument(d.id)}>
                            <span data-no-translate>{d.title}</span>
                            <span className="muted small">
                              {articlesCount(d.article_count)}
                              {Number(d.is_builtin) === 1 ? ' · مدمج' : ''}
                            </span>
                          </button>
                          {canWrite && Number(d.is_builtin) !== 1 && (
                            <button className="lib-doc-del" title="حذف المستند" onClick={() => removeDocument(d)}>
                              ✕
                            </button>
                          )}
                        </div>
                      ))}
                    </details>
                  ))}
                </details>
              ))}

              <div className="lib-upload">
                <h4>رفع كتاب أو ملفات</h4>
                <button className="btn primary small" disabled={!canWrite} onClick={() => setUploadOpen(true)}>
                  ⬆ رفع ملفات إلى فرع محدد
                </button>
                <p className="muted small">
                  اختر القسم الرئيسي ثم الفرع التخصصي، وارفع عشرات الملفات (PDF / DOCX / TXT) دفعة واحدة.
                </p>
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
                {isAdmin && (
                  <a className="btn ghost small" href={printUrl('/lib/export/seed')} download>
                    ⬇ تصدير المكتبة الأساسية المدمجة (Export Core Library Seed)
                  </a>
                )}
              </div>
            </aside>

            {/* العارض */}
            <main className="lib-col lib-viewer">
              {!article && !docReader && !found && (
                <section className="card lib-empty">
                  <h3>اختر فرعًا أو ابدأ بالبحث</h3>
                  <p className="muted small">
                    تنقسم المكتبة إلى ثمانية أقسام رئيسية يتفرع منها التخصصات. انقر أي مستند لفتح عارض القراءة الكامل
                    بأبوابه وفصوله ومواده.
                  </p>
                  <p className="muted small">
                    {language === 'en'
                      ? `${(tree?.articles || 0).toLocaleString(uiLocale())} articles in ${tree?.documents || 0} documents.`
                      : `${(tree?.articles || 0).toLocaleString(uiLocale())} مادة ومبدأ في ${tree?.documents || 0} مستندًا — منها ${tree?.builtin || 0} مستندًا مدمجًا.`}
                  </p>
                </section>
              )}

              {/* عارض المستند الكامل */}
              {docReader && (
                <section className="card lib-reader">
                  <div className="module-head">
                    <div>
                      <h3 data-no-translate>{docReader.title}</h3>
                      <span className="muted small" data-no-translate>
                        {docReader.category}
                        {docReader.edition ? ` · ${docReader.edition}` : ''}
                        {Number(docReader.is_builtin) === 1 ? ' · مكتبة أساسية مدمجة' : ''}
                      </span>
                    </div>
                    <div className="lib-reader-actions">
                      <button className="btn primary small" onClick={copyDocument}>
                        📋 نسخ النص مع الإسناد الرسمي
                      </button>
                      <button className="btn ghost small" onClick={() => setDocReader(null)}>
                        ✕ إغلاق
                      </button>
                    </div>
                  </div>
                  <input
                    className="lib-reader-search"
                    value={readerQuery}
                    onChange={(e) => setReaderQuery(e.target.value)}
                    placeholder="بحث فوري داخل هذا المستند…"
                  />
                  <div className="muted small">
                    {readerGroups.reduce((n, g) => n + g.articles.length, 0)} مادة في {readerGroups.length} بابًا/فصلًا
                  </div>
                  {readerGroups.map((group) => (
                    <div key={group.chapter} className="lib-reader-chapter">
                      <h4 data-no-translate>{group.chapter}</h4>
                      {group.articles.map((a: AnyRow) => (
                        <article key={a.id} className="lib-reader-article">
                          <div className="lib-reader-article-head">
                            <strong data-no-translate>{a.number}</strong>
                            <span data-no-translate>{a.title}</span>
                            <button className="btn ghost small" onClick={() => copyArticleFromDoc(a)}>
                              نسخ مع الإسناد
                            </button>
                          </div>
                          <p data-no-translate>{a.body}</p>
                        </article>
                      ))}
                    </div>
                  ))}
                  <p className="muted small lib-disclaimer">
                    النصوص المدمجة محررة للاسترشاد السريع، وتُعتمد النسخة الرسمية بعد المزامنة أو رفع الأصل.
                  </p>
                </section>
              )}

              {!docReader && found && !article && (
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
                  {!searchHits.length && <p className="muted">لا نتائج مطابقة — جرّب صيغة أخرى أو جذر الكلمة.</p>}
                  {(found.groups || []).length > 0 ? (
                    <div className="lib-groups">
                      {(found.groups || []).map((g: AnyRow) => (
                        <section key={g.key} className="lib-group">
                          <h4>
                            {g.title} <span className="muted small">({g.count})</span>
                          </h4>
                          <div className="lib-results">{g.results.map(resultCard)}</div>
                        </section>
                      ))}
                    </div>
                  ) : (
                    <div className="lib-results">{searchHits.map(resultCard)}</div>
                  )}
                </section>
              )}

              {article && !docReader && (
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
                  {article.chapter && <p className="muted small" data-no-translate>{article.chapter}</p>}
                  <div className="lib-body" data-no-translate>{article.body}</div>
                  {canWrite && (
                    <div className="lib-keywords">
                      <label className="small">
                        الكلمات المفتاحية والمرادفات (تعديل للمحررين)
                        <textarea
                          value={keywordsDraft}
                          rows={2}
                          onChange={(e) => setKeywordsDraft(e.target.value)}
                          placeholder="أضف كلمات شعبية وقانونية مخصصة لهذه المادة…"
                        />
                      </label>
                      <button className="btn ghost small" disabled={savingKeywords} onClick={saveKeywords}>
                        {savingKeywords ? 'جارٍ الحفظ…' : 'حفظ الكلمات وإعادة الفهرسة'}
                      </button>
                    </div>
                  )}
                  <div className="lib-actions">
                    <button className="btn primary small" onClick={copyCitation}>
                      📋 نسخ النص مع الإسناد الرسمي
                    </button>
                    <button className="btn ghost small" onClick={() => toggleFavorite(article)}>
                      {article.favorite ? '★ في المفضلة' : '☆ أضف إلى المفضلة'}
                    </button>
                    <button className="btn ghost small" onClick={() => openDocument(article.doc_id)}>
                      📖 عارض المستند كاملًا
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
              {article && !docReader && (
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
                    {Number(activeDoc.is_builtin) === 1
                      ? 'مكتبة أساسية مدمجة'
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

      {/* نافذة الرفع المتعدد */}
      {uploadOpen && (
        <div className="lib-modal-backdrop" onClick={() => !uploading && setUploadOpen(false)}>
          <div className="card lib-modal" onClick={(e) => e.stopPropagation()}>
            <div className="module-head">
              <h3>رفع كتاب أو ملفات (PDF / DOCX / TXT)</h3>
              <button className="btn ghost small" disabled={uploading} onClick={() => setUploadOpen(false)}>
                ✕
              </button>
            </div>
            <div className="lib-upload-form">
              <label>
                القسم الرئيسي
                <select value={uploadSection} onChange={(e) => pickSection(e.target.value)}>
                  {LIB_SECTIONS.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.icon} {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                الفرع التخصصي
                <select value={uploadBranch} onChange={(e) => setUploadBranch(e.target.value)}>
                  {activeSection.branches.map((b) => (
                    <option key={b.key} value={b.key}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                نوع المحتوى
                <select value={uploadBuiltin ? '1' : '0'} onChange={(e) => setUploadBuiltin(e.target.value === '1')}>
                  <option value="0">مراجع المكتب الخاصة (قابلة للحذف)</option>
                  <option value="1">مكتبة أساسية ثابتة مدمجة (لا تُحذف من العميل)</option>
                </select>
              </label>
              <label>
                نوع المستند
                <select value={uploadKind} onChange={(e) => setUploadKind(e.target.value)}>
                  {['كتاب', 'قانون', 'لائحة', 'قواعد قضائية', 'دراسة', 'نموذج', 'دليل دعوى', 'تعليق فقهي', 'مصطلح'].map((k) => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="lib-upload-files">
                الملفات (اختيار متعدد — عشرات الملفات)
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.doc,.txt,application/pdf,text/plain"
                  disabled={uploading}
                  onChange={(e) => setUploadFiles(Array.from(e.target.files || []))}
                />
              </label>
              {uploadFiles.length > 0 && (
                <p className="muted small" data-no-translate>
                  {uploadFiles.length} ملفًا: {uploadFiles.slice(0, 4).map((f) => f.name).join('، ')}
                  {uploadFiles.length > 4 ? '…' : ''}
                </p>
              )}
            </div>
            <div className="lib-actions">
              <button className="btn primary" disabled={uploading || !uploadFiles.length} onClick={uploadBooks}>
                {uploading ? 'جارٍ الرفع والفهرسة…' : `رفع وفهرسة (${uploadFiles.length})`}
              </button>
              <button className="btn ghost" disabled={uploading} onClick={() => setUploadOpen(false)}>
                إلغاء
              </button>
            </div>
          </div>
        </div>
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
        <h3>شجرة تصنيفات المكتبة</h3>
        <div className="lib-section-grid">
          {LIB_SECTIONS.map((s) => (
            <div key={s.key} className="lib-section-card">
              <strong>
                {s.icon} {s.name}
              </strong>
              <ul>
                {s.branches.map((b) => (
                  <li key={b.key}>{b.name}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </section>
  );
}
