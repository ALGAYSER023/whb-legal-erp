/**
 * جلسات التحكيم المكلّف بها أمين السر — تُعرض من /api/mobile بعد عزل الخادم.
 * لا استعلام هنا: القائمة تأتي مصفّاة أصلًا بالتكليف.
 */
export default function MobileClerkSessions({ sessions }: { sessions: any[] }) {
  if (!sessions.length) {
    return (
      <section className="card">
        <h3>جلسات التحكيم المكلّف بها</h3>
        <p className="muted small">لا جلسات تحكيم مكلّف بها حاليًا — يحدّدها مدير المكتب من شاشة الفريق.</p>
      </section>
    );
  }
  return (
    <section className="card">
      <h3>جلسات التحكيم المكلّف بها</h3>
      <p className="muted small">تظهر هنا الجلسات المكلّف بها فقط؛ لا يمكنك فتح جلسات تحكيم أخرى.</p>
      <ul className="list">
        {sessions.map((s) => (
          <li key={s.id}>
            <div>
              <strong>
                {s.case_no} — {s.minute_no}
              </strong>
              <span className="muted small">
                {' '}
                {s.session_date || 'بلا تاريخ'}
                {s.session_time ? ` · ${s.session_time}` : ''}
                {s.place ? ` · ${s.place}` : ''}
              </span>
              <span className="muted small"> {s.subject}</span>
            </div>
            <span className="pill">{s.status === 'archived_locked' ? 'محضر مؤرشف' : 'مسودة'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
