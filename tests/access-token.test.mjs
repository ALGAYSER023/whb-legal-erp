/**
 * رموز الوصول القصيرة لروابط الملفات والطباعة:
 *  - رمز الجلسة لم يعد يُقبل في access_token.
 *  - رمز files يعمل على ملف، ولا يعمل على مسار طباعة أو API آخر.
 *  - رمز print يعمل على سند طباعة.
 *  - الرمز المنتهي يُرفض، ولا يصلح كـBearer.
 *  - GET/HEAD فقط، والاستعلام جزء من تقييد المسار.
 *  - إيقاف الحساب أو الخروج يبطل الرموز، وصلاحية الملف لا تتجاوزها.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import worker, { ensureSchema } from '../worker/index.js';

const ORIGIN = 'http://localhost';
const PASSWORD = 'Access-Token!2026';

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-access-token-'));
  const files = new Map();
  const env = {
    DB: new LocalD1(path.join(dir, 'access.db')),
    FILES: {
      put: async (key, value, opts = {}) => {
        files.set(key, { bytes: new Uint8Array(value), ...opts });
        return { key };
      },
      get: async (key) => {
        const stored = files.get(key);
        if (!stored) return null;
        return {
          body: new Response(stored.bytes).body,
          size: stored.bytes.length,
          httpEtag: '"test-etag"',
          customMetadata: stored.customMetadata || {},
          writeHttpMetadata(headers) {
            headers.set('Content-Type', stored.httpMetadata?.contentType || 'application/octet-stream');
          },
        };
      },
      head: async (key) => (files.has(key) ? { key } : null),
      delete: async (key) => files.delete(key),
      list: async () => ({ objects: [] }),
    },
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    LICENSE: { trial: true, trial_limit: 8, office: '' },
  };
  return { dir, env };
}

async function call(env, method, route, { token, body } = {}) {
  const res = await worker.fetch(
    new Request(ORIGIN + route, {
      method,
      headers: {
        Origin: ORIGIN,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env
  );
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* HTML أو نص */
  }
  return { status: res.status, data, text };
}

async function upload(env, token, name = 'access-test.pdf', contents = '%PDF-1.4\naccess token test\n%%EOF') {
  const form = new FormData();
  form.append('file', new File([contents], name, { type: 'application/pdf' }));
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/files`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` },
      body: form,
    }),
    env
  );
  const data = await res.json();
  return { status: res.status, data };
}

test('رموز الملفات والطباعة قصيرة العمر ومقيدة بالمسار والمستخدم', { timeout: 120000 }, async () => {
  const { dir, env } = makeEnv();
  try {
    await ensureSchema(env);
    const setup = await call(env, 'POST', '/api/auth/setup', {
      body: { username: 'access_admin', password: PASSWORD, full_name: 'مدير الرموز' },
    });
    assert.equal(setup.status, 200, JSON.stringify(setup.data));

    const login = await call(env, 'POST', '/api/auth/login', {
      body: { username: 'access_admin', password: PASSWORD, device: true },
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const sessionToken = login.data.token;
    assert.ok(sessionToken);

    const uploaded = await upload(env, sessionToken);
    assert.equal(uploaded.status, 200, JSON.stringify(uploaded.data));
    const fileKey = uploaded.data.key;
    assert.ok(fileKey);
    const filePath = `/api/files/${fileKey.split('/').map(encodeURIComponent).join('/')}`;
    const otherUpload = await upload(env, sessionToken, 'other.pdf', '%PDF-1.4\nother file\n%%EOF');
    assert.equal(otherUpload.status, 200, JSON.stringify(otherUpload.data));
    const otherPath = `/api/files/${otherUpload.data.key.split('/').map(encodeURIComponent).join('/')}`;

    const filesToken = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { path: filePath },
    });
    assert.equal(filesToken.status, 200, JSON.stringify(filesToken.data));
    assert.ok(filesToken.data.token);
    assert.equal(filesToken.data.scope, 'files');
    assert.equal(filesToken.data.path, filePath);
    assert.ok(filesToken.data.ttl_seconds > 0 && filesToken.data.ttl_seconds <= 900);

    // الاستعلام جزء من هوية الرمز: رمز جلسة طباعة لا يُعاد استخدامه على جلسة أخرى.
    const queryPath = `${filePath}?download=1`;
    const queryToken = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { path: queryPath },
    });
    assert.equal(queryToken.status, 200, JSON.stringify(queryToken.data));
    assert.equal(queryToken.data.path, queryPath);
    const queryOpen = await call(
      env,
      'GET',
      `${queryPath}&access_token=${encodeURIComponent(queryToken.data.token)}`
    );
    assert.equal(queryOpen.status, 200, JSON.stringify(queryOpen.data));
    const queryChanged = await call(
      env,
      'GET',
      `${filePath}?download=2&access_token=${encodeURIComponent(queryToken.data.token)}`
    );
    assert.equal(queryChanged.status, 401);

    // لا يُقبل طلب بلا مسار، ولا مسار غير مسموح، ولا رابط كامل.
    const noPath = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { scope: 'files' },
    });
    assert.equal(noPath.status, 400);
    const badPath = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { path: '/api/bootstrap' },
    });
    assert.equal(badPath.status, 400);
    const absolutePath = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { path: `${ORIGIN}${filePath}` },
    });
    assert.equal(absolutePath.status, 400);

    // رمز الملف يعمل دون ترويسة جلسة، وHEAD يتحقق من الصلاحية بلا جسم.
    const fileOpen = await call(env, 'GET', `${filePath}?access_token=${encodeURIComponent(filesToken.data.token)}`);
    assert.equal(fileOpen.status, 200, JSON.stringify(fileOpen.data));
    assert.match(fileOpen.text, /access token test/);
    const fileHead = await call(
      env,
      'HEAD',
      `${filePath}?access_token=${encodeURIComponent(filesToken.data.token)}`
    );
    assert.equal(fileHead.status, 200);
    assert.equal(fileHead.text, '');
    const fileHeadNoToken = await call(env, 'HEAD', filePath);
    assert.equal(fileHeadNoToken.status, 401);

    // رمز الجلسة القديم لم يعد مقبولًا في الرابط.
    const oldSessionInUrl = await call(
      env,
      'GET',
      `${filePath}?access_token=${encodeURIComponent(sessionToken)}`
    );
    assert.equal(oldSessionInUrl.status, 401);

    // الرمز لا يُنقل إلى ملف آخر ولا إلى مسار طباعة، ولا يعمل كـBearer.
    const otherFile = await call(
      env,
      'GET',
      `${otherPath}?access_token=${encodeURIComponent(filesToken.data.token)}`
    );
    assert.equal(otherFile.status, 401);
    const prefixFile = await call(
      env,
      'GET',
      `${filePath}/extra?access_token=${encodeURIComponent(filesToken.data.token)}`
    );
    assert.equal(prefixFile.status, 401);

    const voucherPath = '/api/finance/transactions/txn-access-test/voucher';
    const printToken = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { path: voucherPath },
    });
    assert.equal(printToken.status, 200, JSON.stringify(printToken.data));
    assert.equal(printToken.data.scope, 'print');
    assert.equal(printToken.data.path, voucherPath);

    const crossScope = await call(
      env,
      'GET',
      `/api/finance/transactions/missing/voucher?access_token=${encodeURIComponent(filesToken.data.token)}`
    );
    assert.equal(crossScope.status, 401);

    const asBearer = await call(env, 'GET', '/api/bootstrap', { token: filesToken.data.token });
    assert.equal(asBearer.status, 401);
    const mintWithLinkToken = await call(env, 'POST', '/api/access-token', {
      token: filesToken.data.token,
      body: { path: filePath },
    });
    assert.equal(mintWithLinkToken.status, 401);
    const asPost = await call(
      env,
      'POST',
      `${filePath}?access_token=${encodeURIComponent(filesToken.data.token)}`,
      { body: {} }
    );
    assert.equal(asPost.status, 401);

    // سند طباعة حقيقي: رمز print يفتحه دون ترويسة.
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO finance_transactions
         (id, direction, kind, amount, currency, method, reference, txn_date, payee, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
      .bind('txn-access-test', 'قبض', 'أتعاب', 1000, 'YER', 'نقدًا', 'REF-1', now.slice(0, 10), 'موكل', now)
      .run();

    const voucher = await call(
      env,
      'GET',
      `${voucherPath}?access_token=${encodeURIComponent(printToken.data.token)}`
    );
    assert.equal(voucher.status, 200, String(voucher.text).slice(0, 300));
    assert.match(voucher.text, /سند قبض/);

    // مسار طباعة لم يكن ضمن قائمة الروابط القديمة (drafts) يعمل أيضًا بالرمز الجديد.
    await env.DB.prepare(
      `INSERT INTO case_drafts (id, kind, title, body, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?)`
    )
      .bind('draft-access-test', 'مذكرة دفاع', 'مذكرة اختبار الرمز', '<p>محتوى اختبار</p>', 'access_admin', now, now)
      .run();
    // رمز سند القبض لا يصلح لطباعة مسودة أخرى.
    const crossPrint = await call(
      env,
      'GET',
      `/api/drafts/draft-access-test/print?access_token=${encodeURIComponent(printToken.data.token)}`
    );
    assert.equal(crossPrint.status, 401);

    const draftPath = '/api/drafts/draft-access-test/print';
    const draftToken = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { path: draftPath },
    });
    assert.equal(draftToken.status, 200, JSON.stringify(draftToken.data));
    const draftPrint = await call(
      env,
      'GET',
      `${draftPath}?access_token=${encodeURIComponent(draftToken.data.token)}`
    );
    assert.equal(draftPrint.status, 200, String(draftPrint.text).slice(0, 300));

    // رمز الطباعة لا يفتح ملفًا.
    const printOnFile = await call(
      env,
      'GET',
      `${filePath}?access_token=${encodeURIComponent(printToken.data.token)}`
    );
    assert.equal(printOnFile.status, 401);

    // صلاحية الملف لا تتجاوزها صلاحية الرمز: محامٍ بلا وصول للملف يحصل على 403
    // حتى لو أصدر رمزًا للمسار نفسه.
    const staff = await call(env, 'POST', '/api/staff', {
      token: sessionToken,
      body: {
        name: 'محامي اختبار الرموز',
        username: 'access_lawyer',
        password: 'Access-Lawyer!2026',
        role: 'lawyer',
      },
    });
    assert.equal(staff.status, 201, JSON.stringify(staff.data));
    const lawyerLogin = await call(env, 'POST', '/api/auth/login', {
      body: { username: 'access_lawyer', password: 'Access-Lawyer!2026', device: true },
    });
    assert.equal(lawyerLogin.status, 200, JSON.stringify(lawyerLogin.data));
    const lawyerToken = await call(env, 'POST', '/api/access-token', {
      token: lawyerLogin.data.token,
      body: { path: filePath },
    });
    assert.equal(lawyerToken.status, 200, JSON.stringify(lawyerToken.data));
    const lawyerOpen = await call(
      env,
      'GET',
      `${filePath}?access_token=${encodeURIComponent(lawyerToken.data.token)}`
    );
    assert.equal(lawyerOpen.status, 403);

    // إيقاف الحساب يبطل الرموز القائمة فورًا.
    const adminId = login.data.user.id;
    await env.DB.prepare('UPDATE users SET active = 0 WHERE id = ?').bind(adminId).run();
    const disabled = await call(
      env,
      'GET',
      `${filePath}?access_token=${encodeURIComponent(filesToken.data.token)}`
    );
    assert.equal(disabled.status, 401);
    await env.DB.prepare('UPDATE users SET active = 1 WHERE id = ?').bind(adminId).run();

    // الرمز المنتهي يُرفض حتى لو بقي النص نفسه في الرابط.
    await env.DB.prepare("UPDATE access_tokens SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    const expired = await call(
      env,
      'GET',
      `${filePath}?access_token=${encodeURIComponent(filesToken.data.token)}`
    );
    assert.equal(expired.status, 401);

    // الخروج يحذف رموز الوصول للمستخدم، فلا يبقى رابط صالح بعده.
    const logoutAccess = await call(env, 'POST', '/api/access-token', {
      token: sessionToken,
      body: { path: filePath },
    });
    assert.equal(logoutAccess.status, 200, JSON.stringify(logoutAccess.data));
    const logout = await call(env, 'POST', '/api/auth/logout', { token: sessionToken });
    assert.equal(logout.status, 200, JSON.stringify(logout.data));
    const afterLogout = await call(
      env,
      'GET',
      `${filePath}?access_token=${encodeURIComponent(logoutAccess.data.token)}`
    );
    assert.equal(afterLogout.status, 401);
  } finally {
    /* على Windows يبقى قفل قاعدة SQLite حتى تُغلق، وإلا فشل حذف المجلد */
    try {
      env.DB.close();
    } catch {
      /* القاعدة مغلقة مسبقًا */
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
