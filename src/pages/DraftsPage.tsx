import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fileUrl, fmtDate, printUrl } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import DraftSourcesBar from '../components/DraftSourcesBar';
import RichTextEditor, { type RichTextEditorHandle } from '../components/RichTextEditor';
import { editorTemplates } from '../lib/draft-templates';

/**
 * العرائض والمذكرات — محرّر بسيط ثم طباعة على A4 بترويسة المكتب.
 * الترويسة (الاسم/الشعار/العنوان/الهاتف/التذييل) تُقرأ من إعدادات المكتب في الخادم،
 * فما يكتبه السكرتير هنا يخرج جاهزًا على ورق المكتب بلا أي تنسيق يدوي.
 */

const KINDS = ['عريضة دعوى', 'مذكرة دفاع', 'إنذار قانوني', 'طلب/التماس', 'مراسلة', 'أخرى'];

type UsedRef = { id: string; reference: string; law?: string; quote?: string };

type DraftForm = {
  id?: string;
  kind: string;
  case_id: string;
  title: string;
  body: string;
  library_refs: UsedRef[];
  letterhead_mode: 'office' | 'official' | 'blank';
  locked?: number;
  version?: number;
  approved_by_name?: string;
  approved_at?: string;
  approved_sha256?: string;
  returned_reason?: string;
  returned_by_name?: string;
};

const EMPTY: DraftForm = {
  kind: KINDS[0],
  case_id: '',
  title: '',
  body: '',
  library_refs: [],
  letterhead_mode: 'office',
};

const htmlEsc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

function templateFor(kind: string, c: any) {
  const court = c?.court || '…………';
  const client = c?.client_name || '…………';
  const opponent = c?.opponent_name || '…………';
  const number = c?.case_number || '…………';
  const subject = c?.case_subject || c?.subject || '…………';
  if (kind === 'مذكرة دفاع') {
    return `إلى: محكمة ${court}
في القضية رقم: ${number} — ${client} ضد ${opponent}

الموضوع: مذكرة دفاع

أولًا: الوقائع
…………

ثانيًا: دفاعنا القانوني
…………

ثالثًا: الطلبات
1- …………
2- …………

وتفضلوا بقبول فائق الاحترام.`;
  }
  if (kind === 'إنذار قانوني') {
    return `الموجه إلى: ${opponent}
بخصوص: ${subject}

الموضوع: إنذار قانوني

بموجب هذا الإنذار الرسمي، ننبهكم إلى …………
وعليه، نطلب منكم ………… خلال مدة ………… من تاريخ استلامكم هذا الإنذار، وإلا سنضطر لاتخاذ كافة الإجراءات القانونية.

وتفضلوا بقبول فائق الاحترام.`;
  }
  if (kind === 'طلب/التماس') {
    return `إلى: محكمة ${court}
في القضية رقم: ${number}

الموضوع: طلب/التماس

نتقدم إلى عدالتكم بطلب …………

لذلك نلتمس من عدالتكم …………

وتفضلوا بقبول فائق الاحترام.`;
  }
  if (kind === 'مراسلة') {
    return `إلى: …………
تحية طيبة وبعد،

الموضوع: ${subject}

…………

وتفضلوا بقبول فائق الاحترام.`;
  }
  return `إلى: محكمة ${court}

المدعي: ${client}
المدعى عليه: ${opponent}

الموضوع: ${subject}

الوقائع:
…………

الطلبات:
1- …………
2- …………

الأسانيد القانونية:
…………

المرفقات:
1- …………`;
}

export default function DraftsPage() {
  const { language } = useI18n();
  const documentCount = (n: number) =>
    language === 'en' ? `${n} ${n === 1 ? 'document' : 'documents'}` : `${n} مستند`;
  const { user } = useAuth();
  const canApprove = user?.role === 'admin' || user?.role === 'lawyer';
  const [items, setItems] = useState<any[]>([]);
  const [cases, setCases] = useState<any[]>([]);
  const [form, setForm] = useState<DraftForm>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [refs, setRefs] = useState<any[]>([]);
  const [refsLoading, setRefsLoading] = useState(false);
  const [inbox, setInbox] = useState<{
    items: any[];
    count: number;
    delegation: any;
    delegated_from: any[];
  }>({ items: [], count: 0, delegation: null, delegated_from: [] });
  const [lawyers, setLawyers] = useState<any[]>([]);
  const [delegateTo, setDelegateTo] = useState('');
  const [delegateUntil, setDelegateUntil] = useState('');
  const editorRef = useRef<RichTextEditorHandle | null>(null);
  const [office, setOffice] = useState<any>({});
  const [libOpen, setLibOpen] = useState(false);
  const [libQuery, setLibQuery] = useState('');
  const [libResults, setLibResults] = useState<any[]>([]);
  const [libBusy, setLibBusy] = useState(false);
  // البحث الذكي للموكل/القضية وتعبئة الديباجة
  const [smartQuery, setSmartQuery] = useState('');
  const [smartResults, setSmartResults] = useState<any[]>([]);
  const [smartBusy, setSmartBusy] = useState(false);
  const [smartContext, setSmartContext] = useState<any>(null);

  const load = useCallback(async () => {
    const [drafts, caseList, settings] = await Promise.all([
      api.get('/drafts'),
      api.get('/cases?limit=500').catch(() => ({ items: [] })),
      api.get('/settings').catch(() => ({})),
    ]);
    setItems(drafts.items || []);
    setCases(caseList.items || []);
    setOffice(settings || {});
    if (!canApprove) return;
    const [box, staff] = await Promise.all([
      api.get('/drafts/approval-inbox').catch(() => null),
      user?.role === 'lawyer' ? api.get('/staff-list').catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
    ]);
    if (box) {
      setInbox({
        items: box.items || [],
        count: Number(box.count) || 0,
        delegation: box.delegation || null,
        delegated_from: box.delegated_from || [],
      });
    }
    setLawyers(
      (staff.items || []).filter((u: any) => u.role === 'lawyer' && u.id !== user?.id)
    );
  }, [canApprove, user?.id, user?.role]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const locked = Boolean(form.locked);

  const applyItem = (item: any) =>
    setForm({
      id: item.id,
      kind: item.kind || KINDS[0],
      case_id: item.case_id || '',
      title: item.title || '',
      body: item.body || '',
      library_refs: Array.isArray(item.library_refs) ? item.library_refs : [],
      letterhead_mode: ['office', 'official', 'blank'].includes(item.letterhead_mode)
        ? item.letterhead_mode
        : 'office',
      locked: Number(item.locked) || 0,
      version: Number(item.version) || 1,
      approved_by_name: item.approved_by_name || '',
      approved_at: item.approved_at || '',
      approved_sha256: item.approved_sha256 || '',
      returned_reason: item.returned_reason || '',
      returned_by_name: item.returned_by_name || '',
    });

  const selectedCase = useMemo(
    () => cases.find((c) => c.id === form.case_id),
    [cases, form.case_id]
  );

  const sheetOffice = useMemo(
    () => ({
      name: office.office_name,
      nameEn: office.name_en,
      specialties: office.specialties,
      manager: office.manager_name,
      license: office.license_no,
      address: office.address,
      phone: office.phone,
      whatsapp: office.whatsapp,
      email: office.email,
      website: office.website,
      template: office.template,
      mark: office.mark,
      logo: office.logo_key ? fileUrl(office.logo_key) : '',
    }),
    [office]
  );

  /* مراجع المكتبة المرتبطة بالقضية — تُقترح عند اختيار القضية */
  useEffect(() => {
    let alive = true;
    if (!form.case_id) {
      setRefs([]);
      return;
    }
    setRefsLoading(true);
    api
      .get(`/drafts/reference-options?case_id=${encodeURIComponent(form.case_id)}`)
      .then((res) => alive && setRefs(res.items || []))
      .catch(() => alive && setRefs([]))
      .finally(() => alive && setRefsLoading(false));
    return () => {
      alive = false;
    };
  }, [form.case_id]);

  useEffect(() => {
    const q = smartQuery.trim();
    if (q.length < 2) {
      setSmartResults([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setSmartBusy(true);
      try {
        const res = await api.get(`/smart/context?q=${encodeURIComponent(q)}`);
        if (alive) setSmartResults(res.items || []);
      } catch {
        if (alive) setSmartResults([]);
      } finally {
        if (alive) setSmartBusy(false);
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [smartQuery]);

  const contextPreamble = (row: any) => {
    const court = row.court_line || row.venue_entity || row.court || '…………';
    const cap = (v: any) => (v ? ` (${htmlEsc(v)})` : '');
    const date = row.opened_at ? String(row.opened_at).slice(0, 10) : '';
    return `<div style="text-align:center"><strong>${htmlEsc(court)}</strong></div>
<p><strong>الموكل:</strong> ${htmlEsc(row.client_name || '…………')}${cap(row.client_capacity)}</p>
<p><strong>الخصم:</strong> ${htmlEsc(row.opponent_name || '…………')}${cap(row.opponent_capacity)}</p>
<p><strong>القضية رقم:</strong> ${htmlEsc(row.case_number || '…………')}${date ? ` — <strong>تاريخها:</strong> ${htmlEsc(date)}` : ''}</p>
<hr/>`;
  };

  const pickSmartContext = (row: any) => {
    setSmartContext(row);
    setSmartQuery(`${row.client_name} — ${row.case_number}`);
    setSmartResults([]);
    setForm((f) => ({
      ...f,
      case_id: row.case_id,
      title: f.title || `${f.kind} — ${row.client_name || row.case_number || ''}`,
    }));
    editorRef.current?.insertHtml(contextPreamble(row));
  };

  useEffect(() => {
    if (!libOpen || libQuery.trim().length < 2) {
      setLibResults([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setLibBusy(true);
      try {
        const res = await api.get(`/lib/search?q=${encodeURIComponent(libQuery.trim())}&limit=8`);
        if (alive) setLibResults(res.results || []);
      } catch {
        if (alive) setLibResults([]);
      } finally {
        if (alive) setLibBusy(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [libOpen, libQuery]);

  const insertFromLibrary = async (row: any) => {
    try {
      const res = await api.get(`/lib/articles/${row.id}`);
      const item = res.item || res.article || res;
      const text = String(item.body || item.text || row.text || row.snippet || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1600);
      const citation = row.citation || item.citation || [row.number, row.doc_title].filter(Boolean).join(' — ');
      const law = row.law || item.law || item.doc_title || row.doc_title || '';
      const head = [citation, law && !String(citation).includes(law) ? `(${law})` : '']
        .filter(Boolean)
        .join(' ');
      editorRef.current?.insertHtml(
        `<blockquote><p><strong>${htmlEsc(head)}</strong></p><p>«${htmlEsc(text)}»</p></blockquote><p><br></p>`
      );
      setLibOpen(false);
      setLibQuery('');
      setLibResults([]);
    } catch (e: any) {
      setError(e.message || 'تعذّر إدراج النص');
    }
  };

  const insertReference = (ref: any) => {
    const quote = String(ref.quote || '').trim();
    const citation = `<blockquote>قال ${htmlEsc(ref.reference)}${ref.law ? ` (${htmlEsc(ref.law)})` : ''}: «${htmlEsc(quote)}».</blockquote>`;
    editorRef.current?.insertHtml(citation);
    setForm((f) => ({
      ...f,
      library_refs: f.library_refs.some((r) => r.id === ref.id)
        ? f.library_refs
        : [...f.library_refs, { id: ref.id, reference: ref.reference, law: ref.law || '', quote }],
    }));
  };

  /* إدراج HTML جاهز (مادة/مبدأ) في موضع المؤشر داخل المحرر */
  const insertHtmlAtCursor = (html: string) => {
    if (!String(html || '').trim()) return;
    editorRef.current?.insertHtml(html);
  };

  const removeReference = (id: string) =>
    setForm((f) => ({ ...f, library_refs: f.library_refs.filter((r) => r.id !== id) }));

  const reset = () => {
    setForm(EMPTY);
    setSaved('');
    setError('');
  };

  /** يحفظ المسودة ويعيد معرّفها — تستخدمه أزرار الطباعة والتصدير */
  const persist = async (): Promise<string | undefined> => {
    if (locked) return form.id;
    if (!form.title.trim()) throw new Error('اكتب عنوان المستند أولًا');
    const payload = {
      kind: form.kind,
      case_id: form.case_id || null,
      title: form.title.trim(),
      body: form.body,
      library_refs: form.library_refs,
      letterhead_mode: form.letterhead_mode,
    };
    if (form.id) {
      const updated = await api.put(`/drafts/${form.id}`, payload);
      if (updated.item) applyItem(updated.item);
      await load();
      return form.id;
    }
    const created = await api.post('/drafts', payload);
    if (created.item) applyItem(created.item);
    await load();
    return created.item?.id;
  };

  const save = async () => {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const savedId = await persist();
      setSaved(
        savedId
          ? 'حُفظ المستند وأصبح جاهزًا للاعتماد والطباعة، ورُبط بملف القضية وأرشيف الموكل.'
          : 'حُفظ المستند.'
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  /** الطباعة تحفظ أولًا إن كانت المسودة جديدة أو معدّلة، فلا يبقى الزر معطلًا */
  const printDraft = async () => {
    setBusy(true);
    setError('');
    try {
      const id = await persist();
      if (!id) throw new Error('تعذّر حفظ المستند قبل الطباعة');
      window.open(printUrl(`/drafts/${id}/print`), '_blank', 'noopener');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const exportDocx = async () => {
    setBusy(true);
    setError('');
    try {
      const id = await persist();
      if (!id) throw new Error('تعذّر حفظ المستند قبل التصدير');
      window.location.href = printUrl(`/drafts/${id}/docx`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (row: any) => {
    applyItem(row);
    setSaved('');
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const approveDraft = async (id: string) => {
    if (!window.confirm('بعد الاعتماد يُقفل متن المستند ولا يمكن تعديله إلا بنسخة جديدة. متابعة؟')) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const res = await api.post(`/drafts/${id}/approve`);
      if (res.item && form.id === id) applyItem(res.item);
      await load();
      setSaved('اعتُمد المستند وأُقفل متنه، ووُلّدت نسخته المعتمدة PDF داخل النظام على ترويسة المكتب ببصمة SHA-256 ثابتة، وسُجّل الاعتماد في سجل التدقيق.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const approve = () => (form.id ? approveDraft(form.id) : undefined);

  const returnDraft = async (row: any) => {
    const reason = window.prompt(`سبب إرجاع «${row.title}» للتعديل؟`);
    if (reason === null) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError('اكتب سبب الإرجاع (3 أحرف على الأقل)');
      return;
    }
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const res = await api.post(`/drafts/${row.id}/return`, { reason: trimmed });
      if (res.item) applyItem(res.item);
      await load();
      setSaved('أُعيد المستند إلى محرِّره مع السبب، وسُجّل الإرجاع في سجل التدقيق.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveDelegation = async () => {
    if (!delegateTo) return setError('اختر المحامي المفوَّض');
    if (!delegateUntil) return setError('اختر تاريخ انتهاء التفويض');
    setBusy(true);
    setError('');
    setSaved('');
    try {
      await api.post('/drafts/delegation', { to_user_id: delegateTo, expires_at: delegateUntil });
      setDelegateTo('');
      setDelegateUntil('');
      await load();
      setSaved('فُوّض اعتماد المستندات مؤقتًا، وأُشعر المحامي المفوَّض.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelDelegation = async () => {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      await api.del('/drafts/delegation');
      await load();
      setSaved('أُلغي التفويض المؤقت.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const newVersion = async () => {
    if (!form.id) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const res = await api.post(`/drafts/${form.id}/new-version`);
      if (res.item) applyItem(res.item);
      await load();
      setSaved(`أُنشئت نسخة جديدة (${res.item?.version || ''}) قابلة للتعديل.`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: any) => {
    if (!window.confirm(`حذف «${row.title}» نهائيًا؟`)) return;
    try {
      await api.del(`/drafts/${row.id}`);
      if (form.id === row.id) reset();
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="drafts-page">
      {canApprove && (
        <div className="card approval-inbox">
          <header className="module-head">
            <div>
              <h3>بانتظار اعتمادي</h3>
              <p className="muted small">
                مستندات طلب محرِّروها اعتمادها، والمسندة إليك أو المفوَّضة إليك مؤقتًا.
              </p>
            </div>
            <span className="pill">{documentCount(inbox.count)}</span>
          </header>

          {user?.role === 'lawyer' && (
            <div className="draft-delegation">
              {inbox.delegation ? (
                <span className="pill ok">
                  مفوَّض إلى {inbox.delegation.to_name} حتى {fmtDate(inbox.delegation.expires_at)}
                  <button type="button" onClick={cancelDelegation} disabled={busy} title="إلغاء التفويض">
                    إلغاء
                  </button>
                </span>
              ) : (
                <div className="delegation-controls">
                  <select value={delegateTo} onChange={(e) => setDelegateTo(e.target.value)}>
                    <option value="">تفويض مؤقت إلى…</option>
                    {lawyers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    min={new Date().toISOString().slice(0, 10)}
                    value={delegateUntil}
                    onChange={(e) => setDelegateUntil(e.target.value)}
                  />
                  <button type="button" className="btn ghost small" onClick={saveDelegation} disabled={busy}>
                    تفويض الاعتماد
                  </button>
                </div>
              )}
              {inbox.delegated_from.length > 0 && (
                <p className="muted small">
                  مفوَّض إليك من:{' '}
                  {inbox.delegated_from
                    .map((d: any) => `${d.name} حتى ${fmtDate(d.approval_delegate_until)}`)
                    .join(' · ')}
                </p>
              )}
            </div>
          )}

          {inbox.items.length === 0 ? (
            <p className="muted small">لا مستندات بانتظار اعتمادك حاليًا.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>العنوان</th>
                    <th>القضية</th>
                    <th>طلبه</th>
                    <th>وقت الطلب</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {inbox.items.map((row) => (
                    <tr key={row.id}>
                      <td data-no-translate>{row.title}</td>
                      <td data-no-translate>{row.case_number || row.client_name || '—'}</td>
                      <td data-no-translate>{row.created_by_name || '—'}</td>
                      <td className="muted small">{fmtDate(row.approval_requested_at)}</td>
                      <td className="row-actions">
                        <button className="btn ghost small" onClick={() => edit(row)}>
                          فتح
                        </button>
                        <button className="btn primary small" onClick={() => approveDraft(row.id)} disabled={busy}>
                          اعتماد
                        </button>
                        <button className="btn ghost small danger" onClick={() => returnDraft(row)} disabled={busy}>
                          إرجاع
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <header className="module-head">
          <div>
            <h3>{form.id ? 'تحرير مستند' : 'مستند جديد'}</h3>
            <p className="muted small">
              اكتب العريضة أو المذكرة، ثم اطبعها — تخرج تلقائيًا على ترويسة المكتب مع بيانات القضية.
            </p>
          </div>
          {form.id && (
            <button className="btn ghost small" onClick={reset}>
              مستند جديد
            </button>
          )}
        </header>

        {error && <div className="alert">{error}</div>}
        {saved && <div className="ok">{saved}</div>}
        {!locked && form.returned_reason && (
          <div className="alert">
            أُعيد المستند للتعديل: {form.returned_reason}
            {form.returned_by_name ? ` — ${form.returned_by_name}` : ''}
          </div>
        )}

        <div className="smart-client-search">
          <label>
            ابحث بالاسم الأول للموكل (أو رمز الموكل / رقم القضية)
            <input
              value={smartQuery}
              onChange={(e) => setSmartQuery(e.target.value)}
              placeholder="مثال: أحمد — أو م-٠٠٠١ — أو ٢٠٢٦/٠٠٠١"
              autoComplete="off"
            />
          </label>
          {smartBusy && <span className="muted small">جارٍ البحث…</span>}
          {smartResults.length > 0 && (
            <ul className="smart-results">
              {smartResults.map((row) => (
                <li key={row.case_id}>
                  <button type="button" onClick={() => pickSmartContext(row)}>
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
          {smartContext && (
            <p className="ok small">
              عُبّئت الديباجة: {smartContext.client_name} ({smartContext.client_capacity || '—'}) ضد{' '}
              {smartContext.opponent_name || '—'} ({smartContext.opponent_capacity || '—'}) — {smartContext.court_line || '—'}
            </p>
          )}
        </div>

        <div className="form-grid">
          <label>
            نوع المستند
            <select disabled={locked} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            القضية (اختياري)
            <select
              disabled={locked}
              value={form.case_id}
              onChange={(e) => {
                const c = cases.find((x) => x.id === e.target.value);
                setForm({
                  ...form,
                  case_id: e.target.value,
                  title: form.title || (c ? `${form.kind} — ${c.client_name || c.case_number || ''}` : form.title),
                });
              }}
            >
              <option value="">— بلا قضية —</option>
              {cases.map((c) => (
                <option data-no-translate key={c.id} value={c.id}>
                  {c.case_number} — {c.client_name || c.subject || 'قضية'}
                </option>
              ))}
            </select>
          </label>
          <label className="span-2">
            العنوان
            <input
              disabled={locked}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="مثال: مذكرة دفاع في الدعوى رقم …"
            />
          </label>
          <div className="span-2 draft-editor">
            <div className="draft-editor-text">
              <div className="draft-letterhead-row">
                <label>
                  شكل الإخراج عند الطباعة
                  <select
                    disabled={locked}
                    value={form.letterhead_mode}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        letterhead_mode: e.target.value as DraftForm['letterhead_mode'],
                      }))
                    }
                  >
                    <option value="office">ترويسة مكتب المحاماة</option>
                    <option value="official">الترويسة الرسمية — وزارة العدل / المحكمة</option>
                    <option value="blank">صفحة بيضاء بلا ترويسة (ورق مطبوع مسبقًا)</option>
                  </select>
                </label>
                <span className="muted small">
                  يُطبّق الشكل على المعاينة والطباعة وتصدير Word معًا.
                </span>
              </div>
              <DraftSourcesBar
                seed={`${form.title} ${form.kind} ${selectedCase?.type || ''} ${selectedCase?.case_subject || selectedCase?.subject || ''}`}
                onInsertHtml={insertHtmlAtCursor}
              />
              <RichTextEditor
                ref={editorRef}
                value={form.body}
                onChange={(html) => setForm((f) => ({ ...f, body: html }))}
                disabled={locked}
                office={sheetOffice}
                font={office.font}
                reference={selectedCase?.case_number || ''}
                court={selectedCase?.court || ''}
                letterheadMode={form.letterhead_mode}
                onOpenLibrary={locked ? undefined : () => setLibOpen(true)}
                templates={editorTemplates({
                  court: selectedCase?.court,
                  caseNumber: selectedCase?.case_number,
                  subject: selectedCase?.case_subject || selectedCase?.subject,
                  clientName: selectedCase?.client_name,
                  opponentName: selectedCase?.opponent_name,
                  lawyerName: office.manager_name || (user as any)?.name || user?.username,
                  officeName: office.office_name,
                })}
              />
              <p className="muted small">
                {locked
                  ? 'المستند معتمد ومقفل — أنشئ نسخة جديدة للتعديل.'
                  : 'الإدراج يذهب إلى موضع المؤشر داخل النص مباشرة. احفظ قبل الطباعة إن ظهرت المسودة جديدة.'}
              </p>
            </div>
          </div>
          {form.library_refs.length > 0 && (
            <div className="span-2 used-refs">
              <span className="muted small">المراجع المستخدمة (تُحفظ مع المستند وتُطبع):</span>
              {form.library_refs.map((ref) => (
                <span className="chip" key={ref.id}>
                  {ref.reference}
                  {!locked && (
                    <button type="button" onClick={() => removeReference(ref.id)} aria-label="إزالة المرجع">
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        {form.case_id && (
          <section className="draft-refs">
            <header className="module-head">
              <h4>مراجع المكتبة المرتبطة بالقضية</h4>
              <span className="muted small">
                {refsLoading ? 'جارٍ التحميل…' : `${refs.length} مرجع`}
              </span>
            </header>
            {!refsLoading && refs.length === 0 && (
              <p className="muted small">
                لا توجد مراجع مرتبطة بهذه القضية. اربطها من صفحة القضية أو من «ربط المكتبة» لتظهر هنا.
              </p>
            )}
            {refs.map((ref) => (
              <article className="ref-item" key={ref.id}>
                <div>
                  <strong>{ref.reference}</strong>
                  <span className="muted small">
                    {ref.kind ? ` · ${ref.kind}` : ''}
                    {ref.law ? ` · ${ref.law}` : ''}
                    {ref.year ? ` · ${ref.year}` : ''}
                  </span>
                  <p className="ref-quote">«{String(ref.quote || '').replace(/\s+/g, ' ').slice(0, 220) || '—'}»</p>
                </div>
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={locked || form.library_refs.some((r) => r.id === ref.id)}
                  onClick={() => insertReference(ref)}
                >
                  {form.library_refs.some((r) => r.id === ref.id) ? 'أُدرج' : 'إدراج اقتباس'}
                </button>
              </article>
            ))}
          </section>
        )}

        <footer className="modal-foot drafts-actions">
          {locked ? (
            <span
              className="pill ok"
              title={form.approved_sha256 ? `SHA-256: ${form.approved_sha256}` : undefined}
            >
              معتمد — النسخة {form.version || 1}
              {form.approved_by_name ? ` · ${form.approved_by_name}` : ''}
              {form.approved_at ? ` · ${fmtDate(form.approved_at)}` : ''}
              {form.approved_sha256 ? ` · بصمة ${form.approved_sha256.slice(0, 12)}…` : ''}
            </span>
          ) : (
            <span className="pill">{form.id ? 'مسودة' : 'جديد'}</span>
          )}
          <button
            type="button"
            className="btn ghost"
            disabled={locked}
            onClick={() => {
              const list = editorTemplates({
                court: selectedCase?.court,
                caseNumber: selectedCase?.case_number,
                subject: selectedCase?.case_subject || selectedCase?.subject,
                clientName: selectedCase?.client_name,
                opponentName: selectedCase?.opponent_name,
                lawyerName: office.manager_name || (user as any)?.name || user?.username,
                officeName: office.office_name,
              });
              const pick =
                form.kind === 'مذكرة دفاع' ? list[1] : form.kind === 'طلب/التماس' ? list[2] : list[0];
              editorRef.current?.insertHtml(pick.html);
            }}
            title="يُدرج الهيكل القضائي اليمني مع بيانات القضية في موضع المؤشر"
          >
            إدراج قالب {form.kind}
          </button>
          {!locked && (
            <button type="button" className="btn success" onClick={save} disabled={busy}>
              {busy ? 'جارٍ الحفظ…' : form.id ? 'حفظ التعديل' : 'حفظ المستند'}
            </button>
          )}
          {!locked && form.id && canApprove && (
            <button type="button" className="btn primary" onClick={approve} disabled={busy}>
              اعتماد المستند
            </button>
          )}
          {locked && (
            <button type="button" className="btn primary" onClick={newVersion} disabled={busy}>
              نسخة جديدة للتعديل
            </button>
          )}
          <button
            type="button"
            className="btn gold"
            onClick={printDraft}
            disabled={busy}
            title="يحفظ المستند ثم يولّد PDF بالترويسة المختارة للطباعة أو الحفظ"
          >
            طباعة / PDF
          </button>
          <button
            type="button"
            className="btn"
            onClick={exportDocx}
            disabled={busy}
            title="يحفظ المستند ثم يصدّره Word (.docx) بالترويسة المختارة"
          >
            تصدير Word (.docx)
          </button>
        </footer>
        {!locked && form.id && !canApprove && (
          <p className="muted small">اعتماد المستند متاح للمحامي أو مدير المكتب. يمكنك حفظه كمسودة وإرساله للمراجعة.</p>
        )}
      </div>

      <div className="card">
        <header className="module-head">
          <h3>المستندات المحرَّرة</h3>
          <span className="muted small">{documentCount(items.length)}</span>
        </header>
        {items.length === 0 ? (
          <p className="muted">لا توجد عرائض أو مذكرات بعد. اكتب أول مستند أعلاه.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>العنوان</th>
                  <th>النوع</th>
                  <th>القضية</th>
                  <th>النسخة</th>
                  <th>الحالة</th>
                  <th>آخر تعديل</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <td data-no-translate>{row.title}</td>
                    <td data-no-translate>{row.kind}</td>
                    <td data-no-translate>{row.case_number || row.client_name || '—'}</td>
                    <td className="muted small">v{row.version || 1}</td>
                    <td>
                      <span className={`pill${row.locked ? ' ok' : ''}`}>
                        {row.locked
                          ? `معتمد · ${row.approved_by_name || ''}`
                          : row.returned_reason
                            ? `مُعاد · ${row.returned_by_name || ''}`
                            : 'مسودة'}
                      </span>
                    </td>
                    <td>{fmtDate(row.updated_at)}</td>
                    <td className="row-actions">
                      <button className="btn ghost small" onClick={() => edit(row)}>
                        تحرير
                      </button>
                      <button
                        className="btn ghost small"
                        onClick={() => window.open(printUrl(`/drafts/${row.id}/print`), '_blank', 'noopener')}
                        title={
                          row.locked
                            ? 'طباعة PDF للنسخة المعتمدة كما اعتُمدت (نفس البصمة)'
                            : 'يولّد الخادم نسخة PDF على ترويسة المكتب للطباعة أو الحفظ'
                        }
                      >
                        {row.locked ? 'طباعة المعتمد' : 'طباعة'}
                      </button>
                      <a
                        className="btn ghost small"
                        href={printUrl(`/drafts/${row.id}/export`)}
                        download
                        title={
                          row.locked
                            ? 'نسخة HTML من المستند المعتمد على الأكليشة — يمكن طباعتها أو حفظها PDF من المتصفح'
                            : 'نسخة HTML بترويسة المكتب — يمكن طباعتها أو حفظها PDF من المتصفح'
                        }
                      >
                        {row.locked ? 'HTML المعتمد' : 'HTML'}
                      </a>
                      {row.locked && (
                        <a
                          className="btn ghost small"
                          href={printUrl(`/drafts/${row.id}/approved`)}
                          download
                          title={
                            row.approved_sha256
                              ? `تنزيل النسخة المعتمدة المخزّنة كما اعتُمدت (SHA-256: ${row.approved_sha256})`
                              : 'تنزيل النسخة المعتمدة المخزّنة كما اعتُمدت'
                          }
                        >
                          تنزيل المعتمد
                        </a>
                      )}
                      <button
                        className="btn ghost small danger"
                        onClick={() => remove(row)}
                        disabled={Boolean(row.locked)}
                        title={row.locked ? 'المستند المعتمد لا يُحذف نهائيًا — أنشئ نسخة جديدة للتعديل' : undefined}
                      >
                        حذف
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {libOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="إدراج مادة من المكتبة">
          <div className="modal-card lib-insert">
            <header className="module-head">
              <h3>إدراج نص مادة قانونية أو قاعدة قضائية</h3>
              <button type="button" className="btn ghost small" onClick={() => setLibOpen(false)}>
                إغلاق
              </button>
            </header>
            <input
              autoFocus
              value={libQuery}
              onChange={(e) => setLibQuery(e.target.value)}
              placeholder="ابحث في المكتبة: مادة، مبدأ، قانون…"
            />
            {libBusy && <p className="muted small">جارٍ البحث…</p>}
            {!libBusy && libQuery.trim().length >= 2 && libResults.length === 0 && (
              <p className="muted small">لا نتائج مطابقة.</p>
            )}
            <ul className="lib-insert-results">
              {libResults.map((row) => (
                <li key={row.id}>
                  <button type="button" onClick={() => insertFromLibrary(row)}>
                    <strong>{row.citation || row.number}</strong>
                    <span className="muted small">{String(row.snippet || '').replace(/<[^>]+>/g, ' ').slice(0, 160)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
