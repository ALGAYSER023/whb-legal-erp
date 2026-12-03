import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, uiLocale } from '../lib/api';

/**
 * جرس الإشعارات في الشريط العلوي — يعرض آخر إشعارات المكتب وعدد غير المقروء.
 * الإشعارات من جدول notifications المشترك: إشعارات شخصية لمستخدم واحد (user_id)
 * وإشعارات عامة للمكتب (user_id فارغ)، وتعليم المقروء يخص المستخدم الحالي.
 */
export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<any[]>([]);
  const [unread, setUnread] = useState(0);
  const [arbAlerts, setArbAlerts] = useState<any[]>([]);
  const [error, setError] = useState('');
  const boxRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const res = await api.get('/notifications?limit=30');
      setItems(res.items || []);
      setUnread(Number(res.unread) || 0);
      setError('');
    } catch (e: any) {
      setError(e.message || 'تعذّر تحميل الإشعارات');
    }
    /* تنبيهات مهل التحكيم تُحسب من ملفات التحكيم ولا تُخزّن كإشعارات */
    try {
      const res = await api.get('/arb/deadlines');
      setArbAlerts(res?.alerts || []);
    } catch {
      setArbAlerts([]);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const markAll = async () => {
    try {
      await api.post('/notifications/read-all', {});
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const markOne = async (id: string) => {
    try {
      await api.post(`/notifications/${id}/read`, {});
      setItems((rows) => rows.map((row) => (row.id === id ? { ...row, unread: 0 } : row)));
      setUnread((n) => Math.max(0, n - 1));
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="notif-wrap" ref={boxRef}>
      <button type="button" className="icon-btn notif-btn" aria-label="الإشعارات" onClick={() => setOpen((v) => !v)}>
        🔔
        {unread + arbAlerts.length > 0 && (
          <span className="notif-badge">{unread + arbAlerts.length > 99 ? '99+' : unread + arbAlerts.length}</span>
        )}
      </button>
      {open && (
        <div className="notif-panel card">
          <header className="module-head">
            <h3>الإشعارات</h3>
            <button type="button" className="btn ghost small" onClick={markAll} disabled={unread === 0}>
              تعليم الكل مقروءًا
            </button>
          </header>
          {error && <div className="alert">{error}</div>}
          {arbAlerts.length > 0 && (
            <div className="notif-deadlines">
              <div className="notif-deadlines-head">
                <b>⏳ مهل قضايا التحكيم</b>
                <span className="pill danger">{arbAlerts.length}</span>
              </div>
              <ul className="notif-list">
                {arbAlerts.map((a: any) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      className="notif-item"
                      onClick={() => {
                        setOpen(false);
                        navigate('/arbitration');
                      }}
                    >
                      <span className="notif-text">{a.text}</span>
                      <span className="muted small">
                        {a.passed ? 'متجاوزة' : a.days_left === 0 ? 'تنتهي اليوم' : `متبقٍ ${a.days_left} يومًا`} · {a.label}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!items.length && !error && arbAlerts.length === 0 && <p className="muted small">لا توجد إشعارات بعد.</p>}
          <ul className="notif-list">
            {items.map((item) => (
              <li key={item.id} className={item.unread ? 'unread' : ''}>
                <button type="button" className="notif-item" onClick={() => item.unread && markOne(item.id)}>
                  <span className="notif-text">{item.text}</span>
                  <span className="muted small">
                    {item.kind} · {new Date(item.at).toLocaleString(uiLocale(), { dateStyle: 'short', timeStyle: 'short' })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
