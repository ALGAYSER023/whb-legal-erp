/**
 * وحدات قياس المساحة اليمنية — مصدر واحد للخادم والجوال والمكتب.
 * القيم بالمتر المربع حسب العرف المتداول عند مساحي اليمن، وتختلف أحيانًا
 * بين مديرية وأخرى؛ لذلك تُعرض الوحدة والمنطقة صراحة في التقرير.
 */
export const LAND_UNITS = [
  {
    key: 'sqm',
    unit: 'متر مربع',
    label: 'متر مربع',
    note: 'الوحدة النظامية الأساسية',
    factor: 1,
  },
  {
    key: 'labna',
    unit: 'لبنة عشاري',
    label: 'لبنة عشاري — صنعاء وما جاورها',
    note: 'اللبنة الصنعاني = 44.44 م²',
    factor: 44.44,
  },
  {
    key: 'qasaba_hadawi',
    unit: 'قصبة هادوي',
    label: 'قصبة هادوي — تعز وإب',
    note: 'القصبة الاثناعشري/الهادوي = 29.16 م²',
    factor: 29.16,
  },
  {
    key: 'qasaba_ashari',
    unit: 'قصبة عشاري',
    label: 'قصبة عشاري — تعز وإب',
    note: 'القصبة العشاري (ضلعها 4.5 م) = 20.25 م²',
    factor: 20.25,
  },
  {
    key: 'feddan',
    unit: 'فدان',
    label: 'فدان — عدن ولحج وأبين',
    note: 'الفدان = 24 قيراطًا ≈ 4200 م²',
    factor: 4200,
  },
  {
    key: 'maad',
    unit: 'معاد',
    label: 'معاد — تهامة وحضرموت',
    note: 'المعاد التهامي ≈ 4355.12 م² (98 لبنة صنعاني)',
    factor: 4355.12,
  },
];

const BY_UNIT = new Map(LAND_UNITS.map((item) => [item.unit, item]));

/** معامل الوحدة (متر مربع لكل وحدة) — 1 للمجهول */
export function landUnitFactor(unit) {
  return BY_UNIT.get(String(unit || '').trim())?.factor || 1;
}

/** 3 لبناة وربع → 144.43 م² */
export function toSquareMeters(quantity, unit) {
  const n = Number(quantity);
  if (!Number.isFinite(n)) return 0;
  return Number((n * landUnitFactor(unit)).toFixed(4));
}

/** 144.43 م² → 3.25 لبنة */
export function fromSquareMeters(sqm, unit) {
  const n = Number(sqm);
  if (!Number.isFinite(n)) return 0;
  return Number((n / landUnitFactor(unit)).toFixed(4));
}

/** سطر جاهز للطباعة: «3.25 لبنة عشاري = 144.43 م²» */
export function landAreaText(quantity, unit) {
  const qty = Number(quantity) || 0;
  const sqm = toSquareMeters(qty, unit);
  return `${qty.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit} = ${sqm.toLocaleString(
    'en-US',
    { maximumFractionDigits: 2 }
  )} م²`;
}

/** وحدات جدول المسح القديمة (قصبة/حبل/جزاف) تبقى مقبولة في السجلات القديمة */
export const LEGACY_SURVEY_UNITS = { 'حبل': 'قصبة هادوي', 'جزاف': 'متر مربع' };
