/**
 * حارس دعوة تطبيق الجوال: الرمز المشفّر يُفك على الجهاز، ويرفض أي تعديل،
 * ويحمل عنوان خادم المكتب والنفق وبيانات الدور وروابط الواتساب.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sealInvite,
  openInvite,
  inviteDeepLink,
  inviteWebLink,
  inviteMessage,
} from '../shared/invite-code.js';

const PAYLOAD = {
  s: 'https://office.example.com',
  t: 'https://whb.trycloudflare.com',
  u: 'lawyer1',
  p: 'Whb-Test!2026',
  n: 'أحمد المحامي',
  r: 'lawyer',
  m: ['clients', 'cases', 'hearings'],
  o: 'مكتب وَهْب',
};

test('رمز الدعوة: يشفّر ويفك نفس بيانات الخادم والدور', async () => {
  const code = await sealInvite(PAYLOAD);
  assert.match(code, /^v1\./);
  assert.ok(!code.includes(PAYLOAD.p), 'كلمة المرور ظاهرة في الرمز');

  const opened = await openInvite(code);
  assert.equal(opened.s, 'https://office.example.com');
  assert.equal(opened.t, 'https://whb.trycloudflare.com');
  assert.equal(opened.u, 'lawyer1');
  assert.equal(opened.p, 'Whb-Test!2026');
  assert.equal(opened.r, 'lawyer');
  assert.deepEqual(opened.m, ['clients', 'cases', 'hearings']);
  assert.equal(opened.o, 'مكتب وَهْب');
});

test('رمز الدعوة: يرفض التعديل وتغيير الخادم', async () => {
  const code = await sealInvite(PAYLOAD);
  const parts = code.split('.');
  const tampered = [parts[0], parts[1], parts[2], parts[3].slice(0, -2) + 'AA'].join('.');
  assert.equal(await openInvite(tampered), null);

  const otherServer = Buffer.from('https://evil.example.com').toString('base64url');
  assert.equal(await openInvite([parts[0], otherServer, parts[2], parts[3]].join('.')), null);

  assert.equal(await openInvite('not-a-code'), null);
  assert.equal(await openInvite(''), null);

  await assert.rejects(() => sealInvite({ ...PAYLOAD, s: 'ftp://x' }));
});

test('رسالة واتساب تحمل بيانات الدخول والرابطين', async () => {
  const code = await sealInvite(PAYLOAD);
  const message = inviteMessage({
    name: PAYLOAD.n,
    username: PAYLOAD.u,
    password: PAYLOAD.p,
    roleLabel: 'محامٍ',
    office: PAYLOAD.o,
    server: PAYLOAD.s,
    code,
  });
  assert.match(message, /lawyer1/);
  assert.match(message, /Whb-Test!2026/);
  assert.match(message, /محامٍ/);
  assert.ok(message.includes(inviteDeepLink(code)));
  assert.ok(message.includes(inviteWebLink(PAYLOAD.s, code)));
  assert.match(inviteDeepLink(code), /^whblex:\/\/login\?config=v1\./);
  assert.match(inviteWebLink(PAYLOAD.s, code), /^https:\/\/office\.example\.com\/invite\?config=v1\./);
});
