/**
 * اختبار Chromium لزرّي العارض: «حفظ نسخة» ينزّل بايتات الملف نفسه من
 * /api/files بالاسم والامتداد الصحيحين دون مغادرة الصفحة أو فتح الملف،
 * و«طباعة المستند» تفتح تبويبًا واحدًا يطبع تبويب العارض نفسه مرة واحدة حتى
 * لو لم يُطلق إطار PDF حدث load (مؤقّت بديل)، وviewer.html دون ?print=1 لا يطبع.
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

/* PDF أدنى صالح لصفحة واحدة، بعلامة فريدة لتمييز بايتاته عن أي ملف آخر */
const PDF_MARKER = `whb-save-print-${crypto.randomUUID()}`;
const PDF = Buffer.from(
  `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n` +
    `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<<>>>>endobj\n` +
    `4 0 obj<</Length ${PDF_MARKER.length + 2}>>stream\n${PDF_MARKER}\n\nendstream\nendobj\n` +
    `trailer<</Root 1 0 R/Size 5>>\n%%EOF\n`,
  'utf8'
);

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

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
      license_id: 'LIC-SAVE-PRINT-E2E',
      office: 'Save & Print Test Office',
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

function fileUrl(key) {
  return `/api/files/${key.split('/').map(encodeURIComponent).join('/')}`;
}

async function attachAndOpen(page, key, label) {
  await page.evaluate(
    ({ href, label }) => {
      document.getElementById('viewer-test-link')?.remove();
      const link = document.createElement('a');
      link.id = 'viewer-test-link';
      link.href = href;
      link.setAttribute('data-file-name', label);
      link.textContent = label;
      link.style.cssText =
        'position:fixed;inset-inline-start:8px;bottom:8px;z-index:99999;background:#fff;padding:6px';
      document.body.appendChild(link);
    },
    { href: fileUrl(key), label }
  );
  await page.locator('#viewer-test-link').click();
  await page.locator('.doc-viewer').waitFor({ state: 'visible', timeout: 5000 });
}

/** يلتقط اسم التنزيل، وملف Blob الذي يسلّمه العارض للمتصفح، دون منع التنزيل الحقيقي */
async function recordDownload(page) {
  await page.evaluate(() => {
    if (window.__whbRecordPatched) return;
    window.__whbRecordPatched = true;
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = function create(blob) {
      const url = createObjectURL(blob);
      window.__whbSavedBlob = { url, type: blob.type, size: blob.size };
      return url;
    };
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click() {
      if (this.download && String(this.href).startsWith('blob:')) {
        window.__whbDownloadLink = { name: this.download, href: this.href };
      }
      return original.call(this);
    };
  });
}

test('حفظ نسخة ينزّل PDF، والطباعة تفتح /viewer.html بالـPDF وتطبع', { timeout: 180000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-save-print-e2e-'));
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
        username: 'save_print_admin',
        password: 'Save-Print-Test!2026',
        full_name: 'Office Manager',
      }),
    });
    assert.equal(setup.status, 200, await setup.text());
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    assert.match(cookie, /^whb_session=/);

    const pdfKey = await upload(base, cookie, 'ملف القضية للطباعة.pdf', PDF, 'application/pdf');

    /* بايتات المصدر كما يقدّمها /api/files نفسه */
    const sourceRes = await fetch(`${base}${fileUrl(pdfKey)}`, { headers: { Cookie: cookie } });
    assert.equal(sourceRes.status, 200);
    assert.match(sourceRes.headers.get('content-type') || '', /application\/pdf/);
    const sourceBytes = Buffer.from(await sourceRes.arrayBuffer());
    assert.equal(sourceBytes.length, PDF.length, 'الخادم لا يقدّم الملف كاملًا');
    assert.ok(sourceBytes.includes(PDF_MARKER), 'بايتات الخادم لا تطابق الملف المرفوع');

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
          'تعذر تشغيل Chromium، لذلك لم يُنفَّذ اختبار الحفظ والطباعة.\n' +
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

    /* ---- 1) «حفظ نسخة» ينزّل الملف نفسه بالاسم والامتداد ---- */
    await attachAndOpen(page, pdfKey, 'ملف القضية للطباعة');
    await recordDownload(page);

    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await page.getByRole('button', { name: /حفظ نسخة/ }).click();
    const download = await downloadPromise;

    /* بايتات الملف الذي سلّمه العارض للمتصفح للتنزيل */
    const handed = await page.evaluate(async () => {
      const blob = window.__whbSavedBlob;
      const link = window.__whbDownloadLink;
      if (!blob || !link) return null;
      const res = await fetch(blob.url);
      const bytes = new Uint8Array(await res.arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return { name: link.name, type: blob.type, size: blob.size, bytes: btoa(text) };
    });
    assert.ok(handed, 'لم يسلّم العارض ملفًا للتنزيل');
    const handedBytes = Buffer.from(handed.bytes, 'base64');
    assert.equal(handedBytes.length, sourceBytes.length, 'حجم الملف المنزَّل لا يطابق /api/files');
    assert.equal(sha256(handedBytes), sha256(sourceBytes), 'بايتات الملف المنزَّل لا تطابق /api/files');
    assert.ok(handedBytes.includes(PDF_MARKER), 'الملف المنزَّل ليس مستند القضية');
    assert.equal(handedBytes.subarray(0, 5).toString(), '%PDF-', 'الملف المنزَّل ليس PDF');
    assert.equal(handed.type, 'application/pdf', 'نوع الملف المنزَّل ليس PDF');
    assert.match(handed.name, /\.pdf$/i, `اسم التنزيل بلا امتداد PDF: ${handed.name}`);
    assert.equal(handed.name, 'ملف القضية للطباعة.pdf', 'اسم التنزيل لا يطابق عنوان المستند');

    /* التنزيل الحقيقي وقع؛ وبايتاته تُقارن أيضًا حين يسلّمها المتصفح للاختبار */
    assert.equal(
      download.suggestedFilename(),
      'ملف القضية للطباعة.pdf',
      'المتصفح لا يقترح اسم المستند العربي بامتداد PDF'
    );
    const streamed = [];
    for await (const chunk of await download.createReadStream()) streamed.push(chunk);
    const streamedBytes = Buffer.concat(streamed);
    if (streamedBytes.length) {
      assert.equal(sha256(streamedBytes), sha256(sourceBytes), 'ملف التنزيل على القرص يختلف عن /api/files');
    }

    /* الحفظ لا يفتح الملف ولا يغادر الصفحة */
    assert.equal(new URL(page.url()).pathname, '/clients', 'الحفظ غادر صفحة القضية');

    /* ---- 2) الطباعة من العارض: تبويب واحد فقط يطلب الطباعة مرة واحدة ---- */
    await context.addInitScript(() => {
      window.__whbPrintRequests = 0;
      /* نلتقط window.print على تبويب العارض نفسه بدل نافذة الطباعة الأصلية
         (لا يمكن مراقبتها من الصفحة) */
      window.__whbWindowPrintCalls = 0;
      window.print = () => {
        window.__whbWindowPrintCalls += 1;
      };
      window.addEventListener('whb:print-requested', () => {
        window.__whbPrintRequests += 1;
      });
    });
    const beforePrint = context.pages().length;
    const popupPromise = context.waitForEvent('page', { timeout: 10000 }).catch(() => null);
    await page.getByRole('button', { name: /طباعة المستند/ }).click();
    const popup = await popupPromise;
    assert.ok(popup, 'لم يُفتح تبويب الطباعة');
    await popup.waitForLoadState('load').catch(() => {});
    await popup.waitForTimeout(3000);
    assert.equal(context.pages().length, beforePrint + 1, 'الطباعة فتحت أكثر من تبويب');
    assert.equal(new URL(page.url()).pathname, '/clients', 'الطباعة غادرت صفحة القضية');
    assert.equal(await popup.evaluate(() => window.__whbPrintRequests), 1, 'تبويب الطباعة لم يطلب الطباعة مرة واحدة');
    assert.equal(
      await popup.evaluate(() => window.__whbWindowPrintCalls),
      1,
      'تبويب الطباعة لم يطبع نفسه (window.print) رغم عدم إطلاق load للإطار'
    );
    /* صفحة القضية أُنشئت قبل addInitScript فلا تحمل العدّاد؛ غيابه يعني صفر نداءات */
    assert.equal(await page.evaluate(() => window.__whbWindowPrintCalls ?? 0), 0, 'الطباعة نُفّذت في صفحة القضية');
    /* تبويب الطباعة هو /viewer.html نفسه مع المستند ووضع print=1 */
    const printUrl = new URL(popup.url());
    assert.equal(printUrl.pathname, '/viewer.html', 'زر الطباعة لم يفتح /viewer.html');
    assert.equal(printUrl.searchParams.get('print'), '1', 'تبويب الطباعة بلا print=1');
    assert.equal(printUrl.searchParams.get('title'), 'ملف القضية للطباعة', 'عنوان تبويب الطباعة لا يطابق المستند');

    const frameSrc = await popup.evaluate(() => document.querySelector('iframe')?.getAttribute('src') || '');
    assert.match(frameSrc, /\/api\/files\/.*\.pdf$/i, 'تبويب الطباعة لا يعرض المستند');

    /* المستند محمّل فعلًا داخل التبويب: طلب الإطار يعيد بايتات PDF نفسها */
    const framed = await popup.evaluate(async (src) => {
      const res = await fetch(src, { credentials: 'include' });
      const bytes = new Uint8Array(await res.arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return {
        status: res.status,
        type: res.headers.get('content-type') || '',
        size: bytes.length,
        bytes: btoa(text),
      };
    }, frameSrc);
    assert.equal(framed.status, 200, 'إطار تبويب الطباعة لم يحمّل المستند');
    assert.match(framed.type, /application\/pdf/, 'إطار تبويب الطباعة ليس PDF');
    assert.equal(framed.size, PDF.length, 'حجم PDF في تبويب الطباعة مختلف');
    const framedBytes = Buffer.from(framed.bytes, 'base64');
    assert.equal(sha256(framedBytes), sha256(PDF), 'بايتات PDF في تبويب الطباعة مختلفة');
    assert.equal(framedBytes.subarray(0, 5).toString(), '%PDF-', 'محتوى تبويب الطباعة ليس PDF');
    const box = await popup.locator('iframe').boundingBox();
    assert.ok(box && box.width > 100 && box.height > 100, 'إطار المستند غير مرئي في تبويب الطباعة');

    /* ---- 3) وضع الطباعة دون ?print=1 لا يطبع ---- */
    const plain = await context.newPage();
    await plain.goto(
      `${base}/viewer.html?url=${encodeURIComponent(fileUrl(pdfKey))}&title=${encodeURIComponent('ملف القضية للطباعة')}`,
      { waitUntil: 'load' }
    );
    await plain.waitForTimeout(3000);
    assert.equal(await plain.evaluate(() => window.__whbPrintRequests), 0, 'الطباعة طُلبت دون ?print=1');
    assert.equal(await plain.evaluate(() => window.__whbWindowPrintCalls), 0, 'viewer.html طبع دون ?print=1');
    await plain.close();
    await popup.close();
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
