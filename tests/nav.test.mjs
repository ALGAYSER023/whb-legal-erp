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
      'محاضر الجلسات',
      'التوثيق والمحررات',
      'الأرشيف',
      'المكتبة القانونية',
      'الأخبار والتعميمات القضائية',
      'المحاسب',
      'التقارير الإدارية والمالية',
      'السكرتارية',
      'تطبيق الجوال',
      'سجل التدقيق والرقابة',
      'الإعدادات',
    ]
  );
});

test('الصفة المهنية تكيّف الأقسام الظاهرة', async () => {
  const { navForProfession } = await import('../shared/modules.js');
  const notary = navForProfession('notary').map((i) => i.label);
  assert.ok(notary.includes('التوثيق والمحررات'));
  assert.ok(notary.includes('قضايا تركات'));
  assert.ok(!notary.includes('القضايا عام'));
  assert.ok(!notary.includes('قضايا تحكيم'));
  const arbitrator = navForProfession('arbitrator').map((i) => i.label);
  assert.ok(arbitrator.includes('قضايا تحكيم'));
  assert.ok(arbitrator.includes('الجلسات'));
  assert.ok(!arbitrator.includes('التوثيق والمحررات'));
  const lawyer = navForProfession('lawyer').map((i) => i.label);
  assert.ok(!lawyer.includes('التوثيق والمحررات'));
  /* مكتب المحاماة يشمل التحكيم والتركات وفق وصف الصفة وصلاحيات الدور */
  assert.ok(lawyer.includes('قضايا تحكيم'), 'مكتب المحاماة يفقد قضايا التحكيم');
  assert.ok(lawyer.includes('قضايا تركات'), 'مكتب المحاماة يفقد قضايا التركات والقسمة');
  const mixed = navForProfession('mixed').map((i) => i.label);
  for (const label of ['القضايا عام', 'قضايا تحكيم', 'قضايا تركات', 'التوثيق والمحررات', 'المحاسب']) {
    assert.ok(mixed.includes(label), `المكتب الشامل يفقد ${label}`);
  }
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
  assert.equal(navLabel('/reports'), 'التقارير الإدارية والمالية');
  assert.equal(navLabel('/mobile'), 'تطبيق الجوال');
  assert.equal(navLabel('/audit'), 'سجل التدقيق والرقابة');
  assert.equal(navLabel('/clients/c-1'), 'الموكلون');
  assert.equal(navLabel('/drafts/d-1'), 'العرائض والمذكرات');
});
