/**
 * الصفات المهنية لمكتب WHB Lex — مصدر واحد للخادم والواجهة والأندرويد.
 * كل صفة تحدّد الأقسام الظاهرة في القائمة الجانبية وصيغة الترويسة،
 * بينما تبقى الصلاحيات الفعلية للأدوار (admin/lawyer/clerk…) كما هي.
 */

export const PROFESSIONS = [
  {
    id: 'lawyer',
    label: 'مكتب محاماة واستشارات قانونية',
    short: 'محاماة',
    description: 'قضايا، جلسات، تحكيم، تركات، أرشيف، مكتبة، محاسب وسكرتارية.',
  },
  {
    id: 'notary',
    label: 'أمين شرعي معتمد (توثيق وقسمة)',
    short: 'أمين شرعي',
    description: 'التوثيق والمحررات وعقود الزواج، التركات والقسمة، الأرشيف الذكي، المكتبة والمحاسب.',
  },
  {
    id: 'arbitrator',
    label: 'محكّم معتمد / مركز تحكيم',
    short: 'محكّم',
    description: 'قضايا التحكيم، الجلسات والمحاضر، الأرشيف الذكي، المكتبة والمحاسب.',
  },
  {
    id: 'mixed',
    label: 'مكتب شامل (محاماة وتوثيق وتحكيم)',
    short: 'مكتب شامل',
    description: 'جميع الأقسام معًا: محاماة، توثيق، تحكيم، تركات، أرشيف، مكتبة ومحاسب.',
  },
];

export const PROFESSION_IDS = PROFESSIONS.map((p) => p.id);

export function normalizeProfession(value) {
  const id = String(value || '').trim();
  return PROFESSION_IDS.includes(id) ? id : 'lawyer';
}

export function professionInfo(value) {
  const id = normalizeProfession(value);
  return PROFESSIONS.find((p) => p.id === id) || PROFESSIONS[0];
}

/** وصف الصفة في الترويسة كما يظهر على الورق */
export function professionTitle(value, { manager = '', name = '' } = {}) {
  const id = normalizeProfession(value);
  const person = String(manager || '').trim();
  if (id === 'notary') return `الأمين الشرعي / ${person || '................'}`;
  if (id === 'arbitrator') return `المحكّم / ${person || '................'}`;
  if (id === 'mixed') return person ? `المحامي والأمين الشرعي / ${person}` : 'مكتب شامل للمحاماة والتوثيق والتحكيم';
  return person ? `المحامي والمستشار القانوني / ${person}` : '';
}

/** هل الصفة تُبرز المحررات والتوثيق؟ */
export function professionHasNotary(value) {
  const id = normalizeProfession(value);
  return id === 'notary' || id === 'mixed';
}
