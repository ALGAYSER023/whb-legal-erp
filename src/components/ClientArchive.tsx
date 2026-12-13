import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, ExternalLink } from 'lucide-react';
import { api, fileUrl } from '../lib/api';

type Entry = {
  id: string;
  kind: string;
  title: string;
  poa_number?: string | null;
  case_number?: string | null;
  happened_at?: string | null;
  file_key?: string | null;
  file_name?: string | null;
};

const KIND_LABEL: Record<string, string> = {
  poa: 'توكيل',
  case: 'قضية',
  document: 'مستند',
  minute: 'محضر جلسة',
  hearing: 'جلسة',
};

/**
 * ملف الأرشيف الموحّد للموكل: يعرض المجلد الرئيسي في الأرشيف وكل توكيل
 * وقضية ومستند ومحضر بالترتيب الزمني مع الرابط المباشر للملف.
 */
export default function ClientArchive({ clientId }: { clientId: string }) {
  const navigate = useNavigate();
  const [data, setData] = useState<{ folder?: any; items: Entry[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get(`/clients/${clientId}/archive`)
      .then((res: any) => setData({ folder: res.folder, items: res.items || [] }))
      .catch((e: any) => setError(e?.message || 'تعذر قراءة ملف الأرشيف'));
  }, [clientId]);

  const items = data?.items || [];
  const folder = data?.folder;

  return (
    <section className="card client-archive">
      <header className="module-head">
        <div>
          <h3><Archive size={17} /> ملف الأرشيف الموحّد</h3>
          <p className="muted small">
            {folder?.archive_no ? (
              <>رقم المجلد في الأرشيف: <b dir="ltr">{folder.archive_no}</b> — </>
            ) : null}
            كل توكيل وقضية ومستند ومحضر يُفهرس هنا تلقائيًا.
          </p>
        </div>
        <button type="button" className="btn ghost small" onClick={() => navigate('/archive')}>
          فتح الأرشيف <ExternalLink size={13} />
        </button>
      </header>

      {error && <div className="alert">{error}</div>}
      {!data && !error && <p className="muted small">جارٍ تحميل ملف الأرشيف…</p>}
      {data && items.length === 0 && (
        <p className="muted small">لا عناصر مؤرشفة بعد — أضف توكيلًا أو افتح قضية لهذا الموكل.</p>
      )}

      {items.length > 0 && (
        <ol className="client-archive-list">
          {items.map((item) => (
            <li key={item.id}>
              <span className={`pill archive-kind ${item.kind}`}>{KIND_LABEL[item.kind] || 'مستند'}</span>
              <div className="client-archive-body">
                <strong data-no-translate>{item.title}</strong>
                <span className="muted small">
                  {item.happened_at || ''}
                  {item.case_number ? ` · قضية ${item.case_number}` : ''}
                  {item.poa_number ? ` · توكيل ${item.poa_number}` : ''}
                </span>
              </div>
              {item.file_key && (
                <a
                  className="btn ghost small"
                  href={fileUrl(item.file_key)}
                  target="_blank"
                  rel="noreferrer"
                >
                  عرض الملف
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
