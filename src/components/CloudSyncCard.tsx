import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { isNativeApp } from '../lib/connection';
import { localEngineEnabled } from '../lib/local-engine/boot';
import {
  CLOUD_SYNC_EVENT,
  cloudSyncState,
  readCloudSyncConfig,
  saveCloudSyncConfig,
  syncCloudNow,
} from '../lib/cloud-sync';

/**
 * بطاقة المزامنة السحابية: تُعد مرة واحدة على المكتب، وتُدخل نفس بيانات
 * الوسيط وكلمة السر على الجوال. المزامنة تعمل في الخلفية؛ الزر للمحاولة الآن.
 */
export default function CloudSyncCard() {
  const phone = isNativeApp() && localEngineEnabled();
  const [form, setForm] = useState({
    enabled: false,
    hub_url: '',
    office_id: '',
    token: '',
    passphrase: '',
  });
  const [status, setStatus] = useState<any>({ phase: 'idle', pending: 0 });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const apply = (data: any) => {
    setStatus(data || {});
    setForm((prev) => ({
      ...prev,
      enabled: Boolean(data?.configured ?? prev.enabled),
      hub_url: data?.hub_url || prev.hub_url,
      office_id: data?.office_id || prev.office_id,
    }));
  };

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        if (phone) {
          const config = await readCloudSyncConfig();
          if (!alive) return;
          setForm({
            enabled: config.enabled,
            hub_url: config.hubUrl,
            office_id: config.officeId,
            token: '',
            passphrase: '',
          });
          setStatus({ ...cloudSyncState(), configured: config.enabled });
        } else {
          const data = await api.get('/admin/cloud-sync');
          if (!alive) return;
          apply(data);
        }
      } catch (e: any) {
        if (alive) setError(e?.message || 'تعذّر قراءة إعداد المزامنة');
      } finally {
        if (alive) setLoaded(true);
      }
    };
    void load();
    const listener = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail) setStatus((prev: any) => ({ ...prev, ...detail }));
    };
    window.addEventListener(CLOUD_SYNC_EVENT, listener);
    return () => {
      alive = false;
      window.removeEventListener(CLOUD_SYNC_EVENT, listener);
    };
  }, [phone]);

  const save = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (phone) {
        await saveCloudSyncConfig({
          enabled: form.enabled,
          hubUrl: form.hub_url,
          officeId: form.office_id,
          token: form.token,
          passphrase: form.passphrase,
        });
        setStatus({ ...cloudSyncState(), configured: form.enabled });
        setMessage('حُفظ إعداد المزامنة — تعمل الآن في الخلفية عند توفر الإنترنت.');
      } else {
        const data = await api.patch('/admin/cloud-sync', {
          enabled: form.enabled,
          hub_url: form.hub_url,
          office_id: form.office_id,
          token: form.token,
          passphrase: form.passphrase,
        });
        apply(data);
        setMessage('حُفظ إعداد الوسيط السحابي — المزامنة تعمل في الخلفية.');
      }
      setForm((prev) => ({ ...prev, token: '', passphrase: '' }));
    } catch (e: any) {
      setError(e?.message || 'تعذّر حفظ إعداد المزامنة');
    } finally {
      setBusy(false);
    }
  };

  const syncNow = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (phone) {
        const result = await syncCloudNow();
        setStatus({ ...cloudSyncState(), configured: form.enabled });
        setMessage(result?.ok ? 'تمت المزامنة الآن.' : result?.error || 'تعذّرت المزامنة.');
      } else {
        const data = await api.post('/admin/cloud-sync/now', {});
        setStatus(data);
        setMessage(data?.error || 'تمت المزامنة الآن.');
      }
    } catch (e: any) {
      setError(e?.message || 'تعذّرت المزامنة');
    } finally {
      setBusy(false);
    }
  };

  const statusText =
    status?.phase === 'syncing'
      ? 'جارٍ المزامنة…'
      : status?.phase === 'error'
        ? `خطأ: ${status.error || 'غير معروف'}`
        : status?.configured
          ? `مفعّلة${status?.at ? ` — آخر مزامنة ${String(status.at).slice(0, 16).replace('T', ' ')}` : ''}`
          : 'غير مهيأة';

  return (
    <div className="card">
      <header className="module-head">
        <h3>المزامنة السحابية بين الجوال واللابتوب</h3>
        <span className={`pill${status?.phase === 'error' ? '' : ' ok-pill'}`}>{statusText}</span>
      </header>
      <p className="muted small">
        البيانات تُحفظ على الجهاز أولًا. عند توفر الإنترنت تُرفع مشفّرة إلى وسيط المكتب، ويصل الجديد
        إلى بقية الأجهزة تلقائيًا — بلا اتصال بشبكة المكتب. لا يعرف الوسيط أي بيانات صريحة؛ كلمة السر
        تبقى على الأجهزة.
      </p>
      <div className="form-grid">
        <label className="span-2">
          عنوان الوسيط السحابي
          <input
            value={form.hub_url}
            onChange={(e) => setForm({ ...form, hub_url: e.target.value })}
            placeholder="https://whb-sync-hub.<account>.workers.dev"
            dir="ltr"
          />
        </label>
        <label>
          معرّف المكتب
          <input
            value={form.office_id}
            onChange={(e) => setForm({ ...form, office_id: e.target.value })}
            placeholder="office-id"
            dir="ltr"
          />
        </label>
        <label>
          رمز المزامنة
          <input
            value={form.token}
            onChange={(e) => setForm({ ...form, token: e.target.value })}
            placeholder={status?.token_set ? 'محفوظ — اتركه فارغًا' : 'الرمز من إنشاء الوسيط'}
            dir="ltr"
            type="password"
          />
        </label>
        <label className="span-2">
          كلمة سر تشفير المزامنة (نفسها على كل أجهزة المكتب)
          <input
            value={form.passphrase}
            onChange={(e) => setForm({ ...form, passphrase: e.target.value })}
            placeholder={status?.passphrase_set ? 'محفوظة — اتركها فارغة' : '10 أحرف على الأقل'}
            dir="ltr"
            type="password"
          />
        </label>
        <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          تشغيل المزامنة في الخلفية
        </label>
      </div>
      {message && <p className="ok small">{message}</p>}
      {error && <div className="alert">{error}</div>}
      <div className="row-actions">
        <button className="btn primary small" onClick={save} disabled={busy || !loaded}>
          {busy ? 'جارٍ الحفظ…' : 'حفظ الإعداد'}
        </button>
        <button className="btn ghost small" onClick={syncNow} disabled={busy || !status?.configured}>
          ⟳ مزامنة الآن
        </button>
        {typeof status?.pending === 'number' && (
          <span className="muted small">بانتظار الرفع: {status.pending}</span>
        )}
      </div>
    </div>
  );
}
