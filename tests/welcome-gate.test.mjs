/**
 * بوابة أول تشغيل:لا شاشة اختيار وضع — النظام يثبّت الوضع تلقائيًا
 * (سطح المكتب/الجوال بلا خادم = مكتب مستقل) ويفتح التهيئة أو الدخول مباشرة.
 * يتحقق أيضًا من بقاء الدخول ظاهرًا بعد الخروج، ومن حفظ الوضع تلقائيًا.
 *
 * يعمل على خادم معزول ومجلد بيانات مؤقت وترخيص موقّع اختباري،
 * بمفتاح تشفير مؤقت حتى لا يلمس مخزن مفاتيح الجهاز أو بيانات المكتب.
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
      license_id: 'LIC-WELCOME-E2E',
      office: 'Welcome Gate Test Office',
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

test('أول تشغيل يفتح التهيئة أو الدخول مباشرة بلا شاشة اختيار وضع', async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('مجلد dist غير مبني؛ شغّل npm run build قبل اختبار بوابة أول تشغيل.');
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-welcome-e2e-'));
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
          'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص بوابة أول تشغيل.\n' +
            'ثبّت المتصفح وتوابعه أولًا: npx playwright install --with-deps chromium\n' +
            `\nتفاصيل الخطأ:\n${message}`,
          { cause: error }
        );
      }
      throw error;
    }

    const context = await browser.newContext();
    const page = await context.newPage();

    /* 1) أول تشغيل: لا شاشة اختيار، بل تهيئة المكتب مباشرة. */
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.locator('form.auth-card').waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await page.locator('.welcome-wrap').count(), 0, 'لا شاشة ترحيب/اختيار وضع');
    assert.equal(await page.locator('.mode-card').count(), 0, 'لا بطاقتي «مكتب مستقل / عضو فريق»');
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), MODE_KEY),
      'standalone',
      'الوضع يثبت تلقائيًا كجهاز مستقل'
    );
    await page.locator('form.auth-card input[type="password"]').waitFor({ state: 'visible' });

    /* 2) بعد إنشاء حساب المدير: الخروج يعيد شاشة الدخول نفسها بلا اختيار وضع. */
    const setup = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        username: 'welcome_admin',
        password: 'Welcome-Test!2026',
        full_name: 'Welcome Test Admin',
        profession: 'lawyer',
      }),
    });
    assert.equal(setup.status, 200, await setup.text());

    await page.goto(base, { waitUntil: 'networkidle' });
    await page.locator('form.auth-card input[type="password"]').waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await page.locator('.welcome-wrap').count(), 0);
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), MODE_KEY),
      'standalone',
      'الوضع المحفوظ يمنع أي شاشة اختيار لاحقة'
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
});
