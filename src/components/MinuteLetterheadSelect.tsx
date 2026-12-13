import {
  MINUTE_LETTERHEAD_GROUPS,
  normalizeMinuteLetterhead,
  minuteLetterheadGroup,
} from '../../shared/minute-letterheads.js';

/**
 * اختيار قالب المحضر: قالب المكتب (المكتب/المحامي/المحكم/أمين السر) أو
 * القالب الرسمي (وزارة العدل/المحكمة). تُستعمل في نافذة التوليد وفي لوحات
 * الطباعة، فيبقى الخيار واحدًا في كل الشاشات.
 */
export default function MinuteLetterheadSelect({
  value,
  onChange,
  label = 'قالب المحضر',
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const current = normalizeMinuteLetterhead(value);
  return (
    <label className="small">
      {label}{' '}
      <select value={current} onChange={(e) => onChange(e.target.value)}>
        {MINUTE_LETTERHEAD_GROUPS.map((group) => (
          <optgroup key={group.id} label={group.label}>
            {group.options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <span className="muted" style={{ display: 'block', marginTop: 4, fontSize: 11 }}>
        {minuteLetterheadGroup(current) === 'official'
          ? 'نسق قضائي رسمي: الجمهورية اليمنية — وزارة العدل — المحكمة، بلا بيانات المكتب.'
          : 'شعار المكتب واسمه وبياناته أعلى المحضر.'}
      </span>
    </label>
  );
}
