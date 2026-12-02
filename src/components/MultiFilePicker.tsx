import { useRef, useState } from 'react';
import { api, fileUrl } from '../lib/api';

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
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const titleOf = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, 120) || 'مستند';

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr('');
    const picked: PickedDoc[] = [];
    for (const file of Array.from(list)) {
      if (file.size > 25 * 1024 * 1024) {
        setErr(`«${file.name}» أكبر من 25 ميجابايت — لم يُرفع`);
        continue;
      }
      setBusy(file.name);
      try {
        const up = await api.upload(file);
        picked.push({ ...up, name: file.name, title: titleOf(file.name) });
      } catch (e: any) {
        setErr(e?.message || `تعذر رفع «${file.name}»`);
      }
    }
    setBusy('');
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
          {busy ? `جارٍ رفع ${busy}…` : `📎 ${label}`}
        </button>
        {files.length > 0 && (
          <span className="small muted">تم رفع {files.length} ملفًا — راجع العناوين ثم أرشف.</span>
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
