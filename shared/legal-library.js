/**
 * منظومة المكتبة القانونية الذكية — الثوابت المشتركة بين الخادم والواجهة.
 * التصنيفات والمصادر الثمانية وبوابات الخدمات القضائية وقواعد المدد،
 * في مكان واحد حتى لا تتباعد بين شاشة المكتبة ومحرك المزامنة.
 */

/**
 * الشجرة الهرمية للمكتبة: ثمانية أقسام رئيسية، ولكل قسم فروعه التخصصية.
 * تُخزَّن المستندات والمواد على مستوى الفرع (branch)، ويُجمَّع الفهرس تحت القسم.
 */
export const LIB_SECTIONS = [
  {
    key: 'laws',
    name: 'القوانين والتشريعات واللوائح التنفيذية والتنظيمية',
    icon: '📜',
    branches: [
      { key: 'laws-constitution', name: 'الدستور والقوانين الدستورية' },
      { key: 'laws-private', name: 'القوانين الخاصة: المدني والأحوال الشخصية والتجاري والعمل' },
      { key: 'laws-criminal', name: 'القوانين الجزائية والإجراءات' },
      { key: 'laws-public', name: 'قوانين السلطة العامة والقوانين الإدارية والخدمة المدنية' },
      { key: 'laws-procedure', name: 'قوانين المرافعات والإثبات والتنفيذ والتحكيم' },
      { key: 'laws-regulations', name: 'اللوائح التنفيذية والقرارات التنظيمية' },
    ],
  },
  {
    key: 'precedents',
    name: 'السوابق والمبادئ والقواعد القضائية (أحكام المحكمة العليا)',
    icon: '🏛',
    branches: [
      { key: 'precedents-civil', name: 'مبادئ الدائرة المدنية' },
      { key: 'precedents-criminal', name: 'مبادئ الدائرة الجزائية/الجنائية' },
      { key: 'precedents-personal', name: 'مبادئ دائرة الأحوال الشخصية' },
      { key: 'precedents-commercial', name: 'مبادئ الدائرة التجارية' },
      { key: 'precedents-admin', name: 'مبادئ الدائرة الإدارية والأموال العامة' },
      { key: 'precedents-execution', name: 'مبادئ التنفيذ والقضاء المستعجل' },
      { key: 'precedents-shuja', name: 'تعليقات وأبحاث د. عبدالمؤمن شجاع الدين على أحكام المحكمة العليا' },
    ],
  },
  {
    key: 'references',
    name: 'المراجع القانونية والأبحاث وكتب الفقه والتشريع الإسلامي',
    icon: '📚',
    branches: [
      { key: 'refs-civil', name: 'مراجع القضاء المدني والعقود والملكية' },
      { key: 'refs-criminal', name: 'مراجع القضاء الجنائي' },
      { key: 'refs-personal', name: 'مراجع الأحوال الشخصية والمواريث' },
      { key: 'refs-commercial', name: 'مراجع القضاء التجاري والتحكيم' },
      { key: 'refs-admin', name: 'مراجع القضاء الإداري' },
      { key: 'refs-fiqh', name: 'كتب الفقه الإسلامي وأصول الفقه والقواعد الفقهية' },
    ],
  },
  {
    key: 'procedure',
    name: 'إجراءات التقاضي والتنفيذ',
    icon: '🧾',
    branches: [
      { key: 'proc-filing', name: 'إجراءات رفع الدعوى وقيدها' },
      { key: 'proc-notice', name: 'الإعلان القضائي' },
      { key: 'proc-petitions', name: 'الأوامر على العرائض' },
      { key: 'proc-defenses', name: 'الدفوع الشكلية والموضوعية' },
      { key: 'proc-appeals', name: 'طرق الطعن: الاستئناف والنقض والتماس إعادة النظر' },
      { key: 'proc-execution', name: 'إجراءات التنفيذ الجبري والحجز التحفظي' },
    ],
  },
  {
    key: 'claims',
    name: 'الدعاوى القضائية وأدلتها وشروحاتها',
    icon: '⚖',
    branches: [
      { key: 'claims-civil', name: 'الدعاوى المدنية والعقارية' },
      { key: 'claims-commercial', name: 'الدعاوى التجارية والأوراق التجارية' },
      { key: 'claims-personal', name: 'دعاوى الأحوال الشخصية والتركات' },
      { key: 'claims-criminal', name: 'الدعاوى الجزائية' },
      { key: 'claims-urgent', name: 'الدعاوى المستعجلة والوقتية' },
      { key: 'claims-labor', name: 'الدعاوى العمالية' },
    ],
  },
  {
    key: 'forms',
    name: 'صيغ العقود والنماذج والاستمارات القانونية',
    icon: '📝',
    branches: [
      { key: 'forms-property', name: 'عقود البيع والإيجار والملكية' },
      { key: 'forms-companies', name: 'عقود الشركات والشراكة والمقاولة' },
      { key: 'forms-powers', name: 'الوكالات والرهن والكفالة والتنازلات' },
      { key: 'forms-pleadings', name: 'نماذج صحف الدعاوى والمذكرات والإنذارات' },
    ],
  },
  {
    key: 'deadlines',
    name: 'دليل المدد والمواعيد القانونية',
    icon: '⏳',
    branches: [{ key: 'deadlines-index', name: 'فهرس مدد الطعن والتقادم والإعلان والتنفيذ في القانون اليمني' }],
  },
  {
    key: 'glossary',
    name: 'المعجم القانوني والأسئلة الشائعة',
    icon: '🔤',
    branches: [{ key: 'glossary-terms', name: 'تعريف المصطلحات القانونية والشرعية والقواعد الأصولية' }],
  },
];

/** قائمة مسطحة بكل الفروع — وحدة التخزين والتصفية */
export const LIB_CATEGORIES = LIB_SECTIONS.flatMap((section) =>
  section.branches.map((branch) => ({ ...branch, section: section.key, section_name: section.name, icon: section.icon }))
);

export const LIB_CATEGORY_NAMES = Object.fromEntries(LIB_CATEGORIES.map((c) => [c.key, c.name]));
export const LIB_SECTION_NAMES = Object.fromEntries(LIB_SECTIONS.map((s) => [s.key, s.name]));

/** خريطة ترحيل تصنيفات المكتبة القديمة إلى الفروع الجديدة */
export const LEGACY_CATEGORY_MAP = {
  procedure: 'laws-procedure',
  civil: 'laws-private',
  penal: 'laws-criminal',
  commercial: 'laws-private',
  legislation: 'laws-constitution',
  rules: 'precedents-civil',
  fiqh: 'refs-fiqh',
  publications: 'precedents-shuja',
  deadlines: 'deadlines-index',
  guides: 'claims-civil',
  glossary: 'glossary-terms',
  forms: 'forms-property',
};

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
