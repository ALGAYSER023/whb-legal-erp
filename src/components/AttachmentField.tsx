import { useEffect, useMemo, useRef, useState } from 'react';
import { api, fileUrl, fmtDate, printUrl } from '../lib/api';
import { uploadFiles } from '../lib/upload-files';
import { driveMirrorSupported, onDriveMirrorStatus, retryDriveMirror, type DriveMirrorEntry } from '../lib/drive-mirror';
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
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState('');
  const [driveStatuses, setDriveStatuses] = useState<Record<string, DriveMirrorEntry>>({});

  useEffect(() => {
    if (!driveMirrorSupported()) return;
    const unsub = onDriveMirrorStatus((entry) => {
      setDriveStatuses((prev) => ({ ...prev, [entry.key]: entry }));
    });
    return unsub;
  }, []);
  const multiRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const addFiles = async (list: FileList | null) => {
    if (!list || !list.length) return;
    setError('');
    const selected = Array.from(list).slice(0, 20);
    const accepted = selected.filter((file) => file.size <= MAX_MB * 1024 * 1024);
    if (accepted.length < selected.length) {
      setError(`بعض الملفات أكبر من ${MAX_MB} ميجابايت — اضغطها أو قسّمها ثم أعد الرفع.`);
    }
    if (!accepted.length) return;
    setProgress({ done: 0, total: accepted.length });
    const outcomes = await uploadFiles(accepted, {
      concurrency: 2,
      onProgress: (done, total) => setProgress({ done, total }),
    });
    const added: PickedFile[] = outcomes
      .filter((o) => o.ok)
      .map((o: any) => ({ key: o.file.key, name: o.file.name, mime: o.file.mime, size: o.file.size, category }));
    const failed = outcomes.filter((o) => !o.ok);
    if (failed.length) setError(failed.map((o) => (o.ok ? '' : o.error)).filter(Boolean).join(' · '));
    setProgress({ done: 0, total: 0 });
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
      {progress.total > 0 && (
        <div className="muted small">
          جارٍ ضغط الصور ورفع الملفات {progress.done}/{progress.total}…
        </div>
      )}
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
              {driveMirrorSupported() && (
                <span className="muted small" title="حالة نسخ الملف إلى Google Drive">
                  {driveStatuses[f.key]?.status === 'done' && '✓ Drive'}
                  {driveStatuses[f.key]?.status === 'pending' && '… Drive'}
                  {driveStatuses[f.key]?.status === 'failed' && (
                    <>
                      ✗ Drive
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => retryDriveMirror(f.key).catch(() => undefined)}
                      >
                        إعادة
                      </button>
                    </>
                  )}
                  {driveStatuses[f.key]?.status === 'skipped' && '— Drive'}
                  {!driveStatuses[f.key] && ''}
                </span>
              )}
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

const ROLE_NAMES: Record<string, string> = {
  admin: 'مدير المكتب',
  lawyer: 'محامٍ',
  trainee: 'متدرب',
  clerk: 'أمين سر',
  accountant: 'محاسب',
  divider: 'عدل قسمة',
  surveyor: 'مهندس مساح',
  appraiser: 'مهندس مثمّن',
};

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
  const [driveStatuses, setDriveStatuses] = useState<Record<string, DriveMirrorEntry>>({});
  const caseId = useMemo(() => /\/cases\/([^/]+)\/attachments/.exec(endpoint)?.[1] || '', [endpoint]);

  useEffect(() => {
    if (!driveMirrorSupported()) return;
    const unsub = onDriveMirrorStatus((entry) => {
      setDriveStatuses((prev) => ({ ...prev, [entry.key]: entry }));
    });
    return unsub;
  }, []);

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
            {caseId && (
              <a
                className="btn ghost small"
                href={printUrl(`/cases/${caseId}/attachments/print`)}
                target="_blank"
                rel="noreferrer"
                title="كشف محتويات مرقم بصفة الطرف والترتيب التسلسلي"
              >
                🖨 كشف المحتويات
              </a>
            )}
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
                  {r.uploaded_by_name && (
                    <span className="muted small">
                      رُفع بواسطة: {r.uploaded_by_name}
                      {r.uploaded_by_role ? ` — ${ROLE_NAMES[r.uploaded_by_role] || r.uploaded_by_role}` : ''}
                    </span>
                  )}
                  {r.archive_no && (
                    <span className="pill" title="أُرشف تلقائيًا في ملف القضية">
                      {r.archive_no}
                      {r.case_file_order ? ` · ${r.case_file_order}` : ''}
                    </span>
                  )}
                  <span className="muted small">{fmtDate(r.created_at)}</span>
                  <span className="muted small">{sizeText(Number(r.size) || 0)}</span>
                  {driveMirrorSupported() && (
                    <span className="muted small">
                      {driveStatuses[r.file_key]?.status === 'done' && '✓ Drive'}
                      {driveStatuses[r.file_key]?.status === 'pending' && '… Drive'}
                      {driveStatuses[r.file_key]?.status === 'failed' && (
                        <>
                          ✗ Drive
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() => retryDriveMirror(r.file_key).catch(() => undefined)}
                          >
                            إعادة
                          </button>
                        </>
                      )}
                    </span>
                  )}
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
