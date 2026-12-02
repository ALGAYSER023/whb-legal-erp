/**
 * إغلاق نفق الوصول عن بُعد تلقائيًا — وَهْب ليكس | WHB Lex
 *
 * يثبت أن نفق server/remote-access.js لا يبقى مفتوحًا:
 *   1. المدة تُقرأ من WHB_TUNNEL_TTL_MIN أو ttl_minutes، وتُقصّ بين 5 و1440 دقيقة.
 *   2. المؤقت يُطلق الإغلاق مرة واحدة بعد المدة، ولا يتكرر.
 *   3. الإلغاء (إيقاف يدوي أو نفق جديد) يمنع الإغلاق المتأخر.
 *   4. المسار الفعلي يسلّح المؤقت عند التشغيل، وstopChild يلغيه.
 *
 * التشغيل: node --test tests/remote-access-autostop.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveTunnelTtlMinutes, scheduleTunnelAutoStop } from '../server/remote-access.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('المدة الافتراضية 120 دقيقة عند غياب الطلب والبيئة', () => {
  assert.equal(resolveTunnelTtlMinutes(undefined, {}), 120);
  assert.equal(resolveTunnelTtlMinutes('', {}), 120);
  assert.equal(resolveTunnelTtlMinutes('abc', {}), 120);
});

test('WHB_TUNNEL_TTL_MIN يضبط المدة والطلب يتقدّم عليه', () => {
  assert.equal(resolveTunnelTtlMinutes(undefined, { WHB_TUNNEL_TTL_MIN: '45' }), 45);
  assert.equal(resolveTunnelTtlMinutes(30, { WHB_TUNNEL_TTL_MIN: '45' }), 30);
});

test('القصّ يمنع نفقًا أبديًا أو مدة عبثية', () => {
  assert.equal(resolveTunnelTtlMinutes(1, {}), 5);
  assert.equal(resolveTunnelTtlMinutes(0, {}), 120);
  assert.equal(resolveTunnelTtlMinutes(-30, {}), 120);
  assert.equal(resolveTunnelTtlMinutes(5000, {}), 1440);
  assert.equal(resolveTunnelTtlMinutes('90', {}), 90);
});

test('الإغلاق يُنفَّذ مرة واحدة بعد المدة', async () => {
  let calls = 0;
  let reason = null;
  scheduleTunnelAutoStop({
    ttlMs: 20,
    onExpire: () => {
      calls += 1;
      reason = 'expired';
    },
  });
  await sleep(60);
  assert.equal(calls, 1);
  assert.equal(reason, 'expired');
  await sleep(30);
  assert.equal(calls, 1, 'لا إغلاق ثانٍ بعد انتهاء المؤقت');
});

test('الإلغاء قبل انتهاء المدة يمنع الإغلاق', async () => {
  let calls = 0;
  const cancel = scheduleTunnelAutoStop({
    ttlMs: 25,
    onExpire: () => {
      calls += 1;
    },
  });
  cancel();
  await sleep(60);
  assert.equal(calls, 0);
});

test('الإلغاء بعد الانتهاء لا يسبب خطأً أو تكرارًا', async () => {
  let calls = 0;
  const cancel = scheduleTunnelAutoStop({
    ttlMs: 10,
    onExpire: () => {
      calls += 1;
    },
  });
  await sleep(40);
  cancel();
  assert.equal(calls, 1);
});

test('المسار يسلّح المؤقت عند التشغيل ويشغّل الإلغاء عند الإيقاف', () => {
  const src = readFileSync(new URL('../server/remote-access.js', import.meta.url), 'utf8');
  assert.match(src, /armAutoStop\(db, resolveTunnelTtlMinutes\(body\.ttl_minutes, env\)\)/);
  assert.match(src, /function stopChild\(\) \{\s*disarmAutoStop\(\);/);
  assert.match(src, /WHB_TUNNEL_TTL_MIN/);
  assert.match(src, /INSERT INTO notifications/);
  assert.match(src, /'auto-stop'/);
});
