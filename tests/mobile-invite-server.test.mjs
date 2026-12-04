/**
 * تكامل دعوة الجوال على خادم حقيقي: إنشاء حساب، توليد رسالة الدعوة، فك الرمز،
 * ثم الدخول بكلمة المرور الواردة في الرسالة (وإعادة توليد كلمة مرور عند الطلب).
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
import { encodeLicense } from '../server/license-format.js';
import { openInvite } from '../shared/invite-code.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_HARDWARE_ID = 'WHB-1111-2222-3333-4444-5555';
const DIST = path.join(ROOT, 'dist');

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
      license_id: 'LIC-INVITE-E2E',
      office: 'Invite Test Office',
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

test('دعوة الجوال: الرسالة تحمل رابطًا يفك إلى الخادم وكلمة المرور الصالحة', { timeout: 120000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-invite-e2e-'));
  const logs = [];
  let child;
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
      body: JSON.stringify({ username: 'invite_admin', password: 'Invite-Test!2026', full_name: 'Office Manager' }),
    });
    assert.equal(setup.status, 200, await setup.text());
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    assert.match(cookie, /^whb_session=/);

    const call = async (method, url, body) => {
      const res = await fetch(`${base}${url}`, {
        method,
        headers: {
          Cookie: cookie,
          Origin: base,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      return { status: res.status, data: text ? JSON.parse(text) : null };
    };

    const created = await call('POST', '/api/staff', {
      name: 'أحمد المحامي',
      username: 'invite_lawyer',
      role: 'lawyer',
      password: 'First-Pass!2026',
      active: 1,
      modules: ['clients', 'cases', 'hearings'],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));

    const invited = await call('POST', `/api/staff/${created.data.id}/invite`, {
      server: base,
      tunnel: 'https://office-tunnel.example.com',
    });
    assert.equal(invited.status, 200, JSON.stringify(invited.data));
    assert.match(invited.data.deep_link, /^whblex:\/\/login\?config=/);
    assert.match(invited.data.message, /invite_lawyer/);
    assert.match(invited.data.message, new RegExp(invited.data.password.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const config = decodeURIComponent(invited.data.deep_link.split('config=')[1]);
    const opened = await openInvite(config);
    assert.ok(opened, 'تعذر فك رمز الدعوة');
    assert.equal(opened.s, base);
    assert.equal(opened.t, 'https://office-tunnel.example.com');
    assert.equal(opened.u, 'invite_lawyer');
    assert.equal(opened.r, 'lawyer');
    assert.deepEqual(opened.m, ['clients', 'cases', 'hearings']);
    assert.equal(opened.p, invited.data.password);
    assert.equal(opened.o, 'Invite Test Office');

    // كلمة المرور الواردة في الرسالة تعمل فعلًا على الخادم.
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ username: opened.u, password: opened.p, device: true }),
    });
    const loginText = await login.text();
    assert.equal(login.status, 200, loginText);
    const session = JSON.parse(loginText);
    assert.ok(session.token, 'لم يُصدر الخادم رمز جهاز');

    // دعوة جديدة بلا كلمة مرور: تولّد كلمة مرور بديلة وتصبح هي الصالحة.
    const again = await call('POST', `/api/staff/${created.data.id}/invite`, { server: base });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.notEqual(again.data.password, opened.p);
    const oldLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ username: 'invite_lawyer', password: opened.p, device: true }),
    });
    assert.equal(oldLogin.status, 401);
    const newLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ username: 'invite_lawyer', password: again.data.password, device: true }),
    });
    assert.equal(newLogin.status, 200);

    // غير المدير لا يستطيع توليد دعوة.
    const denied = await fetch(`${base}/api/staff/${created.data.id}/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base, Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ server: base }),
    });
    assert.equal(denied.status, 403);
  } finally {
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
