/**
 * قالب المحضر المطبوع: قالبان رسميان يختارهما المستخدم قبل التوليد أو الطباعة.
 *
 * - قالب المكتب: ترويسة المكتب أو المحامي أو المحكم أو أمين السر — شعار
 *   وبيانات المكتب أعلى الورقة.
 * - القالب الرسمي: نسق المحاكم اليمنية (الجمهورية اليمنية — وزارة العدل —
 *   محكمة ... ) أو ترويسة وزارة العدل، بلا أي بيانات خاصة بالمكتب.
 *
 * كل خيار يشتق بياناته من ترويسة المكتب المحفوظة في الإعدادات، فلا يُكتب اسم
 * جهة ثابت في الكود. الافتراضي ترويسة المكتب، فمن لا يختار يرى ما كان يراه.
 */

export const MINUTE_LETTERHEADS = [
  { id: 'office', label: 'ترويسة المكتب', group: 'office' },
  { id: 'lawyer', label: 'ترويسة المحامي', group: 'office' },
  { id: 'arbitrator', label: 'ترويسة المحكم', group: 'office' },
  { id: 'secretary', label: 'ترويسة أمين السر', group: 'office' },
  { id: 'ministry', label: 'ترويسة وزارة العدل', group: 'official' },
  { id: 'court', label: 'الترويسة الرسمية — محكمة', group: 'official' },
];

/** مجموعتا القالبين كما تظهران في القائمة */
export const MINUTE_LETTERHEAD_GROUPS = [
  {
    id: 'office',
    label: 'قالب المكتب',
    hint: 'شعار المكتب واسمه وبياناته أعلى المحضر',
    options: MINUTE_LETTERHEADS.filter((item) => item.group === 'office'),
  },
  {
    id: 'official',
    label: 'القالب الرسمي — وزارة العدل / المحكمة',
    hint: 'النسق القضائي اليمني بلا بيانات مكتب',
    options: MINUTE_LETTERHEADS.filter((item) => item.group === 'official'),
  },
];

const IDS = MINUTE_LETTERHEADS.map((item) => item.id);
const OFFICIAL_IDS = MINUTE_LETTERHEADS.filter((item) => item.group === 'official').map((item) => item.id);

const text = (value) => String(value || '').trim();

/** يُقبل خيار معروف فقط؛ وأي قيمة أخرى ترجع لترويسة المكتب */
export function normalizeMinuteLetterhead(value) {
  const id = text(value);
  return IDS.includes(id) ? id : 'office';
}

/** هل الخيار من القالب الرسمي (وزارة العدل أو المحكمة)؟ */
export function isOfficialMinuteLetterhead(value) {
  return OFFICIAL_IDS.includes(normalizeMinuteLetterhead(value));
}

/** مجموعة الخيار (office / official) — لبناء الواجهة والقائمة */
export function minuteLetterheadGroup(value) {
  const id = normalizeMinuteLetterhead(value);
  return MINUTE_LETTERHEADS.find((item) => item.id === id).group;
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

/** القالب الرسمي لا يحمل أي بيانات مكتب: لا اسم ولا عنوان ولا هاتف ولا شعار */
function officialLetterhead(office) {
  return {
    ...office,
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
    case 'court':
      return officialLetterhead(base);
    default:
      return base;
  }
}
