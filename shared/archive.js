/**
 * ثوابت الأرشيف الذكي المشتركة بين المحرك (worker/arc-engine.js) والواجهة
 * (src/pages/ArchiveWorkspace.tsx) — مصدر واحد للقوائم وتصنيف نوع الملف،
 * فلا تتباعد القوائم العربية بين الخادم والشاشة.
 */

export const ARCHIVE_KINDS = ['تاريخي', 'ساري', 'مرجع'];

export const ARCHIVE_KIND_LABELS = {
  تاريخي: 'أرشيف تاريخي قديم (1990–2025)',
  ساري: 'قضية سارية قيد الإجراءات',
  مرجع: 'سابقة ومرجع قانوني للمكتبة الذكية',
};

export const CASE_CATEGORIES = ['قسمة وتركات', 'مدني', 'تجاري', 'عقارات وأراضٍ', 'أحوال شخصية', 'جزائي', 'تحكيم'];

export const DOC_KINDS = [
  'ملف القضية الكلي',
  'عريضة دعوى',
  'إجابة ودفع',
  'محضر جلسة',
  'تقرير خبير',
  'بصيرة ملكية',
  'حكم قضائي نهائي',
  'فصل فرز وقسمة',
  'مذكرة ورد',
  'أخرى',
];

export const STAGES = ['ابتدائية', 'استئناف', 'عليا', 'لجنة تحكيم', 'قسمة فرز شرعي'];

export const CASE_STATES = [
  'منتهية بحكم قطعي ومنفذة بالكامل',
  'منتهية بحكم قضائي غير منفذة',
  'سارية قيد النظر والمرافعة',
  'منتهية بتصالح واتفاق رضائي',
];

export const CLIENT_ROLES = ['مدعي', 'مدعى عليه', 'طالب قسمة', 'وريث', 'محكم له', 'مستأنف', 'مستأنف عليه'];

/** مستند صورة يمكن تشغيل الـOCR عليه مباشرة */
export const isImageDoc = (mime) => String(mime || '').toLowerCase().startsWith('image/');

/** مستند PDF (بالميم أو بامتداد الاسم إن رُفع بلا ميم) */
export const isPdfDoc = (mime, fileName = '') =>
  String(mime || '').toLowerCase() === 'application/pdf' || /\.pdf$/i.test(String(fileName || ''));

/** هل يقبل هذا المستند القراءة الضوئية؟ */
export const isOcrDoc = (mime, fileName = '') => isImageDoc(mime) || isPdfDoc(mime, fileName);
