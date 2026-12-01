import { useEffect, useState } from 'react';
import { api, fileUrl } from '../lib/api';
import ClientPoas from './ClientPoas';

/**
 * نموذج الموكل: رمز تسلسلي CLT، وبيانات «الشخص المتابع للمكتب من طرف الموكل»
 * بدل حقول ولي الأمر، مع وكالة المتابع عند تفعيله، وإدارة الوكالات المتعددة.
 */
export default function ClientForm({
  initial,
  fields,
  busy,
  onCancel,
  onSaved,
}: {
  initial: any;
  fields: Record<string, any>;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const editing = Boolean(initial?.id);
  const [values, setValues] = useState<Record<string, any>>(() => {
    const v: Record<string, any> = {};
    for (const k of Object.keys(fields)) v[k] = initial?.[k] ?? '';
    if (!v.type) v.type = 'فرد';
    if (!v.status) v.status = 'نشط';
    if (!v.follower_is_agent) v.follower_is_agent = '0';
    return v;
  });
  const [busyLocal, setBusyLocal] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const set = (k: string, v: any) => setValues((s) => ({ ...s, [k]: v }));

  useEffect(() => {
    if (editing) return;
    api
      .get('/clients/code-preview')
      .then((r) => setValues((s) => (s.code ? s : { ...s, code: r.code || '' })))
      .catch(() => {});
  }, [editing]);

  const uploadFollowerPoa = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      const res = await api.upload(file);
      setValues((s) => ({
        ...s,
        follower_poa_file_key: res.key,
        follower_poa_file_name: file.name,
        follower_poa_file_mime: res.mime,
        follower_poa_file_size: res.size,
      }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!String(values.name || '').trim()) return setError('اسم الموكل مطلوب');
    if (!String(values.phone || '').trim()) return setError('هاتف الموكل مطلوب');
    setBusyLocal(true);
    setError('');
    try {
      const body: Record<string, any> = {};
      for (const k of Object.keys(fields)) body[k] = values[k] ?? '';
      body.follower_is_agent = values.follower_is_agent === '1' ? 1 : 0;
      if (!body.follower_is_agent) {
        body.follower_poa_file_key = '';
        body.follower_poa_file_name = '';
        body.follower_poa_file_mime = '';
        body.follower_poa_file_size = 0;
      }
      if (editing) await api.patch(`/clients/${initial.id}`, body);
      else await api.post('/clients', body);
      onSaved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyLocal(false);
    }
  };

  const agent = values.follower_is_agent === '1';

  return (
    <div className="modal-back" onClick={onCancel}>
      <form className="modal case-form" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>{editing ? `تعديل موكل — ${initial.code || ''}` : 'إضافة موكل'}</h3>
        {error && <div className="alert">{error}</div>}

        <h4 className="form-section">بيانات الموكل</h4>
        <div className="form-grid">
          <label>
            رمز الموكل
            <input value={values.code || ''} onChange={(e) => set('code', e.target.value)} placeholder="CLT-0001" />
            <span className="muted small">تسلسل تلقائي مستمر ويربط القضايا والوكالات في بطاقة الموكل</span>
          </label>
          <label>
            الاسم الكامل
            <input value={values.name || ''} onChange={(e) => set('name', e.target.value)} required />
          </label>
          <label>
            النوع
            <select value={values.type} onChange={(e) => set('type', e.target.value)}>
              {['فرد', 'شركة', 'جهة', 'ورثة', 'منظمة'].map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            الحالة
            <select value={values.status} onChange={(e) => set('status', e.target.value)}>
              {['نشط', 'موقوف', 'مؤرشف'].map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            الهاتف
            <input value={values.phone || ''} onChange={(e) => set('phone', e.target.value)} required />
          </label>
          <label>
            واتساب
            <input value={values.whatsapp || ''} onChange={(e) => set('whatsapp', e.target.value)} />
          </label>
          <label>
            الرقم الوطني / السجل
            <input value={values.national_id || ''} onChange={(e) => set('national_id', e.target.value)} />
          </label>
          <label>
            البريد
            <input value={values.email || ''} onChange={(e) => set('email', e.target.value)} />
          </label>
          <label className="span-2">
            العنوان
            <textarea rows={2} value={values.address || ''} onChange={(e) => set('address', e.target.value)} />
          </label>
        </div>

        <h4 className="form-section">الشخص المتابع للمكتب من طرف الموكل</h4>
        <div className="form-grid">
          <label>
            الاسم الكامل
            <input value={values.follower_name || ''} onChange={(e) => set('follower_name', e.target.value)} />
          </label>
          <label>
            الصفة / العلاقة بالموكل
            <input value={values.follower_relation || ''} onChange={(e) => set('follower_relation', e.target.value)} />
          </label>
          <label>
            رقم الهاتف
            <input value={values.follower_phone || ''} onChange={(e) => set('follower_phone', e.target.value)} />
          </label>
          <label className="span-2">
            هل المتابع وكيل عن الموكل وأسند وكالة للمكتب بموجب وكالته؟
            <select value={values.follower_is_agent} onChange={(e) => set('follower_is_agent', e.target.value)}>
              <option value="0">لا — متابعة فقط</option>
              <option value="1">نعم — وكيل وله وكالة مسندة للمكتب</option>
            </select>
          </label>
          {agent && (
            <label className="span-2">
              صورة وكالة المتابع الأساسية (سكانر / PDF)
              <input
                type="file"
                accept="application/pdf,image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadFollowerPoa(f);
                  e.target.value = '';
                }}
              />
              {uploading && <span className="muted small">جارٍ الرفع…</span>}
              {values.follower_poa_file_key && (
                <a className="link small" href={fileUrl(String(values.follower_poa_file_key))} target="_blank" rel="noreferrer">
                  فتح وكالة المتابع
                </a>
              )}
            </label>
          )}
        </div>

        <h4 className="form-section">ملاحظات</h4>
        <div className="form-grid">
          <label className="span-2">
            ملاحظات
            <textarea rows={3} value={values.notes || ''} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </div>

        {editing && <ClientPoas clientId={initial.id} />}

        <footer className="modal-foot">
          <button type="button" className="btn ghost" onClick={onCancel}>إلغاء</button>
          <button className="btn primary" disabled={busy || busyLocal || uploading}>
            {busy || busyLocal ? 'جارٍ الحفظ…' : 'حفظ'}
          </button>
        </footer>
      </form>
    </div>
  );
}
