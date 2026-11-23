import ModulePanel from '../components/ModulePanel';
import DeadlinePanel from '../components/DeadlinePanel';

export default function CasesPage() {
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>القضايا</h2>
        <p className="muted">
          إدارة القضايا مع فحص تعارض المصالح تلقائيًا عند إدخال الخصم، وحاسبة مهل الطعون والاستئناف لكل قضية.
        </p>
      </section>
      <ModulePanel moduleKey="cases" />
      <DeadlinePanel title="المهل ومواعيد الطعن — كل القضايا" />
    </div>
  );
}
