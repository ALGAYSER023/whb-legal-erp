/**
 * صفة الموقّع وسند التمثيل — منطق واحد يخدم الخادم ومولّد PDF وواجهة الأكليشات.
 *
 * القسمة الرضائية تُبنى على حضور الورثة أو من ينوب عنهم، فكل حاضر بنصيب فعلي
 * يجب أن تكون له صفة، وكل وكيل/وصي/ولي/نائب قانوني يجب أن يُذكر سنده.
 */

export const SIGNER_CAPACITIES = ['حاضر شخصيًا', 'وكيل', 'وصي', 'ولي', 'نائب قانوني'];

/** الصفات التي لا تصح بلا سند تمثيل مكتوب */
export const CAPACITY_NEEDS_BASIS = ['وكيل', 'وصي', 'ولي', 'نائب قانوني'];

/** «الصفة: وكيل — سند التمثيل: وكالة رقم ٥٥/٢٠٢٦» أو نص فارغ */
export function capacityText(capacity, basis) {
  const label = String(capacity || '').trim();
  if (!label) return '';
  const ref = String(basis || '').trim();
  return `الصفة: ${label}${ref ? ` — سند التمثيل: ${ref}` : ''}`;
}

/** صفة الوارث من سجله في جدول الورثة، أو من صف محفوظ في استمارة سابقة */
export function heirCapacityText(heir) {
  if (!heir) return '';
  return capacityText(heir.signer_capacity ?? heir.capacity, heir.capacity_basis);
}

/** سطر الصفة لوارث باسمه داخل بيانات القضية، مع الرجوع لصف محفوظ إن غاب السجل */
export function caseCapacityText(data, heirName, saved) {
  const heir = (data?.heirs || []).find((h) => h.name === heirName) || saved || null;
  return heirCapacityText(heir);
}

/**
 * فجوات الصفة في أكليشة: حاضر بلا صفة، أو وكيل/وصي بلا سند.
 * تُحسب على الورثة ذوي الأنصبة الفعلية لا المحجوبين.
 * ورثة المناسخة الفرعيون ليس لهم سجل في جدول الورثة فيُستثنون.
 */
export function capacityGap(data) {
  const heirs = data?.heirs || [];
  const rows = (data?.inheritance?.rows || []).filter((r) => Number(r.percent) > 0);
  const missing = [];
  const withoutBasis = [];
  for (const row of rows) {
    const heir =
      heirs.find((h) => h.id && h.id === row.heir_id) || heirs.find((h) => h.name === row.name) || null;
    if (!heir) continue;
    const capacity = String(heir.signer_capacity || '').trim();
    if (!SIGNER_CAPACITIES.includes(capacity)) missing.push(row.name);
    else if (CAPACITY_NEEDS_BASIS.includes(capacity) && !String(heir.capacity_basis || '').trim()) {
      withoutBasis.push(row.name);
    }
  }
  return { missing, withoutBasis, blocked: missing.length > 0 || withoutBasis.length > 0 };
}

/** رسالة رفض القفل، أو null إن كانت الصفات مكتملة */
export function capacityBlockMessage(gap) {
  if (gap?.missing?.length) {
    return `لا يمكن قفل الأكليشة: حاضر بلا صفة موقّع — ${gap.missing.join('، ')}`;
  }
  if (gap?.withoutBasis?.length) {
    return `سند التمثيل إلزامي لمن يحضر بوكالة أو وصاية — ${gap.withoutBasis.join('، ')}`;
  }
  return null;
}
