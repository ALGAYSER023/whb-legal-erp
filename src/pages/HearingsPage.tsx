import { useState } from 'react';
import ModulePanel from '../components/ModulePanel';
import DeadlinePanel from '../components/DeadlinePanel';
import SyncImportCard from '../components/SyncImportCard';
import HearingBagPanel from '../components/HearingBagPanel';
import { useI18n } from '../lib/i18n';

export default function HearingsPage() {
  const [refreshKey, setRefreshKey] = useState(0);
  const { t } = useI18n();

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>{t('الجلسات')}</h2>
        <p className="muted">
          {t('جدولة الجلسات مع منع تعارض المواعيد لنفس المحامي، ومتابعة المهل ومواعيد الطعون قبل انتهائها.')}
        </p>
      </section>
      <DeadlinePanel compact title="تنبيهات قريبة: مهل الطعون والاستئناف" />
      <HearingBagPanel onChanged={() => setRefreshKey((k) => k + 1)} />
      <SyncImportCard onImported={() => setRefreshKey((k) => k + 1)} />
      <ModulePanel key={refreshKey} moduleKey="hearings" />
    </div>
  );
}
