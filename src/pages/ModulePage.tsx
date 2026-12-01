import { useNavigate } from 'react-router-dom';
import ModulePanel from '../components/ModulePanel';
import SmartUploadPanel from '../components/SmartUploadPanel';
import { MODULES } from '../../shared/modules.js';

export default function ModulePage({ moduleKey }: { moduleKey: string }) {
  const def: any = (MODULES as any)[moduleKey];
  const navigate = useNavigate();
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{def.label}</h2>
        <p className="muted">إدارة {def.label} مع البحث والإضافة والتعديل{''}.</p>
      </section>
      {moduleKey === 'documents' && <SmartUploadPanel />}
      <ModulePanel
        moduleKey={moduleKey}
        onOpen={moduleKey === 'clients' ? (row) => navigate(`/clients/${row.id}`) : undefined}
        openLabel={moduleKey === 'clients' ? 'ملف الموكل' : undefined}
      />
    </div>
  );
}
