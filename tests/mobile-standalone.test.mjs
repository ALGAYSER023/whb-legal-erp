/**
 * مسار الجوال المستقل من أول تشغيل إلى الدخول:
 * - لا شاشة ترحيب ولا بطاقتي وضع؛ التهيئة تظهر مباشرة.
 * - الوضع يثبت تلقائيًا «مكتب مستقل» مع محرّك الجهاز، وبلا أي خادم مكتب.
 * - إنشاء المكتب محليًا ثم تجربة مجانية (8 قضايا) بلا اتصال بخادم.
 * - الخروج ثم الدخول من جديد يعمل محليًا بلا بحث عن خادم ولا رسالة اتصال.
 * - شاشة الاتصال في الوضع المستقل تعرض رسالة الوضع وزر «الدخول كعضو فريق».
 *
 * يعمل على خادم معزول بترخيص تجريبي (بلا ملف ترخيص) ومجلد بيانات مؤقت،
 * ويُحاكي Capacitor عبر window.androidBridge.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const MODE_KEY = 'whb.app.mode';
const ENGINE_KEY = 'whb.local.engine';
const SERVER_KEY = 'whb.server.url';
const TEST_HARDWARE_ID = 'WHB-1111-2222-3333-4444-5556';
const TEST_ENCRYPTION_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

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

test('الجوال المستقل: تهيئة ثم تجربة 8 قضايا ثم دخول محلي بلا خادم', { timeout: 180000 }, async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('مجلد dist غير مبني؛ شغّل npm run build قبل اختبار مسار الجوال المستقل.');
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-mobile-standalone-e2e-'));
  const logs = [];
  let child;
  let browser;

  try {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;

    child = spawn(process.execPath, [path.join('server', 'index.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        WHB_DATA_DIR: dataDir,
        WHB_HARDWARE_ID: TEST_HARDWARE_ID,
        WHB_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        WHB_DIST_DIR: DIST,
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
          'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص مسار الجوال المستقل.\n' +
            'ثبّت المتصفح وتوابعه أولًا: npx playwright install --with-deps chromium\n' +
            `\nتفاصيل الخطأ:\n${message}`,
          { cause: error }
        );
      }
      throw error;
    }

    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => {
      window.androidBridge = window.androidBridge || {};
    });
    const page = await context.newPage();

    /* 1) أول تشغيل: تهيئة مباشرة، وضع مستقل تلقائي، محرّك الجهاز مفعّل، بلا خادم. */
    await page.goto(`${base}/mobile`, { waitUntil: 'networkidle' });
    await page.locator('form.auth-card').waitFor({ state: 'visible', timeout: 15000 });
    assert.match(await page.locator('h1').first().innerText(), /تهيئة النظام لأول مرة/);
    assert.equal(await page.locator('.welcome-wrap').count(), 0, 'لا شاشة ترحيب أو اختيار وضع');
    assert.equal(await page.locator('.mode-card').count(), 0, 'لا بطاقتي «مكتب مستقل / عضو فريق»');
    assert.deepEqual(
      await page.evaluate(
        ([modeKey, engineKey, serverKey]) => ({
          mode: localStorage.getItem(modeKey),
          engine: localStorage.getItem(engineKey),
          server: localStorage.getItem(serverKey),
        }),
        [MODE_KEY, ENGINE_KEY, SERVER_KEY]
      ),
      { mode: 'standalone', engine: '1', server: null },
      'الوضع المستقل ومحرّك الجهاز يُثبّتان تلقائيًا بلا خادم'
    );

    /* 2) إنشاء المكتب محليًا: يدخل مباشرة بتجربة 8 قضايا. */
    const fields = page.locator('form.auth-card input');
    await fields.nth(1).fill('standalone_admin');
    await fields.nth(2).fill('Standalone!2026');
    await fields.nth(3).fill('مكتب الجوال المستقل');
    await page.locator('form.auth-card button[type="submit"], form.auth-card button.btn.primary').first().click();

    await page.locator('.native-shell').waitFor({ state: 'visible', timeout: 30000 });
    const badge = page.locator('.native-mode-badge');
    await badge.waitFor({ state: 'visible', timeout: 15000 });
    assert.match((await badge.innerText()).trim(), /مكتب مستقل/);
    assert.match(await page.locator('main.native-content').innerText(), /8 من 8/, 'تجربة 8 قضايا تبدأ محليًا');
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), SERVER_KEY),
      null,
      'لا يُحفظ أي خادم مكتب في المسار المستقل'
    );

    /* 3) شاشة الاتصال: رسالة الوضع المستقل وزر الدخول كعضو فريق، بلا حقول خادم. */
    await page.goto(`${base}/connect`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'وضع المكتب المستقل' }).waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await page.locator('.connect-card input').count(), 0, 'لا حقول ربط خادم في الوضع المستقل');
    assert.equal(
      await page.getByRole('button', { name: 'الدخول كعضو فريق' }).count(),
      1,
      'يمكن الانتقال إلى وضع عضو الفريق من شاشة الاتصال'
    );

    /* 4) خروج ثم دخول محلي: بلا بحث عن خادم ولا مطالبة بالاتصال. */
    await page.goto(`${base}/mobile`, { waitUntil: 'networkidle' });
    await page.locator('.native-actions').getByRole('button', { name: 'خروج', exact: true }).click();
    await page.locator('form.auth-card').waitFor({ state: 'visible', timeout: 20000 });
    assert.match(await page.locator('h1').first().innerText(), /دخول المكتب/);

    const loginFields = page.locator('form.auth-card input');
    await loginFields.nth(0).fill('standalone_admin');
    await loginFields.nth(1).fill('Standalone!2026');
    await page.getByRole('button', { name: 'تسجيل الدخول', exact: true }).click();
    await page.locator('.native-shell').waitFor({ state: 'visible', timeout: 20000 });
    await badge.waitFor({ state: 'visible', timeout: 15000 });
    assert.match((await badge.innerText()).trim(), /مكتب مستقل/);

    const bodyText = await page.locator('body').innerText();
    assert.doesNotMatch(bodyText, /جارٍ البحث عن خادم المكتب/, 'الدخول المحلي لا يبحث عن خادم');
    assert.doesNotMatch(bodyText, /تعذر الاتصال بخادم المكتب/, 'لا مطالبة بالاتصال في المسار المستقل');
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), SERVER_KEY), null);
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
