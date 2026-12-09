import { useEffect, useState } from 'react';
import { MINUTE_PAGE_OPTIONS, minutePagesLabel } from '../../shared/minute-pages.js';
import MinuteLetterheadSelect from './MinuteLetterheadSelect';

/**
 * نافذة توليد محضر جلسة للطباعة — قضية تحكيم أو تركة.
 *
 * تطلب تاريخ الجلسة ومكان الانعقاد وعدد الصفحات المسطرة (1–6)، وتعرض الرقم
 * التسلسلي الذي سيُمنح للمحضر، وتُعطّل التوليد مع سبب واضح عندما يمنعه القفل
 * التسلسلي (محضر سابق غير مؤرشف) أو وثيقة ناقصة.
 *
 * onSubmit يُرجع true عند النجاح، ويتولّى الأب فتح نافذة المعاينة/الطباعة.
 */
export default function MinuteGeneratorDialog({
  open,
  kindLabel,
  refLabel,
  nextSeq,
  blockedReason = '',
  canEdit,
  defaultPlace = '',
  onClose,
  onSubmit,
}: {
  open: boolean;
  kindLabel: string;
  refLabel: string;
  nextSeq?: number | null;
  blockedReason?: string;
  canEdit: boolean;
  defaultPlace?: string;
  onClose: () => void;
  onSubmit: (payload: { session_date: string; place: string; pages: number; letterhead: string }) => Promise<boolean>;
}) {
  const todayIso = () => {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  };
  const [date, setDate] = useState(todayIso);
  const [place, setPlace] = useState(defaultPlace);
  const [pages, setPages] = useState(3);
  const [letterhead, setLetterhead] = useState('office');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setDate(todayIso());
    setPlace(defaultPlace || '');
    setPages(3);
    setLetterhead('office');
    setBusy(false);
    setError('');
  }, [open, defaultPlace]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const blocked = Boolean(blockedReason) || !canEdit;

  const submit = async () => {
    if (!date) {
      setError('حدّد تاريخ الجلسة أولًا.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const done = await onSubmit({ session_date: date, place: place.trim(), pages, letterhead });
      if (!done) setError('تعذّر إنشاء المحضر — راجع رسالة الخطأ أعلى الشاشة.');
    } catch (e: any) {
      setError(e?.message || 'تعذّر إنشاء المحضر.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="arb-modal-backdrop" role="dialog" aria-modal="true" aria-label="توليد محضر جلسة للطباعة">
      <div className="arb-modal" style={{ width: 'min(560px, 100%)' }}>
        <div className="arb-modal-head">
          <h3>توليد محضر جلسة للطباعة</h3>
          <button className="btn ghost small" onClick={onClose} aria-label="إغلاق">
            ✕
          </button>
        </div>
        <div className="arb-modal-body stack-sm">
          <p className="muted small">
            {kindLabel} — يُمنح المحضر الرقم التسلسلي تلقائيًا:{' '}
            <b dir="ltr">{nextSeq ? refLabel : '—'}</b>
          </p>

          <label>
            تاريخ الجلسة
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </label>

          <label>
            مكان انعقاد الجلسة
            <input
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              placeholder="مثال: قاعة الاجتماعات — مكتب التحكيم"
            />
          </label>

          <label>
            عدد صفحات المحضر المسطرة للطباعة
            <select value={pages} onChange={(e) => setPages(Number(e.target.value))}>
              {MINUTE_PAGE_OPTIONS.map((n: number) => (
                <option key={n} value={n}>
                  {minutePagesLabel(n)}
                </option>
              ))}
            </select>
          </label>

          <MinuteLetterheadSelect value={letterhead} onChange={setLetterhead} />

          <p className="muted small">
            تُطبع الترويسة المختارة وتذييل المكتب على كل صفحة، ويُفتح المحضر في معاينة الطباعة فور التوليد.
          </p>

          {blocked && (
            <p className="arb-warn small">🔒 {blockedReason || 'صلاحيتك للقراءة فقط — لا يمكن توليد محضر.'}</p>
          )}
          {error && <p className="arb-danger small">{error}</p>}
        </div>
        <div className="arb-modal-foot">
          <button className="btn ghost" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn primary" disabled={blocked || busy} onClick={submit}>
            {busy ? 'جارٍ التوليد…' : '🖨 توليد المحضر ومعاينته'}
          </button>
        </div>
      </div>
    </div>
  );
}
