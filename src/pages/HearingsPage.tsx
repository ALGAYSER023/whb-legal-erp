import ModulePanel from '../components/ModulePanel';
import DeadlinePanel from '../components/DeadlinePanel';

export default function HearingsPage() {
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>الجلسات</h2>
        <p className="muted">
          جدولة الجلسات مع منع تعارض المواعيد لنفس المحامي، ومتابعة المهل ومواعيد الطعون قبل انتهائها.
        </p>
      </section>
      <DeadlinePanel compact title="تنبيهات قريبة: مهل الطعون والاستئناف" />
      <ModulePanel moduleKey="hearings" />
    </div>
  );
}
