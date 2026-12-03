import { useCallback, useEffect, useState } from 'react';
import { api, uiLocale } from '../lib/api';

type Backup = { key: string; name: string; size: number; uploaded: string };

function fmtSize(bytes: number) {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
}

/** النسخ المحفوظة في R2: عرض، معاينة قبل الاستعادة، تنزيل، استعادة، حذف. */
export default function CloudBackups() {
  const [items, setItems] = useState<Backup[]>([]);
  const [journal, setJournal] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [previewKey, setPreviewKey] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/cloud/backups');
      setItems(res.items || []);
      setJournal(res.journal || null);
      setError('');
    } catch (e: any) {
      setError(e.message || 'تعذّر تحميل النسخ');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openPreview = async (key: string) => {
    setBusy(key);
    setError('');
    setMessage('');
    try {
      const res = await api.get(`/cloud/backups/preview?key=${encodeURIComponent(key)}`);
      setPreview(res);
      setPreviewKey(key);
    } catch (e: any) {
      setError(e.message || 'تعذّرت معاينة النسخة');
    } finally {
      setBusy('');
    }
  };

  const restore = async () => {
    if (!previewKey) return;
    if (!window.confirm('سيتم استبدال بيانات قاعدة البيانات بالكامل بهذه النسخة، مع إنشاء نسخة أمان تلقائية قبلها. هل أنت متأكد؟')) return;
    setBusy('restore');
    setError('');
    setMessage('');
    try {
      const res = await api.post('/admin/backups/restore', { key: previewKey });
      const note = res?.reauth_required ? ' — سجّل الدخول من جديد.' : '';
      setMessage(`تمت الاستعادة (${res?.rows || 0} صفًا). نسخة الأمان: ${res?.safety_key || '—'}${note}`);
      setPreview(null);
      setPreviewKey('');
      await load();
    } catch (e: any) {
      setError(e.message || 'فشلت الاستعادة');
    } finally {
      setBusy('');
    }
  };

  const remove = async (key: string) => {
    if (!window.confirm('حذف هذه النسخة نهائيًا من المخزن؟')) return;
    setBusy(key);
    setError('');
    try {
      await api.del(`/cloud/backups?key=${encodeURIComponent(key)}`);
      if (previewKey === key) {
        setPreview(null);
        setPreviewKey('');
      }
      setMessage('حُذفت النسخة.');
      await load();
    } catch (e: any) {
      setError(e.message || 'تعذّر حذف النسخة');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="card">
      <header className="module-head">
        <h3>النسخ المحفوظة في السحابة</h3>
        <button type="button" className="btn ghost small" onClick={load} disabled={Boolean(busy)}>
          تحديث
        </button>
      </header>
      <p className="muted small">
        كل استعادة أو نسخة أمان تُحفظ في مخزن R2 مع آخر نسختين تلقائيًا. عاين النسخة قبل استعادتها للتأكد من
        عدد الصفوف ووجود مدير نشط.
      </p>
      {journal?.state && (
        <p className="muted small">
          آخر عملية استعادة: <strong>{journal.state}</strong>
          {journal.at ? ` — ${new Date(journal.at).toLocaleString(uiLocale())}` : ''}
          {journal.error ? ` — ${journal.error}` : ''}
        </p>
      )}
      {error && <div className="alert">{error}</div>}
      {message && <div className="ok">{message}</div>}
      {!items.length && <p className="muted small">لا توجد نسخ محفوظة بعد.</p>}
      {items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>النسخة</th>
                <th>الحجم</th>
                <th>التاريخ</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.key}>
                  <td dir="ltr" className="small">
                    {item.name}
                  </td>
                  <td>{fmtSize(item.size)}</td>
                  <td className="small">{item.uploaded ? new Date(item.uploaded).toLocaleString(uiLocale()) : '—'}</td>
                  <td>
                    <div className="modal-foot wrap">
                      <button type="button" className="btn ghost small" onClick={() => openPreview(item.key)} disabled={Boolean(busy)}>
                        معاينة
                      </button>
                      <a className="btn ghost small" href={`/api/admin/backup/stored?key=${encodeURIComponent(item.key)}`}>
                        تنزيل
                      </a>
                      <button type="button" className="btn ghost small" onClick={() => remove(item.key)} disabled={Boolean(busy)}>
                        حذف
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview && (
        <div className="card">
          <header className="module-head">
            <h3>معاينة الاستعادة</h3>
            <span className={`pill${preview.ok ? '' : ' warn'}`}>{preview.ok ? 'جاهزة للاستعادة' : 'تحتاج مراجعة'}</span>
          </header>
          <p className="muted small">
            أُنشئت في {preview.created_at ? new Date(preview.created_at).toLocaleString(uiLocale()) : '—'} · الصيغة{' '}
            {preview.format || '—'} v{preview.version || '—'} · {Number(preview.totals?.rows || 0).toLocaleString(uiLocale())} صفًا
            في {preview.totals?.tables || 0} جدولًا.
          </p>
          {Array.isArray(preview.warnings) && preview.warnings.length > 0 && (
            <ul className="muted small">
              {preview.warnings.map((warning: string, index: number) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الجدول</th>
                  <th>في النسخة</th>
                  <th>الحالي</th>
                  <th>الفرق</th>
                </tr>
              </thead>
              <tbody>
                {(preview.tables || []).slice(0, 40).map((table: any) => (
                  <tr key={table.name}>
                    <td dir="ltr" className="small">
                      {table.name}
                    </td>
                    <td>{table.rows}</td>
                    <td>{table.current}</td>
                    <td>{table.delta > 0 ? `+${table.delta}` : table.delta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="modal-foot wrap">
            <button type="button" className="btn primary" onClick={restore} disabled={!preview.ok || Boolean(busy)}>
              {busy === 'restore' ? 'جارٍ الاستعادة…' : 'استعادة هذه النسخة'}
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setPreview(null);
                setPreviewKey('');
              }}
            >
              إغلاق
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
