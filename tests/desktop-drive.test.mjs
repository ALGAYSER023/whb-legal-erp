/**
 * اختبار وحدة Drive في نسخة اللابتوب (Electron) بلا شبكة ولا حساب Google:
 *  1. بناء رابط OAuth يحمل PKCE وloopback وdrive.file.
 *  2. خزانة الرمز عبر safeStorage: لا كتابة خام، ورفض التخزين بلا تشفير.
 *  3. مسار OAuth الكامل: خادم loopback حقيقي على 127.0.0.1 + fetch مزيّف.
 *  4. state غير مطابق يُرفض، والرفع يرسل البايتات نفسها إلى جلسة resumable.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { authorize, buildAuthUrl, createDrive, createPkce, createTokenVault } = require('../electron/drive.cjs');

/** بديل خزانة الاعتماد: ترميز base64 بدل تشفير النظام — يكشف أي كتابة خام. */
const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(Buffer.from(String(value), 'utf8').toString('base64'), 'utf8'),
  decryptString: (buffer) => Buffer.from(Buffer.from(String(buffer), 'base64').toString('utf8'), 'utf8'),
};

function tempTokenFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-drive-'));
  return { dir, file: path.join(dir, 'drive-token.bin') };
}

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

test('رابط OAuth: PKCE وloopback وصلاحية drive.file', () => {
  const { verifier, challenge } = createPkce();
  assert.ok(verifier.length >= 43, 'verifier طويل بما يكفي');
  assert.equal(challenge, base64url(crypto.createHash('sha256').update(verifier).digest()));
  const redirectUri = 'http://127.0.0.1:51234/oauth2/callback';
  const url = new URL(
    buildAuthUrl({ clientId: 'cid.apps.googleusercontent.com', redirectUri, state: 'st', challenge })
  );
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('client_id'), 'cid.apps.googleusercontent.com');
  assert.equal(url.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), challenge);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('state'), 'st');
  assert.match(url.searchParams.get('scope'), /auth\/drive\.file/);
});

test('خزانة الرمز: كتابة مشفّرة وقراءة ومسح، ورفض التخزين بلا خزانة', () => {
  const { dir, file } = tempTokenFile();
  const vault = createTokenVault({ file, safeStorage: fakeSafeStorage });
  assert.equal(vault.read(), null);
  vault.write({ refreshToken: 'refresh-1', email: 'office@example.com' });
  assert.deepEqual(vault.read(), { refreshToken: 'refresh-1', email: 'office@example.com' });
  assert.equal(fs.readFileSync(file, 'utf8').includes('refresh-1'), false, 'الرمز لا يُكتب خامًا');
  vault.clear();
  assert.equal(vault.read(), null);

  const blocked = createTokenVault({
    file: path.join(dir, 'blocked.bin'),
    safeStorage: { isEncryptionAvailable: () => false },
  });
  assert.equal(blocked.available(), false);
  assert.throws(() => blocked.write({ refreshToken: 'r' }), /خزانة اعتماد النظام/);
  assert.equal(fs.existsSync(path.join(dir, 'blocked.bin')), false, 'لا ملف بلا تشفير');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('OAuth loopback: يبادل الرمز ويطابق PKCE', async () => {
  let authUrl = '';
  const seen = {};
  const fetchImpl = async (_url, init = {}) => {
    const params = new URLSearchParams(String(init.body || ''));
    seen.verifier = params.get('code_verifier');
    seen.code = params.get('code');
    seen.redirect = params.get('redirect_uri');
    seen.grant = params.get('grant_type');
    return new Response(
      JSON.stringify({ access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  const tokens = await authorize({
    clientId: 'cid.apps.googleusercontent.com',
    fetchImpl,
    openExternal: async (url) => {
      authUrl = url;
      const parsed = new URL(url);
      const redirect = new URL(parsed.searchParams.get('redirect_uri'));
      setTimeout(() => {
        http.get(
          `${redirect.origin}${redirect.pathname}?code=the-code&state=${parsed.searchParams.get('state')}`,
          (response) => response.resume()
        );
      }, 10);
    },
  });

  assert.equal(tokens.refresh_token, 'rt-1');
  assert.equal(seen.grant, 'authorization_code');
  assert.equal(seen.code, 'the-code');
  assert.match(seen.redirect, /^http:\/\/127\.0\.0\.1:\d+\/oauth2\/callback$/);
  const challenge = base64url(crypto.createHash('sha256').update(seen.verifier).digest());
  assert.equal(new URL(authUrl).searchParams.get('code_challenge'), challenge);
});

test('OAuth loopback: state غير مطابق يُرفض', async () => {
  await assert.rejects(
    authorize({
      clientId: 'cid',
      fetchImpl: async () => new Response('{}', { status: 200 }),
      openExternal: async (url) => {
        const parsed = new URL(url);
        const redirect = new URL(parsed.searchParams.get('redirect_uri'));
        setTimeout(() => {
          http.get(`${redirect.origin}${redirect.pathname}?code=x&state=wrong`, (response) =>
            response.resume()
          );
        }, 10);
      },
    }),
    /state/
  );
});

test('رفع Drive: مجلد WHB Lex ثم PUT يحمل البايتات نفسها', async () => {
  const { dir, file } = tempTokenFile();
  createTokenVault({ file, safeStorage: fakeSafeStorage }).write({
    refreshToken: 'rt',
    accessToken: 'at',
    expiresAt: Date.now() + 3_600_000,
    email: 'office@example.com',
  });
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, method: init.method || 'GET', body: init.body });
    if (target.includes('/upload/drive/v3/files')) {
      return new Response('{}', {
        status: 200,
        headers: { Location: 'https://upload.example/session-1' },
      });
    }
    if (target === 'https://upload.example/session-1') {
      return new Response(
        JSON.stringify({ id: 'file-1', name: 'whb.zip', size: 5, createdTime: '2026-01-01T00:00:00.000Z' })
      );
    }
    if (target.includes('fields=files(id)')) {
      return new Response(JSON.stringify({ files: [{ id: 'folder-1' }] }));
    }
    throw new Error(`طلب غير متوقع: ${target}`);
  };
  const drive = createDrive({
    tokenFile: file,
    clientId: 'cid',
    safeStorage: fakeSafeStorage,
    openExternal: async () => {},
    fetchImpl,
  });

  const data = new Uint8Array([1, 2, 3, 4, 5]);
  const uploaded = await drive.upload({ name: 'whb.zip', mimeType: 'application/zip', data });
  assert.equal(uploaded.id, 'file-1');
  assert.equal(uploaded.size, 5);

  const init = calls.find((call) => call.url.includes('uploadType=resumable'));
  assert.match(String(init.body), /folder-1/, 'الملف يُرفع داخل مجلد WHB Lex');
  const put = calls.find((call) => call.method === 'PUT');
  assert.deepEqual(Array.from(put.body), [1, 2, 3, 4, 5], 'لا يعيد التطبيق تشفير الملف');
  fs.rmSync(dir, { recursive: true, force: true });
});

/** رفع بمجلد جاهز، ثم رد PUT وبيانات وصفية يحددهما الاختبار — للتحقق من مقارنة الحجم. */
async function uploadWithPutResponse(putBody, metaBody = '{}') {
  const { dir, file } = tempTokenFile();
  createTokenVault({ file, safeStorage: fakeSafeStorage }).write({
    refreshToken: 'rt',
    accessToken: 'at',
    expiresAt: Date.now() + 3_600_000,
  });
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    if (target.includes('/upload/drive/v3/files')) {
      return new Response('{}', {
        status: 200,
        headers: { Location: 'https://upload.example/session-2' },
      });
    }
    if (target === 'https://upload.example/session-2') return new Response(putBody);
    if (target.includes('fields=files(id)')) {
      return new Response(JSON.stringify({ files: [{ id: 'folder-1' }] }));
    }
    if (target.includes('files/f?fields=id,size')) return new Response(metaBody);
    throw new Error(`طلب غير متوقع: ${target}`);
  };
  const drive = createDrive({
    tokenFile: file,
    clientId: 'cid',
    safeStorage: fakeSafeStorage,
    openExternal: async () => {},
    fetchImpl,
  });
  try {
    return await drive.upload({ name: 'whb.zip', mimeType: 'application/zip', data: new Uint8Array([1, 2, 3, 4, 5]) });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('يرفض النسخة الناقصة إذا اختلف حجم Drive عن الحجم المحلي', async () => {
  await assert.rejects(
    uploadWithPutResponse(JSON.stringify({ id: 'f', name: 'whb.zip', size: 3 })),
    /ناقصة على Drive.*3.*5/
  );
});

test('يرفض الرفع إذا لم يُرجع Drive حجمًا في الرد ولا في البيانات الوصفية', async () => {
  await assert.rejects(
    uploadWithPutResponse(JSON.stringify({ id: 'f', name: 'whb.zip' }), JSON.stringify({ id: 'f' })),
    /لم يُرجع Drive حجم/
  );
});

test('يقرأ الحجم من البيانات الوصفية إذا خلا رد الرفع من size ويعلن النجاح', async () => {
  const uploaded = await uploadWithPutResponse(
    JSON.stringify({ id: 'f', name: 'whb.zip' }),
    JSON.stringify({ id: 'f', size: 5 })
  );
  assert.equal(uploaded.id, 'f');
  assert.equal(uploaded.size, 5);
});

test('يقارن الحجم المأخوذ من البيانات الوصفية ويرفض النسخة الناقصة', async () => {
  await assert.rejects(
    uploadWithPutResponse(JSON.stringify({ id: 'f', name: 'whb.zip' }), JSON.stringify({ id: 'f', size: 3 })),
    /ناقصة على Drive.*3.*5/
  );
});

test('الحالة قبل الربط: غير متصل وتظهر الخزانة متاحة', async () => {
  const { dir, file } = tempTokenFile();
  const drive = createDrive({
    tokenFile: file,
    clientId: 'cid',
    safeStorage: fakeSafeStorage,
    openExternal: async () => {},
    fetchImpl: async () => new Response('{}'),
  });
  const status = await drive.status();
  assert.equal(status.signedIn, false);
  assert.equal(status.available, true);
  await assert.rejects(drive.upload({ name: 'x.zip', data: new Uint8Array([1]) }), /اربط حساب/);
  fs.rmSync(dir, { recursive: true, force: true });
});
