import { useState } from 'react';
import { api, fmtDate } from '../lib/api';
import { useAuth } from '../lib/auth';

/**
 * حقيبة الجلسة على الجوال — بطاقة واحدة تجمع قرار الجلسة السابقة،
 * التزامات المكتب والخصم، تعليمات مدير المكتب، ومهام المحامي المكلف.
 * تُحفظ مع بيانات الجوال في الكاش المحلي، فتعمل داخل قاعة المحكمة دون إنترنت.
 */
type Bag = {
  id: string;
  case_number: string;
  subject?: string | null;
  court?: string | null;
  date: string;
  time?: string | null;
  status?: string | null;
  prev_decision?: string | null;
  office_commitments?: string | null;
  opponent_commitments?: string | null;
  manager_instructions?: string | null;
  assigned_lawyer_id?: string | null;
  lawyer_name?: string | null;
  client_name?: string | null;
  client_phone?: string | null;
  client_whatsapp?: string | null;
  tasks?: { id: string; title: string; due?: string | null; priority?: string | null }[];
};

function BagItem({ bag }: { bag: Bag }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const count = bag.tasks?.length || 0;
  const canRemind =
    user?.role === 'admin' || user?.role === 'clerk' || bag.assigned_lawyer_id === user?.id;

  const remindWhatsApp = async () => {
    setReminding(true);
    setNotice('');
    setError('');
    try {
      const res = await api.post(`/hearings/${bag.id}/client-reminder`, { channel: 'whatsapp' });
      setNotice('أُعدّ تذكير واتساب للموكل وسُجّل في سجل القضية.');
      const win = window.open(res.url, '_blank');
      if (!win) window.location.href = res.url;
    } catch (e: any) {
      setError(e.message || 'تعذر تجهيز تذكير الواتساب');
    } finally {
      setReminding(false);
    }
  };
  return (
    <div className={`bag-card${open ? ' open' : ''}`}>
      <button type="button" className="bag-toggle" onClick={() => setOpen((v) => !v)}>
        <strong>
          {bag.case_number} — {bag.subject || 'بدون موضوع'}
        </strong>
        <span className="muted small">
          {fmtDate(bag.date)}
          {bag.time ? ` · ${bag.time}` : ''} · {bag.court || 'المحكمة'} · {count} مهمة
        </span>
      </button>
      {open && (
        <div className="stack bag-body">
          <div className="bag-row">
            <span className="muted small">قرار الجلسة السابقة</span>
            <p>{bag.prev_decision || '—'}</p>
          </div>
          <div className="bag-row">
            <span className="muted small">التزامات المكتب</span>
            <p>{bag.office_commitments || '—'}</p>
          </div>
          <div className="bag-row">
            <span className="muted small">التزامات الخصم</span>
            <p>{bag.opponent_commitments || '—'}</p>
          </div>
          <div className="bag-row">
            <span className="muted small">تعليمات مدير المكتب</span>
            <p>{bag.manager_instructions || '—'}</p>
          </div>
          <div className="bag-row">
            <span className="muted small">مهام المحامي المكلف</span>
            {count === 0 ? (
              <p className="muted small">لا مهام مفتوحة.</p>
            ) : (
              <ul className="list">
                {bag.tasks!.map((t) => (
                  <li key={t.id}>
                    <div>
                      <strong>{t.title}</strong>
                      {t.due && <span className="muted small"> · {fmtDate(t.due)}</span>}
                    </div>
                    <span className={`pill${t.priority === 'عاجل' ? ' danger' : t.priority === 'مهم' ? ' warn' : ''}`}>
                      {t.priority || 'عادي'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="muted small">
            {bag.client_name ? `الموكل: ${bag.client_name}` : ''}
            {bag.lawyer_name ? ` · المحامي: ${bag.lawyer_name}` : ''}
          </p>
          {canRemind && (
            <div className="support-actions">
              <button
                type="button"
                className="btn primary small"
                onClick={remindWhatsApp}
                disabled={reminding}
              >
                {reminding ? 'جارٍ التجهيز…' : 'إرسال تذكير واتساب للموكل'}
              </button>
            </div>
          )}
          {notice && <p className="ok small">{notice}</p>}
          {error && <p className="alert small">{error}</p>}
        </div>
      )}
    </div>
  );
}

export default function MobileHearingBag({ hearings, upcoming }: { hearings: Bag[]; upcoming?: Bag[] }) {
  const all = [...(hearings || []), ...(upcoming || [])];
  if (!all.length) return null;
  return (
    <section className="card bag-panel">
      <header className="module-head">
        <h3>حقيبة الجلسة</h3>
        <span className="pill ok">محفوظة محليًا</span>
      </header>
      <p className="muted small">
        تُحفظ هذه البطاقة على جهازك مع آخر بيانات، وتُفتح داخل قاعة المحكمة دون إنترنت.
      </p>
      <div className="bag-list">
        {all.map((bag) => (
          <BagItem key={`${bag.id}-${bag.date}`} bag={bag} />
        ))}
      </div>
    </section>
  );
}
