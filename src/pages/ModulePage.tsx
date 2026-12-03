import { useNavigate } from 'react-router-dom';
import ModulePanel from '../components/ModulePanel';
import SmartUploadPanel from '../components/SmartUploadPanel';
import { MODULES } from '../../shared/modules.js';
import { useI18n } from '../lib/i18n';

export default function ModulePage({ moduleKey }: { moduleKey: string }) {
  const def: any = (MODULES as any)[moduleKey];
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{t(def.label)}</h2>
        <p className="muted">{t('إدارة {module} مع البحث والإضافة والتعديل.', { module: t(def.label) })}</p>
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
