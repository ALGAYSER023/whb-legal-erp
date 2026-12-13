import { useState } from 'react';
import ModulePanel from '../components/ModulePanel';
import DeadlinePanel from '../components/DeadlinePanel';
import CaseLibraryPanel from '../components/CaseLibraryPanel';
import CaseFileView from '../components/CaseFileView';
import { useI18n } from '../lib/i18n';

export default function CasesPage() {
  const { t } = useI18n();
  const [caseFile, setCaseFile] = useState<any | null>(null);
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{t('القضايا عام')}</h2>
        <p className="muted">
          {t('إدارة القضايا مع فحص تعارض المصالح تلقائيًا عند إدخال الخصم، وحاسبة مهل الطعون والاستئناف لكل قضية.')}
        </p>
      </section>
      <ModulePanel moduleKey="cases" onOpen={(row) => setCaseFile(row)} openLabel="فتح الملف" />
      <CaseLibraryPanel />
      <DeadlinePanel title="المهل ومواعيد الطعن — كل القضايا" />
      {caseFile && <CaseFileView caseRow={caseFile} onClose={() => setCaseFile(null)} />}
    </div>
  );
}