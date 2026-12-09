/**
 * ترويسة المحضر المطبوع: يختار المستخدم اسم الجهة التي تظهر أعلى الورقة —
 * المكتب أو المحامي أو المحكم أو أمين السر أو وزارة العدل.
 *
 * كل خيار يشتق بياناته من ترويسة المكتب المحفوظة في الإعدادات، فلا يُكتب اسم
 * جهة ثابت في الكود. الافتراضي ترويسة المكتب، فمن لا يختار يرى ما كان يراه.
 */

export const MINUTE_LETTERHEADS = [
  { id: 'office', label: 'ترويسة المكتب' },
  { id: 'lawyer', label: 'ترويسة المحامي' },
  { id: 'arbitrator', label: 'ترويسة المحكم' },
  { id: 'secretary', label: 'ترويسة أمين السر' },
  { id: 'ministry', label: 'ترويسة وزارة العدل' },
];

const IDS = MINUTE_LETTERHEADS.map((item) => item.id);

const text = (value) => String(value || '').trim();

/** يُقبل خيار معروف فقط؛ وأي قيمة أخرى ترجع لترويسة المكتب */
export function normalizeMinuteLetterhead(value) {
  const id = text(value);
  return IDS.includes(id) ? id : 'office';
}

/** وسم الخيار كما يظهر في القائمة */
export function minuteLetterheadLabel(value) {
  const id = normalizeMinuteLetterhead(value);
  return MINUTE_LETTERHEADS.find((item) => item.id === id).label;
}

/** ترويسة باسم شخص: اسمه بارزًا، وتحته صفته ثم اسم المكتب */
function personLetterhead(office, title, name) {
  return {
    ...office,
    name: text(name) || text(office.name),
    nameEn: '',
    manager: '',
    managerTitle: '',
    specialties: [title, text(office.name)].filter(Boolean).join(' — '),
    /* تُطبع الصفة صريحة، لا صفة المكتب المحفوظة في الإعدادات */
    profession: 'lawyer',
  };
}

/**
 * بيانات الترويسة للخيار المطلوب.
 * اسم المحكم وأمين السر يأتيان من ملف القضية، لأنهما يتغيران من قضية لأخرى.
 */
export function minuteLetterheadOffice(office, choice, { lawyer = '', arbitrator = '', secretary = '' } = {}) {
  const base = { ...(office || {}) };
  switch (normalizeMinuteLetterhead(choice)) {
    case 'lawyer':
      return personLetterhead(base, text(base.managerTitle) || 'محامي', lawyer || base.manager);
    case 'arbitrator':
      return personLetterhead(base, 'محكم', arbitrator || base.manager);
    case 'secretary':
      return personLetterhead(base, 'أمين سر الجلسة', secretary || base.manager);
    case 'ministry':
      /* ترويسة الوزارة لا تحمل أي بيانات مكتب خاص: لا اسم ولا عنوان ولا هاتف
         ولا بريد ولا شعار. يبقى قالب الورق ورقم الصفحة فقط. */
      return {
        ...base,
        name: 'الجمهورية اليمنية',
        nameEn: '',
        manager: 'وزارة العدل',
        managerTitle: '',
        specialties: '',
        license: '',
        address: '',
        phone: '',
        mobile: '',
        whatsapp: '',
        email: '',
        website: '',
        footer: '',
        logoSrc: '',
        mark: 'scales',
        profession: 'lawyer',
      };
    default:
      return base;
  }
}
