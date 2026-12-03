import { useCallback, useEffect, useState } from 'react';
import { api, uiLocale } from '../lib/api';
import { useAuth } from '../lib/auth';

/**
 * لوحة ربط القضية بمراجع المكتبة القانونية.
 * تقترح النظامَ آليًا حسب موضوع القضية ونوعها ومحكمتها، مع بيان سبب كل اقتراح،
 * ثم تسمح بسحب المصدر إلى ملف القضية أو إزالته.
 */
export default function CaseLibraryPanel() {
  const { perms } = useAuth();
  const canEdit = perms?.canEdit !== false;
  const [cases, setCases] = useState<any[]>([]);
  const [caseId, setCaseId] = useState('');
  const [links, setLinks] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [analyzed, setAnalyzed] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    api
      .get('/cases?limit=100')
      .then((res) => setCases(res.items || []))
      .catch(() => setCases([]));
  }, []);

  const load = useCallback(async (id: string) => {
    if (!id) {
      setLinks([]);
      setSuggestions([]);
      setAnalyzed(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [linked, suggested] = await Promise.all([
        api.get(`/cases/${id}/library`),
        api.get(`/cases/${id}/library/suggest`),
      ]);
      setLinks(linked.items || []);
      setSuggestions(suggested.suggestions || []);
      setAnalyzed(suggested.analyzed || null);
    } catch (e: any) {
      setError(e.message);
      setLinks([]);
      setSuggestions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(caseId);
  }, [caseId, load]);

  const link = async (sourceId: string) => {
    setBusy(sourceId);
    setError('');
    try {
      await api.post(`/cases/${caseId}/library`, { source_id: sourceId });
      await load(caseId);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const unlink = async (linkId: string) => {
    setBusy(linkId);
    setError('');
    try {
      await api.del(`/cases/${caseId}/library/${linkId}`);
      await load(caseId);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card">
      <header className="module-head">
        <h3>مراجع قانونية مرتبطة بالقضية</h3>
        <select className="search" value={caseId} onChange={(e) => setCaseId(e.target.value)}>
          <option value="">— اختر قضية —</option>
          {cases.map((row: any) => (
            <option key={row.id} value={row.id}>
              {row.case_number} — {row.subject}
            </option>
          ))}
        </select>
      </header>

      <p className="muted small">
        يقترح النظام من المكتبة القانونية ما يتصل بموضوع القضية ونوعها ومحكمتها، ويبيّن سبب كل اقتراح. اسحب المصدر إلى
        ملف القضية ليظهر مع محاميها في المرافعة والطباعة.
      </p>

      {error && <div className="alert">{error}</div>}

      {!caseId && <p className="muted">اختر قضية لعرض مراجعها المقترحة والمرتبطة.</p>}

      {caseId && (
        <>
          {analyzed && (
            <div className="support-actions">
              <span className="muted small">حلّل النظام:</span>
              {[analyzed.type?.[0], analyzed.court?.[0], ...(analyzed.subject || []).slice(0, 5)]
                .filter(Boolean)
                .map((word: string) => (
                  <span className="chip" key={word}>
                    {word}
                  </span>
                ))}
            </div>
          )}

          <div
            className={`card${dragOver ? ' drop-target' : ''}`}
            onDragOver={(e) => {
              if (!canEdit) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'link';
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (!canEdit) return;
              const sourceId = e.dataTransfer.getData('text/library-source');
              if (sourceId) link(sourceId);
            }}
          >
            <header className="module-head">
              <h3>المراجع المرتبطة</h3>
              <span className="pill">{links.length} مرجع</span>
            </header>
            {canEdit && <p className="muted small drop-hint">اسحب أي اقتراح إلى هنا لإضافته إلى ملف القضية.</p>}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>المرجع</th>
                    <th>النوع / القانون</th>
                    <th>المحكمة</th>
                    <th>تاريخ الربط</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {links.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted center">
                        لا مراجع مرتبطة بعد — اختر من الاقتراحات أدناه.
                      </td>
                    </tr>
                  )}
                  {links.map((item: any) => (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.source.reference}</strong>
                        {item.source.excerpt && <p className="muted small">{item.source.excerpt}</p>}
                      </td>
                      <td>
                        {item.source.kind}
                        {item.source.law ? ` · ${item.source.law}` : ''}
                      </td>
                      <td>{item.source.court || '—'}</td>
                      <td className="muted small">{new Date(item.linked_at).toLocaleDateString(uiLocale())}</td>
                      <td className="actions">
                        {(item.source.has_attachment || item.source.source_url) && (
                          <a
                            className="btn ghost small"
                            href={item.source.has_attachment ? `/api/library/${item.source.id}/file` : item.source.source_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            فتح
                          </a>
                        )}
                        {canEdit && (
                          <button className="btn danger small" disabled={busy === item.id} onClick={() => unlink(item.id)}>
                            إزالة
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <header className="module-head">
              <h3>اقتراحات تلقائية من المكتبة</h3>
              <span className="pill">{loading ? '…' : `${suggestions.length} اقتراح`}</span>
            </header>
            {!loading && suggestions.length === 0 && (
              <p className="muted small">
                لا اقتراحات مطابقة — أضف موضوعًا أوضح للقضية، أو أدخل مراجع للمكتبة بنفس المصطلحات.
              </p>
            )}
            <div className="stack">
              {suggestions.map((item: any) => (
                <div
                  className="card"
                  key={item.source.id}
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/library-source', item.source.id);
                    e.dataTransfer.effectAllowed = 'link';
                  }}
                  title={canEdit ? 'اسحب إلى «المراجع المرتبطة» أو استخدم زر الربط' : undefined}
                >
                  <div className="module-head">
                    <div>
                      <strong>{item.source.reference}</strong>
                      <p className="muted small">
                        {item.source.kind}
                        {item.source.law ? ` · ${item.source.law}` : ''}
                        {item.source.year ? ` · ${item.source.year}` : ''}
                      </p>
                    </div>
                    <span className="pill">ملاءمة {item.score}</span>
                  </div>
                  {item.source.excerpt && <p className="muted small">{item.source.excerpt}</p>}
                  <div className="support-actions">
                    {(item.reasons || []).map((reason: string) => (
                      <span className="chip" key={reason}>
                        {reason}
                      </span>
                    ))}
                  </div>
                  {canEdit && (
                    <div className="modal-foot">
                      <button className="btn primary small" disabled={busy === item.source.id} onClick={() => link(item.source.id)}>
                        {busy === item.source.id ? 'جارٍ الربط…' : 'ربط بالقضية'}
                      </button>
                      {(item.source.has_attachment || item.source.source_url) && (
                        <a
                          className="btn ghost small"
                          href={item.source.has_attachment ? `/api/library/${item.source.id}/file` : item.source.source_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          فتح المصدر
                        </a>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
