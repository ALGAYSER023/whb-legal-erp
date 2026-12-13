import { useRef, useState } from 'react';
import { fileUrl } from '../lib/api';
import { uploadFiles } from '../lib/upload-files';

/**
 * حقل رفع عدة مستندات دفعة واحدة (سكانر / PDF / صور).
 * يرفع كل ملف فور اختياره إلى المخزن المشفّر، ويُبقي عنوانًا قابلًا للتحرير لكل
 * مستند قبل أرشفته في الجلسة بالتسلسل.
 */
export type PickedDoc = {
  key: string;
  name: string;
  mime: string;
  size: number;
  title: string;
};

export default function MultiFilePicker({
  files,
  onChange,
  label = 'رفع المستندات المقدَّمة (عدة ملفات)',
  disabled,
}: {
  files: PickedDoc[];
  onChange: (files: PickedDoc[]) => void;
  label?: string;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [err, setErr] = useState('');

  const busy = progress.total > 0 && progress.done < progress.total;

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr('');
    const selected = Array.from(list).slice(0, 30);
    const oversized = selected.filter((file) => file.size > 25 * 1024 * 1024);
    const accepted = selected.filter((file) => file.size <= 25 * 1024 * 1024);
    if (oversized.length) {
      setErr(`${oversized.map((f) => `«${f.name}»`).join('، ')} أكبر من 25 ميجابايت — لم تُرفع`);
    }
    if (!accepted.length) return;

    setProgress({ done: 0, total: accepted.length });
    const outcomes = await uploadFiles(accepted, {
      concurrency: 2,
      onProgress: (done, total) => setProgress({ done, total }),
    });
    const picked: PickedDoc[] = outcomes
      .filter((o) => o.ok)
      .map((o: any) => ({ ...o.file, title: o.file.title }));
    const failed = outcomes.filter((o) => !o.ok);
    if (failed.length) {
      setErr(failed.map((o) => (o.ok ? '' : o.error)).filter(Boolean).join(' · '));
    }
    setProgress({ done: 0, total: 0 });
    if (picked.length) onChange([...files, ...picked]);
  };

  const update = (index: number, patch: Partial<PickedDoc>) =>
    onChange(files.map((f, i) => (i === index ? { ...f, ...patch } : f)));

  return (
    <div className="arb-upload">
      <div className="row-actions">
        <button
          type="button"
          className="btn ghost small"
          disabled={disabled || !!busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy
            ? `جارٍ الضغط والرفع ${progress.done}/${progress.total}…`
            : `📎 ${label}`}
        </button>
        {files.length > 0 && (
          <span className="small muted">
            {files.length} ملفًا محفوظًا — راجع العناوين ثم أرشف. تُضغط الصور تلقائيًا قبل الحفظ.
          </span>
        )}
      </div>
      <input
        ref={inputRef}
        className="hidden-input"
        type="file"
        multiple
        accept="application/pdf,image/*"
        onChange={(e) => {
          const list = e.target.files;
          e.target.value = '';
          void pick(list);
        }}
      />
      {err && <p className="arb-warn small">{err}</p>}
      {files.length > 0 && (
        <ul className="stack-sm" style={{ listStyle: 'none', margin: '6px 0 0', padding: 0 }}>
          {files.map((f, index) => (
            <li key={f.key} className="row-actions" style={{ gap: 8, alignItems: 'center' }}>
              <span className="pill">{index + 1}</span>
              <input
                value={f.title}
                disabled={disabled}
                onChange={(e) => update(index, { title: e.target.value })}
                style={{ flex: 1, minWidth: 120 }}
                aria-label={`عنوان المستند ${index + 1}`}
              />
              <a className="small" href={fileUrl(f.key)} target="_blank" rel="noreferrer">
                عرض
              </a>
              <button
                type="button"
                className="btn ghost small"
                disabled={disabled}
                onClick={() => onChange(files.filter((_, i) => i !== index))}
              >
                إزالة
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
