import ModulePanel from '../components/ModulePanel';
import DeadlinePanel from '../components/DeadlinePanel';
import CaseLibraryPanel from '../components/CaseLibraryPanel';

export default function CasesPage() {
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>القضايا عام</h2>
        <p className="muted">
          إدارة القضايا مع فحص تعارض المصالح تلقائيًا عند إدخال الخصم، وحاسبة مهل الطعون والاستئناف لكل قضية.
        </p>
      </section>
      <ModulePanel moduleKey="cases" />
      <CaseLibraryPanel />
      <DeadlinePanel title="المهل ومواعيد الطعن — كل القضايا" />
    </div>
  );
}
