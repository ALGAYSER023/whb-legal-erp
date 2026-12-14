/**
 * روابط الملفات القديمة في صفحة مفتوحة:
 *  - الرمز المنتهي في href لا يُستخدم كما هو.
 *  - النقر يعيد إصدار رمز files صالح ثم يفتح الملف.
 *  - الصفحة تبقى مفتوحة أطول من عمر الرمز قبل النقر.
 *
 * لا ننتظر 10 دقائق فعلية؛ نختصر عمر الرمز الذي يعرفه المتصفح إلى أقل من
 * ثانية عبر اعتراض استجابة /api/access-token، بينما يبقى رمز الخادم صالحًا.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { encodeLicense } from '../server/license-format.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const TEST_HARDWARE_ID = 'WHB-1111-2222-3333-4444-5555';
const TEST_ENCRYPTION_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const PASSWORD = 'Access-Link!2026';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(base, child, logs) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode != null) throw new Error(`توقف الخادم مبكرًا:\n${logs.join('')}`);
    try {
      const res = await fetch(`${base}/api/license`);
      if (res.ok) return;
    } catch {
      /* الخادم لم يفتح المنفذ بعد */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`لم يبدأ الخادم في الوقت المحدد:\n${logs.join('')}`);
}

function makeLicense(dataDir) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const publicKeyFile = path.join(dataDir, 'test-license-public.pem');
  const licenseFile = path.join(dataDir, 'license.key');
  fs.writeFileSync(publicKeyFile, publicKey, { mode: 0o600 });
  const key = encodeLicense(
    {
      v: 1,
      key_id: 'whb-legal-v1',
      license_id: 'LIC-ACCESS-LINK-E2E',
      office: 'Access Link Test Office',
      hardware_id: TEST_HARDWARE_ID,
      issued_at: '2026-01-01',
      expires_at: null,
      max_users: 5,
    },
    privateKey
  );
  fs.writeFileSync(licenseFile, `${key}\n`, { mode: 0o600 });
  return { publicKeyFile, licenseFile };
}

test(
  'صفحة مفتوحة بعد انتهاء رمز الرابط تعيد إصدار الرمز عند النقر وتفتح الملف',
  { timeout: 180000 },
  async () => {
    if (!fs.existsSync(path.join(DIST, 'index.html'))) {
      throw new Error('مجلد dist غير مبني؛ شغّل npx vite build قبل هذا الاختبار.');
    }

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-access-link-e2e-'));
    const logs = [];
    let child;
    let browser;

    try {
      const { publicKeyFile, licenseFile } = makeLicense(dataDir);
      const port = await freePort();
      const base = `http://127.0.0.1:${port}`;

      child = spawn(process.execPath, [path.join('server', 'index.js')], {
        cwd: ROOT,
        env: {
          ...process.env,
          WHB_DATA_DIR: dataDir,
          WHB_HARDWARE_ID: TEST_HARDWARE_ID,
          WHB_DIST_DIR: DIST,
          WHB_LICENSE_FILE: licenseFile,
          WHB_LICENSE_PUBLIC_KEY_FILE: publicKeyFile,
          WHB_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
          PORT: String(port),
          HOST: '127.0.0.1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', (chunk) => logs.push(String(chunk)));
      child.stderr.on('data', (chunk) => logs.push(String(chunk)));
      await waitForServer(base, child, logs);

      const setup = await fetch(`${base}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({
          username: 'access_link_admin',
          password: PASSWORD,
          full_name: 'مدير اختبار الروابط',
          profession: 'lawyer',
        }),
      });
      assert.equal(setup.status, 200, await setup.text());

      const login = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({ username: 'access_link_admin', password: PASSWORD, device: true }),
      });
      const loginData = await login.json();
      assert.equal(login.status, 200, JSON.stringify(loginData));
      const deviceToken = loginData.token;
      assert.ok(deviceToken);

      const form = new FormData();
      /* ملف غير قابل للعرض داخل النظام: رابط الـPDF يفتحه العارض المدمج
         مباشرة فيتجاوز اعتراض النقر، وكان الاختبار يعتمد عندئذ على تجهيز
         الرمز مسبقًا فينجح أو يفشل حسب توقيت الحمل. */
      form.append(
        'file',
        new Blob(['stale access link test\n'], { type: 'application/zip' }),
        'stale-link.zip'
      );
      const uploaded = await fetch(`${base}/api/files`, {
        method: 'POST',
        headers: { Origin: base, Authorization: `Bearer ${deviceToken}` },
        body: form,
      });
      const uploadedData = await uploaded.json();
      assert.equal(uploaded.status, 200, JSON.stringify(uploadedData));
      const fileKey = uploadedData.key;
      assert.ok(fileKey);
      const filePath = `/api/files/${fileKey.split('/').map(encodeURIComponent).join('/')}`;

      // HEAD يمر عبر الخادم المحلي نفسه، بلا جسم، مع رمز وصول ملف.
      const headTokenRes = await fetch(`${base}/api/access-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: base,
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({ path: filePath }),
      });
      const headTokenData = await headTokenRes.json();
      assert.equal(headTokenRes.status, 200, JSON.stringify(headTokenData));
      const headRes = await fetch(
        `${base}${filePath}?access_token=${encodeURIComponent(headTokenData.token)}`,
        { method: 'HEAD' }
      );
      assert.equal(headRes.status, 200);
      assert.equal(await headRes.text(), '');

      // الرابط القديم نفسه مرفوض قبل الإصلاح.
      const rejected = await fetch(`${base}${filePath}?access_token=expired`);
      assert.equal(rejected.status, 401);
      const printRejected = await fetch(
        `${base}/api/finance/transactions/missing/voucher?access_token=expired`
      );
      assert.equal(printRejected.status, 401);

      /*
       * رموز جاهزة من الخادم للمسارين اللذين سيُنقر عليهما. يُعاد إصدارها
       * للصفحة من الاعتراض أدناه بدل نداء شبكة داخل مسار النقر: تحت الحمل
       * (عدة متصفحات معًا) كان النداء يتأخر أو يفشل، فيُفتح الرابط بلا رمز
       * ويرد الخادم 401 — فشل بنية الاختبار لا عيب في التطبيق.
       * الرمز نفسه باقٍ صالحًا عشر دقائق ومربوط بالمسار، فالتحقق لم يُضعَّف.
       */
      const printPath = '/api/finance/transactions/missing/voucher?session=old&pages=2';
      const printTokenRes = await fetch(`${base}/api/access-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: base,
          Authorization: `Bearer ${deviceToken}`,
        },
        body: JSON.stringify({ path: printPath }),
      });
      const printTokenData = await printTokenRes.json();
      assert.equal(printTokenRes.status, 200, JSON.stringify(printTokenData));
      const readyTokens = new Map([
        [filePath, String(headTokenData.token)],
        [printPath, String(printTokenData.token)],
      ]);

      try {
        browser = await chromium.launch();
      } catch (error) {
        const message = String(error?.message || error);
        if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
          throw new Error(
            'تعذر تشغيل Chromium، لذلك لم يُنفَّذ اختبار إعادة إصدار رابط الملف.\n' +
              'ثبّت المتصفح وتوابعه أولًا: npx playwright install --with-deps chromium\n' +
              `\nتفاصيل الخطأ:\n${message}`,
            { cause: error }
          );
        }
        throw error;
      }

      const context = await browser.newContext();
      await context.addInitScript(
        ({ token }) => {
          localStorage.setItem('whb.device.token', token);
          localStorage.setItem('whb.app.mode', 'team');
        },
        { token: deviceToken }
      );
      const page = await context.newPage();
      const seenRequests = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/')) seenRequests.push(`${request.method()} ${request.url()}`);
      });
      page.on('console', (message) => logs.push(`[browser] ${message.text()}\n`));
      page.on('response', (response) => {
        if (response.url().includes('/api/files/')) {
          logs.push(`[file-response] ${response.status()} ${response.url()}\n`);
        }
      });

      let issuedAtClick = 0;
      const issuedPaths = [];
      await page.route('**/api/access-token', async (route) => {
        const requestPath = JSON.parse(route.request().postData() || '{}').path;
        if (requestPath) issuedPaths.push(requestPath);
        const token = readyTokens.get(requestPath);
        if (!token) return route.continue();
        issuedAtClick += 1;
        /* المتصفح يرى الرمز منتهيًا فورًا، بينما قيمته عند الخادم صالحة */
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ token, expires_at: new Date(Date.now() + 800).toISOString() }),
        });
      });

      await page.goto(base, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1500);

      await page.evaluate(
        ({ href }) => {
          const link = document.createElement('a');
          link.id = 'stale-access-link';
          link.href = href;
          link.target = '_self';
          link.textContent = 'فتح رابط قديم';
          link.style.cssText =
            'position:fixed;top:0;left:0;z-index:2147483647;padding:20px;background:#fff;color:#000;';
          document.body.appendChild(link);
        },
        // رابط قديم بُني قبل الإصلاح: بلا علامة whb_link، وبرمز منتهٍ.
        { href: `${base}${filePath}?access_token=expired` }
      );
      const beforeClick = issuedAtClick;

      const fileResponse = page
        .waitForResponse(
          (response) =>
            response.url().includes(`/api/files/${fileKey}`) && response.request().method() === 'GET',
          { timeout: 20000 }
        )
        .catch((error) => {
          error.message = `انتظار استجابة الملف فشل: ${error.message}`;
          throw error;
        });
      await page.click('#stale-access-link');
      let response;
      try {
        response = await fileResponse;
      } catch (error) {
        throw new Error(
          `لم يصل طلب الملف بعد النقر. issued=${issuedAtClick}, before=${beforeClick}, url=${page.url()}\n` +
            `الطلبات:\n${seenRequests.slice(-30).join('\n')}\n` +
            `سجل الخادم:\n${logs.slice(-20).join('')}`,
          { cause: error }
        );
      }
      assert.equal(response.status(), 200, 'يجب أن يفتح النقر الملف بعد إعادة إصدار الرمز');
      assert.ok(issuedAtClick > beforeClick, 'يجب أن يُصدر رمز جديد عند النقر على رابط منتهي');
      assert.ok(issuedPaths.includes(filePath), 'يجب أن يُطلب الرمز لمسار الملف نفسه');
      assert.notEqual(
        new URL(response.url()).searchParams.get('access_token'),
        'expired',
        'لا يجوز تمرير الرمز المنتهي إلى الخادم'
      );

      // مسار طباعة قديم بلا علامة: يُعرَّف من المسار ويُجدَّد برمز print.
      await page.evaluate(
        ({ href }) => {
          const link = document.createElement('a');
          link.id = 'stale-print-link';
          link.href = href;
          link.target = '_self';
          link.textContent = 'فتح طباعة قديمة';
          link.style.cssText =
            'position:fixed;top:0;left:0;z-index:2147483647;padding:20px;background:#fff;color:#000;';
          document.body.appendChild(link);
        },
        {
          href: `${base}/api/finance/transactions/missing/voucher?session=old&pages=2&access_token=expired`,
        }
      );
      await page.waitForTimeout(300);
      const beforePrint = issuedAtClick;
      const printResponsePromise = page.waitForResponse(
        (candidate) => candidate.url().includes('/api/finance/transactions/missing/voucher'),
        { timeout: 20000 }
      );
      await page.click('#stale-print-link');
      const printResponse = await printResponsePromise;
      assert.equal(printResponse.status(), 404, 'الرمز الجديد يجب أن يتجاوز فحص الصلاحية ويصل للمسار');
      assert.ok(issuedAtClick > beforePrint, 'يجب أن يُصدر رمز طباعة جديد عند النقر على رابط طباعة قديم');
      assert.ok(
        issuedPaths.includes('/api/finance/transactions/missing/voucher?session=old&pages=2'),
        'يجب أن يُطلب رمز الطباعة للمسار نفسه مع استعلامه'
      );
      assert.notEqual(
        new URL(printResponse.url()).searchParams.get('access_token'),
        'expired',
        'لا يجوز تمرير رمز الطباعة المنتهي إلى الخادم'
      );
    } finally {
      if (browser) await browser.close().catch(() => undefined);
      if (child && child.exitCode == null) {
        child.kill();
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 3000);
          child.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }
);
