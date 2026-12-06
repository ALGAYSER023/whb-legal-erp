import StandaloneBackup from '../components/StandaloneBackup';
import KeyRecoveryPanel from '../components/KeyRecoveryPanel';
import AppLockSettings from '../components/AppLockSettings';
import { readAppMode } from '../lib/app-mode';
import { localEngineEnabled } from '../lib/local-engine/boot';

/**
 * صفحة النسخ الاحتياطي والاسترجاع في تطبيق أندرويد.
 * تجمع النسخ المحلي وTelegram وGoogle Drive وZIP المستندات وقفل التطبيق
 * في مكان واحد يفتح من القائمة الجانبية.
 */
export default function BackupPage() {
  const standalone = readAppMode() === 'standalone' || localEngineEnabled();

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>النسخ الاحتياطي والاسترجاع</h2>
        <p className="muted">
          يحفظ هذا القسم قاعدة البيانات والمفاتيح والمستندات على الجهاز، ويشاركها مع Telegram أو Google Drive،
          ويستعيدها على هاتف جديد. كل العمليات تجري محليًا دون خادم.
        </p>
      </section>

      {standalone ? (
        <StandaloneBackup />
      ) : (
        <>
          <section className="card">
            <h3>النسخ الاحتياطي في وضع عضو الفريق</h3>
            <p className="muted small">
              عضو الفريق يعمل على بيانات خادم المكتب. تُدار النسخ الاحتياطية للمكتب من حساب المدير في الإعدادات،
              ويمكنك هنا حماية التطبيق بكلمة مرور أو بصمة.
            </p>
          </section>
          <KeyRecoveryPanel />
        </>
      )}

      <AppLockSettings />
    </div>
  );
}
