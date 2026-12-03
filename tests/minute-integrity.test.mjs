import test from 'node:test';
import assert from 'node:assert/strict';
import {
  minuteQrPayload,
  parseMinuteQrPayload,
  minuteSealProblem,
  minuteQrSvg,
  signatureManifest,
  missingMinuteNames,
  normalizeMinuteText,
} from '../shared/minute-integrity.js';

const codes = (ref, total) =>
  Array.from({ length: total }, (_, i) => minuteQrPayload(ref, i + 1, total));

test('بصمة الصفحة تحمل المرجع ورقمها ومجموعها', () => {
  const raw = minuteQrPayload('ARB-2026-001-MIN-1', 2, 5);
  const parsed = parseMinuteQrPayload(raw);
  assert.equal(parsed.ref, 'ARB-2026-001-MIN-1');
  assert.equal(parsed.page, 2);
  assert.equal(parsed.total, 5);
  assert.equal(parsed.version, '2');
  assert.equal(parseMinuteQrPayload(''), null);
  assert.equal(parseMinuteQrPayload('WHB-MIN|1|REF|0|5'), null);
  assert.equal(parseMinuteQrPayload('WHB-MIN|1|REF|6|5'), null);
  assert.equal(parseMinuteQrPayload('QR عادي'), null);
});

test('المحضر المكتمل يجتاز التحقق', () => {
  assert.equal(minuteSealProblem(codes('ARB-1', 3), { ref: 'ARB-1', pageCount: 3 }), '');
});

test('كشف استبدال صفحة من محضر آخر', () => {
  const mixed = codes('ARB-1', 3);
  mixed[1] = minuteQrPayload('ARB-2', 2, 3);
  assert.match(minuteSealProblem(mixed, { ref: 'ARB-1', pageCount: 3 }), /مرجع محضر آخر/);
});

test('كشف فقدان صفحة أو تكرارها أو تغير العدد', () => {
  assert.match(minuteSealProblem(codes('ARB-1', 3).slice(0, 2), { ref: 'ARB-1' }), /صفحات ناقصة/);
  assert.match(minuteSealProblem([...codes('ARB-1', 3), minuteQrPayload('ARB-1', 2, 3)], { ref: 'ARB-1' }), /مكررة/);
  assert.match(minuteSealProblem(codes('ARB-1', 3), { ref: 'ARB-1', pageCount: 4 }), /فقدان صفحة/);
  assert.match(minuteSealProblem([], { ref: 'ARB-1' }), /أي بصمة/);
});

test('أسماء الموقّعين وتوقيعاتهم تُطابق المتوقع', async () => {
  const expected = await signatureManifest([{ names: ['أحمد', 'سالم'] }]);
  const sealed = [1, 2].map((page) => minuteQrPayload('ARB-1', page, 2, expected));
  assert.equal(minuteSealProblem(sealed, { ref: 'ARB-1', pageCount: 2, expected }), '');

  const old = [1, 2].map((page) => minuteQrPayload('ARB-1', page, 2));
  assert.match(minuteSealProblem(old, { ref: 'ARB-1', expected }), /قديمة/);

  const changed = await signatureManifest([{ names: ['أحمد'] }]);
  const mixed = [1, 2].map((page) => minuteQrPayload('ARB-1', page, 2, changed));
  assert.match(minuteSealProblem(mixed, { ref: 'ARB-1', expected }), /تغيّرت بعد الطباعة/);
});

test('مطابقة الأسماء المطبوعة مع المتوقع', () => {
  assert.equal(normalizeMinuteText('أحـمد  الصبري'), 'احمد الصبري');
  const text = 'الأطراف الحاضرون أحمد الصبري — ابن، سالم علي، أمين السر';
  assert.deepEqual(missingMinuteNames(text, ['أحمد الصبري — ابن', 'سالم علي']), []);
  assert.deepEqual(missingMinuteNames(text, ['أحمد الصبري', 'خالد ناقص']), ['خالد ناقص']);
  assert.deepEqual(missingMinuteNames('نص قصير', ['اسم']), []);
});

test('الرمز يُرسم SVG صالحًا', async () => {
  const svg = await minuteQrSvg(minuteQrPayload('EST-1', 1, 2));
  assert.match(svg, /^<svg/);
  assert.match(svg, /<\/svg>\s*$/);
});
