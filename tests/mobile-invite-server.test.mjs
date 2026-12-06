/**
 * تكامل دعوة الجوال على خادم حقيقي:
 * - إنشاء حساب بلا كلمة مرور.
 * - توليد رمز لمرة واحدة لا يحتوي كلمة مرور.
 * - فتح الدعوة ثم وضع كلمة المرور من العضو.
 * - رفض إعادة الاستخدام وإبطال الدعوة السابقة عند توليد دعوة جديدة.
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
import Database from 'better-sqlite3';
import { encodeLicense } from '../server/license-format.js';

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

test('دعوة الجوال: رمز لمرة واحدة، بلا كلمة مرور، والعضو يضعها عند الفتح', { timeout: 120000 }, async () => {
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

    // حساب جديد بلا كلمة مرور: لا شيء يمكن تسجيل الدخول به قبل الدعوة.
    const created = await call('POST', '/api/staff', {
      name: 'أحمد المحامي',
      username: 'invite_lawyer',
      role: 'lawyer',
      active: 1,
      modules: ['clients', 'cases', 'hearings'],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.invite_required, true);

    const invitedA = await call('POST', `/api/staff/${created.data.id}/invite`, { server: base });
    assert.equal(invitedA.status, 200, JSON.stringify(invitedA.data));
    assert.equal('password' in invitedA.data, false);
    assert.ok(invitedA.data.expires_at);
    assert.ok(Date.parse(invitedA.data.expires_at) > Date.now());
    assert.ok(Date.parse(invitedA.data.expires_at) <= Date.now() + 31 * 60 * 1000);
    assert.match(invitedA.data.deep_link, /^whblex:\/\/login\?server=.*&invite=/);
    assert.match(invitedA.data.web_link, new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/invite\\?invite=`));
    assert.doesNotMatch(invitedA.data.message, /كلمة المرور:\s*\S+/);
    assert.doesNotMatch(invitedA.data.message, /Whb-/);

    const deepA = new URL(invitedA.data.deep_link);
    const tokenA = deepA.searchParams.get('invite');
    assert.ok(tokenA && tokenA.length >= 16);
    assert.equal(deepA.searchParams.get('server'), base);

    // فتح الدعوة لا يحتاج جلسة، ولا يعيد أي كلمة مرور.
    const peek = await fetch(`${base}/api/auth/invite?token=${encodeURIComponent(tokenA)}`);
    const peekText = await peek.text();
    assert.equal(peek.status, 200, peekText);
    const peekData = JSON.parse(peekText);
    assert.equal(peekData.username, 'invite_lawyer');
    assert.equal(peekData.role, 'lawyer');
    assert.equal('password' in peekData, false);

    // دعوة جديدة تلغي القديمة قبل استخدامها.
    const invitedB = await call('POST', `/api/staff/${created.data.id}/invite`, { server: base });
    assert.equal(invitedB.status, 200, JSON.stringify(invitedB.data));
    const tokenB = new URL(invitedB.data.deep_link).searchParams.get('invite');
    const stalePeek = await fetch(`${base}/api/auth/invite?token=${encodeURIComponent(tokenA)}`);
    assert.equal(stalePeek.status, 410);

    const staleAccept = await fetch(`${base}/api/auth/invite/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ token: tokenA, password: 'Stale-Pass!2026', device: true }),
    });
    assert.equal(staleAccept.status, 410);

    // انتهاء الصلاحية: نفس الرمز يُرفض بعد تجاوز وقته.
    const localDb = new Database(path.join(dataDir, 'whb-legal.db'));
    localDb
      .prepare('UPDATE login_invites SET expires_at = ? WHERE token_hash = ?')
      .run('2000-01-01T00:00:00.000Z', crypto.createHash('sha256').update(tokenB).digest('hex'));
    localDb.close();
    const expiredPeek = await fetch(`${base}/api/auth/invite?token=${encodeURIComponent(tokenB)}`);
    assert.equal(expiredPeek.status, 410);
    const expiredAccept = await fetch(`${base}/api/auth/invite/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ token: tokenB, password: 'Expired-Pass!2026', device: true }),
    });
    assert.equal(expiredAccept.status, 410);

    // العضو يضع كلمة مروره بنفسه، ويحصل على جلسة جهاز.
    const invitedB2 = await call('POST', `/api/staff/${created.data.id}/invite`, { server: base });
    assert.equal(invitedB2.status, 200, JSON.stringify(invitedB2.data));
    const tokenB2 = new URL(invitedB2.data.deep_link).searchParams.get('invite');
    const accepted = await fetch(`${base}/api/auth/invite/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ token: tokenB2, password: 'First-Pass!2026', device: true }),
    });
    const acceptedText = await accepted.text();
    assert.equal(accepted.status, 200, acceptedText);
    const acceptedData = JSON.parse(acceptedText);
    assert.equal(acceptedData.user.username, 'invite_lawyer');
    assert.ok(acceptedData.token, 'لم يُصدر الخادم رمز جهاز');

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ username: 'invite_lawyer', password: 'First-Pass!2026', device: true }),
    });
    assert.equal(login.status, 200, await login.text());

    // الرمز صالح مرة واحدة فقط.
    const reused = await fetch(`${base}/api/auth/invite/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ token: tokenB2, password: 'Another-Pass!2026', device: true }),
    });
    assert.equal(reused.status, 410);

    // دعوة جديدة بعد الاستخدام تعيد تعيين كلمة المرور وتُبطل الجلسات القديمة.
    const invitedC = await call('POST', `/api/staff/${created.data.id}/invite`, { server: base });
    assert.equal(invitedC.status, 200, JSON.stringify(invitedC.data));
    const tokenC = new URL(invitedC.data.deep_link).searchParams.get('invite');
    const acceptedC = await fetch(`${base}/api/auth/invite/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ token: tokenC, password: 'Second-Pass!2026', device: true }),
    });
    assert.equal(acceptedC.status, 200, await acceptedC.text());

    const oldSession = await fetch(`${base}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${acceptedData.token}` },
    });
    assert.equal(oldSession.status, 401);

    const oldLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ username: 'invite_lawyer', password: 'First-Pass!2026', device: true }),
    });
    assert.equal(oldLogin.status, 401);
    const newLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ username: 'invite_lawyer', password: 'Second-Pass!2026', device: true }),
    });
    assert.equal(newLogin.status, 200);
    const newLoginData = await newLogin.json();

    // غير المدير لا يستطيع توليد دعوة.
    const denied = await fetch(`${base}/api/staff/${created.data.id}/invite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: base,
        Authorization: `Bearer ${newLoginData.token}`,
      },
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
