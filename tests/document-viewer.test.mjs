/**
 * اختبار Chromium للعارض المدمج: نقرة رابط مرفق (صورة/PDF) تفتح النافذة،
 * والتكبير/التصغير يعملان، والإغلاق بـEsc يعيد المستخدم لصفحته.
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
const TEST_HARDWARE_ID = 'WHB-1111-2222-3333-4444-5555';
const DIST = path.join(ROOT, 'dist');

/* صورة PNG شفافة 1×1 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

/* PDF أدنى صالح لصفحة واحدة */
const PDF = Buffer.from(
  `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<<>>>>endobj
4 0 obj<</Length 0>>stream

endstream
endobj
trailer<</Root 1 0 R/Size 5>>
%%EOF
`,
  'utf8'
);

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
      /* لم يفتح المنفذ بعد */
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
      license_id: 'LIC-VIEWER-E2E',
      office: 'Viewer Test Office',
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

/** رفع ملف حقيقي إلى مخزن الخادم وإرجاع مفتاحه كما تعيده الواجهة */
async function upload(base, cookie, name, buffer, type) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), name);
  const res = await fetch(`${base}/api/files`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: base },
    body: form,
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  const data = JSON.parse(text);
  assert.ok(data.key, 'لم يُرجع الخادم مفتاح الملف');
  return data.key;
}

/** رابط مرفق حقيقي في الصفحة، بنقرة مستخدم فعلية */
async function attachAndOpen(page, key, label) {
  await page.evaluate(
    ({ key, label }) => {
      document.getElementById('viewer-test-link')?.remove();
      const link = document.createElement('a');
      link.id = 'viewer-test-link';
      link.href = `/api/files/${key.split('/').map(encodeURIComponent).join('/')}`;
      link.setAttribute('data-file-name', label);
      link.textContent = label;
      link.style.cssText =
        'position:fixed;inset-inline-start:8px;bottom:8px;z-index:99999;background:#fff;padding:6px';
      document.body.appendChild(link);
    },
    { key, label }
  );
  await page.locator('#viewer-test-link').click();
  await page.locator('.doc-viewer').waitFor({ state: 'visible', timeout: 5000 });
}

test('العارض المدمج: فتح رابط مرفق، تكبير/تصغير، وإغلاق بـEsc', { timeout: 180000 }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-viewer-e2e-'));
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
        /* مفتاح ثابت: لا نلمس مخزن مفاتيح النظام في اختبار معزول */
        WHB_ENCRYPTION_KEY: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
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
        username: 'viewer_admin',
        password: 'Viewer-Test!2026',
        full_name: 'Office Manager',
      }),
    });
    assert.equal(setup.status, 200, await setup.text());
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    assert.match(cookie, /^whb_session=/);

    const imageKey = await upload(base, cookie, 'صورة اختبار.png', PNG, 'image/png');
    const pdfKey = await upload(base, cookie, 'مستند اختبار.pdf', PDF, 'application/pdf');

    try {
      browser = await chromium.launch();
    } catch (error) {
      const message = String(error?.message || error);
      if (
        /Executable doesn't exist|Host system is missing dependencies|error while loading shared libraries|Please run the following command to download new browsers/i.test(
          message
        )
      ) {
        throw new Error(
          'تعذر تشغيل Chromium، لذلك لم يُنفَّذ اختبار العارض.\n' +
            'ثبّت المتصفح وتوابعه أولًا:\n' +
            '  Linux: npx playwright install --with-deps chromium\n' +
            '  Windows: npx playwright install chromium\n' +
            `\nتفاصيل الخطأ:\n${message}`,
          { cause: error }
        );
      }
      throw error;
    }

    const context = await browser.newContext({ acceptDownloads: true });
    const [name, value] = cookie.split('=');
    await context.addCookies([{ name, value, url: base }]);
    const page = await context.newPage();
    await page.goto(`${base}/clients`, { waitUntil: 'networkidle' });

    // 1) صورة: تفتح في العارض المدمج دون مغادرة الصفحة.
    await attachAndOpen(page, imageKey, 'صورة اختبار');
    assert.equal(await page.locator('.doc-viewer img').count(), 1);
    assert.equal((await page.locator('.doc-viewer-title').textContent())?.trim(), 'صورة اختبار');
    assert.equal(new URL(page.url()).pathname, '/clients', 'غادرت الصفحة عند فتح المرفق');

    // 2) التكبير والتصغير يعملان من زري الشريط.
    const zoom = page.locator('.doc-viewer .zoom span');
    assert.equal((await zoom.textContent())?.trim(), '100%');
    await page.locator('.doc-viewer .zoom button[aria-label="تصغير"]').click();
    assert.equal((await zoom.textContent())?.trim(), '75%');
    await page.locator('.doc-viewer .zoom button[aria-label="تكبير"]').click();
    await page.locator('.doc-viewer .zoom button[aria-label="تكبير"]').click();
    assert.equal((await zoom.textContent())?.trim(), '125%');

    // 3) Esc يغلق العارض ويعيد الصفحة كما كانت.
    await page.keyboard.press('Escape');
    await page.locator('.doc-viewer').waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(new URL(page.url()).pathname, '/clients');

    // 4) PDF: يظهر داخل إطار العارض، ويُغلق بـEsc أيضًا.
    await attachAndOpen(page, pdfKey, 'مستند اختبار');
    const frame = page.locator('.doc-viewer iframe.doc-viewer-frame');
    await frame.waitFor({ state: 'visible', timeout: 5000 });
    assert.match((await frame.getAttribute('src')) || '', /\.pdf#zoom=100$/);
    await page.keyboard.press('Escape');
    await page.locator('.doc-viewer').waitFor({ state: 'detached', timeout: 5000 });
  } finally {
    if (browser) await browser.close().catch(() => {});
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
