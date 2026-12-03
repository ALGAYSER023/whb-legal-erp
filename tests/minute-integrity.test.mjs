import test from 'node:test';
import assert from 'node:assert/strict';
import {
  minuteQrPayload,
  parseMinuteQrPayload,
  minuteSealProblem,
  minuteQrSvg,
} from '../shared/minute-integrity.js';

const codes = (ref, total) =>
  Array.from({ length: total }, (_, i) => minuteQrPayload(ref, i + 1, total));

test('بصمة الصفحة تحمل المرجع ورقمها ومجموعها', () => {
  const raw = minuteQrPayload('ARB-2026-001-MIN-1', 2, 5);
  assert.deepEqual(parseMinuteQrPayload(raw), {
    ref: 'ARB-2026-001-MIN-1',
    page: 2,
    total: 5,
  });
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

test('الرمز يُرسم SVG صالحًا', async () => {
  const svg = await minuteQrSvg(minuteQrPayload('EST-1', 1, 2));
  assert.match(svg, /^<svg/);
  assert.match(svg, /<\/svg>\s*$/);
});
