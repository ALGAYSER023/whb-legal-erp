export type Language = 'ar' | 'en';

export const STORAGE_KEY = 'whb.language';
export const TITLE_AR =
  'وَهْب ليكس | WHB Lex — مكتبك القانوني المتكامل.. من قاعة المحكمة إلى الأرشيف الذكي: منصة شاملة للمحامين، المحكّمين، الأمناء الشرعيين، وقسمة التركات.. مع مكتبة قانونية ذكية ترافقك أينما كنت';
export const TITLE_EN = 'WHB Lex — Smart Law Office: From the Courtroom to the Smart Archive';

let activeLanguage: Language = 'ar';

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function normalizeLanguage(value: unknown): Language {
  return String(value || '').toLowerCase().startsWith('en') ? 'en' : 'ar';
}

export function readStoredLanguage(storage: Pick<Storage, 'getItem'> | null = defaultStorage()): Language {
  try {
    return normalizeLanguage(storage?.getItem(STORAGE_KEY) || 'ar');
  } catch {
    return 'ar';
  }
}

/** يحفظ اللغة المختارة لتبقى بعد إعادة تحميل الصفحة. */
export function saveLanguage(language: Language, storage: Pick<Storage, 'setItem'> | null = defaultStorage()): Language {
  const normalized = normalizeLanguage(language);
  try {
    storage?.setItem(STORAGE_KEY, normalized);
  } catch {
    /* التخزين اختياري (وضع خاص/مساحة ممتلئة) */
  }
  return normalized;
}

export function getLanguage(): Language {
  return activeLanguage;
}

export function directionFor(language: Language): 'rtl' | 'ltr' {
  return normalizeLanguage(language) === 'en' ? 'ltr' : 'rtl';
}

export function titleFor(language: Language): string {
  return normalizeLanguage(language) === 'en' ? TITLE_EN : TITLE_AR;
}

/** يطبّق اللغة على عنصر المستند: lang وdir والعنوان. */
export function applyLanguage(language: Language, doc: Document = document): Language {
  const normalized = normalizeLanguage(language);
  activeLanguage = normalized;
  const root = doc.documentElement;
  root.lang = normalized;
  root.dir = directionFor(normalized);
  root.dataset.lang = normalized;
  doc.title = titleFor(normalized);
  return normalized;
}

/** يقرأ الاختيار المحفوظ ويطبّقه عند بدء التطبيق (أو بعد إعادة التحميل). */
export function bootstrapLanguage(
  doc: Document = document,
  storage: Pick<Storage, 'getItem'> | null = defaultStorage()
): Language {
  return applyLanguage(readStoredLanguage(storage), doc);
}
