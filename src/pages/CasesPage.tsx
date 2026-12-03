import ModulePanel from '../components/ModulePanel';
import DeadlinePanel from '../components/DeadlinePanel';
import CaseLibraryPanel from '../components/CaseLibraryPanel';
import { useI18n } from '../lib/i18n';

export default function CasesPage() {
  const { t } = useI18n();
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{t('القضايا عام')}</h2>
        <p className="muted">
          {t('إدارة القضايا مع فحص تعارض المصالح تلقائيًا عند إدخال الخصم، وحاسبة مهل الطعون والاستئناف لكل قضية.')}
        </p>
      </section>
      <ModulePanel moduleKey="cases" />
      <CaseLibraryPanel />
      <DeadlinePanel title="المهل ومواعيد الطعن — كل القضايا" />
    </div>
  );
}
