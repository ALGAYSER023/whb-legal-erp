/**
 * منظومة المكتبة القانونية الذكية — الثوابت المشتركة بين الخادم والواجهة.
 * التصنيفات والمصادر الثمانية وبوابات الخدمات القضائية وقواعد المدد،
 * في مكان واحد حتى لا تتباعد بين شاشة المكتبة ومحرك المزامنة.
 */

export const LIB_CATEGORIES = [
  { key: 'procedure', name: 'الدستور والقوانين الإجرائية', icon: '§' },
  { key: 'civil', name: 'القانون المدني والأحوال الشخصية', icon: '⚖' },
  { key: 'penal', name: 'القوانين العقابية', icon: '⚔' },
  { key: 'commercial', name: 'القوانين التجارية والمالية', icon: '₤' },
  { key: 'legislation', name: 'مجموعة التشريعات اليمنية الكاملة', icon: '📚' },
  { key: 'rules', name: 'القواعد القضائية للمحكمة العليا', icon: '🏛' },
  { key: 'fiqh', name: 'الفقه القضائي وتعليقات أحكام المحكمة العليا', icon: '✍' },
  { key: 'publications', name: 'إصدارات ومنشورات المحكمة العليا', icon: '📰' },
  { key: 'deadlines', name: 'إجراءات التقاضي والمواعيد والمدد القانونية', icon: '⏳' },
  { key: 'guides', name: 'شروحات الدعاوى بأنواعها', icon: '🧭' },
  { key: 'glossary', name: 'المعجم القانوني', icon: '🔤' },
  { key: 'forms', name: 'صيغ العقود والنماذج والاستمارات', icon: '📝' },
];

export const LIB_CATEGORY_NAMES = Object.fromEntries(LIB_CATEGORIES.map((c) => [c.key, c.name]));

/** المصادر الثمانية المعتمدة — الروابط كما هي في المواصفات */
export const LIB_SOURCES = [
  {
    key: 'agoye',
    name: 'النيابة العامة — صنعاء',
    url: 'https://agoye.gov.ye/',
    categories: ['legislation', 'publications', 'fiqh'],
    note: 'مجموعة التشريعات اليمنية والتعاميم والكتب الدورية والأبحاث',
  },
  {
    key: 'agoyemen',
    name: 'مكتبة النيابة العامة — عدن',
    url: 'https://agoyemen.net/ntopicsslist.php?id=5',
    categories: ['civil', 'procedure', 'penal', 'rules'],
    note: 'أقسام المكتبة من id=1 إلى id=9: مدني، أحوال شخصية، مرافعات، وقف، عقابي، قواعد قضائية',
  },
  {
    key: 'sclibrary',
    name: 'مكتبة المحكمة العليا — عدن',
    url: 'https://sc-yemen.com/library',
    categories: ['rules', 'publications', 'legislation'],
    note: 'القواعد القضائية (الكتب 1–21) والبحوث واللوائح والتشريعات مع ملفات PDF',
  },
  {
    key: 'ysc',
    name: 'المحكمة العليا — صنعاء',
    url: 'https://ysc.org.ye/',
    categories: ['publications', 'rules', 'fiqh'],
    note: 'إصدارات المحكمة والمنشورات القضائية ومبادئ الدوائر',
  },
  {
    key: 'moj',
    name: 'وزارة العدل وحقوق الإنسان',
    url: 'https://moj.gov.ye/',
    categories: ['legislation', 'deadlines', 'forms'],
    note: 'القوانين واللوائح والتعاميم وخدمات التوثيق',
  },
  {
    key: 'telegram',
    name: 'قناة أ.د. عبدالمؤمن شجاع الدين',
    url: 'https://t.me/s/AbdmomenShjaaAldeen',
    categories: ['fiqh'],
    note: 'دراسات فقهية وتحليلات وتعليقات أحكام المحكمة العليا',
  },
  {
    key: 'yemenilaw',
    name: 'الموقع القانوني اليمني',
    url: 'https://www.yemenilaw.com/',
    categories: ['deadlines', 'guides', 'rules', 'forms'],
    note: 'إجراءات التقاضي والمدد وشروحات الدعاوى والسوابق وصيغ العقود',
  },
  {
    key: 'algamalilaw',
    name: 'بوابة المعرفة القانونية',
    url: 'https://www.algamalilaw.com/',
    categories: ['guides', 'glossary', 'forms', 'publications'],
    note: 'أدلة الدعاوى والمعجم القانوني والنماذج وحاسبة المواعيد',
  },
];

export const LIB_SOURCE_NAMES = Object.fromEntries(LIB_SOURCES.map((s) => [s.key, s.name]));

/** بوابات الخدمات القضائية الرسمية */
export const JUDICIAL_SERVICES = [
  {
    key: 'case-search',
    title: 'الاستعلام عن القضايا والطعون',
    body: 'البحث في قضايا المحكمة العليا ومحاكم الاستئناف والابتدائية برقم القضية أو اسم الطاعن.',
    url: 'https://ysc.org.ye/',
    org: 'المحكمة العليا — صنعاء',
  },
  {
    key: 'sessions',
    title: 'الجلسات اليومية حسب المحافظة والمحكمة',
    body: 'جداول الجلسات اليومية للدوائر والمحاكم في أمانة العاصمة والمحافظات.',
    url: 'https://sc-yemen.com/',
    org: 'المحكمة العليا — عدن',
  },
  {
    key: 'notaries',
    title: 'الأمناء الشرعيون المعتمدون',
    body: 'دليل الأمناء الشرعيين المعتمدين وخدمات التوثيق والإشهاد.',
    url: 'https://moj.gov.ye/',
    org: 'وزارة العدل وحقوق الإنسان',
  },
  {
    key: 'e-litigation',
    title: 'خدمة الدعاوى والتوثيق الإلكترونية',
    body: 'تقديم الدعاوى وطلبات التوثيق إلكترونيًا ومتابعة حالتها.',
    url: 'https://moj.gov.ye/',
    org: 'وزارة العدل وحقوق الإنسان',
  },
  {
    key: 'announcements',
    title: 'الإعلانات القضائية',
    body: 'الإعلانات القضائية المنشورة رسميًا والمطلوبات الشرعية.',
    url: 'https://agoye.gov.ye/',
    org: 'النيابة العامة — صنعاء',
  },
  {
    key: 'prosecution',
    title: 'بوابة النيابة العامة',
    body: 'التعاميم والكتب الدورية ومجموعة التشريعات اليمنية والأبحاث القانونية.',
    url: 'https://agoye.gov.ye/',
    org: 'النيابة العامة — صنعاء',
  },
];

/**
 * قواعد المدد القانونية الافتراضية (بالأيام) — قابلة للتعديل من شاشة المكتبة.
 * تُحسب مع تجاوز أيام الجمعة عند الطلب، وتُعرض مع تاريخ الانتهاء.
 */
export const DEADLINE_RULES = [
  { key: 'appeal', label: 'استئناف الحكم', days: 15, basis: 'قانون المرافعات والتنفيذ المدني — ميعاد الاستئناف' },
  { key: 'cassation', label: 'الطعن بالنقض', days: 40, basis: 'قانون المرافعات — ميعاد الطعن بالنقض' },
  { key: 'objection', label: 'الاعتراض على الحكم الغيابي', days: 7, basis: 'قانون المرافعات — الاعتراض على الغيابي' },
  { key: 'arbitration-deposit', label: 'إيداع حكم التحكيم', days: 30, basis: 'قانون التحكيم — إيداع الحكم لدى الجهة المختصة' },
  { key: 'cassation-objection', label: 'الاعتراض على حكم النقض', days: 15, basis: 'قانون المرافعات — التماس إعادة النظر' },
  { key: 'execution', label: 'الاعتراض على التنفيذ', days: 7, basis: 'قانون التنفيذ المدني — الاعتراض على إجراءات التنفيذ' },
];

export const LIB_DOC_KINDS = ['قانون', 'لائحة', 'كتاب', 'دراسة', 'قواعد قضائية', 'نموذج', 'مصطلح', 'دليل دعوى', 'تعليق فقهي'];
