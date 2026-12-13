import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CLOUD_SYNC_EVENT,
  cloudSyncState,
  readCloudSyncConfig,
  syncCloudNow,
} from '../lib/cloud-sync';
import { localEngineEnabled } from '../lib/local-engine/boot';

/**
 * حالة المزامنة على شاشة الجوال: تظهر للمحامي دون فتح الإعدادات، مع زر
 * مزامنة فوري. البيانات محفوظة على الجهاز دائمًا؛ الرفع ينتظر الإنترنت فقط.
 */
export default function MobileSyncStatus() {
  const navigate = useNavigate();
  const [state, setState] = useState<any>(cloudSyncState());
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!localEngineEnabled()) return;
    let alive = true;
    readCloudSyncConfig()
      .then((config) => {
        if (alive) setConfigured(Boolean(config.enabled));
      })
      .catch(() => undefined);
    const listener = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail) setState((prev: any) => ({ ...prev, ...detail }));
    };
    window.addEventListener(CLOUD_SYNC_EVENT, listener);
    return () => {
      alive = false;
      window.removeEventListener(CLOUD_SYNC_EVENT, listener);
    };
  }, []);

  const syncNow = async () => {
    setBusy(true);
    setMessage('');
    try {
      const result = await syncCloudNow();
      setState({ ...cloudSyncState(), configured });
      setMessage(result?.ok ? 'تمت المزامنة الآن.' : result?.error || 'تعذّرت المزامنة — ستُعاد تلقائيًا.');
    } catch (e: any) {
      setMessage(e?.message || 'تعذّرت المزامنة — ستُعاد تلقائيًا.');
    } finally {
      setBusy(false);
    }
  };

  const phase = state?.phase;
  const statusText =
    phase === 'syncing'
      ? 'جارٍ الرفع…'
      : phase === 'error'
        ? 'تعذّر الآن — تُعاد تلقائيًا'
        : configured
          ? 'مفعّلة — تعمل في الخلفية'
          : 'غير مهيأة بعد';
  const pending = Number(state?.pending) || 0;

  return (
    <section className="card">
      <header className="module-head">
        <h3>المزامنة السحابية بين الجوال واللابتوب</h3>
        <span className={`pill${configured ? ' ok-pill' : ''}`}>{statusText}</span>
      </header>
      <p className="muted small">
        كل محضر وصورة وملف يُحفظ فورًا على هذا الجهاز داخل قاعة المحكمة بلا إنترنت. عند أول اتصال بالإنترنت
        من أي مكان تُرفع التغييرات مشفّرة إلى وسيط المكتب، وتصل تلقائيًا إلى لابتوب المكتب وبقية الأجهزة.
      </p>
      {pending > 0 && <p className="muted small">بانتظار الرفع: {pending}</p>}
      {state?.at && <p className="muted small">آخر مزامنة: {String(state.at).slice(0, 16).replace('T', ' ')}</p>}
      {message && <p className="muted small">{message}</p>}
      <div className="row-actions">
        {configured ? (
          <button className="btn primary small" onClick={syncNow} disabled={busy}>
            {busy ? 'جارٍ المزامنة…' : '⟳ مزامنة الآن'}
          </button>
        ) : null}
        <button className="btn ghost small" onClick={() => navigate('/connect')}>
          {configured ? 'تعديل إعداد المزامنة' : 'إعداد المزامنة'}
        </button>
      </div>
    </section>
  );
}
