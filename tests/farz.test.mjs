/**
 * اختبارات حاسبة الفروض — تُشغَّل بـ: node --test tests/
 * كل حالة مأخوذة من مسائل فقهية منشورة، والمقارنة على النسب المئوية.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFarz } from '../worker/farz.js';

let seq = 0;
const h = (relation, extra = {}) => ({ id: `${relation}-${++seq}`, name: relation, relation, status: 'حي', ...extra });

/** يبني خريطة {الصلة: النسبة} مع تجميع الصفوف */
function percents(result) {
  const out = {};
  for (const row of result.rows) out[row.key] = Number(row.percent.toFixed(3));
  return out;
}

function expectPercents(heirs, expected, options = {}, label = '') {
  const result = computeFarz(heirs, options);
  const got = percents(result);
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(Math.abs((got[key] ?? 0) - value) < 0.01, `${label}: ${key} = ${got[key]} والمتوقع ${value}`);
  }
  assert.ok(Math.abs(result.totalPercent - 100) < 0.05, `${label}: المجموع ${result.totalPercent}% لا يساوي 100%`);
  return result;
}

test('زوج وأم وأب وابن وبنت — فروض وعصبة 2:1', () => {
  const r = expectPercents(
    [h('husband'), h('mother'), h('father'), h('son'), h('daughter')],
    { husband: 25, mother: 16.667, father: 16.667, son: 27.778, daughter: 13.889 },
    {},
    'مسألة 1'
  );
  assert.match(r.rows.find((x) => x.key === 'son').basis, /للذكر مثل حظ الأنثيين/);
});

test('زوجة وثلاثة أبناء وبنتان', () => {
  expectPercents(
    [h('wife'), h('son'), h('son'), h('son'), h('daughter'), h('daughter')],
    { wife: 12.5, son: 65.625, daughter: 21.875 },
    {},
    'مسألة 2'
  );
});

test('العول — زوج وأم وأخت شقيقة (6/7)', () => {
  const r = expectPercents([h('husband'), h('mother'), h('fullSister')], { husband: 37.5, mother: 25, fullSister: 37.5 }, {}, 'عول');
  assert.ok(r.notes.some((n) => n.includes('عالت')));
});

test('الجد مع ثلاثة إخوة أشقاء — الشافعي: الثلث للإخوة', () => {
  expectPercents([h('paternalGrandfather'), h('fullBrother'), h('fullBrother'), h('fullBrother')], { paternalGrandfather: 33.333, fullBrother: 66.667 }, { school: 'shafii' }, 'جد وجمهور');
});

test('الجد مع ثلاثة إخوة أشقاء — الحنفي يحجبهم', () => {
  const r = computeFarz([h('paternalGrandfather'), h('fullBrother'), h('fullBrother'), h('fullBrother')], { school: 'hanafi' });
  const got = percents(r);
  assert.equal(got.fullBrother ?? 0, 0, 'الإخوة محجوبون عند الحنفي');
  assert.ok(Math.abs(got.paternalGrandfather - 100) < 0.01);
});

test('مسألة الخرقاء — أم وجد وأخت شقيقة (المقاسمة 4/9 للجد)', () => {
  expectPercents(
    [h('mother'), h('paternalGrandfather'), h('fullSister')],
    { mother: 33.333, paternalGrandfather: 44.444, fullSister: 22.222 },
    {},
    'الخرقاء'
  );
});

test('زوج وجد وأخ لأب — المقاسمة أحظّ للجد (الربع)', () => {
  expectPercents(
    [h('husband'), h('paternalGrandfather'), h('paternalBrother')],
    { husband: 50, paternalGrandfather: 25, paternalBrother: 25 },
    {},
    'زوج وجد وأخ لأب'
  );
});

test('بنت وجد وأخ شقيق — ربع لكل من الجد والأخ', () => {
  expectPercents(
    [h('daughter'), h('paternalGrandfather'), h('fullBrother')],
    { daughter: 50, paternalGrandfather: 25, fullBrother: 25 },
    {},
    'بنت وجد وأخ'
  );
});

test('المشتركة — الشافعي: الأشقاء يشاركون الإخوة لأم في ثلثهم', () => {
  const r = expectPercents(
    [h('husband'), h('mother'), h('maternalBrother'), h('maternalBrother'), h('fullBrother')],
    { husband: 50, mother: 16.667, maternal: 22.222, fullBrother: 11.111 },
    { school: 'shafii' },
    'المشتركة الشافعي'
  );
  assert.ok(r.notes.some((n) => n.includes('المشتركة')));
});

test('المشتركة — الحنفي: لا شيء للأشقاء', () => {
  const r = computeFarz(
    [h('husband'), h('mother'), h('maternalBrother'), h('maternalBrother'), h('fullBrother')],
    { school: 'hanafi' }
  );
  const got = percents(r);
  assert.equal(got.fullBrother ?? 0, 0);
  assert.ok(Math.abs(got.husband - 50) < 0.01);
  assert.ok(r.notes.some((n) => n.includes('المشتركة')));
});

test('الأكدرية — زوج وأم وجد وأخت شقيقة', () => {
  expectPercents(
    [h('husband'), h('mother'), h('paternalGrandfather'), h('fullSister')],
    { husband: 33.333, mother: 22.222, paternalGrandfather: 11.111, fullSister: 33.333 },
    {},
    'الأكدرية'
  );
});

test('الرد — الحنفي: أم وبنت', () => {
  expectPercents([h('mother'), h('daughter')], { mother: 25, daughter: 75 }, { school: 'hanafi' }, 'رد حنفي');
});

test('لا رد عند الشافعي — الباقي لبيت المال', () => {
  const r = computeFarz([h('mother'), h('daughter')], { school: 'shafii' });
  const got = percents(r);
  assert.ok(Math.abs(got.mother - 16.667) < 0.01);
  assert.ok(Math.abs(got.daughter - 50) < 0.01);
  assert.equal(r.status, 'مكتملة — الباقي لبيت المال');
  assert.ok(r.notes.some((n) => n.includes('بيت المال')));
});

test('الجدة تحجب الأم، والحفيدة تكمل الثلثين مع البنت', () => {
  const r = computeFarz([h('paternalGrandmother'), h('daughter'), h('granddaughter')], { school: 'shafii' });
  const got = percents(r);
  assert.ok(Math.abs(got.paternalGrandmother - 16.667) < 0.01);
  assert.ok(Math.abs(got.daughter - 50) < 0.01);
  assert.ok(Math.abs(got.granddaughter - 16.667) < 0.01);
});

test('الإخوة لأم محجوبون بالفرع الوارث', () => {
  const r = computeFarz([h('maternalBrother'), h('son')], {});
  const got = percents(r);
  assert.equal(got.maternal ?? 0, 0);
  assert.ok(Math.abs(got.son - 100) < 0.01);
});

test('بلا ورثة — لا أنصبة مع تنبيه', () => {
  const r = computeFarz([], {});
  assert.equal(r.rows.length, 0);
  assert.equal(r.isValid, false);
  assert.ok(r.warnings.length > 0);
});
