import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY,
  TITLE_AR,
  TITLE_EN,
  applyLanguage,
  bootstrapLanguage,
  getLanguage,
  readStoredLanguage,
  saveLanguage,
} from '../src/lib/language.ts';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function fakeDocument(title = '') {
  return {
    title,
    documentElement: { lang: 'ar', dir: 'rtl', dataset: {} },
  };
}

test('اللغة المختارة تبقى محفوظة بعد إعادة التحميل', () => {
  const storage = memoryStorage();
  const firstLoad = fakeDocument(TITLE_AR);

  // أول تشغيل بلا اختيار محفوظ: العربية هي الافتراضية.
  assert.equal(bootstrapLanguage(firstLoad, storage), 'ar');
  assert.equal(readStoredLanguage(storage), 'ar');

  // اختيار الإنجليزية يُحفظ في نفس مفتاح التخزين الذي يقرأه التطبيق.
  saveLanguage('en', storage);
  assert.equal(storage.getItem(STORAGE_KEY), 'en');

  // محاكاة إعادة التحميل: مستند جديد يقرأ من التخزين نفسه.
  const afterReload = fakeDocument(TITLE_EN);
  assert.equal(bootstrapLanguage(afterReload, storage), 'en');
  assert.equal(getLanguage(), 'en');
  assert.equal(afterReload.documentElement.lang, 'en');
  assert.equal(afterReload.documentElement.dir, 'ltr');
});

test('اتجاه الصفحة rtl للعربية وltr للإنجليزية', () => {
  const doc = fakeDocument(TITLE_AR);

  applyLanguage('ar', doc);
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.equal(doc.documentElement.lang, 'ar');
  assert.equal(doc.documentElement.dataset.lang, 'ar');

  applyLanguage('en', doc);
  assert.equal(doc.documentElement.dir, 'ltr');
  assert.equal(doc.documentElement.lang, 'en');
  assert.equal(doc.documentElement.dataset.lang, 'en');

  // العودة للعربية تعيد الاتجاه الأصلي لا تتركه ltr.
  applyLanguage('ar', doc);
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.equal(doc.documentElement.lang, 'ar');
});

test('عنوان الصفحة صحيح في اللغتين ويتبدل مع اللغة', () => {
  const doc = fakeDocument(TITLE_AR);

  applyLanguage('en', doc);
  assert.equal(doc.title, TITLE_EN);
  assert.match(doc.title, /^WHB Lex — Smart Law Office/);

  applyLanguage('ar', doc);
  assert.equal(doc.title, TITLE_AR);
  assert.match(doc.title, /^وَهْب ليكس \| WHB Lex/);
});
