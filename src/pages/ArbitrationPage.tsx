import ModulePanel from '../components/ModulePanel';

export default function ArbitrationPage() {
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>التحكيم</h2>
        <p className="muted">ملفات التحكيم ومراحلها وتشكيل الهيئات.</p>
      </section>
      <ModulePanel moduleKey="arbitration" />
    </div>
  );
}
