import { useRef, useState } from 'react';
import { api, fmtDate, uiLocale } from '../lib/api';
import { unpackSession, type SyncPackage } from '../lib/whbsync';

/**
 * استيراد حزمة جلسة مشفّرة (.whbsync) على سطح المكتب.
 * فك التشفير يتم في المتصفح (AES-256-GCM)، ثم يُرسل المحتوى المفكوك فقط
 * إلى الخادم المحلي ليُنشئ/يحدّث الجلسة، ويبني محضر PDF من الصور،
 * ويربطه بملف الموكل والقضية وسجل التدقيق.
 */
export default function SyncImportCard({ onImported }: { onImported?: () => void }) {
  const [pkg, setPkg] = useState<SyncPackage | null>(null);
  const [fileName, setFileName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);
  const textRef = useRef('');

  const reset = () => {
    setPkg(null);
    setFileName('');
    setPassphrase('');
    setResult(null);
  };

  const pick = async (file: File | null) => {
    if (!file) return;
    setError('');
    setMessage('');
    setResult(null);
    setPkg(null);
    setFileName(file.name);
    try {
      // نحتفظ بالنص ونفكّ التشفير عند الضغط على «فك التشفير ومعاينة»
      textRef.current = await file.text();
      setMessage('حزمة محمّلة — أدخل كلمة السر لفك التشفير.');
    } catch {
      setError('تعذّر قراءة الملف');
    }
  };

  const decrypt = async () => {
    const text = textRef.current;
    if (!text) return setError('اختر ملف الحزمة أولًا');
    setBusy('decrypt');
    setError('');
    setMessage('');
    try {
      const data = await unpackSession(text, passphrase);
      setPkg(data);
      setMessage(
        `فُكّت الحزمة: قضية ${data.hearing.case_number} · ${data.images.length} صورة · تصدير ${new Date(
          data.exported_at
        ).toLocaleString(uiLocale())}`
      );
      setPassphrase('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const doImport = async () => {
    if (!pkg) return;
    setBusy('import');
    setError('');
    setMessage('');
    try {
      const res = await api.post('/sync/import', { package: pkg });
      setResult(res);
      setMessage('تم الاستيراد وربط المحضر بملف القضية.');
      setPkg(null);
      textRef.current = '';
      setFileName('');
      onImported?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card sync-import-card">
      <header className="module-head">
        <h3>استيراد حزمة جلسة (.whbsync)</h3>
        <span className="pill">مشفّرة من الجوال</span>
      </header>
      <p className="muted small">
        يفتح المكتب الحزمة التي أنشأها المحامي من <code dir="ltr">/mobile</code> حتى دون إنترنت، ويدخل كلمة السر التي
        اتفق عليها. تُدمج صور المحاضر في ملف PDF واحد داخل ملف القضية، ويُحدَّث تاريخ الجلسة القادمة، ويُسجَّل كل ذلك في
        سجل التدقيق.
      </p>

      <div className="form-grid">
        <label>
          ملف الحزمة
          <input
            type="file"
            accept=".whbsync,application/octet-stream,text/plain"
            onChange={(e) => {
              pick(e.target.files?.[0] || null);
              e.target.value = '';
            }}
          />
        </label>
        <label>
          كلمة سر الحزمة
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="كلمة السر التي أدخلها المحامي"
          />
        </label>
      </div>

      {fileName && <p className="muted small">الملف المحدد: {fileName}</p>}

      <div className="row-actions">
        <button type="button" className="btn ghost small" onClick={decrypt} disabled={busy === 'decrypt' || !fileName}>
          {busy === 'decrypt' ? 'جارٍ فك التشفير…' : 'فك التشفير ومعاينة'}
        </button>
        {pkg && (
          <button type="button" className="btn ghost small" onClick={reset}>
            إلغاء
          </button>
        )}
      </div>

      {message && <div className="ok">{message}</div>}
      {error && <div className="alert">{error}</div>}

      {pkg && (
        <div className="stack sync-preview">
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th>القضية</th>
                  <td>
                    {pkg.hearing.case_number} — {pkg.hearing.subject || '—'}
                  </td>
                </tr>
                <tr>
                  <th>المحكمة</th>
                  <td>{pkg.hearing.court || '—'}</td>
                </tr>
                <tr>
                  <th>تاريخ الجلسة</th>
                  <td>{pkg.hearing.date ? fmtDate(pkg.hearing.date) : '—'}</td>
                </tr>
                <tr>
                  <th>الجلسة القادمة</th>
                  <td>{pkg.hearing.next_date ? fmtDate(pkg.hearing.next_date) : 'لم تُحدَّد'}</td>
                </tr>
                <tr>
                  <th>إجراء الجلسة</th>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{pkg.hearing.decision}</td>
                </tr>
                <tr>
                  <th>صور المحاضر</th>
                  <td>{pkg.images.length} صورة ستُدمج في PDF واحد</td>
                </tr>
              </tbody>
            </table>
          </div>
          <button type="button" className="btn primary wide" onClick={doImport} disabled={busy === 'import'}>
            {busy === 'import' ? 'جارٍ الاستيراد والدمج…' : 'استيراد الحزمة إلى ملف القضية'}
          </button>
          <p className="muted small">
            يُنشئ الاستيراد محضر PDF في مخزن المكتب المشفّر، ويحدّث الجلسة وتاريخ القضية القادم، ويكتب المحضر في المستندات
            وسجل التدقيق. الحزمة نفسها لا يمكن استيرادها مرتين.
          </p>
        </div>
      )}

      {result && (
        <div className="stack sync-result">
          <div className="ok">
            المحضر {result.document_id ? 'أُضيف إلى ملف القضية' : 'سُجّل بدون صور'} — القضية {result.case_number}
            {result.next_hearing ? ` · الجلسة القادمة ${fmtDate(result.next_hearing)}` : ''}
          </div>
          <p className="muted small">
            معرّف الجلسة: <code dir="ltr">{result.hearing_id}</code>
            {result.pdf_key ? (
              <>
                {' '}
                · ملف PDF: <code dir="ltr">{result.pdf_key}</code>
              </>
            ) : null}
            {result.images ? ` · ${result.images} صورة مدمجة` : ''}
          </p>
        </div>
      )}
    </section>
  );
}
