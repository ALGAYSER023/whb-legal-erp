import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { EN } from '../locales-en';

export type Language = 'ar' | 'en';

const STORAGE_KEY = 'whb.language';
const TEXT_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

const DICT: Record<string, string> = {
  ...EN,
  'يناير': 'January',
  'فبراير': 'February',
  'مارس': 'March',
  'أبريل': 'April',
  'مايو': 'May',
  'يونيو': 'June',
  'يوليو': 'July',
  'أغسطس': 'August',
  'سبتمبر': 'September',
  'أكتوبر': 'October',
  'نوفمبر': 'November',
  'ديسمبر': 'December',
  'قبض': 'Receipts',
  'صرف': 'Disbursements',
  'صافي الشهر': 'Net month',
  'أمانات الموكلين': 'Client deposits',
  'المحاضر': 'Hearing minutes',
  'مسودات المتدربين ورمز الحضور': 'trainee drafts and attendance code',
  'دخول المكتب': 'Office Sign In',
  'عدلٌ أو مهندس مساح؟': 'Estate partition officer or land surveyor?',
  'بوابة الميدان للعدول والمهندسين ←': 'Field portal for estate officers and surveyors →',
  'بوابة الميدان': 'Field Portal',
  'مسار مستقل لحسابات الميدان — لا حاجة لحساب مكتب.':
    'A separate portal for field accounts — no office account needed.',
  'العودة إلى دخول المكتب': 'Back to office sign-in',
  'الاتصال': 'Connection',
  'لغة النظام / System Language': 'System Language',
  'اختر لغة الواجهة. يُحفظ الاختيار على هذا الجهاز ويعمل دون إنترنت، مع اتجاه الكتابة المناسب.':
    'Choose the interface language. Your choice is saved on this device, works offline, and applies the correct text direction.',
  'تهيئة النظام لأول مرة': 'First-time system setup',
  'أنشئ حساب مدير المكتب. تُنشأ الجداول الناقصة تلقائيًا دون المساس بأي بيانات موجودة.':
    'Create the office manager account. Missing tables are created automatically without touching existing data.',
};

let activeLanguage: Language = 'ar';
let documentTitleAr = '';
let observer: MutationObserver | null = null;
let applying = false;

const textOriginals = new WeakMap<Text, string>();
const attrOriginals = new WeakMap<Element, Map<string, string>>();
const translatedTexts = new Set<Text>();
const translatedElements = new Set<Element>();

export function normalizeLanguage(value: unknown): Language {
  return String(value || '').toLowerCase().startsWith('en') ? 'en' : 'ar';
}

export function readStoredLanguage(): Language {
  try {
    return normalizeLanguage(localStorage.getItem(STORAGE_KEY) || 'ar');
  } catch {
    return 'ar';
  }
}

export function getLanguage(): Language {
  return activeLanguage;
}

const PHRASES: Array<[string, string]> = [
  ['قضية نشطة', 'active cases'],
  ['مسودات المتدربين ورمز الحضور', 'trainee drafts and attendance code'],
  ['حساب منفصل لا يدخل في الأتعاب', 'a separate account not included in fees'],
  ['أمانات الموكلين', 'client deposits'],
  ['تنبيهًا', 'alerts'],
  ['نوعًا', 'case types'],
  ['نشطة من', 'active of'],
  ['مرحبًا،', 'Welcome,'],
  ['جلسات اليوم', "today's hearings"],
  ['غير مفعّل', 'Inactive'],
  ['مفعّل حتى', 'Active until'],
  ['متبقٍ', 'remaining'],
  ['يومًا', 'days'],
];

function translateCore(core: string): string {
  if (DICT[core]) return DICT[core];
  let out = core;
  for (const [ar, en] of PHRASES) out = out.split(ar).join(en);
  out = out
    .replace(/^(\d+)\s*قضية$/, '$1 cases')
    .replace(/^(\d+)\s*جلسة$/, '$1 hearings')
    .replace(/^(\d+)\s*مهمة$/, '$1 tasks')
    .replace(/^(\d+)\s*عميل$/, '$1 clients');
  return out;
}

export function translate(source: string): string {
  const value = String(source ?? '');
  if (activeLanguage !== 'en') return value;
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
  if (!match) return value;
  const [, lead, core, trail] = match;
  return `${lead}${translateCore(core)}${trail}`;
}

/** ترجمة نص جديد داخل مكوّنات React مع دعم المتغيّرات {name}. */
export function useT() {
  const { language } = useI18n();
  return useCallback(
    (source: string, vars?: Record<string, string | number>) => {
      let out = language === 'en' ? DICT[source] || source : source;
      if (vars) {
        for (const [key, value] of Object.entries(vars)) {
          out = out.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value));
        }
      }
      return out;
    },
    [language]
  );
}

function skipNode(node: Node): boolean {
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!element) return true;
  return Boolean(
    element.closest(
      'script, style, code, pre, textarea, [contenteditable="true"], [data-no-translate], .whb-ltr-data'
    )
  );
}

function translatedValue(value: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
  if (!match) return value;
  const [, lead, core, trail] = match;
  return `${lead}${translateCore(core)}${trail}`;
}

function translateTextNode(node: Text) {
  if (activeLanguage !== 'en' || skipNode(node)) return;
  const current = node.nodeValue || '';
  if (!current.trim()) return;
  const next = translatedValue(current);
  if (next === current) return;
  // لا نسجّل النصوص التي لا ترجمة لها (مثل «ع» في زر اللغة) حتى لا يعيد
  // تبديل اللغة كتابتها فوق تحديث React.
  textOriginals.set(node, current);
  translatedTexts.add(node);
  applying = true;
  node.nodeValue = next;
  applying = false;
}

function translateElementAttributes(element: Element) {
  if (activeLanguage !== 'en' || skipNode(element)) return;
  let saved = attrOriginals.get(element);
  if (!saved) {
    saved = new Map();
    attrOriginals.set(element, saved);
    translatedElements.add(element);
  }
  for (const name of TEXT_ATTRS) {
    const current = element.getAttribute(name);
    if (!current || !/[\u0600-\u06FF]/.test(current)) continue;
    const next = translatedValue(current);
    if (next === current) continue;
    saved.set(name, current);
    applying = true;
    element.setAttribute(name, next);
    applying = false;
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
  const element = root as Element;
  if (element.nodeType === Node.ELEMENT_NODE) translateElementAttributes(element);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) translateTextNode(node as Text);
    else translateElementAttributes(node as Element);
    node = walker.nextNode();
  }
}

function restoreArabic() {
  for (const node of translatedTexts) {
    const original = textOriginals.get(node);
    if (original !== undefined && node.isConnected) node.nodeValue = original;
  }
  for (const element of translatedElements) {
    const saved = attrOriginals.get(element);
    if (!saved || !element.isConnected) continue;
    for (const [name, original] of saved) element.setAttribute(name, original);
  }
  document.title = documentTitleAr;
}

export function applyLanguage(language: Language) {
  activeLanguage = language;
  const root = document.documentElement;
  root.lang = language;
  root.dir = language === 'en' ? 'ltr' : 'rtl';
  root.dataset.lang = language;
  if (!documentTitleAr) documentTitleAr = document.title;
  if (language === 'en') {
    document.title = 'WHB Lex — Smart Law Office & Field Litigation Platform';
  }
}

function startTranslator() {
  if (observer || typeof document === 'undefined') return;
  if (activeLanguage === 'en') walk(document.body);
  observer = new MutationObserver((records) => {
    if (activeLanguage !== 'en' || applying) return;
    for (const record of records) {
      if (record.type === 'characterData') translateTextNode(record.target as Text);
      else if (record.type === 'attributes') translateElementAttributes(record.target as Element);
      else {
        for (const node of Array.from(record.addedNodes)) walk(node);
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: TEXT_ATTRS,
  });
}

export function bootstrapLanguage() {
  const language = readStoredLanguage();
  applyLanguage(language);
  return language;
}

type I18nContextValue = {
  language: Language;
  dir: 'rtl' | 'ltr';
  setLanguage: (language: Language) => void;
  toggleLanguage: () => void;
  t: (source: string, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nContextValue>({
  language: 'ar',
  dir: 'rtl',
  setLanguage: () => {},
  toggleLanguage: () => {},
  t: (source) => source,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => readStoredLanguage());

  useEffect(() => {
    applyLanguage(language);
    if (language === 'ar') restoreArabic();
    startTranslator();
    if (language === 'en') walk(document.body);
    try {
      localStorage.setItem(STORAGE_KEY, language);
    } catch {
      /* التخزين اختياري */
    }
  }, [language]);

  useEffect(
    () => () => {
      observer?.disconnect();
      observer = null;
    },
    []
  );

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(normalizeLanguage(next));
  }, []);
  const toggleLanguage = useCallback(() => {
    setLanguageState((current) => (current === 'ar' ? 'en' : 'ar'));
  }, []);
  const t = useCallback(
    (source: string, vars?: Record<string, string | number>) => {
      let out = language === 'en' ? DICT[source] || source : source;
      if (vars) {
        for (const [key, value] of Object.entries(vars)) {
          out = out.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value));
        }
      }
      return out;
    },
    [language]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ language, dir: language === 'en' ? 'ltr' : 'rtl', setLanguage, toggleLanguage, t }),
    [language, setLanguage, toggleLanguage, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
