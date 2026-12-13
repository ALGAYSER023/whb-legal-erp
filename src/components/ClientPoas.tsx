import { useCallback, useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { api, fileUrl } from '../lib/api';

/**
 * الوكالات المتعددة للموكل: كل وكالة برقمها وقيدها وجهتها وتاريخها وأسماء
 * الموكلين فيها وملف سكانر/PDF مستقل. تعمل محليًا مع مخزن ملفات المكتب.
 */
export default function ClientPoas({ clientId, onChanged }: { clientId: string; onChanged?: () => void }) {
  const [items, setItems] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState({
    poa_number: '',
    court_reg_no: '',
    court_name: '',
    issued_at: '',
    clients_names: '',
    file_key: '',
    file_name: '',
    file_mime: '',
    file_size: 0,
  });

  const load = useCallback(() => {
    api
      .get(`/clients/${clientId}/poas`)
      .then((r) => setItems(r.items || []))
      .catch((e: any) => setError(e.message));
  }, [clientId]);

  useEffect(load, [load]);

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const upload = async (file: File) => {
    setBusy('upload');
    setError('');
    try {
      const res = await api.upload(file);
      setForm((f) => ({ ...f, file_key: res.key, file_name: res.name, file_mime: res.mime, file_size: res.size }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const add = async () => {
    setBusy('save');
    setError('');
    try {
      await api.post(`/clients/${clientId}/poas`, form);
      setNotice('أُضيفت الوكالة إلى ملف الموكل.');
      setForm({
        poa_number: '',
        court_reg_no: '',
        court_name: '',
        issued_at: '',
        clients_names: '',
        file_key: '',
        file_name: '',
        file_mime: '',
        file_size: 0,
      });
      setOpen(false);
      load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const remove = async (id: string) => {
    if (!confirm('حذف هذه الوكالة من ملف الموكل؟')) return;
    setBusy(id);
    setError('');
    try {
      await api.del(`/clients/${clientId}/poas/${id}`);
      load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card">
      <header className="module-head">
        <h3>توكيلات الموكل <span className="pill">{items.length}</span></h3>
        <button type="button" className="btn primary small" onClick={() => setOpen((v) => !v)}>
          {open ? 'إغلاق' : '+ رفع توكيل'}
        </button>
      </header>
      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok small">{notice}</div>}
      {open && (
        <div className="poa-form">
          <div className="form-grid">
            <label>
              رقم الوكالة
              <input
                value={form.poa_number}
                onChange={(e) => set('poa_number', e.target.value)}
                placeholder="يُولَّد تلقائيًا إن تركته فارغًا"
              />
            </label>
            <label>
              رقم القيد في المحكمة / قلم التوثيق
              <input value={form.court_reg_no} onChange={(e) => set('court_reg_no', e.target.value)} />
            </label>
            <label>
              اسم المحكمة / الجهة الموثقة
              <input value={form.court_name} onChange={(e) => set('court_name', e.target.value)} />
            </label>
            <label>
              تاريخ قيد الوكالة
              <input type="date" value={form.issued_at} onChange={(e) => set('issued_at', e.target.value)} />
            </label>
            <label className="span-2">
              اسم الموكل (أو الموكلين) في هذه الوكالة
              <input
                value={form.clients_names}
                onChange={(e) => set('clients_names', e.target.value)}
                placeholder="مثال: أحمد محمد علي — شركة النور للتجارة"
              />
            </label>
            <div className="span-2 row-actions wrap">
              <label className="btn ghost small poa-camera-btn">
                📎 ملف التوكيل (PDF أو صور)
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  className="hidden-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload(f);
                    e.target.value = '';
                  }}
                />
              </label>
              <label className="btn ghost small poa-camera-btn">
                <Camera size={14} /> تصوير التوكيل بالكاميرا
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {busy === 'upload' && <span className="muted small">جارٍ الرفع…</span>}
              {form.file_key && (
                <a href={fileUrl(form.file_key)} target="_blank" rel="noreferrer" className="link small">
                  فتح الملف المرفوع
                </a>
              )}
            </div>
          </div>
          <button type="button" className="btn primary" disabled={busy === 'save'} onClick={add}>
            {busy === 'save' ? 'جارٍ الحفظ…' : 'حفظ الوكالة'}
          </button>
        </div>
      )}
      {items.length === 0 ? (
        <p className="muted small">لا وكالات مسجّلة — أضف الوكالة الأصلية وأي وكالة لاحقة.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>رقم الوكالة</th>
                <th>القيد</th>
                <th>الجهة الموثقة</th>
                <th>التاريخ</th>
                <th>الموكلون فيها</th>
                <th>الملف</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td dir="ltr">{p.poa_number}</td>
                  <td>{p.court_reg_no || '—'}</td>
                  <td>{p.court_name || '—'}</td>
                  <td>{p.issued_at || '—'}</td>
                  <td className="small">{p.clients_names || '—'}</td>
                  <td>
                    {p.file_key ? (
                      <a className="link small" href={fileUrl(p.file_key)} target="_blank" rel="noreferrer">
                        عرض
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <button type="button" className="btn danger small" disabled={busy === p.id} onClick={() => remove(p.id)}>
                      حذف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
