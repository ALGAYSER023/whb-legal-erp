import { Link } from 'react-router-dom';
import StorageSettings from '../components/StorageSettings';
import DriveRestorePanel from '../components/DriveRestorePanel';

/** صفحة مستقلة لإعدادات التخزين — متاحة على الجوال واللابتوب لكل مستخدم. */
export default function StoragePage() {
  return (
    <div className="stack">
      <section className="page-intro">
        <h2>التخزين والنسخ الاحتياطي</h2>
        <p className="muted">
          اختر التخزين الأساسي أو ربط Google Drive أو الاثنين. النسخ الاحتياطية المشفرة تُرفع
          تلقائيًا عند توفر الإنترنت.
        </p>
      </section>
      <StorageSettings />
      <DriveRestorePanel />
      <section className="card">
        <h3>استعادة نسخة</h3>
        <p className="muted small">
          لاستعادة نسخة من Drive أو من الجهاز، افتح صفحة النسخ الاحتياطي.
        </p>
        <Link className="btn ghost small" to="/backup">
          النسخ الاحتياطي والاسترجاع
        </Link>
      </section>
    </div>
  );
}
