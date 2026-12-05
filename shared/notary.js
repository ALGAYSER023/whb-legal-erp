/** التوثيق والمحررات وعقود الزواج — تعريفات مشتركة بين الواجهة والخادم. */

export const NOTARY_CATEGORIES = [
  { id: 'deed', label: 'البصائر ومحررات البيع والرهن والهبة والوكالات' },
  { id: 'marriage', label: 'عقود الزواج والطلاق والرجعة' },
];

export const NOTARY_TYPES = {
  deed: [
    'بصيرة بيع عقار',
    'بصيرة شراء',
    'عقد رهن',
    'عقد هبة',
    'وصية',
    'وكالة شرعية',
    'عقد إيجار',
    'إقرار وتنازل',
    'مخالصة',
    'محرر عرفي آخر',
  ],
  marriage: ['عقد زواج', 'طلاق', 'رجعة', 'فسخ نكاح'],
};

export const AREA_UNITS = ['متر', 'قصبة', 'لبنة', 'هكتار', 'فدان'];

/** قوالب الطباعة الجاهزة — كل قالب يحدد الحقول الظاهرة في النموذج */
export const NOTARY_TEMPLATES = [
  {
    id: 'sale-deed',
    title: 'بصيرة بيع عقار',
    category: 'deed',
    hint: 'بائع ومشترٍ ووصف العين والحدود والمساحة والثمن والشهود.',
  },
  {
    id: 'marriage-contract',
    title: 'عقد زواج',
    category: 'marriage',
    hint: 'الزوج والزوجة والولي والمهر المعجل والمؤجل والشروط والشهود.',
  },
  {
    id: 'power-of-attorney',
    title: 'وكالة شرعية',
    category: 'deed',
    hint: 'الموكّل والوكيل ونطاق الوكالة والشهود.',
  },
  {
    id: 'lease',
    title: 'عقد إيجار',
    category: 'deed',
    hint: 'المؤجّر والمستأجر والعين والأجرة والمدة.',
  },
  {
    id: 'acknowledgment-waiver',
    title: 'إقرار وتنازل',
    category: 'deed',
    hint: 'إقرار بإقرار وتنازل عن حق مع الشهود.',
  },
  {
    id: 'receipt',
    title: 'مخالصة',
    category: 'deed',
    hint: 'مخالصة نهائية بمبلغ مع الشهود.',
  },
];

export function notaryTemplate(id) {
  return NOTARY_TEMPLATES.find((t) => t.id === id) || null;
}

export function categoryLabel(id) {
  return NOTARY_CATEGORIES.find((c) => c.id === id)?.label || String(id || '');
}

export function formatArea(value, unit) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${new Intl.NumberFormat('ar-YE', { maximumFractionDigits: 2 }).format(n)} ${unit || 'متر'}`;
}
