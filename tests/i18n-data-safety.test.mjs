/**
 * حارس ترجمة الواجهة: أسماء الموكلين وخيارات النماذج ونصوص المكتبة القانونية
 * تبقى عربية عند التبديل إلى الإنجليزية، وأي عربية واجهة غير مقصودة تفشل الاختبار.
 *
 * يعمل على خادم معزول ومجلد بيانات مؤقت وترخيص موقّع اختباري، ولا يلمس بيانات المكتب.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { LocalD1 } from '../server/d1.js';
import { encodeLicense } from '../server/license-format.js';
import { ensureLibSchema, upsertArticle, upsertDocument } from '../worker/library-engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/* بصمة ثابتة: استعلام العتاد على Windows قد يختلف بين العملية الأم والخادم
   (مهلة PowerShell مثلًا) فيُرفض ترخيص الاختبار زورًا. */
const TEST_HARDWARE_ID = 'WHB-1111-2222-3333-4444-5555';
const DIST = path.join(ROOT, 'dist');
const ARABIC = /[\u0600-\u06FF]/;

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
      license_id: 'LIC-I18N-E2E',
      office: 'I18n Test Office',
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

async function seedLibrary(dataDir) {
  const db = new LocalD1(path.join(dataDir, 'whb-legal.db'));
  const env = { DB: db };
  await ensureLibSchema(env);
  const doc = await upsertDocument(env, {
    docKey: 'test:legal-library-i18n',
    categoryKey: 'legislation',
    kind: 'قانون',
    title: 'عقار',
    source: 'مصدر اختبار',
    origin: 'test',
  });
  const article = await upsertArticle(env, {
    docId: doc.id,
    categoryKey: 'legislation',
    number: '1',
    title: 'عقار',
    body: 'عقار',
    origin: 'test',
  });
  db.close();
  return { articleId: article.id };
}

async function seedClient(dbPath) {
  const db = new LocalD1(dbPath);
  await db
    .prepare(
      `INSERT INTO clients (id, code, name, type, phone, status, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .bind('client-i18n-e2e', 'CLT-I18N', 'عقار', 'فرد', '777000000', 'نشط', new Date().toISOString())
    .run();
  db.close();
}

/** يجمع أي عربية ظاهرة في الواجهة عدا البيانات المحمية وزر اللغة والبيانات القانونية. */
async function unintendedArabic(page) {
  return page.evaluate(() => {
    const allowed = (element) =>
      !element ||
      element.closest(
        '[data-no-translate], .lang-switch, script, style, code, pre, textarea, [contenteditable="true"]'
      );
    const found = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const text = String(node.nodeValue || '').trim();
      if (/[\u0600-\u06FF]/.test(text) && !allowed(node.parentElement)) found.push(text);
      node = walker.nextNode();
    }
    for (const element of document.querySelectorAll('[placeholder], [title], [aria-label], [alt]')) {
      if (allowed(element)) continue;
      for (const name of ['placeholder', 'title', 'aria-label', 'alt']) {
        const value = element.getAttribute(name);
        if (value && /[\u0600-\u06FF]/.test(value)) found.push(`${name}=${value}`);
      }
    }
    return [...new Set(found)];
  });
}

test('التبديل للإنجليزية لا يترجم بيانات الموكل أو المكتبة ولا يترك عربية واجهة', async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-i18n-e2e-'));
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
        /* مفاتيح الاختبار داخل مجلد البيانات المؤقت، لا في مخزن النظام المشترك
           بين النسخ والأجهزة (وإلا رفض المفتاح المغلَّف لبصمة جهاز سابقة). */
        WHB_KEY_STORE: 'none',
        WHB_DIST_DIR: DIST,
        WHB_LICENSE_FILE: licenseFile,
        WHB_LICENSE_PUBLIC_KEY_FILE: publicKeyFile,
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
        username: 'i18n_admin',
        password: 'I18n-Test!2026',
        full_name: 'Office Manager',
      }),
    });
    assert.equal(setup.status, 200, await setup.text());
    const setCookie = setup.headers.get('set-cookie') || '';
    const pair = setCookie.split(';')[0];
    assert.match(pair, /^whb_session=/);

    await seedClient(path.join(dataDir, 'whb-legal.db'));
    const seededArticle = await seedLibrary(dataDir);

    try {
      browser = await chromium.launch();
    } catch (error) {
      const message = String(error?.message || error);
      const isSetupError =
        /Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries|Please run the following command to download new browsers/i.test(
          message
        );
      if (isSetupError) {
        throw new Error(
          'تعذر تشغيل Chromium، لذلك لم يُنفَّذ فحص الترجمة.\n' +
            'ثبّت المتصفح وتوابعه أولًا:\n' +
            '  Linux: npx playwright install --with-deps chromium\n' +
            '  Windows: npx playwright install chromium\n' +
            `\nتفاصيل الخطأ:\n${message}`,
          { cause: error }
        );
      }
      throw error;
    }
    const context = await browser.newContext();
    const [name, value] = pair.split('=');
    await context.addCookies([{ name, value, url: base }]);
    const page = await context.newPage();

    // العربية هي البداية: الاسم يظهر كما هو قبل التبديل.
    await page.goto(`${base}/clients`, { waitUntil: 'networkidle' });
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
    const clientName = page.locator('td[data-no-translate]', { hasText: 'عقار' }).first();
    assert.equal((await clientName.textContent())?.trim(), 'عقار');

    // التبديل بالزر نفسه، مع تحميل القاموس عند الاقتراب منه.
    const switcher = page.locator('button.lang-switch').first();
    await switcher.hover();
    await switcher.click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'ltr');

    // اسم الموكل يبقى عربيًا، ولا يظهر كنص واجهة مترجم.
    assert.equal((await clientName.textContent())?.trim(), 'عقار');
    assert.equal(await page.locator('td', { hasText: 'Property' }).count(), 0);
    assert.deepEqual(await unintendedArabic(page), [], 'ظهرت عربية واجهة غير مقصودة في الموكلين');

    // نص المكتبة القانونية يبقى عربيًا بعد البحث وفتح المادة، مع إنجليزية بقية الواجهة.
    await page.goto(`${base}/library`, { waitUntil: 'networkidle' });
    const search = page.locator('.lib-search-row input').first();
    await search.fill('عقار');
    const seededResult = page.locator(`.lib-result[data-article-id="${seededArticle.articleId}"]`);
    await seededResult.waitFor({ timeout: 10000 });
    await seededResult.click();
    await page.locator('.lib-article .lib-body').waitFor({ timeout: 10000 });
    assert.equal((await page.locator('.lib-body').textContent())?.trim(), 'عقار');
    assert.equal((await page.locator('.lib-article h3').textContent())?.trim(), 'عقار');
    assert.deepEqual(await unintendedArabic(page), [], 'ظهرت عربية واجهة غير مقصودة في المكتبة');

    // قوائم النماذج أيضاً بيانات: اسم الموكل داخل خيار القائمة لا يُترجم.
    await page.goto(`${base}/cases`, { waitUntil: 'networkidle' });
    await page.locator('.module-tools .btn.primary.small').first().click();
    const clientOption = page.locator('.modal select option').filter({ hasText: 'عقار' }).first();
    await clientOption.waitFor({ state: 'attached', timeout: 10000 });
    assert.equal((await clientOption.textContent())?.trim(), 'عقار');
    assert.notEqual(await clientOption.getAttribute('data-no-translate'), null);
    assert.deepEqual(await unintendedArabic(page), [], 'ظهرت عربية واجهة غير مقصودة في نموذج القضية');
  } finally {
    await browser?.close().catch(() => {});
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
