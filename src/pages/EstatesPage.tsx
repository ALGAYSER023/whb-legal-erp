import { useEffect, useState } from 'react';
import ModulePanel from '../components/ModulePanel';
import { api } from '../lib/api';

export default function EstatesPage() {
  const [estates, setEstates] = useState<any[]>([]);
  const [selected, setSelected] = useState('');

  const load = () =>
    api
      .get('/estates?limit=200')
      .then((r) => setEstates(r.items || []))
      .catch(() => {});

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>المواريث</h2>
        <p className="muted">ملفات التركات وحصر الورثة والأنصبة.</p>
      </section>

      <ModulePanel moduleKey="estates" onChanged={load} />

      <section className="card">
        <header className="module-head">
          <h3>حصر الورثة</h3>
          <select className="search" value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="">— اختر ملف ميراث —</option>
            {estates.map((e: any) => (
              <option key={e.id} value={e.id}>
                {e.deceased_name}
                {e.ref ? ` — ${e.ref}` : ''}
              </option>
            ))}
          </select>
        </header>
        {selected ? (
          <ModulePanel moduleKey="heirs" title="ورثة الملف المحدد" fixed={{ estate_id: selected }} compact />
        ) : (
          <p className="muted">اختر ملف ميراث لعرض ورثته وإضافة أنصبتهم.</p>
        )}
      </section>
    </div>
  );
}
