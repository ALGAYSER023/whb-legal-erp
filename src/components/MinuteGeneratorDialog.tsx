import { useEffect, useState } from 'react';
import { MINUTE_PAGE_OPTIONS, minutePagesLabel } from '../../shared/minute-pages.js';
import { isOfficialMinuteLetterhead } from '../../shared/minute-letterheads.js';
import { api } from '../lib/api';
import MinuteLetterheadSelect from './MinuteLetterheadSelect';

/**
 * نافذة توليد محضر جلسة للطباعة — قضية تحكيم أو تركة.
 *
 * تطلب تاريخ الجلسة ومكان الانعقاد وعدد الصفحات المسطرة (1–6)، وقالب المحضر:
 * قالب المكتب أو القالب الرسمي (وزارة العدل/المحكمة) مع بيانات المحكمة عند
 * اختياره. يمكن حفظ القالب المفضل افتراضيًا لكل المحاضر القادمة.
 *
 * onSubmit يُرجع true عند النجاح، ويتولّى الأب فتح نافذة المعاينة/الطباعة.
 */
export type MinuteGeneratorPayload = {
  session_date: string;
  place: string;
  pages: number;
  letterhead: string;
  minute_court?: string;
  minute_judge?: string;
  minute_members?: string;
};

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
  onSubmit: (payload: MinuteGeneratorPayload) => Promise<boolean>;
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
  const [court, setCourt] = useState('');
  const [judge, setJudge] = useState('');
  const [members, setMembers] = useState('');
  const [saveDefault, setSaveDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setDate(todayIso());
    setPlace(defaultPlace || '');
    setPages(3);
    setLetterhead('office');
    setCourt('');
    setJudge('');
    setMembers('');
    setSaveDefault(false);
    setBusy(false);
    setError('');
    /* القالب المفضل المحفوظ في إعدادات المكتب يظهر جاهزًا بنقرة واحدة */
    let cancelled = false;
    api
      .get('/settings/minute-default')
      .then((res: any) => {
        if (!cancelled && res?.letterhead) setLetterhead(res.letterhead);
      })
      .catch(() => {
        /* بلا إعداد محفوظ يبقى قالب المكتب */
      });
    return () => {
      cancelled = true;
    };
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
  const official = isOfficialMinuteLetterhead(letterhead);

  const submit = async () => {
    if (!date) {
      setError('حدّد تاريخ الجلسة أولًا.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const done = await onSubmit({
        session_date: date,
        place: place.trim(),
        pages,
        letterhead,
        ...(official
          ? {
              minute_court: court.trim(),
              minute_judge: judge.trim(),
              minute_members: members.trim(),
            }
          : {}),
      });
      if (!done) {
        setError('تعذّر إنشاء المحضر — راجع رسالة الخطأ أعلى الشاشة.');
        return;
      }
      if (saveDefault) {
        /* الحفظ اختياري: تعذّره لا يُلغي المحضر الذي أُنشئ بالفعل */
        api.patch('/settings/minute-default', { letterhead }).catch(() => {});
      }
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

          {official && (
            <div className="stack-sm" style={{ borderInlineStart: '3px solid var(--gold, #c1a24e)', paddingInlineStart: 10 }}>
              <p className="muted small" style={{ margin: 0 }}>
                بيانات الترويسة الرسمية. تبقى فارغة؟ تُطبع أسماء الهيئة من ملف القضية.
              </p>
              <label>
                المحكمة
                <input value={court} onChange={(e) => setCourt(e.target.value)} placeholder="مثال: محكمة استئناف صنعاء" />
              </label>
              <label>
                رئيس المحكمة / القاضي
                <input value={judge} onChange={(e) => setJudge(e.target.value)} placeholder="اسم القاضي" />
              </label>
              <label>
                الأعضاء
                <input
                  value={members}
                  onChange={(e) => setMembers(e.target.value)}
                  placeholder="أسماء الأعضاء مفصولة بفاصلة"
                />
              </label>
            </div>
          )}

          <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={saveDefault} onChange={(e) => setSaveDefault(e.target.checked)} />
            حفظ هذا القالب افتراضيًا لكل المحاضر القادمة
          </label>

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
