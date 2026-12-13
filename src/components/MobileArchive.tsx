import { useState } from 'react';
import { api } from '../lib/api';

/**
 * الرفع الميداني السريع: المحامي المناب أو أمين السر يصوّر المحضر أو المذكرة
 * أثناء الجلسة، فتُرفع مشفرة إلى مجلد أرشيف القضية وتُصنّف تلقائيًا وتُجرَّب
 * عليها القراءة الضوئية فورًا، مرتبة زمنيًا بحسب وقت الرفع.
 */
const FIELD_KINDS: [string, string][] = [
  ['محضر جلسة', 'محاضر الجلسات'],
  ['مذكرة ورد', 'المذكرات والردود'],
  ['إجابة ودفع', 'المذكرات والردود'],
  ['عريضة دعوى', 'المستندات والحوافظ'],
  ['بصيرة ملكية', 'المستندات والحوافظ'],
  ['حكم قضائي نهائي', 'المستندات والحوافظ'],
  ['تقرير خبير', 'المستندات والحوافظ'],
  ['أخرى', 'المستندات والحوافظ'],
];

export default function MobileArchive({ cases, flash }: { cases: any[]; flash: (text: string) => void }) {
  const [caseId, setCaseId] = useState('');
  const [kind, setKind] = useState('محضر جلسة');
  const [tags, setTags] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | undefined>();
  const [busy, setBusy] = useState('');
  const [last, setLast] = useState('');

  const submit = async () => {
    if (!caseId || !file) return;
    setBusy('upload');
    try {
      const folder = await api.post(`/arc/sync/case/${caseId}`);
      const uploaded = await api.upload(file);
      const doc = await api.post(`/arc/cases/${folder.arc_id}/docs`, {
        file_key: uploaded.key,
        doc_kind: kind,
        title: uploaded.name,
        file_name: uploaded.name,
        mime: uploaded.mime,
        size: uploaded.size,
        tags,
        ocr_text: note,
        upload_source: 'mobile',
      });
      setLast(`${doc.doc_kind} → ${folder.archive_no}`);
      flash(`رُفع وأُرشف في ${folder.archive_no} (${kind}).`);
      setFile(undefined);
      setNote('');
      if (String(uploaded.mime).startsWith('image/')) {
        setBusy('ocr');
        try {
          await api.post(`/arc/docs/${doc.id}/ocr`);
          flash(`تمت القراءة الضوئية وأُضيف النص إلى فهرس البحث في ${folder.archive_no}.`);
        } catch (e: any) {
          flash(`رُفع المستند، والقراءة الضوئية تحتاج تهيئة المحرك على الخادم: ${e.message}`);
        }
      }
    } catch (e: any) {
      flash(e.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card mobile-archive">
      <h3>الأرشيف الذكي — رفع ميداني فوري</h3>
      <p className="muted small">
        صوّر المحضر أو المذكرة الآن؛ يُشفّر الملف ويُقفل ويُفهرس داخل مجلد أرشيف القضية تلقائيًا، ويُجرَّب OCR عليه.
      </p>
      <div className="stack-sm">
        <label>
          القضية
          <select value={caseId} onChange={(e) => setCaseId(e.target.value)}>
            <option value="">— اختر القضية —</option>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.case_number} — {c.subject}
              </option>
            ))}
          </select>
        </label>
        <label>
          تصنيف المستند
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {FIELD_KINDS.map(([value, group]) => (
              <option key={value} value={value}>
                {value} — {group}
              </option>
            ))}
          </select>
        </label>
        <label>
          وسوم
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#محضر_جلسة, #تأجيل" />
        </label>
        <label>
          ملاحظة أو نص مقروء (اختياري)
          <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label className="btn ghost small arb-camera">
          📷 تصوير / اختيار الملف
          <input
            type="file"
            accept="image/*,application/pdf"
            capture="environment"
            className="hidden-input"
            onChange={(e) => setFile(e.target.files?.[0])}
          />
        </label>
        {file && <span className="small">✓ {file.name}</span>}
        <button className="btn primary small" disabled={!caseId || !file || Boolean(busy)} onClick={submit}>
          {busy === 'ocr' ? 'جارٍ القراءة الضوئية…' : busy ? 'جارٍ الرفع…' : 'رفع وأرشفة في ملف القضية'}
        </button>
        {last && <span className="muted small">آخر مستند مؤرشف: {last}</span>}
      </div>
    </section>
  );
}
