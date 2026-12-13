import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, FilePlus2, Trash2 } from 'lucide-react';
import { api, fileUrl } from '../lib/api';
import ClientPoas from './ClientPoas';

type DraftPoa = {
  id: string;
  poa_number: string;
  court_reg_no: string;
  court_name: string;
  issued_at: string;
  clients_names: string;
  file: File | null;
};

const emptyPoa = (names = ''): DraftPoa => ({
  id: crypto.randomUUID(),
  poa_number: '',
  court_reg_no: '',
  court_name: '',
  issued_at: '',
  clients_names: names,
  file: null,
});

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
  const navigate = useNavigate();
  const savedClientId = useRef('');
  const savedPoaIds = useRef<Set<string>>(new Set());
  const [poas, setPoas] = useState<DraftPoa[]>([]);
  const [afterSave, setAfterSave] = useState<'case' | 'client'>('case');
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
        follower_poa_file_name: res.name,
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
      let clientId = editing ? String(initial.id) : savedClientId.current;
      if (editing) {
        await api.patch(`/clients/${initial.id}`, body);
      } else if (!clientId) {
        const created = await api.post('/clients', body);
        clientId = String(created?.item?.id || '');
        if (!clientId) throw new Error('حُفظ الموكل لكن تعذر قراءة رقمه — أعد فتح قائمة الموكلين');
        savedClientId.current = clientId;
      }

      /* حفظ التوكيلات المرفقة مع الموكل فور إنشاء الملف */
      if (!editing && clientId) {
        for (const poa of poas) {
          if (savedPoaIds.current.has(poa.id)) continue;
          if (!poa.file && !poa.poa_number.trim()) continue;
          let fileMeta: Record<string, any> = {};
          if (poa.file) {
            const up = await api.upload(poa.file);
            fileMeta = {
              file_key: up.key,
              file_name: up.name,
              file_mime: up.mime,
              file_size: up.size,
            };
          }
          await api.post(`/clients/${clientId}/poas`, {
            poa_number: poa.poa_number.trim(),
            court_reg_no: poa.court_reg_no.trim(),
            court_name: poa.court_name.trim(),
            issued_at: poa.issued_at,
            clients_names: poa.clients_names.trim() || values.name,
            ...fileMeta,
          });
          savedPoaIds.current.add(poa.id);
        }
      }

      onSaved();
      if (!editing && clientId) {
        navigate(afterSave === 'case' ? `/cases?new=1&client=${clientId}` : `/clients/${clientId}`);
      }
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
            <input value={values.code || ''} onChange={(e) => set('code', e.target.value)} placeholder="م-٠٠٠١" />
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

        {!editing && (
          <>
            <h4 className="form-section">التوكيلات ومرفقات الموكل</h4>
            <p className="muted small">
              أضف توكيلًا أو أكثر (صورة أو PDF). كل توكيل يُحفظ في ملف الموكل ويُفهرس تلقائيًا في
              أرشيفه. يمكنك تصوير الوكالة بالكاميرا مباشرة.
            </p>
            <div className="row-actions wrap poa-add-actions">
              <button type="button" className="btn ghost small" onClick={() => setPoas((p) => [...p, emptyPoa(String(values.name || ''))])}>
                <FilePlus2 size={14} /> إضافة توكيل
              </button>
              <label className="btn ghost small poa-camera-btn">
                <Camera size={14} /> تصوير توكيل
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden-input"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) setPoas((p) => [...p, { ...emptyPoa(String(values.name || '')), file }]);
                    e.target.value = '';
                  }}
                />
              </label>
              <label className="btn ghost small poa-camera-btn">
                📎 عدة ملفات (PDF/صور)
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  multiple
                  className="hidden-input"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    if (files.length) {
                      setPoas((p) => [...p, ...files.map((file) => ({ ...emptyPoa(String(values.name || '')), file }))]);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {poas.map((poa, index) => (
              <div key={poa.id} className="poa-draft">
                <div className="module-head">
                  <strong>توكيل {index + 1}</strong>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="حذف التوكيل"
                    onClick={() => setPoas((p) => p.filter((x) => x.id !== poa.id))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <div className="form-grid">
                  <label>
                    رقم التوكيل (اختياري — يُولّد تلقائيًا)
                    <input
                      value={poa.poa_number}
                      onChange={(e) => setPoas((p) => p.map((x) => (x.id === poa.id ? { ...x, poa_number: e.target.value } : x)))}
                    />
                  </label>
                  <label>
                    تاريخ التوكيل
                    <input
                      type="date"
                      value={poa.issued_at}
                      onChange={(e) => setPoas((p) => p.map((x) => (x.id === poa.id ? { ...x, issued_at: e.target.value } : x)))}
                    />
                  </label>
                  <label>
                    الجهة الموثقة
                    <input
                      value={poa.court_name}
                      onChange={(e) => setPoas((p) => p.map((x) => (x.id === poa.id ? { ...x, court_name: e.target.value } : x)))}
                      placeholder="المحكمة / قلم التوثيق"
                    />
                  </label>
                  <label>
                    رقم القيد
                    <input
                      value={poa.court_reg_no}
                      onChange={(e) => setPoas((p) => p.map((x) => (x.id === poa.id ? { ...x, court_reg_no: e.target.value } : x)))}
                    />
                  </label>
                  <label className="span-2">
                    الموكلون في التوكيل
                    <input
                      value={poa.clients_names}
                      onChange={(e) => setPoas((p) => p.map((x) => (x.id === poa.id ? { ...x, clients_names: e.target.value } : x)))}
                    />
                  </label>
                  <label className="span-2">
                    ملف التوكيل
                    <span className="muted small">
                      {poa.file ? poa.file.name : 'لم يُرفع ملف — يمكنك الحفظ وإضافة الملف لاحقًا من ملف الموكل.'}
                    </span>
                  </label>
                </div>
              </div>
            ))}

            <h4 className="form-section">بعد حفظ الموكل</h4>
            <div className="stack-sm">
              <label className="checkbox-line">
                <input
                  type="radio"
                  name="after-save"
                  checked={afterSave === 'case'}
                  onChange={() => setAfterSave('case')}
                />
                فتح قضية جديدة لهذا الموكل الآن (يُملأ اسمه تلقائيًا)
              </label>
              <label className="checkbox-line">
                <input
                  type="radio"
                  name="after-save"
                  checked={afterSave === 'client'}
                  onChange={() => setAfterSave('client')}
                />
                حفظ الموكل فقط دون قضية
              </label>
            </div>
          </>
        )}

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
