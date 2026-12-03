import test from 'node:test';
import assert from 'node:assert/strict';
import { NAV, navLabel } from '../shared/modules.js';

test('ترتيب القائمة الجانبية ومسمياتها مطابق للترتيب المعتمد', () => {
  assert.deepEqual(
    NAV.map((item) => item.label),
    [
      'لوحة التحكم',
      'الموكلون',
      'القضايا عام',
      'الجلسات',
      'قضايا تحكيم',
      'قضايا تركات',
      'الأرشيف',
      'المكتبة القانونية',
      'المحاسب',
      'السكرتارية',
      'تطبيق الجوال',
      'الإعدادات',
    ]
  );
});

test('السكرتارية تضم تبويبين فرعيين بالترتيب', () => {
  const secretariat = NAV.find((item) => item.label === 'السكرتارية');
  assert.ok(secretariat);
  assert.deepEqual(
    secretariat.children.map((child) => [child.path, child.label]),
    [
      ['/drafts', 'العرائض والمذكرات'],
      ['/documents', 'المستندات'],
    ]
  );
  assert.equal(navLabel('/drafts'), 'العرائض والمذكرات');
  assert.equal(navLabel('/documents'), 'المستندات');
  assert.equal(navLabel('/finance'), 'المحاسب');
  assert.equal(navLabel('/mobile'), 'تطبيق الجوال');
  assert.equal(navLabel('/clients/c-1'), 'الموكلون');
  assert.equal(navLabel('/drafts/d-1'), 'العرائض والمذكرات');
});
