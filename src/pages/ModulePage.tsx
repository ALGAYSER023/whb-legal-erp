import ModulePanel from '../components/ModulePanel';
import { MODULES } from '../../shared/modules.js';

export default function ModulePage({ moduleKey }: { moduleKey: string }) {
  const def: any = (MODULES as any)[moduleKey];
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{def.label}</h2>
        <p className="muted">إدارة {def.label} مع البحث والإضافة والتعديل{''}.</p>
      </section>
      <ModulePanel moduleKey={moduleKey} />
    </div>
  );
}
