import { MINUTE_LETTERHEADS, normalizeMinuteLetterhead } from '../../shared/minute-letterheads.js';

/**
 * اختيار ترويسة المحضر: المكتب أو المحامي أو المحكم أو أمين السر أو وزارة العدل.
 * تُستعمل في نافذة التوليد وفي لوحات الطباعة، فيبقى الخيار واحدًا في كل الشاشات.
 */
export default function MinuteLetterheadSelect({
  value,
  onChange,
  label = 'ترويسة المحضر',
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  return (
    <label className="small">
      {label}{' '}
      <select value={normalizeMinuteLetterhead(value)} onChange={(e) => onChange(e.target.value)}>
        {MINUTE_LETTERHEADS.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
}
