/**
 * حارس دعوة تطبيق الجوال: رابط عميق ورابط ويب يحملان رمزًا لمرة واحدة فقط،
 * ولا تحمل الرسالة أو الرابط أي كلمة مرور.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inviteDeepLink,
  inviteWebLink,
  inviteMessage,
  normalizeInviteCode,
} from '../shared/invite-code.js';

const SERVER = 'https://office.example.com';
const CODE = 'ABCDEFGHJKLMNPQRSTUVWX23'; // 24 حرفًا من أبجدية الدعوة

test('رابط الدعوة يحمل الخادم والرمز فقط، بلا كلمة مرور', () => {
  const deep = inviteDeepLink(SERVER, CODE.toLowerCase());
  const web = inviteWebLink(SERVER, CODE.toLowerCase());
  assert.match(deep, /^whblex:\/\/login\?/);
  assert.match(web, /^https:\/\/office\.example\.com\/invite\?invite=/);
  const deepUrl = new URL(deep);
  assert.equal(deepUrl.searchParams.get('server'), SERVER);
  assert.equal(deepUrl.searchParams.get('invite'), CODE);
  assert.equal(deepUrl.searchParams.get('password'), null);
  const webUrl = new URL(web);
  assert.equal(webUrl.searchParams.get('invite'), CODE);
  assert.equal(webUrl.searchParams.get('password'), null);
});

test('رسالة الدعوة لا تحتوي كلمة مرور ولا قيمة سرية', () => {
  const message = inviteMessage({
    name: 'أحمد المحامي',
    username: 'lawyer1',
    roleLabel: 'محامٍ',
    office: 'مكتب وَهْب',
    server: SERVER,
    code: CODE,
  });
  assert.match(message, /lawyer1/);
  assert.match(message, /ABCDEFGHJKLMNPQRSTUVWX23/);
  assert.match(message, /محامٍ/);
  assert.ok(message.includes(inviteDeepLink(SERVER, CODE)));
  assert.ok(message.includes(inviteWebLink(SERVER, CODE)));
  assert.doesNotMatch(message, /كلمة المرور:\s*\S+/);
  assert.doesNotMatch(message, /Whb-|password/i);
});

test('تطبيع الرمز يقبل المسافات والشرطات ويحوّل للحروف الكبيرة', () => {
  assert.equal(normalizeInviteCode(' abcd-efgh '), 'ABCDEFGH');
  assert.equal(inviteDeepLink('', CODE), '');
  assert.equal(inviteWebLink('ftp://x', CODE), '');
});
