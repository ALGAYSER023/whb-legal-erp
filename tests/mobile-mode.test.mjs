/**
 * وضع التشغيل في تطبيق الجوال: شارة ظاهرة في الشريط، وإخفاء مسار
 * «الاتصال بخادم المكتب» في وضع المكتب المستقل، مع بقائه لعضو الفريق.
 *
 * يُحاكي بيئة Capacitor عبر window.androidBridge، ويعمل على خادم معزول
 * وبيانات مؤقتة وترخيص اختباري ومفتاح تشفير مؤقت.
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
const MODE_KEY = 'whb.app.mode';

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
      license_id: 'LIC-MOBILE-MODE-E2E',
      office: 'Mobile Mode Test Office',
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

test('تطبيق الجوال يظهر وضع التشغيل ويعطّل الاتصال في وضع المكتب المستقل', async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('مجلد dist غير مبني؛ شغّل npm run build قبل اختبار وضع الجوال.');
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-mobile-mode-e2e-'));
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

    try {
      browser = await chromium.launch();
    } catch (error) {
      const message = String(error?.message || error);
      if (/Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries/i.test(message)) {
        throw new Error(
          'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص وضع الجوال.\n' +
            'ثبّت المتصفح وتوابعه أولًا: npx playwright install --with-deps chromium\n' +
            `\nتفاصيل الخطأ:\n${message}`,
          { cause: error }
        );
      }
      throw error;
    }

    const setup = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        username: 'mobile_mode_admin',
        password: 'Mobile-Mode!2026',
        full_name: 'Mobile Mode Admin',
        profession: 'lawyer',
      }),
    });
    assert.equal(setup.status, 200, await setup.text());
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    const authHeaders = { Cookie: cookie, Origin: base };
    const bootRes = await fetch(`${base}/api/bootstrap`, { headers: authHeaders });
    if (bootRes.status !== 200) assert.fail(await bootRes.text());
    const boot = await bootRes.json();
    const licenseRes = await fetch(`${base}/api/license`, { headers: authHeaders });
    if (licenseRes.status !== 200) assert.fail(await licenseRes.text());
    const license = await licenseRes.json();
    assert.equal(license.licensed, true);
    const authCache = JSON.stringify({
      user: boot.user,
      perms: boot.perms,
      license,
      at: new Date().toISOString(),
    });

    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    /* يُحوّل Capacitor إلى أندرويد، ويستخدم جلسة محفوظة كتطبيق حقيقي بلا خادم مضبوط. */
    await context.addInitScript((cache) => {
      window.androidBridge = window.androidBridge || {};
      localStorage.setItem('whb.auth.cache.v1', cache);
    }, authCache);
    const [cookieName, cookieValue] = cookie.split('=');
    await context.addCookies([{ name: cookieName, value: cookieValue, url: base }]);
    const page = await context.newPage();

    /* 1) وضع المكتب المستقل: شارة ظاهرة وزر الاتصال مخفي. */
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.locator('.native-shell').waitFor({ state: 'visible', timeout: 15000 });
    await page.evaluate((key) => localStorage.setItem(key, 'standalone'), MODE_KEY);
    await page.goto(`${base}/mobile`, { waitUntil: 'networkidle' });

    const badge = page.locator('.native-mode-badge');
    await badge.waitFor({ state: 'visible', timeout: 15000 });
    assert.match((await badge.innerText()).trim(), /مكتب مستقل/);

    const layout = await page.evaluate(() => {
      const bar = document.querySelector('.native-bar');
      const pill = document.querySelector('.native-mode-badge');
      const b = bar.getBoundingClientRect();
      const p = pill.getBoundingClientRect();
      return {
        documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        barOverflow: bar.scrollWidth > bar.clientWidth + 1,
        pillInsideBar: p.left >= b.left - 1 && p.right <= b.right + 1,
      };
    });
    assert.deepEqual(layout, { documentOverflow: false, barOverflow: false, pillInsideBar: true });
    assert.equal(
      await page.locator('.native-bar').getByRole('button', { name: 'الاتصال', exact: true }).count(),
      0,
      'زر الاتصال العلوي يجب أن يختفي في وضع المكتب المستقل'
    );

    await page.locator('.native-menu').click();
    assert.equal(
      await page.locator('.native-drawer-foot').getByRole('button', { name: 'الاتصال بخادم المكتب', exact: true }).count(),
      0
    );
    assert.match(await page.locator('.native-mode-note').innerText(), /لا اتصال بخادم خارجي/);
    await page.locator('.native-drawer').getByRole('button', { name: 'إغلاق' }).click();

    /* 2) الوصول المباشر إلى /connect محجوب برسالة واضحة. */
    await page.goto(`${base}/connect`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'وضع المكتب المستقل' }).waitFor({ state: 'visible' });
    assert.equal(await page.locator('.connect-card input').count(), 0, 'لا تُعرض حقول ربط الخادم في الوضع المستقل');

    /* 3) عضو الفريق: شارة مختلفة وزر الاتصال متاح. */
    await page.evaluate((key) => localStorage.setItem(key, 'team'), MODE_KEY);
    await page.goto(`${base}/mobile`, { waitUntil: 'networkidle' });
    await badge.waitFor({ state: 'visible' });
    assert.match((await badge.innerText()).trim(), /عضو فريق/);
    assert.equal(
      await page.locator('.native-bar').getByRole('button', { name: 'الاتصال', exact: true }).count(),
      1,
      'عضو الفريق يحتاج مسار الاتصال بخادم المكتب'
    );
    await page.locator('.native-menu').click();
    assert.equal(
      await page.locator('.native-drawer-foot').getByRole('button', { name: 'الاتصال بخادم المكتب', exact: true }).count(),
      1
    );
    await page.locator('.native-drawer').getByRole('button', { name: 'إغلاق' }).click();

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
});
