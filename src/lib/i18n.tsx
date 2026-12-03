import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type Language,
  applyLanguage,
  bootstrapLanguage,
  getLanguage,
  normalizeLanguage,
  readStoredLanguage,
  saveLanguage,
  titleFor,
} from './language';

export type { Language };
export { applyLanguage, bootstrapLanguage, getLanguage, normalizeLanguage, readStoredLanguage, saveLanguage };

const TEXT_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

type EnglishDictionaryModule = {
  DICT: Record<string, string>;
  PHRASES: Array<[string, string]>;
};

let DICT: EnglishDictionaryModule['DICT'] = {};
let PHRASES: EnglishDictionaryModule['PHRASES'] = [];
let englishDictionaryPromise: Promise<void> | null = null;

/** يُحمّل قاموس الإنجليزية عند أول تبديل فقط، ويُعاد استخدام نفس الوعد. */
export function preloadEnglishDictionary(): Promise<void> {
  if (!englishDictionaryPromise) {
    englishDictionaryPromise = import('./en-dictionary')
      .then((module) => {
        DICT = module.DICT;
        PHRASES = module.PHRASES;
      })
      .catch((error) => {
        englishDictionaryPromise = null;
        throw error;
      });
  }
  return englishDictionaryPromise;
}

let observer: MutationObserver | null = null;
let applying = false;

const textOriginals = new WeakMap<Text, string>();
const attrOriginals = new WeakMap<Element, Map<string, string>>();
const translatedTexts = new Set<Text>();
const translatedElements = new Set<Element>();


function countLabel(value: string, singular: string, plural: string): string {
  const n = Number(value);
  return `${n} ${n === 1 ? singular : plural}`;
}

function translateCore(core: string): string {
  if (DICT[core]) return DICT[core];
  let out = core;
  // نصوص ديناميكية مركّبة من أرقام وعبارات — لا تُترجم بالقاموس الثابت
  out = out
    .replace(/^\((\d+)\s*سجل\)$/, (_, n) => `(${countLabel(n, 'record', 'records')})`)
    .replace(/^صفحة\s+(\d+)\s+من\s+(\d+)\s*[·-]\s*(\d+)\s*سجل$/, (_, page, pages, total) =>
      `Page ${page} of ${pages} · ${countLabel(total, 'record', 'records')}`
    )
    .replace(/^(\d+)\s*سجل$/, (_, n) => countLabel(n, 'record', 'records'))
    .replace(/^(\d+)\s*مقترح$/, (_, n) => countLabel(n, 'suggestion', 'suggestions'))
    .replace(/^صرف\s+(\d+)$/, (_, n) => `Disbursements ${n}`)
    .replace(/^(\d+)\s*صرف$/, (_, n) => `${n} disbursements`)
    .replace(/^صفحة\s+(\d+)$/, 'Page $1')
    .replace(/^تعديل\s+(.+)$/, (_, name) => `Edit ${DICT[name] || name}`)
    .replace(/^إضافة\s+(.+)$/, (_, name) => `Add ${DICT[name] || name}`);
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
  if (getLanguage() !== 'en') return value;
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
  if (getLanguage() !== 'en' || skipNode(node)) return;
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
  if (getLanguage() !== 'en' || skipNode(element)) return;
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
  // لا تُبقِ مراجع العقد القديمة بعد الاستعادة؛ كانت تتراكم مع كل تبديل.
  translatedTexts.clear();
  translatedElements.clear();
  document.title = titleFor('ar');
}

function startTranslator() {
  if (observer || typeof document === 'undefined') return;
  if (getLanguage() === 'en') walk(document.body);
  observer = new MutationObserver((records) => {
    if (getLanguage() !== 'en' || applying) return;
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
  const [dictionaryReady, setDictionaryReady] = useState(() => readStoredLanguage() !== 'en');
  const languageRequest = useRef(0);

  // عند إعادة التحميل بواجهة إنجليزية نحتاج القاموس قبل رسم الواجهة،
  // أما العربية فلا تستورد ملف الإنجليزية إطلاقًا.
  useEffect(() => {
    if (language !== 'en' || dictionaryReady) return;
    let cancelled = false;
    preloadEnglishDictionary()
      .then(() => {
        if (!cancelled) setDictionaryReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setDictionaryReady(true);
          setLanguageState('ar');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [language, dictionaryReady]);

  // layout effect حتى تُطبَّق لغة الواجهة قبل الرسم، فلا تومض العربية عند التبديل.
  useLayoutEffect(() => {
    if (language === 'en' && !dictionaryReady) return;
    applyLanguage(language);
    if (language === 'ar') restoreArabic();
    startTranslator();
    if (language === 'en') walk(document.body);
    saveLanguage(language);
  }, [language, dictionaryReady]);

  useEffect(
    () => () => {
      observer?.disconnect();
      observer = null;
    },
    []
  );

  const setLanguage = useCallback((next: Language) => {
    const normalized = normalizeLanguage(next);
    const request = ++languageRequest.current;
    if (normalized === 'ar') {
      setLanguageState('ar');
      return;
    }
    // لا نغيّر حالة اللغة قبل وصول القاموس حتى لا تظهر واجهة إنجليزية ناقصة.
    void preloadEnglishDictionary()
      .then(() => {
        if (request !== languageRequest.current) return;
        setDictionaryReady(true);
        setLanguageState('en');
      })
      .catch(() => {
        if (request !== languageRequest.current) return;
        setLanguageState('ar');
      });
  }, []);
  const toggleLanguage = useCallback(() => {
    setLanguage(language === 'ar' ? 'en' : 'ar');
  }, [language, setLanguage]);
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
    [language, dictionaryReady]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ language, dir: language === 'en' ? 'ltr' : 'rtl', setLanguage, toggleLanguage, t }),
    [language, setLanguage, toggleLanguage, t]
  );

  if (language === 'en' && !dictionaryReady) return null;
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
