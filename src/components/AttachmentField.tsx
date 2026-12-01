import { useEffect, useMemo, useRef, useState } from 'react';
import { api, fileUrl, fmtDate } from '../lib/api';
import FilePreview, { previewKind } from './FilePreview';

export type PickedFile = {
  key: string;
  name: string;
  mime: string;
  size: number;
  category: string;
  title?: string;
  description?: string;
};

const MAX_MB = 25;

function sizeText(n: number) {
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} ك.ب`;
  return `${(n / (1024 * 1024)).toFixed(1)} م.ب`;
}

/** حقل رفع أوليات ومستندات: ملفات متعددة PDF/صور + تصوير مباشر بالكاميرا أو السكانر */
export function AttachmentField({
  label,
  hint,
  categories,
  files,
  onChange,
  withMeta = false,
}: {
  label: string;
  hint?: string;
  categories: string[];
  files: PickedFile[];
  onChange: (next: PickedFile[]) => void;
  /** حقول عنوان ووصف لكل مستند — تُستخدم في مستندات القضية */
  withMeta?: boolean;
}) {
  const [category, setCategory] = useState(categories[0] || 'أخرى');
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');
  const multiRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const addFiles = async (list: FileList | null) => {
    if (!list || !list.length) return;
    const picked = Array.from(list).slice(0, 20);
    setError('');
    const added: PickedFile[] = [];
    for (const file of picked) {
      if (file.size > MAX_MB * 1024 * 1024) {
        setError(`«${file.name}» أكبر من ${MAX_MB} ميجابايت — اضغطه أو قسّمه ثم أعد الرفع.`);
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const res = await api.upload(file);
        added.push({ key: res.key, name: file.name, mime: res.mime, size: res.size, category });
      } catch (e: any) {
        setError(e.message);
      } finally {
        setUploading((n) => Math.max(0, n - 1));
      }
    }
    if (added.length) onChange([...files, ...added]);
  };

  return (
    <div className="attach-field span-2">
      <div className="attach-head">
        <strong>{label}</strong>
        <span className="muted small">{hint || `PDF أو صور — حتى 20 ملفًا، والحد ${MAX_MB} ميجابايت للملف`}</span>
      </div>
      <div className="attach-tools">
        <button type="button" className="btn ghost small" onClick={() => multiRef.current?.click()}>
          + اختيار ملفات (PDF / صور)
        </button>
        <button type="button" className="btn ghost small" onClick={() => cameraRef.current?.click()}>
          📷 تصوير بالكاميرا / السكانر
        </button>
        <label className="attach-category">
          التصنيف
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <input
        ref={multiRef}
        type="file"
        multiple
        accept="application/pdf,image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        multiple
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {uploading > 0 && <div className="muted small">جارٍ رفع {uploading} ملف…</div>}
      {error && <div className="alert">{error}</div>}
      {files.length > 0 && (
        <ul className="attach-list">
          {files.map((f, i) => (
            <li key={f.key} className={withMeta ? 'attach-meta-item' : undefined}>
              <span className="attach-name">{f.name}</span>
              <span className="chip">{f.category}</span>
              <span className="muted small">{sizeText(f.size)}</span>
              <a className="link small" href={fileUrl(f.key)} target="_blank" rel="noreferrer">
                فتح
              </a>
              <button
                type="button"
                className="btn danger small"
                onClick={() => onChange(files.filter((x) => x.key !== f.key))}
              >
                إزالة
              </button>
              {withMeta && (
                <span className="attach-meta">
                  <input
                    aria-label="عنوان المستند"
                    placeholder="عنوان المستند"
                    value={f.title || ''}
                    onChange={(e) =>
                      onChange(files.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))
                    }
                  />
                  <input
                    aria-label="وصف المستند"
                    placeholder="وصف مختصر (اختياري)"
                    value={f.description || ''}
                    onChange={(e) =>
                      onChange(files.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))
                    }
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** عرض مستندات قضية أو موكل مع المعاينة الداخلية */
export function AttachmentsDialog({
  title,
  endpoint,
  onClose,
}: {
  title: string;
  endpoint: string;
  onClose: () => void;
}) {
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<any | null>(null);

  useEffect(() => {
    let live = true;
    api
      .get(endpoint)
      .then((res) => {
        if (live) setItems(res.items || []);
      })
      .catch((e: any) => {
        if (live) {
          setError(e.message);
          setItems([]);
        }
      });
    return () => {
      live = false;
    };
  }, [endpoint]);

  const groups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const it of items || []) {
      const k = String(it.category || 'أخرى');
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(it);
    }
    return Array.from(map.entries());
  }, [items]);

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="module-head">
          <h3>{title}</h3>
          <div className="module-tools">
            <button className="btn small" onClick={onClose}>
              إغلاق
            </button>
          </div>
        </header>
        {error && <div className="alert">{error}</div>}
        {endpoint.includes('/cases/') && (
          <p className="muted small">
            كل ملف يُرفع إلى ملف القضية يُؤرشف تلقائيًا في الأرشيف برقم تسلسلي، ويأخذ ترتيبًا متسلسلًا داخل الملف
            (١، ٢، ٣…).
          </p>
        )}
        {items === null && <p className="muted">جارٍ التحميل…</p>}
        {items && items.length === 0 && <p className="muted">لا توجد مستندات مرفوعة بعد.</p>}
        {groups.map(([cat, rows]) => (
          <div key={cat} className="attach-group">
            <h4>
              {cat} <span className="muted small">({rows.length})</span>
            </h4>
            <ul className="attach-list">
              {rows.map((r) => (
                <li key={r.id}>
                  <span className="attach-name">{r.title || r.file_name}</span>
                  {r.party && (
                    <span className="pill" title="جهة تقديم المستند">
                      {r.party === 'client' ? 'موكل' : 'خصم'}
                      {r.doc_seq ? ` رقم ${r.doc_seq}` : ''}
                    </span>
                  )}
                  {r.description && <span className="muted small attach-desc">{r.description}</span>}
                  {r.archive_no && (
                    <span className="pill" title="أُرشف تلقائيًا في ملف القضية">
                      {r.archive_no}
                      {r.case_file_order ? ` · ${r.case_file_order}` : ''}
                    </span>
                  )}
                  <span className="muted small">{fmtDate(r.created_at)}</span>
                  <span className="muted small">{sizeText(Number(r.size) || 0)}</span>
                  <button className="btn ghost small" onClick={() => setPreview(r)}>
                    {previewKind(r.mime, r.file_name) === 'image' ? 'معاينة' : 'عرض'}
                  </button>
                  <a className="link small" href={fileUrl(r.file_key)} target="_blank" rel="noreferrer">
                    فتح خارجي
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {preview && (
          <FilePreview
            fileKey={preview.file_key}
            fileName={preview.file_name}
            mime={preview.mime}
            title={preview.title || preview.file_name}
            onClose={() => setPreview(null)}
          />
        )}
      </div>
    </div>
  );
}
