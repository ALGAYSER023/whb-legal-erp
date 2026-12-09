import { useEffect, useMemo, useState } from 'react';
import { api, fileUrl, fmtDate, printUrl } from '../lib/api';
import { isNativeApp } from '../lib/connection';
import { useAuth } from '../lib/auth';
import {
  AREA_UNITS,
  NOTARY_CATEGORIES,
  NOTARY_TEMPLATES,
  NOTARY_TYPES,
} from '../../shared/notary.js';

type Doc = {
  id: string;
  doc_number: string;
  category: string;
  doc_type: string;
  registry_no?: string;
  doc_date: string;
  party_a_name?: string;
  party_b_name?: string;
  husband_name?: string;
  wife_name?: string;
  amount?: number | null;
  amount_currency?: string;
  status: string;
  file_key?: string;
  file_name?: string;
  ocr_status?: string;
  locked?: number;
};

const EMPTY_FORM: any = {
  category: 'deed',
  doc_type: 'بصيرة بيع عقار',
  registry_no: '',
  doc_date: new Date().toISOString().slice(0, 10),
  party_a_name: '',
  party_a_id: '',
  party_a_phone: '',
  party_b_name: '',
  party_b_id: '',
  party_b_phone: '',
  property_desc: '',
  boundaries: '',
  area_value: '',
  area_unit: 'متر',
  amount: '',
  amount_currency: 'YER',
  amount_words: '',
  witnesses: '',
  husband_name: '',
  wife_name: '',
  guardian_name: '',
  mahr_advance: '',
  mahr_deferred: '',
  conditions: '',
  notes: '',
};

const money = (value: number | null | undefined, currency?: string) =>
  value == null
    ? '—'
    : `${new Intl.NumberFormat('ar-YE', { maximumFractionDigits: 2 }).format(Number(value))} ${
        currency === 'USD' ? 'دولار' : currency === 'SAR' ? 'ريال سعودي' : 'ريال يمني'
      }`;

export default function NotaryPage() {
  const { settings, perms } = useAuth();
  const [items, setItems] = useState<Doc[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>({ ...EMPTY_FORM });
  const [file, setFile] = useState<File | null>(null);

  const canWrite = Boolean(perms?.canEdit) && Boolean(perms?.modules?.includes('notary'));
  const types = NOTARY_TYPES[form.category as keyof typeof NOTARY_TYPES] || NOTARY_TYPES.deed;
  const isMarriage = form.category === 'marriage';
  const templateTitle = useMemo(
    () => (settings?.profession === 'notary' ? 'الأمين الشرعي' : 'التوثيق والمحررات'),
    [settings?.profession]
  );

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (category) params.set('category', category);
      const res = await api.get(`/notary${params.toString() ? `?${params}` : ''}`);
      setItems(res.items || []);
      setCounts(res.counts || {});
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  const changeCategory = (id: string) => {
    setForm((f: any) => ({
      ...f,
      category: id,
      doc_type: NOTARY_TYPES[id as keyof typeof NOTARY_TYPES][0],
    }));
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setError('');
    setMsg('');
    try {
      let payload = { ...form };
      if (file) {
        const uploaded = await api.upload(file);
        payload = {
          ...payload,
          file_key: uploaded.key,
          file_name: file.name,
          file_mime: uploaded.mime || file.type,
          file_size: uploaded.size || file.size,
        };
      }
      const res = await api.post('/notary', payload);
      let ocrNote = '';
      if (file && res.item?.id) {
        /* النسخة الضوئية تُقرأ ضوئيًا تلقائيًا بعد الحفظ حتى تُبحث فورًا. */
        try {
          const ocr = await api.post(`/notary/${res.item.id}/ocr`);
          ocrNote = ` وقُرئت ضوئيًا (${ocr.pages || 1} صفحة).`;
        } catch {
          ocrNote = ' — تعذّرت القراءة الضوئية التلقائية؛ أعد تشغيلها من زر OCR.';
        }
      }
      setOpen(false);
      setForm({ ...EMPTY_FORM });
      setFile(null);
      setMsg(`حُفظ المحرر ${res.item?.doc_number || ''} وأُرشف وقُفل للقراءة فقط.${ocrNote}`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const openPrint = async (path: string) => {
    /* في تطبيق الجوال لا نفتح نافذة about:blank: أندرويد يرسلها إلى المتصفح
       على صفحة بيضاء. نفتح رابط الطباعة نفسه في متصفح الجهاز. */
    if (isNativeApp()) {
      setError('');
      window.open(printUrl(path), '_blank', 'noopener');
      return;
    }
    const win = window.open('', '_blank');
    setError('');
    try {
      if (win) {
        try {
          win.document.title = 'جارٍ تجهيز المحرر…';
          win.document.body.innerHTML =
            '<p style="font-family:sans-serif;padding:2rem;text-align:center">جارٍ تجهيز المحرر…</p>';
        } catch {
          /* نافذة لا تقبل الكتابة — يُكتب فيها المحرر بعد الجلب */
        }
      }
      const html = await api.html(path);
      if (!win) {
        setError('اسمح بفتح النوافذ المنبثقة لطباعة المحرر.');
        return;
      }
      win.document.open();
      win.document.write(html);
      win.document.close();
    } catch (e: any) {
      win?.close();
      setError(e.message);
    }
  };

  const runOcr = async (doc: Doc) => {
    setBusy(`ocr-${doc.id}`);
    setError('');
    setMsg('');
    try {
      const res = await api.post(`/notary/${doc.id}/ocr`);
      setMsg(`تمت القراءة الضوئية: ${res.chars ?? String(res.text || '').length} حرفًا، ${res.pages || 1} صفحة.`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{templateTitle}</h2>
        <p className="muted">
          بصائر البيع والرهن والهبة والوصايا والوكالات، وعقود الزواج والطلاق والرجعة — ترقيم تسلسلي، نسخة ضوئية مقفلة،
          وقراءة ضوئية للبحث الفوري، وطباعة بترويسة المكتب.
        </p>
      </section>

      <div className="notary-stats">
        <div className="card notary-stat">
          <span>إجمالي المحررات</span>
          <strong>{Number(counts.deed || 0) + Number(counts.marriage || 0)}</strong>
        </div>
        <div className="card notary-stat">
          <span>البصائر والمحررات</span>
          <strong>{counts.deed || 0}</strong>
        </div>
        <div className="card notary-stat">
          <span>عقود الزواج والأسرة</span>
          <strong>{counts.marriage || 0}</strong>
        </div>
      </div>

      {error && <div className="alert">{error}</div>}
      {msg && <div className="ok">{msg}</div>}

      <div className="card">
        <div className="notary-toolbar">
          <input
            placeholder="ابحث برقم المحرر، السجل، الأطراف، الشهود أو نص OCR…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') load();
            }}
          />
          <button type="button" className="btn ghost" onClick={load}>
            بحث
          </button>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">كل المحررات</option>
            {NOTARY_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          {canWrite && (
            <button type="button" className="btn primary" onClick={() => setOpen(true)}>
              + محرر جديد
            </button>
          )}
        </div>

        {loading ? (
          <p className="muted">جارٍ التحميل…</p>
        ) : items.length === 0 ? (
          <p className="muted">لا توجد محررات بعد. سجّل أول بصيرة أو عقد من زر «محرر جديد».</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>رقم المحرر</th>
                  <th>النوع</th>
                  <th>التاريخ</th>
                  <th>الأطراف</th>
                  <th>القيمة</th>
                  <th>النسخة الضوئية</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {items.map((doc) => (
                  <tr key={doc.id}>
                    <td dir="ltr">{doc.doc_number}</td>
                    <td>
                      {doc.doc_type}
                      {doc.registry_no ? <div className="muted small">سجل: {doc.registry_no}</div> : null}
                    </td>
                    <td>{fmtDate(doc.doc_date)}</td>
                    <td>
                      {doc.category === 'marriage'
                        ? [doc.husband_name, doc.wife_name].filter(Boolean).join(' — ') || '—'
                        : [doc.party_a_name, doc.party_b_name].filter(Boolean).join(' ← ') || '—'}
                    </td>
                    <td>{money(doc.amount, doc.amount_currency)}</td>
                    <td>
                      {doc.file_key ? (
                        <div className="notary-file">
                          <span className="pill">مقفلة</span>
                          <a className="small" href={fileUrl(doc.file_key)} target="_blank" rel="noreferrer">
                            عرض الملف
                          </a>
                          <button
                            type="button"
                            className="btn ghost small"
                            disabled={busy === `ocr-${doc.id}`}
                            onClick={() => runOcr(doc)}
                          >
                            {busy === `ocr-${doc.id}` ? 'جارٍ OCR…' : doc.ocr_status === 'ocr' ? 'إعادة OCR' : 'تشغيل OCR'}
                          </button>
                        </div>
                      ) : (
                        <span className="muted small">بلا نسخة</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => openPrint(`/notary/${doc.id}/print`)}
                      >
                        طباعة
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3>نماذج وصيغ جاهزة للطباعة</h3>
        <p className="muted small">تُطبع مباشرة بترويسة الأمين الشرعي/المكتب المسجلة في الإعدادات.</p>
        <div className="notary-templates">
          {NOTARY_TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              className="notary-template"
              onClick={() => openPrint(`/notary/templates/${t.id}/print`)}
            >
              <strong>{t.title}</strong>
              <span className="muted small">{t.hint}</span>
              <span className="btn ghost small">طباعة النموذج</span>
            </button>
          ))}
        </div>
      </div>

      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)} role="presentation">
          <div className="modal notary-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <header className="modal-head">
              <h3>تسجيل محرر جديد</h3>
              <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>
                إغلاق
              </button>
            </header>
            <form className="stack" onSubmit={create}>
              <div className="form-grid">
                <label>
                  التصنيف
                  <select value={form.category} onChange={(e) => changeCategory(e.target.value)}>
                    {NOTARY_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  نوع المحرر
                  <select
                    value={form.doc_type}
                    onChange={(e) => setForm({ ...form, doc_type: e.target.value })}
                  >
                    {types.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <label>
                  رقم السجل / القيد لدى الأمين
                  <input value={form.registry_no} onChange={(e) => setForm({ ...form, registry_no: e.target.value })} />
                </label>
                <label>
                  تاريخ التحرير
                  <input type="date" value={form.doc_date} onChange={(e) => setForm({ ...form, doc_date: e.target.value })} />
                </label>

                {isMarriage ? (
                  <>
                    <label>
                      الزوج
                      <input value={form.husband_name} onChange={(e) => setForm({ ...form, husband_name: e.target.value })} />
                    </label>
                    <label>
                      الزوجة
                      <input value={form.wife_name} onChange={(e) => setForm({ ...form, wife_name: e.target.value })} />
                    </label>
                    <label>
                      الولي
                      <input value={form.guardian_name} onChange={(e) => setForm({ ...form, guardian_name: e.target.value })} />
                    </label>
                    <label>
                      المهر المعجّل
                      <input
                        type="number"
                        value={form.mahr_advance}
                        onChange={(e) => setForm({ ...form, mahr_advance: e.target.value })}
                      />
                    </label>
                    <label>
                      المهر المؤجّل
                      <input
                        type="number"
                        value={form.mahr_deferred}
                        onChange={(e) => setForm({ ...form, mahr_deferred: e.target.value })}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label>
                      البائع / المتصرّف
                      <input value={form.party_a_name} onChange={(e) => setForm({ ...form, party_a_name: e.target.value })} />
                    </label>
                    <label>
                      هوية البائع
                      <input value={form.party_a_id} onChange={(e) => setForm({ ...form, party_a_id: e.target.value })} />
                    </label>
                    <label>
                      المشتري / المتصرّف له
                      <input value={form.party_b_name} onChange={(e) => setForm({ ...form, party_b_name: e.target.value })} />
                    </label>
                    <label>
                      هوية المشتري
                      <input value={form.party_b_id} onChange={(e) => setForm({ ...form, party_b_id: e.target.value })} />
                    </label>
                    <label className="span-2">
                      وصف العين والحدود
                      <textarea
                        rows={2}
                        value={form.property_desc}
                        onChange={(e) => setForm({ ...form, property_desc: e.target.value })}
                      />
                    </label>
                    <label>
                      الحدود
                      <input value={form.boundaries} onChange={(e) => setForm({ ...form, boundaries: e.target.value })} />
                    </label>
                    <label>
                      المساحة
                      <div className="notary-inline">
                        <input
                          type="number"
                          value={form.area_value}
                          onChange={(e) => setForm({ ...form, area_value: e.target.value })}
                        />
                        <select value={form.area_unit} onChange={(e) => setForm({ ...form, area_unit: e.target.value })}>
                          {AREA_UNITS.map((u) => (
                            <option key={u}>{u}</option>
                          ))}
                        </select>
                      </div>
                    </label>
                    <label>
                      الثمن / القيمة
                      <div className="notary-inline">
                        <input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                        <select
                          value={form.amount_currency}
                          onChange={(e) => setForm({ ...form, amount_currency: e.target.value })}
                        >
                          <option value="YER">ريال يمني</option>
                          <option value="SAR">ريال سعودي</option>
                          <option value="USD">دولار</option>
                        </select>
                      </div>
                    </label>
                    <label>
                      الثمن كتابةً
                      <input value={form.amount_words} onChange={(e) => setForm({ ...form, amount_words: e.target.value })} />
                    </label>
                  </>
                )}

                <label className="span-2">
                  الشروط
                  <textarea rows={2} value={form.conditions} onChange={(e) => setForm({ ...form, conditions: e.target.value })} />
                </label>
                <label className="span-2">
                  أسماء الشهود
                  <input value={form.witnesses} onChange={(e) => setForm({ ...form, witnesses: e.target.value })} />
                </label>
                <label className="span-2">
                  ملاحظات
                  <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                </label>
                <label className="span-2">
                  النسخة الضوئية (PDF أو صورة من كاميرا الجوال) — تُرشف وتُقفل للقراءة فقط
                  <input
                    type="file"
                    accept="application/pdf,image/*"
                    capture="environment"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                  />
                  {file && <span className="muted small">{file.name} — {Math.round(file.size / 1024)} ك.ب</span>}
                </label>
              </div>
              <footer className="modal-foot">
                <button className="btn ghost" type="button" onClick={() => setOpen(false)}>
                  إلغاء
                </button>
                <button className="btn primary" disabled={busy === 'save'}>
                  {busy === 'save' ? 'جارٍ الحفظ والأرشفة…' : 'حفظ وأرشفة المحرر'}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
